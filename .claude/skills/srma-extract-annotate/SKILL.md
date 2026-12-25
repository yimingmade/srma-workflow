---
name: srma-extract-annotate
description: Algorithmic data extraction for a systematic review / meta-analysis with simultaneous colour-coded annotation of every extracted value directly on copies of the full-text PDFs (no screenshots). Builds a master data table (master-data-extract-annotate), a column-to-colour data dictionary, per-paper annotation ledgers and an SQLite database linking each table cell to its PDF highlight(s). Use when extracting or verifying study data from full texts for an SR/MA, or when re-annotating fields that were already extracted.
---

# srma-extract-annotate

Extraction and annotation happen together: every value that comes from a paper is highlighted in that paper, in the colour of its column group, and the highlight is linked to the exact table cell(s) it supports.

## 1. Plan the master table first
1. Agree the row unit with the user (default: one row per estimate = study x exposure/biomarker x endpoint x measure; study-level columns repeat on each row of a study).
2. Columns = every column of the user's reference tables (e.g. Table 1 baseline characteristics, Table 3 results), with the SAME names, plus extra columns needed for analysis/audit. Generalise a reference column only when necessary and say so in the data dictionary.
3. Write `data_dictionary.csv`: column, group_id, group_name, colour_hex, origin (which reference table / new), annotate (bool), level (study / estimate / analysis).

## 2. Colour selection
- Group columns by PURPOSE; each group gets ONE colour, used for the column header in the table AND for every PDF highlight of values in that group.
- Typical groups: Study & design (identity, design, centres, country); Baseline population (eyes/patients at baseline, sex, age, cohort type, segment used); Cohort & methods (eligible cohort, imaging, exposure definition/measurement, follow-up, outcome cohort, covariates); Denominators (N analysed, events, progressors N/M); Results (group means, HR, OR, effect, P); a SEPARATE colour for results of a different endpoint or study group (e.g. GA-enlargement correlation vs progression results).
- G0 'Keys and analysis' (IDs, pool membership, derived yi/SE, notes) is grey and NEVER annotated.
- Use distinct pastel hues legible under translucent highlight (opacity 0.40). Default palette: blue #6FA8DC, green #93C47D, purple #B4A7D6, orange #F6B26B, yellow #FFD966, pink #EA9AC4, grey #BFBFBF (G0).

## 3. Annotated copy of the source-of-truth folder
- On the FIRST annotation, copy the whole full-text folder (all subfolders) to `<analysis dir>/<folder>-annotated/`. Never modify the original folder.
- If the same paper sits in several subfolders, choose ONE canonical copy per paper (e.g. strict folder of the lowest-numbered category) and annotate only that copy; record it in `canonical_pdfs.csv` (pmid, relative path).
- Highlights for different estimate rows of the same paper share colours; each highlight is linked to the correct row(s) through its row list.

## 4. Annotation standard
- PDF highlight annotation (not a drawn box, NO red/coloured border, no screenshots): translucent fill in the column-group colour, opacity 0.40.
- Each annotation carries a unique ID `A{pmid}-{nnnn}` in /NM and in Subject; Title = `{group name} | {column}`; Content = `{column}: {value} | rows: {row ids} | id: {annotation id}`.
- Highlight the smallest span that shows the value WITH its label/context (e.g. the table cell '214.44 +/- 67.614', or the phrase '100 subjects'), not whole paragraphs.
- Study-level values: annotate once per paper and link to ALL rows of that paper. Estimate-level values: link only to the row(s) they belong to.
- Derived values (sums, differences, computed SMD): annotate every component number and set status 'derived' with the arithmetic.
- Image-only tables/figures: highlight by bounding box (page fractions) and ALWAYS render the page region to confirm placement.
- Wrong highlight: delete it with the toolkit (ledger keeps a 'deleted' record); never stack duplicates.
- Visual QA renders go to the agent's own workspace, never into the host folders; they are not deliverables.

## 5. Per-paper workflow
1. Load the paper's pre-filled rows (values from earlier extractions/reference tables, with provenance).
2. For EVERY annotatable column of every row: locate the value in the PDF; if it matches -> annotate, status 'confirmed'; if it differs -> annotate the correct value, status 'corrected' with previous_value; if empty -> extract, annotate, status 'extracted'; if the paper does not report it -> status 'not_reported' (list where you looked); if not applicable -> 'not_applicable'; if the value comes from a supplement/online table not in the PDF -> 'external_source' with the URL/location (no highlight possible).
3. Write the per-paper value records (`_values/{pmid}.json`) and keep the ledger (`_ledger/{pmid}.jsonl`, written by the toolkit).
4. Rules: never guess; never infer patient counts from eye counts (or by dividing by two); assume one eye per patient only when the paper says so; keep quotes verbatim; report internal inconsistencies in the note.

## 6. Database and outputs
Merge ledgers + value records into `master-data-extract-annotate.sqlite` with tables:
- `groups(group_id, group_name, colour_hex, opacity)`
- `columns(column_name, group_id, colour_hex, origin, annotate, level, position)`
- `master_rows(master_row_id, pmid, ... every master column ...)`
- `field_values(value_id, master_row_id, column_name, value, status, previous_value, page_number, quote, note, source)`
- `annotations(annotation_id, pmid, pdf_rel, page_index, page_number, page_width, page_height, rects_json, column_name, group_id, colour_hex, value, quote, method, agent, created, status)`
- `value_annotations(value_id, annotation_id)` (many-to-many; study-level highlight -> all rows of the paper)
Export each table to CSV, plus `master-data-extract-annotate.csv` (final table) and the data dictionary. Rects are PDF points with top-left origin (PyMuPDF), so an app can draw the same boxes.

## 7. QA before reporting
- Every active ledger annotation exists in its PDF (/NM match) with the right colour; every annotatable non-empty value has >=1 annotation or a status explaining why not.
- Render a sample of pages and look at them.
- Report counts by status, corrections vs earlier values, and unresolved conflicts.

## 8. Parallel work
Partition papers across sub-agents (respect the user's cap on concurrent sub-agents); one paper = one agent, so no two agents write the same PDF or ledger.

## Toolkit
`scripts/annotate_tools.py` (PyMuPDF): find, annotate (text search), annotate_bbox, delete, render, write_values, rows_for. Point it at a project with the environment variables `SRMA_PROJECT` (the analysis folder) and, if needed, `SRMA_ANNOTATED` (its annotated-PDF subfolder, default `fulltext-annotated/`). Install with `pip install pymupdf`. After srma-workflow setup, PyMuPDF and pandas are already installed: run the toolkit with the Python that setup recorded as `python` in `~/.config/srma-workflow/install.json` (Windows: `%USERPROFILE%\.config\srma-workflow\install.json`).

## Worked example (folder layout)
An illustrative layout for one review; use your own folder names.

### Project: my-review (example)
- Analysis dir: ~/SRMA-Workflow/projects/my-review/
- Original full texts: my-review/fulltext/ ; annotated copies: my-review/fulltext-annotated/ (never annotate the originals)
- Master folder: my-review/master-data-extract-annotate/ (data_dictionary.csv, master_prefill.csv, value_provenance.csv, canonical_pdfs.csv, _ledger/, _values/, db_exports/)
- Toolkit: `scripts/annotate_tools.py`, pointed at the project with `SRMA_PROJECT=~/SRMA-Workflow/projects/my-review` (and `SRMA_ANNOTATED=fulltext-annotated/` if your annotated folder has another name)
- Reference tables: the published tables you want to reproduce, kept read-only beside the project
