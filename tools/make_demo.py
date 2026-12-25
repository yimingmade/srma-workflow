"""Build the made-up demo project for Cell Verify Team Copy (srma-tooling-1512).

Everything in it is invented: three fictional papers, six table rows, no real data.
One value is deliberately wrong (Demo B 2022, mean age) so a new user has something to correct.

Usage: python make_demo.py <output folder>
Writes <output>/fulltext-demo/, <output>/fulltext-demo-annotated/ and
<output>/master-data-extract-annotate/ in the formats written by srma-extract-annotate.
"""
import csv, json, sys, datetime
from pathlib import Path
import pymupdf

GROUPS = [  # group_id, name, colour
    ("G0", "Keys and analysis (not annotated)", "#BFBFBF"),
    ("G1", "Study and design", "#6FA8DC"),
    ("G2", "Baseline population", "#93C47D"),
    ("G3", "Cohort and methods", "#B4A7D6"),
    ("G5", "Results", "#F6B26B"),
]
COLOUR = {g: c for g, _, c in GROUPS}
GNAME = {g: n for g, n, _ in GROUPS}
# column, group, level, annotate
COLUMNS = [
    ("master_row_id", "G0", "analysis", False),
    ("biomarker_label", "G0", "analysis", False),
    ("Study", "G1", "study", True),
    ("PMID", "G1", "study", False),
    ("Country", "G1", "study", True),
    ("Total eyes (n)", "G2", "study", True),
    ("Mean age (years)", "G2", "study", True),
    ("Follow-up (months)", "G3", "study", True),
    ("HR (95% CI)", "G5", "estimate", True),
]
PAPERS = [
    dict(pmid="900001", file="Demo_A_2021_PMID900001.pdf", study="Demo A et al., 2021", country="Atlantis",
         eyes="412", age="71.8", fu="36", title="A made-up cohort of retinal biomarkers and late AMD",
         hr={"Biomarker X": "1.84 (1.21-2.80)", "Biomarker Y": "2.37 (1.50-3.74)"}),
    dict(pmid="900002", file="Demo_B_2022_PMID900002.pdf", study="Demo B et al., 2022", country="Lemuria",
         eyes="268", age="74.2", fu="24", title="An invented study of imaging features in intermediate AMD",
         hr={"Biomarker X": "1.42 (0.98-2.06)", "Biomarker Y": "3.10 (1.88-5.11)"}),
    dict(pmid="900003", file="Demo_C_2023_PMID900003.pdf", study="Demo C et al., 2023", country="Avalon",
         eyes="590", age="69.5", fu="60", title="Fictional five-year outcomes for two OCT biomarkers",
         hr={"Biomarker X": "2.05 (1.55-2.71)", "Biomarker Y": "1.66 (1.12-2.46)"}),
]
WRONG = ("900002", "Mean age (years)", "72.4")  # value pre-filled in the table; the PDF says 74.2


def write_pdf(p, path):
    doc = pymupdf.open()
    page = doc.new_page(width=595.28, height=841.89)
    y = 72
    def line(t, size=10, bold=False):
        nonlocal y
        page.insert_text((60, y), t, fontsize=size, fontname="hebo" if bold else "helv")
        y += size * 1.6
    line("DEMO PAPER - MADE-UP DATA FOR TRAINING ONLY", 8, True)
    y += 8
    line(p["title"], 14, True)
    line(p["study"].replace(" et al.,", " et al.") + "  |  Journal of Imaginary Ophthalmology", 9)
    y += 10
    line("Methods", 11, True)
    line(f"We followed {p['eyes']} eyes of participants recruited in {p['country']}.", 10)
    line(f"Mean follow-up was {p['fu']} months. Mean age at baseline was {p['age']} years.", 10)
    line("OCT scans were graded for Biomarker X and Biomarker Y by two masked graders.", 10)
    y += 10
    line("Table 2. Hazard ratios for progression to late AMD", 10, True)
    for b, hr in p["hr"].items():
        line(f"{b}      HR {hr}", 10)
    y += 10
    line("All names, numbers and places in this document are invented.", 8)
    doc.save(path)


def main(out):
    out = Path(out)
    orig, ann, master = out / "fulltext-demo", out / "fulltext-demo-annotated", out / "master-data-extract-annotate"
    for d in (orig, ann, master / "db_exports", master / "cell-verify"):
        d.mkdir(parents=True, exist_ok=True)
    now = datetime.datetime(2026, 12, 15, 0, 0, 0).isoformat()
    rows, fvs, anns, links = [], [], [], []
    rid = 0
    for p in PAPERS:
        write_pdf(p, orig / p["file"])
        my_rows = []
        for b in p["hr"]:
            rid += 1
            r = {"master_row_id": f"D{rid:03d}", "biomarker_label": b, "Study": p["study"], "PMID": p["pmid"],
                 "Country": p["country"], "Total eyes (n)": p["eyes"], "Mean age (years)": p["age"],
                 "Follow-up (months)": p["fu"], "HR (95% CI)": p["hr"][b]}
            if (p["pmid"], "Mean age (years)") == WRONG[:2]:
                r["Mean age (years)"] = WRONG[2]
            rows.append(r); my_rows.append(r)
        doc = pymupdf.open(orig / p["file"]); page = doc[0]; n = 0
        def annotate(col, needle, row_ids, value):
            nonlocal n
            hits = page.search_for(needle)
            assert hits, (p["file"], needle)
            rect = hits[0]; n += 1
            aid = f"A{p['pmid']}-{n:04d}"; g = dict((c, gg) for c, gg, *_ in COLUMNS)[col]
            h = page.add_highlight_annot(rect)
            h.set_colors(stroke=tuple(int(COLOUR[g][i:i + 2], 16) / 255 for i in (1, 3, 5)))
            h.set_opacity(0.40); h.set_name(aid)
            h.set_info(title=f"{GNAME[g]} | {col}", subject=aid, content=f"{col}: {value} | rows: {', '.join(row_ids)} | id: {aid}")
            h.update()
            anns.append({"annotation_id": aid, "pmid": p["pmid"], "pdf_rel": p["file"], "page_index": 0, "page_number": 1,
                         "page_width": page.rect.width, "page_height": page.rect.height,
                         "rects_json": json.dumps([[round(rect.x0, 2), round(rect.y0, 2), round(rect.x1, 2), round(rect.y1, 2)]]),
                         "rows_json": json.dumps(row_ids), "column": col, "group_id": g, "colour_hex": COLOUR[g], "opacity": 0.4,
                         "value": value, "quote": needle, "method": "text_search", "agent": "demo", "created": now,
                         "status": "active", "pdf_xref": h.xref, "note": ""})
            for r in row_ids:
                links.append({"value_id": f"{r}|{col}", "annotation_id": aid})
        ids = [r["master_row_id"] for r in my_rows]
        annotate("Study", p["study"].replace(" et al.,", " et al."), ids, p["study"])
        annotate("Country", p["country"], ids, p["country"])
        annotate("Total eyes (n)", f"{p['eyes']} eyes", ids, p["eyes"])
        annotate("Mean age (years)", f"{p['age']} years", ids, p["age"])
        annotate("Follow-up (months)", f"{p['fu']} months", ids, p["fu"])
        for r in my_rows:
            annotate("HR (95% CI)", r["HR (95% CI)"], [r["master_row_id"]], r["HR (95% CI)"])
        doc.save(ann / p["file"])
        for r in my_rows:
            for col, g, level, a in COLUMNS:
                if g == "G0":
                    continue
                st = "external_source" if col == "PMID" else "confirmed"
                note = "Demo ID, not a real PMID." if col == "PMID" else ""
                if (p["pmid"], col) == WRONG[:2]:
                    st, note = "extracted", "Training example: compare this cell with the highlighted PDF."
                fvs.append({"value_id": f"{r['master_row_id']}|{col}", "master_row_id": r["master_row_id"], "column_name": col,
                            "value": r[col], "status": st, "previous_value": "", "page_number": "" if col == "PMID" else 1.0,
                            "quote": "", "note": note, "source": f"values/{p['pmid']}.json"})

    def wcsv(path, recs, fields):
        with open(path, "w", newline="", encoding="utf-8") as f:
            w = csv.DictWriter(f, fieldnames=fields); w.writeheader(); w.writerows(recs)
    cols = [{"column_name": c, "group_id": g, "group_name": GNAME[g], "colour_hex": COLOUR[g], "origin": "demo",
             "annotate": str(a), "level": lvl, "position": i + 1} for i, (c, g, lvl, a) in enumerate(COLUMNS)]
    db = master / "db_exports"
    wcsv(db / "columns.csv", cols, list(cols[0]))
    wcsv(db / "groups.csv", [{"group_id": g, "group_name": n, "colour_hex": c, "opacity": 0.4} for g, n, c in GROUPS],
         ["group_id", "group_name", "colour_hex", "opacity"])
    wcsv(db / "master_rows.csv", rows, [c for c, *_ in COLUMNS])
    wcsv(db / "field_values.csv", fvs, list(fvs[0]))
    wcsv(db / "annotations.csv", anns, list(anns[0]))
    wcsv(db / "value_annotations.csv", links, ["value_id", "annotation_id"])
    wcsv(master / "data_dictionary.csv",
         [{"column": c["column_name"], **{k: c[k] for k in ("group_id", "group_name", "colour_hex", "origin", "annotate", "level")}} for c in cols],
         ["column", "group_id", "group_name", "colour_hex", "origin", "annotate", "level"])
    wcsv(master / "canonical_pdfs.csv", [{"pmid": p["pmid"], "rel": p["file"]} for p in PAPERS], ["pmid", "rel"])
    views = {"format": "cell-verify views 1", "source": "demo description", "generated_by": "generate-unique-views",
             "master": "master-data-extract-annotate/db_exports/master_rows.csv",
             "views": [{"id": "demo-table-1", "name": "T1 Studies", "title": "Table 1: Characteristics of included studies (demo)",
                        "source": "demo description", "row_mode": "paper",
                        "columns": [{"column": "Study", "display": "Study", "role": "requested"},
                                    {"column": "Country", "display": "Country", "role": "requested"},
                                    {"column": "Total eyes (n)", "display": "Eyes, n", "role": "requested"},
                                    {"column": "Mean age (years)", "display": "Age, years (mean)", "role": "requested"},
                                    {"column": "Follow-up (months)", "display": "Follow-up, months", "role": "requested"}],
                        "filters": {}, "types": [], "sort": None, "notes": "Demo view: one row per paper.",
                        "updated_at": now + "Z", "updated_by": "generate-unique-views"}]}
    (master / "cell-verify" / "views.json").write_text(json.dumps(views, indent=1), encoding="utf-8")
    (out / "README.txt").write_text(
        "Demo project for Cell Verify Team Copy. All papers, names and numbers are invented.\n"
        "Open this folder in Cell Verify. One cell is wrong on purpose: find it by checking each value against its highlight.\n",
        encoding="utf-8")
    print(f"demo written: {len(PAPERS)} papers, {len(rows)} rows, {len(anns)} highlights -> {out}")


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "demo")
