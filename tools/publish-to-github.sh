#!/bin/bash
# One-time: publish this folder as a PRIVATE GitHub repository called srma-workflow.
# Needs git and the GitHub CLI signed in (brew install gh; gh auth login).
# Run from anywhere: bash tools/publish-to-github.sh [owner]   (owner: your user or an organisation)
set -euo pipefail
cd "$(dirname "$0")/.."
command -v git >/dev/null || { echo "git is missing: run  xcode-select --install  (Mac) or install Git for Windows."; exit 1; }
command -v gh  >/dev/null || { echo "GitHub CLI is missing: brew install gh  (or https://cli.github.com), then  gh auth login"; exit 1; }
gh auth status >/dev/null 2>&1 || { echo "Sign in first:  gh auth login"; exit 1; }
NAME="srma-workflow"; [ $# -ge 1 ] && NAME="$1/srma-workflow"
if [ ! -d .git ]; then git init -q -b main; fi
git add -A
# keep the installers runnable after download
git update-index --chmod=+x install-mac.command scripts/setup.sh scripts/uninstall.sh tools/publish-to-github.sh
git -c user.name="${GIT_AUTHOR_NAME:-$(git config user.name || echo srma-workflow)}" -c user.email="${GIT_AUTHOR_EMAIL:-$(git config user.email || echo noreply@example.invalid)}" \
  commit -q -m "srma-workflow $(head -n1 VERSION)" || echo "(nothing new to commit)"
if git remote get-url origin >/dev/null 2>&1; then git push -u origin main; else gh repo create "$NAME" --private --source . --remote origin --push --description "Lab SR/MA workflow: Cell Verify, extraction skills, one-click setup"; fi
echo "Done: $(gh repo view --json url -q .url)"
echo "To invite colleagues: open the repository on github.com > Settings > Collaborators > Add people."
