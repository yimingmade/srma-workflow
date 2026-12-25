"""Install the srma-workflow skills where Claude Code and Codex look for them, and package them for the Claude app.

Usage:
  python install_skills.py <skills folder> --home <home> --backup <folder>
      Copies every <skills folder>/<name>/ that holds a SKILL.md into
        <home>/.claude/skills/<name>   Claude Code (and Claude desktop scheduled tasks)
        <home>/.agents/skills/<name>   Codex (current location)
        <home>/.codex/skills/<name>    Codex (older versions)
      An existing copy that differs is moved to <backup>/<name>-<date-time>/ first, never deleted.
      Prints "TARGETS a;b;c" with the folders it wrote to.
  python install_skills.py <skills folder> --package-only <out folder>
      Writes <out folder>/<name>.skill (a zip holding <name>/SKILL.md and its files) for uploading
      to the Claude app (claude.ai, Claude desktop chats and Cowork), which does not read local folders.
"""
import argparse, datetime, filecmp, shutil, sys, zipfile
from pathlib import Path

TARGET_DIRS = [(".claude", "skills"), (".agents", "skills"), (".codex", "skills")]
SKIP = {".DS_Store", "__pycache__"}


def skills_in(folder: Path):
    return sorted(p for p in folder.iterdir() if p.is_dir() and (p / "SKILL.md").is_file())


def same_tree(a: Path, b: Path) -> bool:
    cmp = filecmp.dircmp(a, b, ignore=list(SKIP))
    if cmp.left_only or cmp.right_only or cmp.diff_files or cmp.funny_files:
        return False
    return all(same_tree(a / d, b / d) for d in cmp.common_dirs)


def install(src: Path, home: Path, backup: Path) -> int:
    stamp = datetime.datetime.now().strftime("%Y%m%d-%H%M%S")
    written = []
    for parts in TARGET_DIRS:
        root = home.joinpath(*parts)
        root.mkdir(parents=True, exist_ok=True)
        for skill in skills_in(src):
            dst = root / skill.name
            if dst.is_symlink():
                print(f"SKIP {dst}: it is a link you made; left as is")
                continue
            if dst.exists():
                if same_tree(skill, dst):
                    continue
                backup.mkdir(parents=True, exist_ok=True)
                moved = backup / f"{skill.name}-{parts[0].strip('.')}-{stamp}"
                shutil.move(str(dst), str(moved))
                print(f"NOTE older {dst} moved to {moved}")
            shutil.copytree(skill, dst, ignore=shutil.ignore_patterns(*SKIP))
        written.append(str(root))
        print(f"PASS skills in {root}: " + ", ".join(s.name for s in skills_in(src)))
    print("TARGETS " + ";".join(written))
    return 0


def package(src: Path, out: Path) -> int:
    out.mkdir(parents=True, exist_ok=True)
    for skill in skills_in(src):
        zpath = out / f"{skill.name}.skill"
        with zipfile.ZipFile(zpath, "w", zipfile.ZIP_DEFLATED) as z:
            for f in sorted(skill.rglob("*")):
                if f.is_file() and not (SKIP & set(f.parts)):
                    z.write(f, f"{skill.name}/{f.relative_to(skill).as_posix()}")
        print(f"PASS packaged {zpath.name}")
    return 0


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("skills")
    ap.add_argument("--home")
    ap.add_argument("--backup")
    ap.add_argument("--package-only")
    a = ap.parse_args()
    src = Path(a.skills)
    if a.package_only:
        sys.exit(package(src, Path(a.package_only)))
    if not (a.home and a.backup):
        ap.error("--home and --backup are needed to install")
    sys.exit(install(src, Path(a.home), Path(a.backup)))
