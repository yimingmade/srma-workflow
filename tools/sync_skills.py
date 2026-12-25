"""Copy skills/ (the source of truth) into .claude/skills and .agents/skills, so Claude Code and Codex
find the skills when they are opened inside this repository.

Usage: python3 tools/sync_skills.py          refresh the copies
       python3 tools/sync_skills.py --check  exit 1 if a copy differs (used by the GitHub check)
"""
import filecmp, shutil, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "skills"
COPIES = [ROOT / ".claude" / "skills", ROOT / ".agents" / "skills"]


def differs(a: Path, b: Path) -> bool:
    if not b.exists():
        return True
    c = filecmp.dircmp(a, b, ignore=["__pycache__", ".DS_Store"])
    return bool(c.left_only or c.right_only or c.diff_files or c.funny_files) or any(differs(a / d, b / d) for d in c.common_dirs)


def main(check: bool) -> int:
    bad = []
    for dst_root in COPIES:
        names = {p.name for p in SRC.iterdir() if (p / "SKILL.md").is_file()}
        if dst_root.exists():
            bad += [str(dst_root / x.name) for x in dst_root.iterdir() if x.is_dir() and x.name not in names]
        for name in sorted(names):
            if differs(SRC / name, dst_root / name):
                bad.append(str(dst_root / name))
                if not check:
                    shutil.rmtree(dst_root / name, ignore_errors=True)
                    shutil.copytree(SRC / name, dst_root / name, ignore=shutil.ignore_patterns("__pycache__", ".DS_Store"))
        if not check and dst_root.exists():
            for x in dst_root.iterdir():
                if x.is_dir() and x.name not in names:
                    shutil.rmtree(x)
    if check and bad:
        print("Skill copies out of date (run python3 tools/sync_skills.py):\n  " + "\n  ".join(bad))
        return 1
    print("skill copies " + ("up to date" if check else "refreshed"))
    return 0


if __name__ == "__main__":
    sys.exit(main("--check" in sys.argv))
