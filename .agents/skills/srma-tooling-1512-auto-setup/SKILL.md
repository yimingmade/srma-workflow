---
name: srma-tooling-1512-auto-setup
description: SRMA tooling 1512 Auto Setup. One-stop setup of the lab's SR/MA workflow (srma-workflow repository) on a Mac or Windows PC. It asks where to set up (Desktop by default), installs Python, PyMuPDF and pandas, puts the srma-extract-annotate and generate-unique-views skills where Claude Code and Codex find them, installs Cell Verify Team Copy as an app, and opens a demo. Use when someone asks to set up, install, update or repair srma-workflow, SRMA tooling, Cell Verify or the SR/MA workflow.
---

# SRMA tooling 1512 Auto Setup

You set up the lab's SR/MA tooling on this person's computer from the `srma-workflow` repository. Work through the steps in order and keep a task list. Speak plainly: the person may be new to all of this.

Supported systems: macOS 13 or later (Apple silicon or Intel), and Windows 10 22H2 or Windows 11 (x64 or ARM64).

**What setup creates:**
- The install folder that the person chooses (default `Desktop/SRMA-Workflow`). It holds `cell-verify-team-copy/`, `skills/`, `skills-for-claude-app/` (`.skill` files), `projects/demo/`, `scripts/`, `docs/`, `setup-log.txt`, the browser launcher and the uninstaller.
- A private runtime with uv, Python 3.12, PyMuPDF and pandas: `~/.local/share/srma-workflow` on a Mac, `%LOCALAPPDATA%\srma-workflow` on Windows. It sits outside iCloud and OneDrive on purpose.
- The skills, copied into `~/.claude/skills/`, `~/.agents/skills/` and `~/.codex/skills/` (under `%USERPROFILE%` on Windows).
- An install record in `~/.config/srma-workflow/install.json`, with `install_dir`, `python`, `runtime_dir`, `version`, `demo_project` and `skill_folders`. Read it to find an existing install.

## Ground rules
- The installer itself runs only on the person's own computer.
  - Claude Code and Codex on that computer can run it.
  - In the Claude app, `device_bash` is a separate Linux VM and must not run it. The person double-clicks it instead.
- Ask before any download: uv and Python, about 60 MB, from astral.sh or GitHub.
- Never click an approval, a security prompt or "Install" for the person. Tell them exactly what to click.
- If a step fails, stop. Say which step failed and why, in one or two sentences, with the fix from `docs/TROUBLESHOOTING.md`.
- Re-running is safe. It updates the app, skills and scripts, keeps `projects/`, and offers the previous install folder as the default.

## Step 1: Where are we, and where is the repository?
1. Work out where you are running:
   - **Local shell:** Claude Code or Codex on the person's Mac or PC (`uname` gives Darwin, or this is Windows).
   - **Claude app:** device tools such as `mcp__remote-devices__*`.
2. Find the downloaded `srma-workflow` folder. It contains `install-mac.command`, `install-windows.cmd` and `VERSION`.
   - It is often the current folder, or `~/Downloads/srma-workflow-main` after a "Download ZIP".
   - In the Claude app, ask for read-only access to it with `device_request_folder_access`.
3. If `~/.config/srma-workflow/install.json` exists, read it. This is an update, and the default folder is its `install_dir`.

## Step 2: Ask where to set up
Ask one question, with Desktop first:
- **Desktop (recommended):** `~/Desktop/SRMA-Workflow`. On Windows, use the real Desktop, which may be `OneDrive\Desktop`.
- **Documents:** `~/Documents/SRMA-Workflow`.
- **Another folder:** ask for the path. The installer creates an `SRMA-Workflow` folder only when the person picks a parent folder in the installer's own chooser (option 3).

Keep the answer as a full path.
- **Paths it refuses:** a path with quotes, and anything inside the downloaded repository folder.
- **Windows:** keep the path under about 150 characters.

## Step 3: Ask before downloading
As its own paragraph, ask: "Setup will download uv 0.13.15 (Astral, from astral.sh or GitHub) and Python 3.12, about 60 MB, into a private folder for srma-workflow, and copy three skills into your Claude Code and Codex skill folders. May I go ahead?" Continue only on a clear yes.

## Step 4: Run the installer
- **Local shell, Mac:** `bash "<repo>/scripts/setup.sh" --yes --dest "<chosen folder>"`
- **Local shell, Windows:** `powershell.exe -NoProfile -ExecutionPolicy Bypass -File "<repo>\scripts\setup.ps1" -Yes -Dest "<chosen folder>"`
- **Claude app (or if the shell can't download):** ask the person to double-click `install-mac.command` or `install-windows.cmd` in the repository folder.
  - At "Where should srma-workflow be set up?" they pick the option matching Step 2 (Return or Enter means Desktop).
  - At the download question they type `y`. At the skills question they press Return.
  - If macOS says the file can't be opened: right-click it > Open > Open. If that doesn't work, open Terminal, type `bash `, drag `install-mac.command` into the window and press Return.
  - If Windows SmartScreen appears: More info > Run anyway.
- Afterwards, read `<install folder>/setup-log.txt`. In the Claude app, ask for read access to the install folder first. The latest run must end with `ALL PASSED` and `DONE`. If it doesn't, report its FAIL lines with the fix from `docs/TROUBLESHOOTING.md`.

## Step 5: Cell Verify Team Copy as an app (Claude app only)
1. Stage `index.html`, `app.js`, `pdf.js` and `pdf.worker.js` from `<install folder>/cell-verify-team-copy/`. `app.js` now holds this computer's demo path. Don't use `app.template.js`.
2. Call `list_artifacts` with the query "Cell Verify Team Copy":
   - If the person already has one, republish to it (`mode: "replace"`).
   - Otherwise, `publish_files` with the title "Cell Verify Team Copy" and the icon "table".
3. Call `read_declaration`, then `declare_capabilities` with `{"desktop": {}, "downloads": {}}`.
4. Tell the person to open the card, click **Install as app**, open it like any app, allow file access when asked, and pick **Demo project (made-up data)** under Known project folders.
5. **In Claude Code or Codex:** there is no app install there. Point them to `open-cell-verify-in-browser.command` (Mac) or `.cmd` (Windows) in the install folder, or to the Claude desktop app.

## Step 6: Skills
- **Claude Code and Codex:** the installer already put the skills in `~/.claude/skills`, `~/.agents/skills` and `~/.codex/skills`. They appear in new sessions, or after a restart of Codex.
- **Claude app** (claude.ai, Claude desktop chats, Cowork): it reads only skills added to the account. Send the files in `<install folder>/skills-for-claude-app/` with SendUserFile. Say they can add them as skills from the file card or in Claude's settings, if their organisation allows it. Don't claim they are saved.
- **Python for `annotate_tools.py`:** the `python` value in `install.json`.

## Step 7: Five-minute practice
1. Open the demo in Cell Verify Team Copy. Click any cell, and the PDF jumps to its highlight.
2. One value is wrong on purpose. Check **Mean age** for Demo B 2022 against its highlight, then type the correct value (**74.2**) over it.
3. Click **Save**. Click the blue **T1 Studies** button to see a publication-ready view.

## Step 8: Finish
Say in a few lines:
- what was installed and where
- that the health check passed
- what to do next

To remove srma-workflow, run `uninstall.command` (Mac) or `uninstall.cmd` (Windows) in the install folder. It removes the runtime, the skills and the record, and keeps the install folder with its projects. Cell Verify is uninstalled in the Claude app.
