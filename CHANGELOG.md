# Changelog

## 1.0.0 (25 Dec 2026)
First public release; replaces the earlier shared-folder setup pack.
- Setup asks where to install (Desktop by default; Documents; a Finder/Explorer folder chooser; or a typed path) and remembers it for updates.
- Typed, pasted and dragged paths are cleaned (quotes, `\ ` escapes, `~`), and files have no spaces in their names, to avoid Terminal/zsh path errors.
- Python runtime moved out of the install folder into `~/.local/share/srma-workflow` / `%LOCALAPPDATA%\srma-workflow`, so it never syncs to iCloud, Google Drive or OneDrive.
- Skills are installed into `~/.claude/skills`, `~/.agents/skills` and `~/.codex/skills`, and shipped in `.claude/skills` and `.agents/skills` inside the repository; `.skill` files for the Claude app are written to the install folder.
- One setup skill for Mac and Windows; it can run the installer itself from Claude Code or Codex.
- Added a browser launcher for Cell Verify, an uninstaller, an install record, GitHub checks and an issue form.
- One shared copy of every file instead of separate macOS and Windows folders.
