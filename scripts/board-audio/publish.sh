#!/bin/bash
set -euo pipefail
cd "$1"
git add -- board-audio/results
if git diff --cached --quiet; then exit 0; fi
git -c user.name='github-actions[bot]' -c user.email='41898282+github-actions[bot]@users.noreply.github.com' commit -m 'Publish Yomu board audio'
for attempt in 1 2 3; do
  git pull --rebase origin "$GITHUB_REF_NAME"
  if git push origin "HEAD:refs/heads/$GITHUB_REF_NAME"; then exit 0; fi
done
exit 1
