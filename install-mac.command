#!/bin/bash
# Double-click to set up srma-workflow on a Mac. It asks where to set up (Desktop by default).
# If macOS says it can't be opened: right-click this file > Open > Open.
# Or in Terminal: type  bash  and a space, drag this file into the window, press Return.
cd "$(dirname "$0")" || exit 1
/bin/bash "./scripts/setup.sh" "$@"
status=$?
echo
if [ $status -eq 0 ]; then echo "Setup finished. You can close this window."; else echo "Setup stopped (code $status). The lines above say why; see docs/TROUBLESHOOTING.md."; fi
read -r -p "Press Return to close." _
exit $status
