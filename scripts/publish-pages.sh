#!/bin/sh
# Publish the committed docs directory through a maintainer's normal git credentials.
set -eu
repo=$(git rev-parse --show-toplevel)
cd "$repo"
git fetch origin refs/heads/gh-pages:refs/remotes/origin/gh-pages
source_tree=$(git rev-parse HEAD:docs)
previous=$(git rev-parse refs/remotes/origin/gh-pages)
if test "$source_tree" = "$(git rev-parse "$previous^{tree}")"; then
  echo "Pages already has this reader."
  exit 0
fi
release=$(git commit-tree "$source_tree" -p "$previous" -m "Publish Yomu reader from $(git rev-parse --short HEAD)")
git push origin "$release:refs/heads/gh-pages"
