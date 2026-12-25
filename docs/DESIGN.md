# Design notes

## Purpose
A one-stop setup for a systematic review / meta-analysis workflow: extraction with highlighted evidence (`srma-extract-annotate`), cell-by-cell checking against the PDFs (Cell Verify Team Copy) and publication-ready table views (`generate-unique-views`). Someone new should go from download to checking cells in about five minutes, with Claude or Codex able to guide or do the whole setup.

## Choices
| Decision | Chosen | Why |
|---|---|---|
| How Cell Verify reaches users | Published from these files to each user's own Claude account, then "Install as app"; a local browser launcher as fallback | Full folder access in the Claude desktop app, no unsigned-app warnings, works for any Claude account |
| Python and packages | uv installs Python 3.12, PyMuPDF and pandas into a private runtime folder | No admin rights, the same on macOS and Windows, nothing global changed |
| Runtime location | `~/.local/share/srma-workflow` (macOS), `%LOCALAPPDATA%\srma-workflow` (Windows) | Never inside iCloud, Google Drive or OneDrive; no spaces in the macOS path |
| Install location | Asked at setup, Desktop by default, remembered for updates | People keep projects in different places; re-runs keep `projects/` |
| Skills | Copied into `~/.claude/skills`, `~/.agents/skills`, `~/.codex/skills`; shipped in `.claude/skills` and `.agents/skills`; `.skill` files for the Claude app | Claude Code and Codex read these folders; the Claude app reads only skills added to the account |
| One copy of each file | Shared tree, two installers doing the same steps | No drift between macOS and Windows |
| Safety | Asks before downloading; never needs admin; every failure prints a FAIL line and the log; uninstall keeps user projects | Predictable for non-technical users |

## Supported systems
macOS 13 or later (Apple silicon, Intel); Windows 10 22H2 or Windows 11 (x64, ARM64), Windows PowerShell 5.1 or PowerShell 7. GitHub checks test a full install on Linux (as a stand-in for macOS) and on Windows at every push.

## Known limits
- The app install needs one click by the user in Claude; it can't be automated.
- Unsigned installers trigger a one-time Gatekeeper or SmartScreen prompt.
- The extraction toolkit reads its project folder from `SRMA_PROJECT`.
