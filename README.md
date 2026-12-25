# srma-workflow

The lab's tools for systematic reviews and meta-analyses (SR/MA), with a one-click setup for Mac and Windows:

- **Cell Verify Team Copy**: check extracted data cell by cell against the highlighted full-text PDFs (step 6).
- **`srma-extract-annotate` skill**: extract data and highlight every value in the PDFs (step 5).
- **`generate-unique-views` skill**: publication-ready table views in Cell Verify (step 7).
- **`srma-tooling-1512-auto-setup` skill**: lets Claude or Codex do the whole setup with you.
- **A made-up 3-paper demo project**, to practise straight away.

## Set up in 5 minutes

1. **Download.** On this page click the green **Code** button, then **Download ZIP**, and open the ZIP. Or, if you use git, run `git clone` with this repository's address.
2. **Run the installer** in the `srma-workflow` folder:
   - **Mac** (macOS 13 or later): double-click **`install-mac.command`**.
     If macOS says it can't be opened, right-click it > **Open** > **Open**.
   - **Windows** (10 22H2 or 11): double-click **`install-windows.cmd`**. Choose **Extract All** first if Windows only previews the ZIP.
     If SmartScreen appears, click **More info** > **Run anyway**.
3. **Answer three questions:**
   - Where to set up: press Return for **Desktop**, or pick Documents or another folder.
   - Whether to download Python (about 60 MB): type `y`.
   - Whether to install the skills: press Return.
4. **Install the app.** In the **Claude desktop app**, say *"Run SRMA tooling 1512 Auto Setup"*. Claude installs Cell Verify Team Copy as an app and walks you through the demo. No Claude app? Double-click `open-cell-verify-in-browser` in your SRMA-Workflow folder.

Rather have Claude Code or Codex do everything? Open this folder in it and say *"Run SRMA tooling 1512 Auto Setup"*. The setup skill comes with the repository.

## What setup changes on your computer

| What | Where |
|---|---|
| Your SRMA-Workflow folder: the app, skills, demo, your projects, `setup-log.txt` | the folder you chose (default `Desktop/SRMA-Workflow`) |
| uv, Python 3.12, PyMuPDF, pandas (private, outside iCloud/OneDrive) | Mac `~/.local/share/srma-workflow`; Windows `%LOCALAPPDATA%\srma-workflow` |
| Skills for Claude Code | `~/.claude/skills/` |
| Skills for Codex | `~/.agents/skills/` and `~/.codex/skills/` |
| Install record (folder, Python path, version) | `~/.config/srma-workflow/install.json` |

It needs no administrator password and doesn't change your PATH, shell settings or system settings. The **Claude app** (claude.ai, desktop chats, Cowork) only uses skills added to your account. Add them once from `SRMA-Workflow/skills-for-claude-app/`, if your organisation allows it.

## Update, repair, remove

- **Update:** download the new version and run the installer again. It updates the app, skills and scripts, and keeps your `projects/` folder.
- **Problems:** see [docs/TROUBLESHOOTING.md](docs/TROUBLESHOOTING.md), or open an issue with the **Setup problem** form and attach `setup-log.txt`.
- **Remove:** run `uninstall.command` (Mac) or `uninstall.cmd` (Windows) in your SRMA-Workflow folder, then uninstall Cell Verify in the Claude app. Your SRMA-Workflow folder and projects are left for you to delete.

## Repository layout

```
install-mac.command     install-windows.cmd     one-click installers
scripts/                setup.sh, setup.ps1, health check, skill installer, browser launcher, uninstallers
app/cell-verify-team-copy/   the Cell Verify app (HTML/JS, PDF viewer included)
skills/                 the three skills (source of truth)
.claude/skills/ .agents/skills/   copies so Claude Code and Codex see the skills inside this folder
demo-project/           made-up 3-paper project (tools/make_demo.py rebuilds it)
docs/                   troubleshooting, design notes
```

Maintainers: see [CONTRIBUTING.md](CONTRIBUTING.md).

## Licence
MIT, see [LICENSE](LICENSE). The bundled PDF viewer (PDF.js, Mozilla) is Apache-2.0: see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md). The demo project's papers, names and numbers are invented.
