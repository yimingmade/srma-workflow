"""Write this computer's demo-project path into Cell Verify Team Copy (srma-tooling-1512).

Usage: python configure_app.py <install folder> [<install folder as the app sees it>]
Reads  <install folder>/cell-verify-team-copy/app.js
Writes the same file with __SRMA_DEMO_ROOT__ replaced by <install folder>/projects/demo,
written with forward slashes (C:/Users/... on Windows), which the app's desktop file access accepts.
Safe to run again: it restores the placeholder from app.template.js each time.
"""
import sys
from pathlib import Path

PLACEHOLDER = "__SRMA_DEMO_ROOT__"


def main(install: Path, seen_as: str = "") -> int:
    app_dir = install / "cell-verify-team-copy"
    template = app_dir / "app.template.js"
    app = app_dir / "app.js"
    if not template.exists():  # first run: keep the shipped file as the template
        text = app.read_text(encoding="utf-8")
        if PLACEHOLDER not in text:
            print("FAIL configure_app: placeholder not found in app.js and no app.template.js")
            return 1
        template.write_text(text, encoding="utf-8")
    text = template.read_text(encoding="utf-8")
    demo = ((Path(seen_as) if seen_as else install.resolve()) / "projects" / "demo").as_posix()
    if "'" in demo or "\\" in demo:
        print(f"FAIL configure_app: unsupported character in path {demo!r}")
        return 1
    app.write_text(text.replace(PLACEHOLDER, demo), encoding="utf-8")
    print(f"PASS configure_app: demo preset -> {demo}")
    return 0


if __name__ == "__main__":
    sys.exit(main(Path(sys.argv[1]) if len(sys.argv) > 1 else Path.cwd(), sys.argv[2] if len(sys.argv) > 2 else ""))
