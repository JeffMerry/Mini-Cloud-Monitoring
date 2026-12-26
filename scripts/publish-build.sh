#!/usr/bin/env bash
# Stores the built backend (dist and node_modules) as a single commit in
# refs/deploy/backend. The commit message is the source commit it was built from.
set -euo pipefail

SOURCE_SHA="${1:?commit sha is required}"

export GIT_DIR="$PWD/.git"
export GIT_INDEX_FILE="$GIT_DIR/deploy-index"
export GIT_AUTHOR_NAME="github-actions" GIT_AUTHOR_EMAIL="actions@github.com"
export GIT_COMMITTER_NAME="$GIT_AUTHOR_NAME" GIT_COMMITTER_EMAIL="$GIT_AUTHOR_EMAIL"

rm -f "$GIT_INDEX_FILE"
git --work-tree="$PWD/backend" -C "$PWD/backend" add --force dist node_modules

commit="$(git commit-tree "$(git write-tree)" -m "$SOURCE_SHA")"
rm -f "$GIT_INDEX_FILE"

git push --force origin "$commit:refs/deploy/backend"
