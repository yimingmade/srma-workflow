# Maintaining srma-workflow

## Where to edit
| To change | Edit |
|---|---|
| a skill | `skills/<name>/` only, then run `python3 tools/sync_skills.py` to refresh `.claude/skills` and `.agents/skills` |
| Cell Verify | `app/cell-verify-team-copy/index.html`, `app.js` (keep the `__SRMA_DEMO_ROOT__` line: setup writes each computer's demo path there; leave `pdf.js`, `pdf.worker.js` alone) |
| setup | `scripts/setup.sh` (Mac) and `scripts/setup.ps1` (Windows): keep them doing the same steps in the same order |
| the demo | `tools/make_demo.py`, then `python3 tools/make_demo.py demo-project` |

## Before you push
1. `python3 tools/sync_skills.py` (the GitHub check fails if the copies differ).
2. Change `VERSION` (first line) and add a line to `CHANGELOG.md`.
3. Push. GitHub runs the checks in `.github/workflows/ci.yml`: shellcheck, PowerShell parsing, the skill copies, and a full Linux test install of the demo.
4. Tell the team to download again and re-run the installer.

## Files with special settings
`.gitattributes` keeps `.sh`/`.command` files with Unix line endings and `.ps1`/`.cmd` with Windows ones; the `.command` and `.sh` files are committed as executable. If you add one, run `git update-index --chmod=+x <file>`.
