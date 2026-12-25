---
name: generate-unique-views
description: Create named table views for cell-verify from a reference document, a reference study or a description. Each view is a set of master-data columns with publication-ready names, never new data.
---

# generate-unique-views

Turns the tables a user wants to publish into **views** of the one master data table that cell-verify shows. A view is a saved choice of columns, a display name for each, and optional preset filters. It holds no data. This is step 7 of the lab's SR/MA workflow, after `srma-extract-annotate` (step 5) and manual checking in cell-verify (step 6).

The output is one file, `cell-verify/views.json`, inside the master folder. cell-verify reads it and shows each view as a blue button in the top bar.

## Inputs

1. **What the tables should look like (required).** One of:
   - a reference document (a .docx or PDF holding table shells or finished tables),
   - a reference study (a published paper whose tables the user wants to mirror),
   - a description typed by the user.
   If none of these is given, ask for one before doing anything else. Do not invent tables.
2. **The project folder** that holds the extract-annotate outputs: `<analysis folder>/master-data-extract-annotate/` with `db_exports/columns.csv` and `db_exports/master_rows.csv`. Ask if it is not clear from the conversation.
3. Optional limits from the user, such as "tables only, ignore the figures" or "skip Table S1". Follow them exactly and record skipped tables with the reason.

## Rules a view must obey

1. **Columns.** Include the columns the user asked for, in the table's order. You may add columns that support reading or checking the table but are not in it (for example PMID, the pool a row belongs to, the adjustment set). Mark those `"role": "supporting"` and put them **after every other column, at the far right**.
2. **Rows.** Every row of the master data stays in every view. Never drop, copy, merge or reorder rows in the data. To narrow what the user first sees, add **preset filters** (see below); the user can change or remove them, and cell-verify remembers what they save.
3. **Same cells.** A view points at master columns by their exact names. It adds no cells. An edit made in a view is an edit to the master cell.
4. **No invented columns.** If the table needs a column the master data does not have (a pooled estimate, I², a split of one column into two), add a **placeholder**: `"column": null` with the publication-ready name and a one-line note saying what it is and where it could come from. cell-verify shows it as an empty hatched column with a "Prompt for Claude" button. Never map a table column to a master column that only looks similar; a wrong mapping is worse than a placeholder.
5. **Display names.** Give every column a publication-ready `display` name, taken from the reference table's own header where there is one. Display names belong to the view: the same master column can have different names in different views.

## Steps

1. **Read the master columns.** Load `db_exports/columns.csv` (`column_name`, `group_name`, `level`) and `db_exports/master_rows.csv`. For columns you may filter on, look at their distinct values. Note which column is the study label and which the paper ID (usually `Study` and `PMID`).
2. **Read the reference.** For a .docx, walk the body in order and pair each table with the caption paragraph just before it; read the header rows (two header rows usually mean grouped columns). For a PDF or a paper, read the table captions and headers. For a description, list the tables and columns the user named and confirm the list if anything is ambiguous. Ignore figures unless told otherwise.
3. **Map each table column** to a master column:
   - exact or obvious match → that column;
   - the table column is one part of a master column (for example "Lower CI" inside `Hazard Ratio (95% CI)`) → map the main column once and add placeholders for the parts, with a note naming the source column;
   - no match → placeholder;
   - unsure between two master columns → ask the user, or use a placeholder and say so.
4. **Choose the row setting.** If the table has one row per study (study characteristics, funding, risk of bias), set `"row_mode": "paper"`: cell-verify then shows the first row of each paper and hides its other rows, as a preset the user can switch off. Otherwise `"all"`.
5. **Choose preset filters** only when the table clearly covers a subset, for example hazard ratios only → the HR column is not empty. Every filtered column must be in the view; add it as a supporting column if the table does not show it. If you cannot tell the subset from the data, set no filter and say so in `notes`.
6. **Name the view.** `name` is an abbreviated short title of **two or three words at most** ("S8 Hazard ratios", "Risk of bias"). Keep the table number if the reference has one. `title` is the full caption. The user can rename it in cell-verify.
7. **Write `views.json`** (schema below) to `<master folder>/cell-verify/views.json`.
   - If the file exists, read it first. Keep every view you are not regenerating, including ones the user edited. For a view you regenerate, keep its `id`.
   - Set `updated_at` on each view you write to the current UTC time. cell-verify keeps whichever copy of a view is newer, so a stale time means your version is ignored.
8. **Validate** with the check below, then report (see "What to tell the user").

## views.json

```json
{
  "format": "cell-verify views 1",
  "source": "figures-tables-supplement.docx (tables only)",
  "generated_at": "2026-12-14T14:00:00Z",
  "generated_by": "generate-unique-views",
  "skipped_tables": [{"table": "Table S1", "reason": "Excluded at the user's request."}],
  "views": [
    {
      "id": "s8-hazard-ratios",
      "name": "S8 Hazard ratios",
      "title": "Table S8: Individual OCT prognostic biomarkers' hazard ratios.",
      "source": "figures-tables-supplement.docx, Table S8",
      "row_mode": "all",
      "columns": [
        {"column": "Study", "display": "Study", "role": "requested"},
        {"column": "Hazard Ratio (95% CI)", "display": "HR", "role": "requested"},
        {"column": null, "id": "x1", "display": "Lower CI", "role": "missing",
         "note": "Inside \"Hazard Ratio (95% CI)\"; create by splitting that column."},
        {"column": "pools_used", "display": "Pools", "role": "supporting"}
      ],
      "filters": {"Hazard Ratio (95% CI)": "*"},
      "types": [],
      "sort": null,
      "notes": "",
      "updated_at": "2026-12-14T14:00:00Z",
      "updated_by": "generate-unique-views"
    }
  ]
}
```

Field notes:

- `id`: lowercase letters, digits and hyphens; stable across regenerations.
- `columns[].column`: exact master column name, or `null` for a placeholder. A placeholder needs its own `id` (`x1`, `x2`, … unique within the view), `"role": "missing"` and a `note`.
- `columns` order: requested and placeholder columns in the table's order, then all supporting columns.
- The row-ID column is always shown first by cell-verify; do not list it.
- `filters`: `{master column: filter text}`. Filter text is matched without regard to case: plain text = contains; `*` = not empty; `=` = empty; `=text` = exactly that text; `!text` = does not contain.
- `sort`: `null` or `{"col": "<master column>", "dir": 1}` (`-1` for descending).
- `row_mode`: `"all"` or `"paper"`.

## Check before finishing

Run this from the master folder. It must print `OK`.

```python
import csv, json, re
cols = {r["column_name"] for r in csv.DictReader(open("db_exports/columns.csv", encoding="utf-8-sig"))}
d = json.load(open("cell-verify/views.json", encoding="utf-8"))
ids, bad = set(), []
for v in d["views"]:
    if v.get("deleted"): continue
    if not re.fullmatch(r"[a-z0-9-]+", v["id"]) or v["id"] in ids: bad.append((v["id"], "bad or repeated id"))
    ids.add(v["id"])
    if len(v["name"].split()) > 3: bad.append((v["id"], "name longer than three words"))
    seen_sup, ph, shown = False, set(), set()
    for c in v["columns"]:
        if c["column"] is None:
            if not c.get("id") or c["id"] in ph or not c.get("display"): bad.append((v["id"], "placeholder needs a unique id and a display name"))
            ph.add(c.get("id"))
        elif c["column"] not in cols: bad.append((v["id"], "not a master column: " + c["column"]))
        elif c["column"] in shown: bad.append((v["id"], "column listed twice: " + c["column"]))
        else: shown.add(c["column"])
        if c.get("role") == "supporting": seen_sup = True
        elif seen_sup: bad.append((v["id"], "supporting columns must come last"))
    for f in v.get("filters", {}):
        if f not in shown: bad.append((v["id"], "filter on a column that is not in the view: " + f))
    if v.get("row_mode", "all") not in ("all", "paper"): bad.append((v["id"], "row_mode"))
print(bad or "OK")
```

## What to tell the user

Keep it short:

- how many views were written and their names;
- per view, any placeholder columns (what the table needs that the master data lacks) and any mapping you were unsure of;
- tables skipped and why;
- that the buttons appear after reloading the project in cell-verify.

Do not describe a placeholder as filled, and do not report a table as covered when most of its columns are placeholders: say that the master data cannot produce it yet.

## Follow-ups this skill also handles

- **Creating a column for a placeholder.** When the user pastes a "Prompt for Claude" from cell-verify, add the column with `srma-extract-annotate` (data dictionary, master table, values, merge), then set the placeholder's `column` to the new name, its `role` to `requested`, and refresh the view's `updated_at`.
- **Writing a view out to Excel or Word.** Read `views.json` and the current verified table (`cell-verify/master-verified.csv` if it exists, else `db_exports/master_rows.csv`). Apply the view's filters and row setting, take requested and placeholder columns only (not supporting ones unless asked), use the `display` names as headers and `title` as the caption.

## Things to avoid

- Writing a new CSV or sheet per table. Views are definitions only.
- Filtering rows out of the data, or setting a filter on a column the view does not show.
- Overwriting views the user edited in cell-verify that you were not asked to regenerate.
- Names longer than three words.
