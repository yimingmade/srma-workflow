#!/bin/bash
# Removes srma-workflow from this Mac: the runtime (uv, Python, packages), the skills it installed,
# and the install record. Your install folder and its projects are NOT deleted: you choose that.
# Cell Verify Team Copy, if installed as an app from Claude, is removed in the Claude app.
set -euo pipefail
CONFIG="$HOME/.config/srma-workflow/install.json"
RUNTIME="$HOME/.local/share/srma-workflow"
DEST=""
if [ -f "$CONFIG" ]; then
  RUNTIME="$(sed -n 's/.*"runtime_dir": *"\([^"]*\)".*/\1/p' "$CONFIG" | head -n 1)"
  DEST="$(sed -n 's/.*"install_dir": *"\([^"]*\)".*/\1/p' "$CONFIG" | head -n 1)"
fi
SKILLS="srma-extract-annotate generate-unique-views srma-tooling-1512-auto-setup"
echo "This removes:"
echo "  - $RUNTIME (uv, Python and packages)"
for root in "$HOME/.claude/skills" "$HOME/.agents/skills" "$HOME/.codex/skills"; do
  for s in $SKILLS; do if [ -d "$root/$s" ]; then echo "  - $root/$s"; fi; done
done
echo "  - $HOME/.config/srma-workflow"
if [ -n "$DEST" ]; then echo "It keeps your install folder: $DEST (delete it yourself if you no longer need it)."; fi
read -r -p "Remove these? [y/N] " ans || ans=""
case "$ans" in y|Y|yes|YES) ;; *) echo "Nothing removed."; exit 0 ;; esac
for root in "$HOME/.claude/skills" "$HOME/.agents/skills" "$HOME/.codex/skills"; do
  for s in $SKILLS; do if [ -d "$root/$s" ]; then rm -rf "${root:?}/$s"; fi; done
done
case "$RUNTIME" in "$HOME/"*) rm -rf "$RUNTIME" ;; *) echo "Runtime folder $RUNTIME is outside your home folder; left as is." ;; esac
rm -rf "$HOME/.config/srma-workflow"
echo "Done. To remove Cell Verify Team Copy, uninstall it in the Claude app."
