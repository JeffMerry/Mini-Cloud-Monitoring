#!/usr/bin/env bash
# Deploys one commit of the backend. Runs on the VPS, from the repository root:
#   deploy.sh <commit-sha>
# The build comes from refs/deploy/backend, published by GitHub Actions.
# If the new version does not become healthy, the previous one is restored.
set -euo pipefail

APP_NAME="mini-monitoring-backend"
HEALTH_ATTEMPTS="${HEALTH_ATTEMPTS:-45}" # 2 seconds apart
TARGET="${1:?commit sha is required}"

app_status() {
  pm2 jlist | node -e '
    let s = "";
    process.stdin.on("data", (d) => (s += d)).on("end", () => {
      const list = JSON.parse(s.slice(s.indexOf("[{")));
      const app = list.find((p) => p.name === process.argv[1]);
      console.log(app ? app.pm2_env.status : "missing");
    });' "$APP_NAME"
}

api_url() {
  local port
  port="$(sed -n 's/^PORT=//p' backend/.env | tr -d "\r\"'")"
  echo "http://127.0.0.1:${port:-5000}"
}

healthy() {
  local url
  url="$(api_url)/health/ready"
  for _ in $(seq "$HEALTH_ATTEMPTS"); do
    if curl -fsS -m 3 -o /dev/null "$url" 2>/dev/null; then
      return 0
    fi
    sleep 2
  done
  return 1
}

restart() {
  # Reading the overview saves results that are still in memory.
  curl -fsS -m 20 -o /dev/null "$(api_url)/api/monitors/overview" 2>/dev/null || true
  pm2 restart "$APP_NAME" >/dev/null
}

if [ -n "$(git status --porcelain --untracked-files=no)" ]; then
  echo "Tracked files were changed on the server. Refusing to overwrite them." >&2
  exit 1
fi

previous="$(git rev-parse HEAD)"
status="$(app_status)"

if [ "$status" = "missing" ]; then
  echo "PM2 has no process named $APP_NAME." >&2
  exit 1
fi

if [ -f backend/dist/server.js ] &&
  git diff --quiet "$previous" "$TARGET" -- backend; then
  git reset --hard --quiet "$TARGET"
  echo "No backend changes. Nothing to restart."
  exit 0
fi

echo "Deploying $TARGET"

git fetch --quiet origin refs/deploy/backend
build="$(git rev-parse FETCH_HEAD)"
if [ "$(git log -1 --format=%s "$build")" != "$TARGET" ]; then
  echo "The published build is for a different commit." >&2
  exit 1
fi

new="backend/.release-new"
old="backend/.release-old"
rm -rf "$new"
mkdir "$new"
index="$(mktemp -u)"
GIT_INDEX_FILE="$index" git read-tree "$build"
GIT_INDEX_FILE="$index" git checkout-index --all --prefix="$new/"
rm -f "$index"
test -f "$new/dist/server.js"
test -d "$new/node_modules"

# Everything is ready on disk, so the swap itself takes only a moment.
rm -rf "$old"
mkdir "$old"
for dir in dist node_modules; do
  if [ -e "backend/$dir" ]; then mv "backend/$dir" "$old/$dir"; fi
  mv "$new/$dir" "backend/$dir"
done
rmdir "$new"
git reset --hard --quiet "$TARGET"

# A stopped process was stopped by a person, so leave that decision to them.
if [ "$status" = "stopped" ]; then
  echo "::warning::Backend updated but not started, because it was stopped in PM2. Start it with: pm2 restart $APP_NAME"
  exit 0
fi

restart

if healthy; then
  echo "Deploy finished. Backend is healthy."
  exit 0
fi

echo "Deploy failed. Restoring $previous" >&2
for dir in dist node_modules; do
  rm -rf "backend/$dir"
  if [ -e "$old/$dir" ]; then mv "$old/$dir" "backend/$dir"; fi
done
git reset --hard --quiet "$previous"
pm2 restart "$APP_NAME" >/dev/null
if healthy; then
  echo "Previous version is running again." >&2
else
  echo "Previous version is not healthy either. Check: pm2 logs $APP_NAME" >&2
fi
exit 1
