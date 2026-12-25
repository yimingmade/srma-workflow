#!/bin/bash
# srma-workflow setup for macOS 13 Ventura or later (Apple silicon or Intel).
#
# What it does, in order:
#   1. Asks where to set up (default: your Desktop) and checks that the folder can be used.
#   2. Copies Cell Verify Team Copy, the skills, the demo project and helper scripts there.
#      Re-running updates them and keeps your projects/ folder.
#   3. Installs uv, Python 3.12, PyMuPDF and pandas into ~/.local/share/srma-workflow
#      (outside iCloud/Google Drive, no admin password, no change to your shell or PATH).
#   4. Writes this computer's demo path into Cell Verify, installs the skills where Claude Code
#      and Codex find them, records the install in ~/.config/srma-workflow/install.json
#      and runs a health check.
#
# Usage: bash scripts/setup.sh [--dest <folder>] [--yes] [--no-skills] [--dry-run]
#   --dest <folder>   install here without asking (the folder itself, e.g. ~/Documents/SRMA-Workflow)
#   --yes             agree to the ~60 MB download and to installing skills, without asking
#   --no-skills       don't copy the skills into Claude Code / Codex folders
#   --dry-run         show what would happen, change nothing
# Environment: SRMA_DEST (same as --dest), SRMA_RUNTIME (runtime folder), SRMA_ALLOW_LINUX=1 (CI only)
set -Eeuo pipefail

UV_VERSION="0.13.15"
PY_VERSION="3.12"
APP_FOLDER_NAME="SRMA-Workflow"
REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
RUNTIME="${SRMA_RUNTIME:-$HOME/.local/share/srma-workflow}"
CONFIG_DIR="$HOME/.config/srma-workflow"
DEST="${SRMA_DEST:-}"
YES=0; DRY=0; SKILLS=1
while [ $# -gt 0 ]; do
  case "$1" in
    --yes) YES=1 ;;
    --dry-run) DRY=1 ;;
    --no-skills) SKILLS=0 ;;
    --dest) DEST="${2:?--dest needs a folder}"; shift ;;
    *) echo "Unknown option: $1 (see the top of this file for options)"; exit 2 ;;
  esac
  shift
done

LOG_TMP="$(mktemp "${TMPDIR:-/tmp}/srma-setup.XXXXXX")"
log()  { printf '%s  %s\n' "$(date '+%H:%M:%S')" "$*" | tee -a "$LOG_TMP"; }
say()  { printf '%s\n' "$*"; }
finish() {
  if [ "$DRY" = 0 ] && [ -n "${DEST:-}" ] && [ -d "$DEST" ]; then
    cat "$LOG_TMP" >> "$DEST/setup-log.txt"; say "Log: $DEST/setup-log.txt"
  fi
  rm -f "$LOG_TMP"; exit "${1:-0}"
}
fail() { log "FAIL $*"; log "Setup stopped. See docs/TROUBLESHOOTING.md in the srma-workflow folder."; finish 1; }
run()  { if [ "$DRY" = 1 ]; then log "dry-run: $*"; else "$@"; fi; }
# Any unexpected error still ends with a FAIL line and the log, never a silent stop.
trap 'fail "unexpected error on line $LINENO (see the lines above)"' ERR

# Turn what a person types, pastes or drags into Terminal into a plain path:
# trims spaces, removes surrounding quotes, undoes "\ " escapes from drag-and-drop, expands ~.
clean_path() {
  local p="$1"
  p="${p#"${p%%[![:space:]]*}"}"; p="${p%"${p##*[![:space:]]}"}"
  case "$p" in \"*\") p="${p#\"}"; p="${p%\"}" ;; \'*\') p="${p#\'}"; p="${p%\'}" ;; esac
  p="${p//\\ / }"
  # shellcheck disable=SC2088  # matching a literal ~ that the person typed
  case "$p" in "~") p="$HOME" ;; "~/"*) p="$HOME/${p#\~/}" ;; esac
  p="${p%/}"
  printf '%s' "$p"
}

log "srma-workflow setup (macOS) from: $REPO"

# 1. Preflight -----------------------------------------------------------------------------------
OS="$(uname -s)"
if [ "$OS" = "Darwin" ]; then
  OSV="$(sw_vers -productVersion)"; MAJOR="${OSV%%.*}"
  [ "$MAJOR" -ge 13 ] || fail "macOS $OSV is too old (needs 13 Ventura or later)"
  log "PASS macOS $OSV on $(uname -m)"
elif [ "${SRMA_ALLOW_LINUX:-0}" = 1 ]; then
  log "PASS Linux test mode"
else
  fail "this is the macOS setup; on Windows double-click install-windows.cmd"
fi
[ -n "${HOME:-}" ] && [ -d "$HOME" ] || fail "your home folder (HOME) is not set or does not exist"
for f in app/cell-verify-team-copy/app.js skills/srma-extract-annotate/SKILL.md demo-project/master-data-extract-annotate/db_exports/master_rows.csv scripts/requirements.txt; do
  [ -f "$REPO/$f" ] || fail "download incomplete: $f is missing. Download the repository again (Code > Download ZIP) and unzip it fully"
done
VERSION="$(head -n 1 "$REPO/VERSION" 2>/dev/null || echo unknown)"
log "PASS srma-workflow $VERSION"

# 2. Where to set up --------------------------------------------------------------------------------
PREV=""
if [ -f "$CONFIG_DIR/install.json" ]; then
  PREV="$(sed -n 's/.*"install_dir": *"\([^"]*\)".*/\1/p' "$CONFIG_DIR/install.json" | head -n 1)"
fi
DEFAULT_DEST="${PREV:-$HOME/Desktop/$APP_FOLDER_NAME}"
if [ -z "$DEST" ]; then
  if [ "$YES" = 1 ] || [ ! -t 0 ]; then
    DEST="$DEFAULT_DEST"
  else
    say ""
    say "Where should srma-workflow be set up?"
    if [ -n "$PREV" ]; then say "  1) Where it is now: $PREV   [press Return]"; else say "  1) Desktop: $HOME/Desktop/$APP_FOLDER_NAME   [press Return]"; fi
    say "  2) Documents: $HOME/Documents/$APP_FOLDER_NAME"
    say "  3) Choose a folder in Finder (srma-workflow goes inside it, in a folder called $APP_FOLDER_NAME)"
    say "  4) Type or drag in a folder"
    read -r -p "Choose 1-4: " choice || choice=""
    case "${choice:-1}" in
      1) DEST="$DEFAULT_DEST" ;;
      2) DEST="$HOME/Documents/$APP_FOLDER_NAME" ;;
      3) picked="$(osascript -e 'POSIX path of (choose folder with prompt "Choose the folder that will hold SRMA-Workflow")' 2>/dev/null || true)"
         [ -n "$picked" ] || fail "no folder chosen"
         DEST="$(clean_path "$picked")/$APP_FOLDER_NAME" ;;
      4) read -r -p "Folder to set up in (it will be created if needed): " typed || typed=""
         [ -n "$typed" ] || fail "no folder typed"
         DEST="$(clean_path "$typed")" ;;
      *) fail "please choose 1, 2, 3 or 4" ;;
    esac
  fi
fi
DEST="$(clean_path "$DEST")"
case "$DEST" in /*) ;; *) fail "the folder must be a full path starting with / (you gave: $DEST)" ;; esac
# shellcheck disable=SC1003  # a literal backslash pattern
case "$DEST" in *"'"*|*'\'*|*'"'*) fail "the folder path can't contain quotes or backslashes: $DEST" ;; esac
case "$DEST/" in "$REPO/"*) fail "choose a folder outside the downloaded srma-workflow folder, so you can delete the download later" ;; esac
case "$DEST" in "$HOME/Library/Mobile Documents/"*|"$HOME/Library/CloudStorage/"*)
  log "NOTE $DEST is in a cloud-synced folder. That works, but keep Cell Verify projects you edit on one computer at a time." ;; esac
PARENT="$(dirname "$DEST")"
if [ ! -d "$PARENT" ]; then run mkdir -p "$PARENT" || fail "could not create $PARENT"; fi
if [ "$DRY" = 0 ]; then
  touch "$PARENT/.srma-write-test" 2>/dev/null || fail "can't write to $PARENT. If macOS asked to allow access, click Allow, or turn it on in System Settings > Privacy & Security > Files and Folders (Terminal)"
  rm -f "$PARENT/.srma-write-test"
fi
EXISTING="$PARENT"; while [ ! -d "$EXISTING" ]; do EXISTING="$(dirname "$EXISTING")"; done
FREE_MB=$(df -Pm "$EXISTING" | awk 'NR==2{print $4}')
[ "${FREE_MB:-0}" -ge 1024 ] || fail "less than 1 GB free on the disk holding $PARENT"
log "PASS install folder: $DEST (${FREE_MB} MB free)"

# 3. Copy (an update keeps projects/) ---------------------------------------------------------------
if [ -d "$DEST" ]; then log "Updating $DEST (your projects folder is kept)"; else log "Creating $DEST"; fi
run mkdir -p "$DEST/projects"
for d in app/cell-verify-team-copy:cell-verify-team-copy skills:skills scripts:scripts tools:tools docs:docs; do
  src="$REPO/${d%%:*}"; dst="$DEST/${d##*:}"
  [ -d "$src" ] || continue
  run rm -rf "$dst"; run cp -R "$src" "$dst"
done
for f in README.md VERSION CHANGELOG.md; do if [ -f "$REPO/$f" ]; then run cp "$REPO/$f" "$DEST/"; fi; done
if [ -d "$DEST/projects/demo" ]; then log "Demo project already present, left as is"; else run cp -R "$REPO/demo-project" "$DEST/projects/demo"; fi
if [ "$OS" = "Darwin" ]; then run xattr -dr com.apple.quarantine "$DEST" 2>/dev/null || true; fi
log "PASS files copied"

# 4. uv, Python and packages, outside synced folders -------------------------------------------------
export UV_INSTALL_DIR="$RUNTIME/bin" UV_PYTHON_INSTALL_DIR="$RUNTIME/python" UV_CACHE_DIR="$RUNTIME/cache"
export UV_NO_MODIFY_PATH=1 UV_PYTHON_PREFERENCE=only-managed
UV="$UV_INSTALL_DIR/uv"; VENV="$RUNTIME/venv"; PY="$VENV/bin/python"
if [ -x "$UV" ]; then
  log "PASS uv already installed ($("$UV" --version))"
else
  if [ "$YES" != 1 ] && [ "$DRY" = 0 ]; then
    say ""
    say "Setup needs to download uv $UV_VERSION (from astral.sh or GitHub) and Python $PY_VERSION: about 60 MB."
    say "They go into $RUNTIME and nothing else on this Mac changes."
    read -r -p "Download now? [y/N] " ans || ans=""
    case "$ans" in y|Y|yes|YES) ;; *) fail "download declined" ;; esac
  fi
  log "Downloading uv $UV_VERSION"
  run mkdir -p "$UV_INSTALL_DIR"
  if [ "$DRY" = 0 ]; then
    curl --proto '=https' --tlsv1.2 -LsSf "https://astral.sh/uv/$UV_VERSION/install.sh" 2>>"$LOG_TMP" | sh >>"$LOG_TMP" 2>&1 \
      || curl --proto '=https' --tlsv1.2 -LsSf "https://github.com/astral-sh/uv/releases/download/$UV_VERSION/uv-installer.sh" 2>>"$LOG_TMP" | sh >>"$LOG_TMP" 2>&1 \
      || fail "could not download uv (no internet, or a firewall blocks astral.sh and github.com)"
    [ -x "$UV" ] || fail "uv installer ran but $UV is missing"
  fi
  log "PASS uv installed"
fi
log "Installing Python $PY_VERSION and packages (first run takes 1-3 minutes)"
GH_PY_MIRROR="https://github.com/astral-sh/python-build-standalone/releases/download"
run "$UV" python install "$PY_VERSION" >>"$LOG_TMP" 2>&1 \
  || { log "Python download failed; retrying from GitHub"; export UV_PYTHON_INSTALL_MIRROR="$GH_PY_MIRROR"; run "$UV" python install "$PY_VERSION" >>"$LOG_TMP" 2>&1; } \
  || fail "Python $PY_VERSION install failed (see log)"
if [ ! -x "$PY" ]; then run "$UV" venv --python "$PY_VERSION" "$VENV" >>"$LOG_TMP" 2>&1 || fail "could not create $VENV"; fi
run "$UV" pip install --python "$PY" -r "$REPO/scripts/requirements.txt" >>"$LOG_TMP" 2>&1 || fail "package install failed (see log)"
log "PASS Python environment: $PY"
if [ "$DRY" = 1 ]; then log "dry-run: stopping before configuration"; finish 0; fi

# 5. Configure Cell Verify, skills, launchers, record --------------------------------------------------
if ! "$PY" "$DEST/scripts/configure_app.py" "$DEST" | tee -a "$LOG_TMP"; then fail "configure Cell Verify"; fi

SKILL_TARGETS=""
if [ "$SKILLS" = 1 ]; then
  if [ "$YES" != 1 ] && [ -t 0 ]; then
    read -r -p "Install the skills for Claude Code and Codex (~/.claude/skills, ~/.agents/skills, ~/.codex/skills)? [Y/n] " ans || ans=""
    case "$ans" in n|N|no|NO) SKILLS=0 ;; esac
  fi
fi
if [ "$SKILLS" = 1 ]; then
  SKILL_TARGETS="$("$PY" "$DEST/scripts/install_skills.py" "$DEST/skills" --home "$HOME" --backup "$RUNTIME/skill-backups" | tee -a "$LOG_TMP" | sed -n 's/^TARGETS //p')"
else
  log "Skills not installed for Claude Code/Codex (you chose not to)"
fi
"$PY" "$DEST/scripts/install_skills.py" "$DEST/skills" --package-only "$DEST/skills-for-claude-app" | tee -a "$LOG_TMP" >/dev/null

# Browser launcher, for computers without the Claude desktop app
cat > "$DEST/open-cell-verify-in-browser.command" <<EOF
#!/bin/bash
# Opens Cell Verify Team Copy in your web browser from this computer only (http://127.0.0.1).
# Close this window to stop it. In the Claude desktop app, the installed Cell Verify app is better.
exec "$PY" "$DEST/scripts/serve_cell_verify.py" "$DEST/cell-verify-team-copy"
EOF
chmod +x "$DEST/open-cell-verify-in-browser.command"
cp "$REPO/scripts/uninstall.sh" "$DEST/uninstall.command"; chmod +x "$DEST/uninstall.command"

mkdir -p "$CONFIG_DIR"
"$PY" - "$CONFIG_DIR/install.json" "$DEST" "$PY" "$RUNTIME" "$VERSION" "$SKILL_TARGETS" <<'PYEOF'
import json, sys, datetime, platform
path, dest, py, runtime, version, targets = sys.argv[1:7]
json.dump({"install_dir": dest, "python": py, "runtime_dir": runtime, "version": version,
           "demo_project": dest + "/projects/demo", "skill_folders": [t for t in targets.split(";") if t],
           "os": platform.platform(), "installed_at": datetime.datetime.now().isoformat(timespec="seconds")},
          open(path, "w"), indent=2)
print("PASS recorded install in " + path)
PYEOF

if "$PY" "$DEST/scripts/healthcheck.py" "$DEST" | tee -a "$LOG_TMP"; then
  log "DONE. srma-workflow is set up in: $DEST"
  log "Next: in the Claude desktop app, say \"Run SRMA tooling 1512 Auto Setup\" to install Cell Verify as an app,"
  log "or double-click open-cell-verify-in-browser.command in that folder."
  finish 0
else
  fail "health check (see the FAIL lines above)"
fi
