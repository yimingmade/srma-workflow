# Troubleshooting setup

Every run writes `setup-log.txt` in your SRMA-Workflow folder (or shows the lines in the window). Find the `FAIL` line.

## Mac
| You see | Fix |
|---|---|
| "can't be opened because it is from an unidentified developer" / "Apple could not verify" | Right-click `install-mac.command` > **Open** > **Open**. On macOS 15 or later: try once, then **System Settings > Privacy & Security > Open Anyway**. |
| `zsh: permission denied: …install-mac.command` | The download lost the "runnable" mark. In Terminal type `bash ` (with a space), drag `install-mac.command` into the window, press Return. |
| `zsh: no such file or directory: /Users/…` or a path cut at a space | Don't type the path by hand: type `bash ` and **drag** the file into Terminal. Setup itself handles spaces, quotes and `~` in the folder you give it. |
| `command not found: …` after pasting a line from the README | Paste only the part inside the grey box, without a leading `$` or `%`. |
| The file opens in TextEdit/Xcode | Right-click > Open With > **Terminal**, or use the `bash ` + drag method above. |
| "can't write to …/Desktop" | Click **Allow** when macOS asks; else **System Settings > Privacy & Security > Files and Folders > Terminal** and turn on Desktop (or Documents). Or choose another folder. |
| `xcrun: error: invalid active developer path` | Not needed by srma-workflow; you ran a different command. Re-run `install-mac.command`. |

## Windows
| You see | Fix |
|---|---|
| "Windows protected your PC" | **More info > Run anyway**. |
| Setup can't find files, or "download incomplete" | You ran it from inside the ZIP preview. Right-click the ZIP > **Extract All**, then run it from the extracted folder. |
| "running scripts is disabled" / AppLocker | Your organisation blocks PowerShell scripts. IT has to allow them, or use another computer. |
| "can't write to … Desktop" | Windows Security > Virus & threat protection > Ransomware protection > Controlled folder access: allow PowerShell, or choose Documents or `C:\SRMA-Workflow`. |
| "path is too long" | Choose a shorter folder, such as `C:\SRMA-Workflow`. |

## Both
| You see | Fix |
|---|---|
| "could not download uv" / Python download failed | Check the internet. Hospital and university networks often block astral.sh or github.com; try another network, or ask IT to allow both. |
| A skill doesn't show up in Codex | Restart Codex. Skills are in `~/.agents/skills` and `~/.codex/skills`. |
| A skill doesn't show up in the Claude app | The Claude app doesn't read local folders: add the files from `SRMA-Workflow/skills-for-claude-app/` as skills. Claude Code reads `~/.claude/skills` automatically. |
| Cell Verify says the demo folder doesn't exist | You moved the SRMA-Workflow folder. Run the installer again and choose the new place. |

Still stuck? Open an issue with the **Setup problem** form and attach `setup-log.txt`.
