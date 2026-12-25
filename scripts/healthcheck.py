"""Health check for an SRMA tooling 1512 install. Prints one PASS/FAIL line per check.

Usage: <install>/.venv python healthcheck.py <install folder>
Exit code 0 only if every check passes.
"""
import csv, hashlib, platform, sys, warnings
from pathlib import Path

warnings.filterwarnings("ignore")  # PyMuPDF 2.x warns that the 'fitz' name is deprecated; the toolkit still uses it
results = []


def check(name, fn):
    try:
        detail = fn()
        results.append(True); print(f"PASS {name}" + (f": {detail}" if detail else ""))
    except Exception as e:  # report and carry on, so the user sees every problem at once
        results.append(False); print(f"FAIL {name}: {e}")


def main(root: Path) -> int:
    print(f"SRMA tooling 1512 health check | {platform.platform()} | Python {platform.python_version()}")
    check("python 3.10+", lambda: None if sys.version_info >= (3, 10) else (_ for _ in ()).throw(RuntimeError(sys.version)))

    def pymupdf_ok():
        import fitz  # the name annotate_tools.py imports
        return fitz.__doc__.split(":")[0]
    check("PyMuPDF (import fitz)", pymupdf_ok)

    def pandas_ok():
        import pandas
        return pandas.__version__
    check("pandas", pandas_ok)

    demo = root / "projects" / "demo"
    def demo_pdfs():
        import fitz
        pdfs = sorted((demo / "fulltext-demo-annotated").glob("*.pdf"))
        if len(pdfs) != 3: raise RuntimeError(f"expected 3 demo PDFs, found {len(pdfs)}")
        n = sum(len(list(fitz.open(p)[0].annots())) for p in pdfs)
        return f"3 PDFs, {n} highlights"
    check("demo PDFs open with highlights", demo_pdfs)

    def demo_tables():
        db = demo / "master-data-extract-annotate" / "db_exports"
        for f in ("master_rows.csv", "columns.csv", "field_values.csv", "annotations.csv", "value_annotations.csv"):
            with open(db / f, newline="", encoding="utf-8") as fh: rows = list(csv.reader(fh))
            if len(rows) < 2: raise RuntimeError(f"{f} is empty")
        return "5 tables read"
    check("demo tables", demo_tables)

    def app_ok():
        app = root / "cell-verify-team-copy"
        for f in ("index.html", "app.js", "pdf.js", "pdf.worker.js"):
            if not (app / f).is_file(): raise RuntimeError(f"missing {f}")
        if "__SRMA_DEMO_ROOT__" in (app / "app.js").read_text(encoding="utf-8"):
            raise RuntimeError("demo path not written (run configure_app.py)")
        return hashlib.sha256((app / "app.js").read_bytes()).hexdigest()[:12]
    check("Cell Verify Team Copy files", app_ok)

    def skills_ok():
        for s in ("srma-extract-annotate/SKILL.md", "srma-extract-annotate/scripts/annotate_tools.py", "generate-unique-views/SKILL.md"):
            if not (root / "skills" / s).is_file(): raise RuntimeError(f"missing skills/{s}")
    check("skill copies", skills_ok)

    ok = all(results)
    print(("ALL PASSED" if ok else f"{results.count(False)} CHECK(S) FAILED") + f" ({len(results)} checks)")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main(Path(sys.argv[1]) if len(sys.argv) > 1 else Path.cwd()))
