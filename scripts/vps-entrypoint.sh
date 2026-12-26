#!/usr/bin/env bash
# Installed on the VPS and set as the only command the GitHub deploy key may run.
# Accepts a commit on main, then runs that commit's own scripts/deploy.sh.
set -euo pipefail

REPO="${DEPLOY_REPO:-$HOME/apps/Mini-Cloud-Monitoring}"
sha="${SSH_ORIGINAL_COMMAND:-}"

if [[ ! "$sha" =~ ^[0-9a-f]{40}$ ]]; then
  echo "Expected a full commit sha." >&2
  exit 1
fi

cd "$REPO"
exec 9>"$(git rev-parse --git-dir)/deploy.lock"
flock -w 600 9

git fetch --quiet origin main
if ! git merge-base --is-ancestor "$sha" origin/main; then
  echo "Commit is not on main." >&2
  exit 1
fi

script="$(mktemp)"
trap 'rm -f "$script"' EXIT
git show "$sha:scripts/deploy.sh" >"$script"
bash "$script" "$sha" 9>&-
