// cell-verify — step 6 of the SR/MA workflow: human check of extracted values against annotated full texts.
// Reads the outputs of the srma-extract-annotate skill (db_exports/*.csv + annotated PDFs). Never edits them:
// corrections go to <master folder>/cell-verify/cell_verify_log.json (desktop app) or a downloaded log (browser).
import * as pdfjsLib from './pdf.js';
pdfjsLib.GlobalWorkerOptions.workerSrc = new URL('./pdf.worker.js', import.meta.url).href;

const $ = s => document.querySelector(s);
const el = (t, c, txt) => { const e = document.createElement(t); if (c) e.className = c; if (txt != null) e.textContent = txt; return e; };
const LS = { get(k, d) { try { const v = localStorage.getItem('cv:' + k); return v == null ? d : JSON.parse(v); } catch { return d; } }, set(k, v) { try { localStorage.setItem('cv:' + k, JSON.stringify(v)); } catch {} } };
const use = n => { try { return window.claude?.use ? window.claude.use(n).catch(() => null) : Promise.resolve(null); } catch { return Promise.resolve(null); } };
const LOG_REL = 'cell-verify/cell_verify_log.json';
const VIEWS_REL = 'cell-verify/views.json'; // table views, written by the generate-unique-views skill and edited here
const MISS = '\u2205'; // prefix of a placeholder column that a table needs but the master data does not have
const isMiss = c => typeof c === 'string' && c[0] === MISS;
let desktop = null, downloads = null;
// Known projects: folder locations recorded by the srma-extract-annotate skill. Add one entry per project.
// Team Copy: the setup skill writes this computer's demo path in place of __SRMA_DEMO_ROOT__ (srma-tooling-1512).
const PRESETS = [{ name: 'Demo project (made-up data)', root: '__SRMA_DEMO_ROOT__', master: 'master-data-extract-annotate/', pdfs: 'fulltext-demo-annotated/' }].filter(p => !p.root.startsWith('__'));
const presetFor = folderName => PRESETS.find(p => p.root.split('/').pop() === folderName) || null;

/* ---------- CSV ---------- */
function parseCSV(text) {
  if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
  const rows = []; let row = [], f = '', q = false, i = 0; const n = text.length;
  while (i < n) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { f += '"'; i += 2; continue; } q = false; i++; continue; } f += ch; i++; continue; }
    if (ch === '"') { q = true; i++; continue; }
    if (ch === ',') { row.push(f); f = ''; i++; continue; }
    if (ch === '\n' || ch === '\r') { row.push(f); f = ''; rows.push(row); row = []; if (ch === '\r' && text[i + 1] === '\n') i++; i++; continue; }
    f += ch; i++;
  }
  if (f !== '' || row.length) { row.push(f); rows.push(row); }
  const head = rows.shift() || [];
  return { head, rows: rows.filter(r => r.length > 1 || r[0] !== '').map(r => { const o = {}; head.forEach((h, j) => o[h] = r[j] ?? ''); return o; }) };
}
const csvCell = v => { v = v == null ? '' : String(v); return /[",\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
const toCSV = (head, rows) => '﻿' + [head, ...rows].map(r => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
const truthy = v => /^(true|1|yes)$/i.test(String(v).trim());

/* ---------- file access: picked folder (browser) or disk (desktop app) ---------- */
class PickedIO {
  constructor(files) {
    this.map = new Map(); let root = '';
    for (const f of files) { const p = f.webkitRelativePath || f.name; const i = p.indexOf('/'); if (i > 0) root = p.slice(0, i); this.map.set(i > 0 ? p.slice(i + 1) : p, f); }
    this.name = root || 'project'; this.canWrite = false; this.where = 'picked folder (this browser session)';
  }
  async list() { return [...this.map.keys()]; }
  async readText(p) { const f = this.map.get(p); if (!f) throw new Error('ENOENT: ' + p); return f.text(); }
  async readBytes(p) { const f = this.map.get(p); if (!f) throw new Error('ENOENT: ' + p); return new Uint8Array(await f.arrayBuffer()); }
}
class DeskIO {
  constructor(fs, root) { this.fs = fs; this.root = root.replace(/\\/g, '/').replace(/\/+$/, ''); this.name = this.root.split('/').pop(); this.canWrite = true; this.where = this.root; }
  async list(progress) {
    const out = [], queue = [['', 0]];
    while (queue.length) {
      const batch = queue.splice(0, 8);
      await Promise.all(batch.map(async ([dir, depth]) => {
        let ents; try { ents = await this.fs.readdir(this.root + (dir ? '/' + dir : '')); } catch { return; }
        for (const e of ents) {
          if (e.name.startsWith('.') || e.name === 'node_modules' || e.name === '__pycache__') continue;
          const rel = dir ? dir + '/' + e.name : e.name;
          if (e.isDirectory) { if (depth < 7) queue.push([rel, depth + 1]); } else if (e.isFile || e.isSymbolicLink) out.push(rel);
        }
      }));
      if (progress) progress(out.length);
      if (out.length > 60000) throw new Error('This folder holds more than 60,000 files. Open the analysis folder itself rather than a parent of it.');
    }
    return out;
  }
  readText(p) { return this.fs.readFile(this.root + '/' + p, 'utf8'); }
  async readBytes(p) { const b = await this.fs.readFile(this.root + '/' + p); return b instanceof Uint8Array ? b : new Uint8Array(b); }
  async writeText(p, t) { const full = this.root + '/' + p; await this.fs.mkdir(full.slice(0, full.lastIndexOf('/')), { recursive: true }); await this.fs.writeFile(full, t, 'utf8'); }
}

/* ---------- project ---------- */
let P = null;
const vid = (rowId, col) => rowId + '|' + col;

async function loadProject(io, say) {
  say('Scanning folder…');
  const files = await io.list(n => say(`Scanning folder… ${n} files`));
  const has = new Set(files);
  let base = null;
  const mr = files.filter(f => /(^|\/)db_exports\/master_rows\.csv$/.test(f)).sort((a, b) => a.length - b.length)[0];
  if (mr != null) base = mr.slice(0, mr.length - 'db_exports/master_rows.csv'.length);
  const hint = presetFor(io.name); if (hint && has.has(hint.master + 'db_exports/master_rows.csv')) base = hint.master;
  const p = { io, name: io.name, base, files, columns: [], groups: {}, rows: [], rowById: new Map(), fv: new Map(), ann: new Map(), links: new Map(), annLinks: new Map(), canon: new Map(), warnings: [] };
  const read = async rel => parseCSV(await io.readText(rel));
  let annRows = [], linkRows = [];
  if (base != null) {
    say('Reading tables…');
    const need = n => { if (!has.has(base + 'db_exports/' + n)) throw new Error(`Missing ${base}db_exports/${n}. Re-run the merge step of srma-extract-annotate.`); return read(base + 'db_exports/' + n); };
    const [M, C] = await Promise.all([need('master_rows.csv'), need('columns.csv')]);
    const opt = async n => has.has(base + 'db_exports/' + n) ? (await read(base + 'db_exports/' + n)).rows : (p.warnings.push('db_exports/' + n + ' not found'), []);
    const [FV, A, VA] = await Promise.all([opt('field_values.csv'), opt('annotations.csv'), opt('value_annotations.csv')]);
    setColumns(p, C.rows.map(c => ({ name: c.column_name ?? c.column, group_id: c.group_id, group_name: c.group_name, colour: c.colour_hex, level: c.level, annotate: truthy(c.annotate), view: c.view })), M.head);
    setRows(p, M);
    for (const v of FV) p.fv.set(v.value_id, v);
    annRows = A; linkRows = VA;
  } else {
    // fallback: master CSV + data dictionary + per-paper ledgers
    const dd = files.filter(f => /(^|\/)data_dictionary\.csv$/.test(f)).sort((a, b) => a.length - b.length)[0];
    if (dd == null) throw new Error('No extraction outputs found in this folder.\nExpected <master folder>/db_exports/master_rows.csv (or data_dictionary.csv with a master CSV beside it).');
    base = p.base = dd.slice(0, dd.length - 'data_dictionary.csv'.length);
    const sib = files.filter(f => f.startsWith(base) && !f.slice(base.length).includes('/') && /\.csv$/i.test(f) && !/data_dictionary|canonical|provenance|prefill|qa_report|audit|footnote/i.test(f));
    const mf = sib.find(f => /master-data-extract-annotate\.csv$/.test(f)) || sib.find(f => /master/i.test(f)) || sib[0];
    if (!mf) throw new Error('Found data_dictionary.csv but no master table CSV beside it.');
    say('Reading tables…');
    const [M, D] = await Promise.all([read(mf), read(dd)]);
    setColumns(p, D.rows.map(c => ({ name: c.column ?? c.column_name, group_id: c.group_id, group_name: c.group_name, colour: c.colour_hex, level: c.level, annotate: truthy(c.annotate), view: c.view })), M.head);
    setRows(p, M);
    for (const lf of files.filter(f => f.startsWith(base + '_ledger/') && f.endsWith('.jsonl'))) {
      for (const line of (await io.readText(lf)).split('\n')) { if (!line.trim()) continue; try { const a = JSON.parse(line); annRows.push({ ...a, column_name: a.column, rects_json: JSON.stringify(a.rects), rows_json: JSON.stringify(a.rows) }); } catch {} }
    }
    p.warnings.push('db_exports not found: extraction status per cell is unavailable');
  }
  // annotations (last record per id wins) and links
  for (const a of annRows) {
    let rects = [], rows = []; try { rects = JSON.parse(a.rects_json || '[]'); } catch {} try { rows = JSON.parse(a.rows_json || '[]'); } catch {}
    p.ann.set(a.annotation_id, { id: a.annotation_id, pmid: String(a.pmid), rel: a.pdf_rel, page: +a.page_index, pw: +a.page_width, ph: +a.page_height, rects, rows, column: a.column_name, colour: a.colour_hex, value: a.value, quote: a.quote, method: a.method, status: a.status || 'active' });
  }
  const link = (v, a) => { if (!p.ann.has(a) || p.ann.get(a).status !== 'active') return; let l = p.links.get(v); if (!l) p.links.set(v, l = []); if (!l.includes(a)) l.push(a); let r = p.annLinks.get(a); if (!r) p.annLinks.set(a, r = []); if (!r.includes(v)) r.push(v); };
  for (const l of linkRows) link(l.value_id, l.annotation_id);
  for (const a of p.ann.values()) for (const r of a.rows) if (p.rowById.has(r)) link(vid(r, a.column), a.id);
  // canonical PDF per paper and the annotated root
  const cf = base + 'canonical_pdfs.csv';
  if (has.has(cf)) { const c = await read(cf); const pk = c.head.find(h => /pmid|id/i.test(h)) || c.head[0], rk = c.head.find(h => /rel|path|pdf/i.test(h) && h !== pk) || c.head[1]; for (const r of c.rows) p.canon.set(String(r[pk]).replace(/\.0$/, ''), r[rk]); }
  for (const a of p.ann.values()) if (a.rel && !p.canon.has(a.pmid)) p.canon.set(a.pmid, a.rel);
  const pdfs = files.filter(f => /\.pdf$/i.test(f));
  const votes = new Map();
  for (const rel of [...p.canon.values()].slice(0, 40)) for (const f of pdfs) if (f === rel || f.endsWith('/' + rel)) { const root = f.slice(0, f.length - rel.length); votes.set(root, (votes.get(root) || 0) + 1 + (/-annotated\/$/.test(root) ? .5 : 0)); }
  p.annRoot = hint && pdfs.some(f => f.startsWith(hint.pdfs)) ? hint.pdfs : ([...votes.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? null);
  if (p.annRoot == null) { const d = pdfs.map(f => f.split('/')[0] + '/').find(d => /annotated/i.test(d)); p.annRoot = d || ''; if (p.canon.size) p.warnings.push('Annotated PDF folder not located from canonical_pdfs.csv; matching PDFs by file name'); }
  p.pdfs = pdfs.filter(f => f.startsWith(p.annRoot)).map(f => f.slice(p.annRoot.length)).sort();
  const pset = new Set(p.pdfs);
  p.pdfFor = pmid => { const r = p.canon.get(String(pmid)); if (r && pset.has(r)) return r; return pmid ? p.pdfs.find(f => f.split('/').pop().includes(String(pmid))) : null; };
  p.annByPdf = new Map();
  for (const a of p.ann.values()) { if (a.status !== 'active') continue; let m = p.annByPdf.get(a.rel); if (!m) p.annByPdf.set(a.rel, m = new Map()); let l = m.get(a.page); if (!l) m.set(a.page, l = []); l.push(a); }
  // verification log
  p.log = { manual: [], view_map: {}, meta: {}, reviews: {} };
  p.qa = []; if (has.has(base + 'qa_report.csv')) { try { p.qa = (await read(base + 'qa_report.csv')).rows; } catch {} }
  let disk = null, draft = LS.get('draft:' + projKey(p), null);
  if (has.has(base + LOG_REL)) { try { disk = JSON.parse(await io.readText(base + LOG_REL)); } catch { p.warnings.push('Existing cell_verify_log.json could not be read'); } }
  const src = disk && draft ? ((draft.saved_at || '') > (disk.saved_at || '') ? draft : disk) : (disk || draft);
  if (src) applyLog(p, src);
  // table views: file and log are merged per view, the more recently updated copy wins
  let fileViews = []; if (has.has(base + VIEWS_REL)) { try { const j = JSON.parse(await io.readText(base + VIEWS_REL)); fileViews = Array.isArray(j) ? j : (j.views || []); if (!Array.isArray(j)) { const { views, ...meta } = j; p.viewsMeta = meta; } } catch { p.warnings.push('views.json could not be read'); } }
  const vm = new Map(); for (const v of [...fileViews, ...(src?.views || [])]) { if (!v || !v.id) continue; const o = vm.get(v.id); if (!o || (v.updated_at || '') > (o.updated_at || '')) vm.set(v.id, v); }
  p.views = [...vm.values()].map(v => normView(p, v));
  return p;
}
const projKey = p => p.name + ':' + p.rows.filter(r => !r.added).length + ':' + p.columns.length;
function setColumns(p, cols, head) {
  const known = new Set(cols.map(c => c.name));
  for (const h of head) if (!known.has(h)) cols.push({ name: h, group_id: 'G0', group_name: 'Other', colour: '#BFBFBF', annotate: false });
  p.columns = cols.filter(c => head.includes(c.name)); p.colBy = new Map(p.columns.map(c => [c.name, c]));
  for (const c of p.columns) if (!p.groups[c.group_id]) p.groups[c.group_id] = { id: c.group_id, name: c.group_name || c.group_id, colour: c.colour || '#BFBFBF', annotate: c.annotate, view: c.view };
  const find = re => head.find(h => re.test(h));
  p.idCol = find(/^master_row_id$/i) || find(/row_?id$/i) || head[0];
  p.pmidCol = find(/^pmid$/i) || find(/pmid/i) || find(/^doi$/i);
  p.studyCol = find(/^study$/i) || find(/^(study|author).*/i);
}
function setRows(p, M) {
  M.rows.forEach((r, i) => { const row = { i, pos: i, id: r[p.idCol] || 'row' + (i + 1), pmid: p.pmidCol ? String(r[p.pmidCol]).replace(/\.0$/, '') : '', cells: { ...r }, orig: r }; p.rows.push(row); p.rowById.set(row.id, row); });
}
// a row added in cell-verify: appended to p.rows (indexes stay stable), shown after its anchor row through pos
function makeRow(p, id, afterId, initial, meta) {
  const cells = {}; for (const c of p.columns) cells[c.name] = ''; Object.assign(cells, initial || {}); cells[p.idCol] = id;
  const anchor = afterId ? p.rowById.get(afterId) : null; let pos;
  if (anchor) { let nx = Infinity; for (const r of p.rows) if (r.pos > anchor.pos && r.pos < nx) nx = r.pos; pos = nx === Infinity ? anchor.pos + 1 : (anchor.pos + nx) / 2; } else pos = Math.max(-1, ...p.rows.map(r => r.pos)) + 1;
  const row = { i: p.rows.length, pos, id, pmid: p.pmidCol ? String(cells[p.pmidCol] || '') : '', cells, orig: { ...cells }, added: true, after: afterId || '', ameta: meta || {} };
  p.rows.push(row); p.rowById.set(id, row); return row;
}
function normView(p, v) {
  let n = 0; const cols = [];
  for (const c of v.columns || []) { if (!c) continue; const o = typeof c === 'string' ? { column: c } : { ...c };
    if (o.column != null && !p.colBy.has(o.column)) { o.note = (o.note ? o.note + ' ' : '') + `Column "${o.column}" was not found in the master data.`; if (!o.display) o.display = o.column; o.column = null; }
    if (o.column == null) { o.column = null; o.role = 'missing'; o.id = o.id || 'x' + (++n); while (cols.some(x => x.id === o.id)) o.id = 'x' + (++n); } else if (cols.some(x => x.column === o.column)) continue;
    if (o.display == null) o.display = o.column || ''; if (!o.role) o.role = 'requested'; cols.push(o); }
  return { ...v, name: String(v.name || v.id).slice(0, 40), title: v.title || '', columns: cols, filters: Object.fromEntries(Object.entries(v.filters || {}).filter(([c, t]) => t && p.colBy.has(c))), types: v.types || [], sort: v.sort && p.colBy.has(v.sort.col) ? v.sort : null, row_mode: v.row_mode === 'paper' ? 'paper' : 'all' };
}
function applyLog(p, log) {
  p.log.view_map = log.view_map || {}; let miss = 0;
  p.log.col_order = Array.isArray(log.col_order) ? log.col_order : null; p.log.ui = log.ui || null;
  for (const a of log.added_rows || []) if (a.master_row_id && !p.rowById.has(a.master_row_id)) makeRow(p, a.master_row_id, p.rowById.has(a.after_row_id) ? a.after_row_id : '', a.initial, { at: a.created_at, by: a.reviewer });
  for (const d of log.removed_rows || []) { const row = p.rowById.get(d.master_row_id); if (row) { row.removed = true; row.rmeta = { at: d.removed_at, by: d.reviewer }; } }
  for (const e of log.edits || []) { const row = p.rowById.get(e.master_row_id); if (!row || !(e.column_name in row.orig)) { miss++; continue; } row.cells[e.column_name] = e.verified_value; p.log.meta[vid(row.id, e.column_name)] = { at: e.edited_at, by: e.reviewer }; }
  p.log.manual = (log.manual_annotations || []).filter(a => a.status !== 'deleted');
  for (const r of log.reviews || []) if (r.key && r.decision) p.log.reviews[r.key] = { decision: r.decision, at: r.decided_at || '', by: r.reviewer || '' };
  if (miss) p.warnings.push(`${miss} logged correction(s) refer to rows or columns that no longer exist and were skipped`);
}
const isEdited = (row, col) => row.cells[col] !== row.orig[col];
function buildLog() {
  const edits = [];
  for (const row of liveRows()) for (const c of P.columns) if (isEdited(row, c.name)) {
    const v = vid(row.id, c.name), m = P.log.meta[v] || {};
    edits.push({ value_id: v, master_row_id: row.id, column_name: c.name, original_value: row.orig[c.name], verified_value: row.cells[c.name], extraction_status: P.fv.get(v)?.status || '', obsolete_annotation_ids: annsOf(v).filter(a => a.obsolete).map(a => a.id), new_annotation_ids: annsOf(v).filter(a => a.manual && !a.obsolete).map(a => a.id), reviewer: m.by || '', edited_at: m.at || '' });
  }
  return { format: 'cell-verify 1', project: P.name, master: P.base + 'db_exports/master_rows.csv', saved_at: new Date().toISOString(), reviewer: reviewer(), n_rows: P.rows.length, edits, added_rows: liveRows().filter(r => r.added).map(r => ({ master_row_id: r.id, after_row_id: r.after, initial: r.orig, status: 'to_populate', reviewer: r.ameta.by || '', created_at: r.ameta.at || '' })), removed_rows: P.rows.filter(r => r.removed && !r.void && !r.added).map(r => ({ master_row_id: r.id, pmid: r.pmid, study: r.orig[P.studyCol] || '', reviewer: r.rmeta?.by || '', removed_at: r.rmeta?.at || '' })), col_order: P.log.col_order || null, ui: uiState(), views: P.views, reviews: reviewRecords(), manual_annotations: P.log.manual, view_map: P.log.view_map };
}
// filters, sort and view are remembered per project (in this browser, and in the project log in the desktop app)
const baseState = () => ({ filters: Object.fromEntries(Object.entries(G.filters).filter(([, v]) => v)), sort: G.sort, types: [...G.types], editedOnly: G.editedOnly });
const uiState = () => ({ ...(V() && G.stash ? G.stash : baseState()), view: G.view, showRemoved: !!G.showRemoved, frozen: G.frozen });
function persistUi() { if (!G.ready) return; const u = uiState(); if (JSON.stringify(u) === G.lastUi) return; G.lastUi = JSON.stringify(u); LS.set('ui:' + projKey(P), u); if (P.io.canWrite) { clearTimeout(saveT); saveT = setTimeout(save, 900); } }
function restoreUi() {
  const u = LS.get('ui:' + projKey(P), null) || P.log.ui; if (!u) return; const has = n => P.colBy.has(n);
  G.filters = Object.fromEntries(Object.entries(u.filters || {}).filter(([c]) => has(c))); G.sort = u.sort && has(u.sort.col) ? u.sort : null; G.types = new Set(u.types || []);
  G.editedOnly = !!u.editedOnly; $('#editedonly').classList.toggle('on', G.editedOnly); G.showRemoved = !!u.showRemoved; if (Number.isInteger(u.frozen)) G.frozen = u.frozen;
  if (typeof u.view === 'string' && u.view.startsWith('v:') && P.views.some(v => !v.deleted && 'v:' + v.id === u.view)) G.pendingView = u.view;
  if (['all', 'definitions', 'results'].includes(u.view)) { G.view = u.view; document.querySelectorAll('#views button').forEach(b => b.classList.toggle('on', b.dataset.v === G.view)); }
}
const liveRows = () => P.rows.filter(r => !r.void && !r.removed).sort((a, b) => a.pos - b.pos);
const reviewer = () => LS.get('reviewer', '') || '';
// annotations of a cell: extraction highlights (obsolete once the cell is overwritten) + reviewer-drawn ones
function annsOf(v) {
  const [rowId, ...rest] = v.split('|'); const col = rest.join('|'); const row = P.rowById.get(rowId); if (!row) return [];
  const edited = isEdited(row, col), cur = row.cells[col];
  const a = (P.links.get(v) || []).map(id => ({ ...P.ann.get(id), obsolete: edited, manual: false }));
  const m = P.log.manual.filter(x => x.value_id === v).map(x => ({ id: x.annotation_id, rel: x.pdf_rel, page: x.page_index, pw: x.page_width, ph: x.page_height, rects: x.rects, colour: x.colour_hex, quote: x.quote, method: x.method, manual: true, obsolete: x.for_value !== cur }));
  return [...a, ...m];
}

/* ---------- saving ---------- */
let saveT = null, dirty = false, lastSaved = '';
function changed() { dirty = true; paintSave(); clearTimeout(saveT); saveT = setTimeout(save, 700); $('#sedit').textContent = countEdits() + ' corrected cell(s)'; $('#undo').disabled = !U.done.length; $('#redo').disabled = !U.undone.length; }
const countEdits = () => { let n = 0; for (const r of liveRows()) for (const c of P.columns) if (isEdited(r, c.name)) n++; return n; };
async function save() {
  const log = buildLog(); LS.set('draft:' + projKey(P), log);
  if (P.io.canWrite) { try { await P.io.writeText(P.base + LOG_REL, JSON.stringify(log, null, 1)); if (G.viewsDirty) { await P.io.writeText(P.base + VIEWS_REL, JSON.stringify(viewsFile(), null, 1)); G.viewsDirty = false; } dirty = false; lastSaved = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); } catch (e) { toast('Could not save the log: ' + e.message); } }
  paintSave();
}
function paintSave() {
  const s = $('#save'); s.classList.toggle('dirty', dirty && !P.io.canWrite && countEdits() > 0);
  if (P.io.canWrite) s.textContent = dirty ? 'Saving…' : (lastSaved ? `Saved ${lastSaved} · ${LOG_REL}` : 'Corrections save into the project');
  else s.textContent = dirty ? 'Kept in this browser · use Save to download the log' : 'Browser session';
}
async function exportFiles() {
  await save();
  const head = P.columns.map(c => c.name), log = buildLog();
  const master = toCSV(head, liveRows().map(r => head.map(h => r.cells[h])));
  const ch = ['action', 'master_row_id', 'pmid', 'study', 'after_row_id', 'status', 'reviewer', 'at'];
  const rowch = toCSV(ch, [...log.added_rows.map(a => ['added', a.master_row_id, P.rowById.get(a.master_row_id).pmid, P.rowById.get(a.master_row_id).cells[P.studyCol] || '', a.after_row_id, a.status, a.reviewer, a.created_at]), ...log.removed_rows.map(d => ['removed', d.master_row_id, d.pmid, d.study, '', '', d.reviewer, d.removed_at])]);
  const eh = ['value_id', 'master_row_id', 'column_name', 'original_value', 'verified_value', 'extraction_status', 'obsolete_annotation_ids', 'new_annotation_ids', 'reviewer', 'edited_at'];
  const edits = toCSV(eh, log.edits.map(e => eh.map(h => Array.isArray(e[h]) ? e[h].join(';') : e[h])));
  const rh = ['key', 'kind', 'pmid', 'column_name', 'master_row_ids', 'value_a', 'value_b', 'decision', 'final_value', 'category', 'feeds_pool', 'reviewer', 'decided_at'];
  const revs = toCSV(rh, log.reviews.map(e => rh.map(h => Array.isArray(e[h]) ? e[h].join(';') : e[h])));
  const out = [['master-verified.csv', master], ['cell_verify_edits.csv', edits], ['cell_verify_review_decisions.csv', revs], ['cell_verify_row_changes.csv', rowch], ['cell_verify_log.json', JSON.stringify(log, null, 1)], ...(P.views.length ? [['views.json', JSON.stringify(viewsFile(), null, 1)]] : [])];
  if (P.io.canWrite) {
    try { for (const [n, d] of out) await P.io.writeText(P.base + 'cell-verify/' + n, d); toast(`Saved the log, master-verified.csv and the edits, review-decision and row-change lists to ${P.base}cell-verify/`, desktop?.shell ? ['Show in folder', () => desktop.shell.showItemInFolder(P.io.root + '/' + P.base + 'cell-verify/master-verified.csv').catch(() => {})] : null); } catch (e) { toast('Save failed: ' + e.message); }
    return;
  }
  menu($('#export'), out.map(([n, d]) => [`Download ${n}`, async () => {
    if (!downloads) { try { await navigator.clipboard.writeText(d); toast('Downloads are not available in this view. Copied ' + n + ' to the clipboard instead.'); } catch { toast('Downloads are not available in this view.'); } return; }
    try { await downloads.save({ filename: n.replace(/^master-verified/, P.name + '-verified'), data: d }); if (n.endsWith('.json')) { dirty = false; paintSave(); } toast('Saved ' + n + '. Put it in ' + P.base + 'cell-verify/ in the project folder.'); } catch (e) { if (e?.code !== 'declined') toast('Could not save: ' + (e?.message || e?.code)); }
  }]));
}

/* ---------- undo ---------- */
const U = { done: [], undone: [] };
function doOp(op) { runOp(op, false); U.done.push(op); U.undone.length = 0; changed(); }
function runOp(op, inverse) {
  if (op.cells) for (const c of op.cells) { const row = P.rows[c.ri]; row.cells[c.col] = inverse ? c.old : c.new; const v = vid(row.id, c.col); if (isEdited(row, c.col)) P.log.meta[v] = { at: new Date().toISOString(), by: reviewer() }; else delete P.log.meta[v]; }
  if (op.addAnn) { if (inverse) P.log.manual = P.log.manual.filter(a => a.annotation_id !== op.addAnn.annotation_id); else P.log.manual.push(op.addAnn); }
  if (op.cells && P.pmidCol) for (const c of op.cells) if (c.col === P.pmidCol && P.rows[c.ri].added) P.rows[c.ri].pmid = String(P.rows[c.ri].cells[c.col] || '');
  if (op.rowFlag) { for (const f of op.rowFlag) { const row = P.rows[f.ri]; row[f.key] = inverse ? f.old : f.new; if (f.key === 'removed') row.rmeta = row.removed ? { at: new Date().toISOString(), by: reviewer() } : null; } G.relayout = true; }
  if (op.colOrder) { P.log.col_order = inverse ? op.colOrder.old : op.colOrder.new; G.relayout = true; }
  if (op.rev) { const v = inverse ? op.rev.old : op.rev.new; if (v) P.log.reviews[op.rev.key] = v; else delete P.log.reviews[op.rev.key]; }
  if (op.delAnn) { if (inverse) P.log.manual.push(op.delAnn); else P.log.manual = P.log.manual.filter(a => a.annotation_id !== op.delAnn.annotation_id); }
}
function undo() { const op = U.done.pop(); if (!op) return; runOp(op, true); U.undone.push(op); afterData(); }
function redo() { const op = U.undone.pop(); if (!op) return; runOp(op, false); U.done.push(op); afterData(); }
function afterData() { changed(); if (G.editedOnly || G.relayout) { const keep = G.relayout && G.sel ? selVid() : null; G.relayout = false; computeOrder(); layout(); if (keep) { const [rid, ...c] = keep.split('|'), k = G.order.indexOf(P.rowById.get(rid).i), j = G.cols.indexOf(c.join('|')); G.sel = k >= 0 && j >= 0 ? { k, j } : null; G.rng = null; repaintCells(); } else if (G.sel && G.sel.k >= G.order.length) { G.sel = null; G.rng = null; } } else repaintCells(); showDetail(); drawOverlays(); renderReview(); }
function setCells(list, note) {
  const cells = list.filter(c => P.colBy.has(c.col) && P.rows[c.ri].cells[c.col] !== c.val).map(c => ({ ri: c.ri, col: c.col, old: P.rows[c.ri].cells[c.col], new: c.val }));
  if (!cells.length) return 0; doOp({ cells }); afterData(); if (note) toast(note, ['Undo', undo]); return cells.length;
}
function editCell(ri, col, val) {
  const row = P.rows[ri], old = row.cells[col]; if (old === val) return;
  const list = [{ ri, col, val }]; const c = P.colBy.get(col);
  if (c?.level === 'study' && row.pmid) for (const r of P.rows) if (r !== row && !r.void && !r.removed && r.pmid === row.pmid && r.cells[col] === old) list.push({ ri: r.i, col, val });
  setCells(list, list.length > 1 ? `Study-level column: applied to all ${list.length} rows of this paper.` : null);
}

/* ---------- grid ---------- */
const G = { order: [], band: [], cols: [], left: [], w: {}, frozen: 2, sel: null, rng: null, filters: {}, sort: null, view: 'all', editedOnly: false, types: new Set(), rendered: new Map(), RH: 28, find: { q: '', hits: [], i: -1, set: new Set() } };
const grid = $('#grid'), ghead = $('#ghead'), gbody = $('#gbody');
function viewOf(c) {
  const m = P.log.view_map[c.group_id]; if (m) return m;
  if (/^(definitions|results|keys)$/.test(c.view || '')) return c.view;
  const g = P.groups[c.group_id]; const n = (g?.name || '').toLowerCase();
  if (/result|denominator|outcome data|effect|estimate|count/.test(n)) return 'results';
  if (!g?.annotate || /^g0$/i.test(c.group_id) || /\bkeys?\b/.test(n)) return 'keys';
  return 'definitions';
}
function colOrder() { const base = P.columns.map(c => c.name), o = P.log.col_order; if (!o) return base; const set = new Set(base), out = o.filter(n => set.has(n)); for (const n of base) if (!out.includes(n)) out.push(n); return out; }
function moveCol(src, tgt, after) { if (!src || src === tgt) return; const vw = V(); if (vw) { const a = viewCol(vw, src), b = viewCol(vw, tgt); if (!a || !b) return; vw.columns = vw.columns.filter(x => x !== a); vw.columns.splice(vw.columns.indexOf(b) + (after ? 1 : 0), 0, a); touchView(vw); layout(); return; } const names = colOrder().filter(n => n !== src); const i = names.indexOf(tgt); if (i < 0) return; names.splice(i + (after ? 1 : 0), 0, src); doOp({ colOrder: { old: P.log.col_order, new: names } }); afterData(); }
function computeCols() {
  const vw = V(), ids = vw ? [P.idCol] : [P.idCol, P.studyCol].filter((c, i, a) => c && a.indexOf(c) === i);
  G.nid = ids.length; if (vw) G.cols = [P.idCol, ...vw.columns.filter(c => c.column !== P.idCol).map(vkey)]; else G.cols = [...ids, ...colOrder().filter(n => !ids.includes(n) && (G.view === 'all' || viewOf(P.colBy.get(n)) === G.view))];
  G.nfz = Math.min(G.frozen, G.cols.length); let x = 0; G.left = G.cols.map(c => { const l = x; x += colW(c); return l; }); G.total = x;
}
const colW = c => G.w[c] || (isMiss(c) ? 160 : c === P.idCol ? 78 : c === P.studyCol ? 170 : (P.colBy.get(c)?.annotate ? 180 : 110));
// column filter text: plain text = contains; * = not empty; = alone = empty; =text = exactly; !text = does not contain
function fmatch(val, q) { if (q === '*') return val.trim() !== ''; if (q === '=' || q === '!') return val.trim() === ''; if (q[0] === '=') return val.trim() === q.slice(1).trim(); if (q[0] === '!') return !val.includes(q.slice(1).trim()); return val.includes(q); }
function computeOrder() {
  const fs = Object.entries(G.filters).filter(([, v]) => v).map(([c, v]) => [c, v.toLowerCase()]);
  let rows = P.rows.filter(r => !r.void && (G.showRemoved || !r.removed)).sort((a, b) => a.pos - b.pos).filter(r => fs.every(([c, v]) => fmatch(String(r.cells[c] ?? '').toLowerCase(), v)));
  if (G.editedOnly) rows = rows.filter(r => P.columns.some(c => isEdited(r, c.name)));
  if (G.types.size) { computeCols(); const cols = G.cols, T = G.types, pend = T.has('review'); rows = rows.filter(r => cols.some(c => T.has(cellType(r, c)) || (pend && isPending(r, c)))); }
  if (G.sort) { const { col, dir } = G.sort; rows = rows.slice().sort((a, b) => (String(a.cells[col] ?? '').localeCompare(String(b.cells[col] ?? ''), undefined, { numeric: true, sensitivity: 'base' }) || a.pos - b.pos) * dir); }
  if (G.onePer && V()) { const seen = new Set(); rows = rows.filter(r => { if (!r.pmid) return true; if (seen.has(r.pmid)) return false; seen.add(r.pmid); return true; }); }
  G.order = rows.map(r => r.i); let b = 0; G.band = G.order.map((ri, k) => { if (k && P.rows[ri].pmid !== P.rows[G.order[k - 1]].pmid) b ^= 1; return b; });
  const lv = liveRows(), nrem = P.rows.filter(r => r.removed && !r.void).length, nadd = lv.filter(r => r.added).length;
  $('#scount').textContent = `${G.order.length} of ${lv.length} rows · ${new Set(lv.map(r => r.pmid)).size} papers` + (nadd ? ` · ${nadd} added` : '');
  const sr = $('#sremoved'); sr.hidden = !nrem; sr.textContent = `${nrem} removed · ${G.showRemoved ? 'hide' : 'show'}`;
  $('#clearf').hidden = !fs.length && !G.sort && !G.types.size; paintTypeBtn(); paintViewBar(); persistUi();
}
function layout() {
  computeCols(); const vw = V(); ghead.classList.toggle('vw', !!vw); ghead.textContent = ''; ghead.style.width = gbody.style.width = G.total + 'px'; gbody.style.height = G.order.length * G.RH + 'px';
  G.cols.forEach((c, j) => {
    const meta = P.colBy.get(c), h = el('div', 'h' + (j < G.nfz ? ' fz' : '') + (j === G.nfz - 1 ? ' fzl' : ''));
    const vc = vw ? viewCol(vw, c) : null, miss = isMiss(c); if (miss) h.classList.add('miss'); if (vc?.role === 'supporting') h.classList.add('sup');
    h.style.width = colW(c) + 'px'; h.style.setProperty('--g', miss ? '#2F6FED' : meta?.colour || '#BFBFBF'); if (j < G.nfz) h.style.left = G.left[j] + 'px'; h.dataset.j = j;
    if (j >= G.nid) {
      h.addEventListener('dragover', e => { if (!G.dragCol || G.dragCol === c) return; e.preventDefault(); const r = h.getBoundingClientRect(), aft = e.clientX > r.left + r.width / 2; h.classList.toggle('dr', aft); h.classList.toggle('dl', !aft); });
      h.addEventListener('dragleave', () => h.classList.remove('dl', 'dr'));
      h.addEventListener('drop', e => { e.preventDefault(); const aft = h.classList.contains('dr'); h.classList.remove('dl', 'dr'); const src = G.dragCol; G.dragCol = null; moveCol(src, c, aft); });
    }
    const n = el('div', 'hn', miss ? 'not in master data' : c); if (j >= G.nid) { n.draggable = true; n.addEventListener('dragstart', e => { G.dragCol = c; e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', c); }); n.addEventListener('dragend', () => { G.dragCol = null; }); }
    n.title = (j >= G.nid ? 'Drag to move this column\n' : '') + (miss ? 'This table column has no column in the master data yet.' + (vc?.note ? '\n' + vc.note : '') : c) + (vc?.role === 'supporting' ? '\nSupporting column: not in the table itself' : '') + (meta ? '\n' + (P.groups[meta.group_id]?.name || '') + (meta.level ? ' · ' + meta.level + ' level' : '') : '');
    const s = G.sort?.col === c; const m = el('button', 'hm' + (s ? ' srt' : ''), s ? (G.sort.dir > 0 ? '▲' : '▼') : '▾'); m.title = 'Sort and freeze'; m.setAttribute('aria-label', 'Column menu for ' + c);
    const f = el('input'); f.id = 'flt-' + j; f.placeholder = 'filter'; f.title = 'Contains this text. Also: * not empty, = empty, =text exactly, !text does not contain'; f.value = G.filters[c] || ''; f.setAttribute('aria-label', 'Filter ' + c);
    f.oninput = () => { G.filters[c] = f.value; computeOrder(); gbody.style.height = G.order.length * G.RH + 'px'; clearRendered(); renderRows(); };
    f.onkeydown = e => e.stopPropagation();
    m.onclick = e => { e.stopPropagation(); menu(m, [['Sort A → Z', () => setSort(c, 1)], ['Sort Z → A', () => setSort(c, -1)], ['Clear sort', () => setSort(null)], ['Freeze columns up to here', () => { G.frozen = j + 1; layout(); persistUi(); }], ['Unfreeze columns', () => { G.frozen = 0; layout(); persistUi(); }], ['Reset column width', () => { delete G.w[c]; layout(); }], ...(j >= G.nid ? [...(j - 1 >= G.nid ? [['Move column left', () => moveCol(c, G.cols[j - 1], false)]] : []), ...(j + 1 < G.cols.length ? [['Move column right', () => moveCol(c, G.cols[j + 1], true)]] : [])] : []), ...(P.log.col_order ? [['Reset column order', () => { doOp({ colOrder: { old: P.log.col_order, new: null } }); afterData(); }]] : [])]); };
    const rz = el('div', 'rz'); rz.onmousedown = e => startResize(e, c);
    if (vw) { if (vc) { const dn = el('input', 'dn'); dn.id = 'dn-' + j; dn.value = vc.display || ''; dn.placeholder = 'display name'; dn.title = 'Publication-ready column name for this view'; dn.setAttribute('aria-label', 'Display name for ' + (vc.column || 'placeholder column')); dn.onkeydown = e => e.stopPropagation(); dn.onchange = () => { vc.display = dn.value.trim(); touchView(vw); showDetail(); }; h.append(dn); } else h.append(el('div', 'dn0')); }
    if (miss) { const b = el('button', 'mkbtn', 'Prompt for Claude'); b.title = 'Copy a prompt asking Claude to create this column in the master data'; b.onclick = () => copyMissPrompt(vw, vc); m.hidden = true; h.append(n, m, b, rz); } else h.append(n, m, f, rz);
    ghead.append(h);
  });
  clearRendered(); renderRows(); paintHeads();
}
function setSort(col, dir) { G.sort = col ? { col, dir } : null; computeOrder(); layout(); }
function startResize(e, c) {
  e.preventDefault(); const x0 = e.clientX, w0 = colW(c);
  const mv = ev => { G.w[c] = Math.max(48, w0 + ev.clientX - x0); }; const up = () => { removeEventListener('mousemove', mv); removeEventListener('mouseup', up); LS.set('w:' + projKey(P), G.w); layout(); };
  addEventListener('mousemove', mv); addEventListener('mouseup', up);
}
function clearRendered() { for (const r of G.rendered.values()) r.remove(); G.rendered.clear(); }
const TYPE_OF = { confirmed: 'confirmed', extracted: 'extracted', corrected: 'corrected', derived: 'derived', not_reported: 'na', not_applicable: 'na', external_source: 'ext', not_located: 'nl' };
// cell type = how the value was obtained; same vocabulary as the marker colours
function cellType(row, col) { if (isEdited(row, col)) return 'here'; const s = P.fv.get(vid(row.id, col))?.status; return s ? (TYPE_OF[s] || 'unv') : ''; }
function isPending(row, col) { const it = P.rvByVid?.get(vid(row.id, col)); return !!it && rvState(it) === 'undecided'; }
const STC = { confirmed: 'st-confirmed', extracted: 'st-extracted', corrected: 'st-corrected', derived: 'st-derived', not_reported: 'st-na', not_applicable: 'st-na', external_source: 'st-ext', not_located: 'st-nl' };
function cellClass(row, col, k, j) {
  let c = 'c' + (j < G.nfz ? ' fz' : '') + (j === G.nfz - 1 ? ' fzl' : '');
  if (isEdited(row, col)) c += ' ed'; else { const s = P.fv.get(vid(row.id, col))?.status; if (s) c += ' ' + (STC[s] || 'st-unv'); }
  const v = row.cells[col]; if (v === 'NR' || v === '') c += ' nr';
  if (isMiss(col)) c += ' mc';
  if (isPending(row, col)) c += ' rv';
  if (G.find.set.has(k + ':' + j)) c += (G.find.i >= 0 && G.find.hits[G.find.i][0] === k && G.find.hits[G.find.i][1] === j) ? ' hitc' : ' hit';
  if (G.sel) { if (G.sel.k === k) c += ' xr'; if (G.sel.j === j) c += ' xc'; }
  if (G.hovJ === j) c += ' hc';
  if (G.sel && G.sel.k === k && G.sel.j === j) c += ' sel'; else if (inRange(k, j)) c += ' inr';
  return c;
}
const range = () => { if (!G.sel) return null; const r = G.rng || G.sel; return { k0: Math.min(G.sel.k, r.k), k1: Math.max(G.sel.k, r.k), j0: Math.min(G.sel.j, r.j), j1: Math.max(G.sel.j, r.j) }; };
function inRange(k, j) { const r = range(); return r && G.rng && k >= r.k0 && k <= r.k1 && j >= r.j0 && j <= r.j1; }
const rowClass = (k, row, curPmid) => 'r' + (G.band[k] ? ' b' : '') + (row.pmid && row.pmid === curPmid ? ' cur' : '') + (row.added ? ' new' : '') + (row.removed ? ' gone' : '');
function renderRows() {
  const top = grid.scrollTop, h = grid.clientHeight || 600; const a = Math.max(0, Math.floor(top / G.RH) - 6), b = Math.min(G.order.length, Math.ceil((top + h) / G.RH) + 6);
  for (const [k, n] of G.rendered) if (k < a || k >= b) { n.remove(); G.rendered.delete(k); }
  const curPmid = G.sel ? P.rows[G.order[G.sel.k]]?.pmid : null;
  for (let k = a; k < b; k++) {
    if (G.rendered.has(k)) continue; const row = P.rows[G.order[k]];
    const r = el('div', rowClass(k, row, curPmid)); r.style.top = k * G.RH + 'px'; r.dataset.k = k;
    G.cols.forEach((c, j) => { const d = el('div', cellClass(row, c, k, j), row.cells[c]); d.style.width = colW(c) + 'px'; if (j < G.nfz) d.style.left = G.left[j] + 'px'; d.dataset.j = j; r.append(d); });
    gbody.append(r); G.rendered.set(k, r);
  }
}
// crosshair: mark the header of the selected and hovered column
function paintHeads() { const hs = ghead.children; for (let j = 0; j < hs.length; j++) { hs[j].classList.toggle('xc', !!G.sel && G.sel.j === j); hs[j].classList.toggle('hc', G.hovJ === j); } }
function setHover(j) { if (G.hovJ === j) return; const old = G.hovJ; G.hovJ = j; for (const r of G.rendered.values()) { if (old != null && r.children[old]) r.children[old].classList.remove('hc'); if (j != null && r.children[j]) r.children[j].classList.add('hc'); } paintHeads(); }
function repaintCells() {
  paintHeads();
  const curPmid = G.sel ? P.rows[G.order[G.sel.k]]?.pmid : null;
  for (const [k, r] of G.rendered) { const row = P.rows[G.order[k]]; r.className = rowClass(k, row, curPmid); for (let j = 0; j < r.children.length; j++) { const d = r.children[j], c = G.cols[j]; const cls = cellClass(row, c, k, j); if (d.className !== cls) d.className = cls; if (d.textContent !== row.cells[c]) d.textContent = row.cells[c]; } }
}
let raf = 0; grid.addEventListener('scroll', () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; renderRows(); hideTip(); }); });
function scrollToCell(k, j) {
  const y = k * G.RH, hh = ghead.offsetHeight, fzw = G.nfz ? G.left[G.nfz - 1] + colW(G.cols[G.nfz - 1]) : 0;
  if (y < grid.scrollTop) grid.scrollTop = y; else if (y + G.RH > grid.scrollTop + grid.clientHeight - hh) grid.scrollTop = y + G.RH - grid.clientHeight + hh;
  if (j >= G.nfz) { const x = G.left[j], w = colW(G.cols[j]); if (x - fzw < grid.scrollLeft) grid.scrollLeft = x - fzw; else if (x + w > grid.scrollLeft + grid.clientWidth) grid.scrollLeft = x + w - grid.clientWidth + 2; }
  renderRows();
}
function select(k, j, opts = {}) {
  if (!G.order.length) return; k = Math.max(0, Math.min(G.order.length - 1, k)); j = Math.max(0, Math.min(G.cols.length - 1, j));
  if (opts.extend && G.sel) G.rng = { k, j }; else { G.sel = { k, j }; G.rng = null; }
  scrollToCell(k, j); repaintCells(); if (!opts.extend) { showDetail(); if (!opts.quiet) focusCellInPdf(); syncReview(); }
}
const selRow = () => G.sel ? P.rows[G.order[G.sel.k]] : null, selCol = () => G.sel ? G.cols[G.sel.j] : null, selVid = () => G.sel ? vid(selRow().id, selCol()) : null;
function selectVid(v) {
  const [rowId, ...rest] = v.split('|'); const col = rest.join('|'); const row = P.rowById.get(rowId); if (!row) return;
  if (!G.cols.includes(col)) setView('all');
  if (!G.order.includes(row.i)) { G.filters = {}; G.editedOnly = false; G.types.clear(); $('#editedonly').classList.remove('on'); computeOrder(); layout(); }
  select(G.order.indexOf(row.i), G.cols.indexOf(col), { quiet: true }); showDetail();
}
function setView(v) { const keep = selVid(), was = V(); if (!was && v.startsWith('v:')) G.stash = baseState(); G.view = v; const now = V();
  if (now) { G.filters = { ...now.filters }; G.sort = now.sort ? { ...now.sort } : null; G.types = new Set(now.types || []); G.editedOnly = false; G.onePer = now.row_mode === 'paper'; }
  else if (was) { const b = G.stash || {}; G.filters = { ...(b.filters || {}) }; G.sort = b.sort || null; G.types = new Set(b.types || []); G.editedOnly = !!b.editedOnly; G.onePer = false; G.stash = null; }
  $('#editedonly').classList.toggle('on', G.editedOnly); document.querySelectorAll('#views button').forEach(b => b.classList.toggle('on', b.dataset.v === v)); renderViewBtns();
  if (now || was) G.sel = null; if (G.types.size || now || was) computeOrder(); layout(); paintViewBar(); if (now || was) showDetail(); persistUi(); if (keep) { const [rid, ...r] = keep.split('|'); const j = G.cols.indexOf(r.join('|')); const k = G.order.indexOf(P.rowById.get(rid).i); if (k >= 0) { G.sel = { k, j: Math.max(0, j) }; G.rng = null; repaintCells(); showDetail(); } } }

// mouse
let dragSel = false;
gbody.addEventListener('mousedown', e => { const c = e.target.closest('.c'); if (!c) return; commitEditor(); const k = +c.parentNode.dataset.k, j = +c.dataset.j; G.lastDown = { k, j, t: Date.now() }; if (e.button === 2 && (inRange(k, j) || (G.sel && G.sel.k === k && G.sel.j === j))) return; select(k, j, { extend: e.shiftKey }); dragSel = true; grid.focus({ preventScroll: true }); e.preventDefault(); });
gbody.addEventListener('mouseover', e => { const c = e.target.closest('.c'); if (!c) return; if (dragSel) { const k = +c.parentNode.dataset.k, j = +c.dataset.j; if (!G.rng || G.rng.k !== k || G.rng.j !== j) { if (k === G.sel.k && j === G.sel.j) G.rng = null; else G.rng = { k, j }; repaintCells(); } } else tipFor(c); });
gbody.addEventListener('mouseout', hideTip);
gbody.addEventListener('mouseover', e => { const c = e.target.closest('.c'); if (c) setHover(+c.dataset.j); });
grid.addEventListener('mouseleave', () => setHover(null));
addEventListener('mouseup', () => { dragSel = false; });
gbody.addEventListener('dblclick', e => { if (e.target.closest('.c')) openEditor(); });
// keyboard
grid.addEventListener('keydown', e => {
  if (e.target !== grid) return; const mod = e.metaKey || e.ctrlKey; if (!mod && !e.altKey && reviewKey(e)) return; if (!G.sel) { if (G.order.length && !mod) select(0, 0); return; }
  const { k, j } = G.rng && e.shiftKey ? G.rng : G.sel, page = Math.max(1, Math.floor(grid.clientHeight / G.RH) - 3);
  const mv = (dk, dj) => { e.preventDefault(); select(k + dk, j + dj, { extend: e.shiftKey }); };
  switch (e.key) {
    case 'ArrowDown': return mv(mod ? 1e6 : 1, 0); case 'ArrowUp': return mv(mod ? -1e6 : -1, 0); case 'ArrowRight': return mv(0, mod ? 1e6 : 1); case 'ArrowLeft': return mv(0, mod ? -1e6 : -1);
    case 'PageDown': return mv(page, 0); case 'PageUp': return mv(-page, 0); case 'Home': return mv(mod ? -1e6 : 0, -1e6); case 'End': return mv(mod ? 1e6 : 0, 1e6);
    case 'Tab': e.preventDefault(); return select(G.sel.k, G.sel.j + (e.shiftKey ? -1 : 1)); case 'Enter': e.preventDefault(); return e.shiftKey ? select(G.sel.k - 1, G.sel.j) : select(G.sel.k + 1, G.sel.j);
    case 'F2': e.preventDefault(); return openEditor();
    case 'Delete': case 'Backspace': { e.preventDefault(); const r = range(), l = []; for (let a = r.k0; a <= r.k1; a++) for (let b = r.j0; b <= r.j1; b++) l.push({ ri: G.order[a], col: G.cols[b], val: '' }); return void setCells(l); }
    case 'Escape': G.rng = null; return repaintCells();
  }
  if (mod && e.key.toLowerCase() === 'c') { e.preventDefault(); return copySel(); }
  if (mod && e.key.toLowerCase() === 'a') { e.preventDefault(); G.sel = { k: 0, j: 0 }; G.rng = { k: G.order.length - 1, j: G.cols.length - 1 }; return repaintCells(); }
  if (!mod && !e.altKey && e.key.length === 1) { e.preventDefault(); openEditor(e.key); }
});
function copySel() {
  const r = range(); if (!r) return; const lines = [];
  for (let k = r.k0; k <= r.k1; k++) { const row = P.rows[G.order[k]]; const l = []; for (let j = r.j0; j <= r.j1; j++) l.push(String(row.cells[G.cols[j]] ?? '').replace(/[\t\n\r]+/g, ' ')); lines.push(l.join('\t')); }
  navigator.clipboard.writeText(lines.join('\n')).then(() => toast(`Copied ${lines.length * (r.j1 - r.j0 + 1)} cell(s)`), () => toast('Copy was blocked in this view'));
}
document.addEventListener('paste', e => {
  if (document.activeElement !== grid || !G.sel) return; const t = e.clipboardData?.getData('text/plain'); if (t == null) return; e.preventDefault();
  const m = t.replace(/\r\n?/g, '\n').replace(/\n$/, '').split('\n').map(l => l.split('\t')); const r = range(), list = [];
  const single = m.length === 1 && m[0].length === 1, K = single ? r.k1 - r.k0 + 1 : m.length, J = single ? r.j1 - r.j0 + 1 : Math.max(...m.map(x => x.length));
  for (let a = 0; a < K; a++) for (let b = 0; b < J; b++) { const k = r.k0 + a, j = r.j0 + b; if (k >= G.order.length || j >= G.cols.length) continue; const val = single ? m[0][0] : m[a][b]; if (val !== undefined) list.push({ ri: G.order[k], col: G.cols[j], val }); }
  const n = setCells(list); if (n) toast(`Pasted into ${n} cell(s)`, ['Undo', undo]);
});
// in-cell editor
let ed = null;
function openEditor(first) {
  if (!G.sel) return; if (isMiss(selCol())) { const vw = V(); toast('This column is not in the master data yet.', ['Copy prompt for Claude', () => copyMissPrompt(vw, viewCol(vw, selCol()))]); return; } commitEditor(); const { k, j } = G.sel, row = selRow(), col = selCol();
  const t = el('textarea'); t.id = 'cedit'; t.spellcheck = false; t.value = first != null ? first : row.cells[col];
  const w = Math.max(colW(col), 160); t.style.left = (j < G.nfz ? G.left[j] + grid.scrollLeft : G.left[j]) + 'px'; t.style.top = k * G.RH + 'px'; t.style.width = w + 'px';
  gbody.append(t); const fit = () => { t.style.height = 'auto'; t.style.height = Math.min(160, t.scrollHeight + 4) + 'px'; }; fit(); t.oninput = fit;
  t.focus(); if (first == null) t.select(); else t.setSelectionRange(t.value.length, t.value.length);
  ed = { t, ri: row.i, col };
  t.onkeydown = e => { e.stopPropagation(); if (e.key === 'Escape') { ed = null; t.remove(); grid.focus(); } else if (e.key === 'Enter' && !e.altKey && !e.shiftKey) { e.preventDefault(); commitEditor(); select(G.sel.k + 1, G.sel.j); grid.focus(); } else if (e.key === 'Enter' && e.altKey) { e.preventDefault(); t.setRangeText('\n', t.selectionStart, t.selectionEnd, 'end'); fit(); } else if (e.key === 'Tab') { e.preventDefault(); commitEditor(); select(G.sel.k, G.sel.j + (e.shiftKey ? -1 : 1)); grid.focus(); } };
  t.onblur = () => commitEditor();
}
function commitEditor() { if (!ed) return; const { t, ri, col } = ed; ed = null; const v = t.value; t.remove(); editCell(ri, col, v); }

/* ---------- detail strip (formula bar) ---------- */
const fx = $('#fx');
function fitFx() { fx.style.height = 'auto'; fx.style.height = Math.min(92, fx.scrollHeight + 2) + 'px'; }
function showDetail() {
  const meta = $('#dmeta'); meta.textContent = ''; const row = selRow(), col = selCol();
  const has = !!row; for (const b of ['#cellfind', '#drawbox']) $(b).disabled = !has || !PV.doc; updateLinkBtn();
  if (!row) { $('#dcol').textContent = 'Select a cell'; $('#did').textContent = ''; fx.value = ''; fx.disabled = true; return; }
  if (isMiss(col)) { const vw = V(), vc = vw && viewCol(vw, col); $('#dcol').textContent = vc?.display || 'Placeholder column'; $('#did').textContent = row.id; $('#dsw').style.background = '#2F6FED'; fx.value = ''; fx.disabled = true; fx.classList.remove('ed'); fitFx();
    meta.append(el('span', 'pill', 'not in the master data'), el('span', '', 'This table column has no column in the master data, so there is nothing to edit yet.')); if (vc) { const b = el('button', 'btn', 'Copy prompt for Claude'); b.style.padding = '0 7px'; b.onclick = () => copyMissPrompt(vw, vc); meta.append(b); if (vc.note) meta.append(el('span', '', vc.note)); } return; }
  const c = P.colBy.get(col), v = vid(row.id, col), f = P.fv.get(v), edited = isEdited(row, col);
  $('#dcol').textContent = col; $('#did').textContent = row.id + (row.cells[P.studyCol] ? ' · ' + row.cells[P.studyCol] : ''); $('#dsw').style.background = c?.colour || '#BFBFBF';
  fx.disabled = false; fx.value = row.cells[col]; fx.classList.toggle('ed', edited); fitFx();
  if (edited) { meta.append(el('span', 'pill pen', 'corrected here')); const o = el('span', '', 'was: ' + (row.orig[col] === '' ? '(empty)' : row.orig[col])); o.style.cssText = 'max-width:38ch;overflow:hidden;text-overflow:ellipsis;white-space:nowrap'; o.title = row.orig[col]; const b = el('button', 'btn', 'Restore'); b.style.padding = '0 7px'; b.onclick = () => editCell(row.i, col, row.orig[col]); meta.append(o, b); }
  if (f?.status) meta.append(el('span', 'pill', 'extraction: ' + f.status.replace(/_/g, ' ')));
  if (f?.previous_value) { const s = el('span', '', 'pre-fill: ' + f.previous_value); s.title = 'Value before the extractor corrected it'; meta.append(s); }
  const rit = P.rvByVid?.get(v); if (rit) { const st = rvState(rit); const b = el('button', 'btn', st === 'undecided' ? 'Review: choose a value' : 'Review: ' + st); b.style.padding = '0 7px'; b.title = 'Two values exist for this cell. Open it in the review queue.'; b.onclick = () => openReview(rit); meta.append(b); }
  for (const a of annsOf(v)) {
    const ch = el('span', 'chip' + (a.obsolete ? ' obs' : '') + (a.manual ? ' man' : '')); const b = el('button', '', `p.${a.page + 1} ${a.id}`); b.style.cssText = 'border:0;background:none;padding:0;font:inherit;color:inherit;text-decoration:inherit'; b.title = (a.obsolete ? 'Obsolete: the cell was overwritten after this highlight was made.\n' : '') + (a.quote || ''); b.onclick = () => focusAnn(a);
    ch.append(b); if (a.manual) { const x = el('button', 'x', '✕'); x.title = 'Remove this highlight'; x.onclick = () => { doOp({ delAnn: P.log.manual.find(m => m.annotation_id === a.id) }); afterData(); }; ch.append(x); } meta.append(ch);
  }
  if (f?.quote) { const q = el('span', '', '“' + f.quote + '”'); q.id = 'dquote'; q.title = f.quote; meta.append(q); }
  if (f?.note) { const n = el('span', '', 'note: ' + f.note); n.style.cssText = 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:100%'; n.title = f.note; meta.append(n); }
}
fx.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter' && !e.altKey && !e.shiftKey) { e.preventDefault(); fx.blur(); grid.focus(); } else if (e.key === 'Escape') { const r = selRow(); if (r) fx.value = r.cells[selCol()]; fx.blur(); grid.focus(); } });
fx.addEventListener('input', fitFx);
fx.addEventListener('change', () => { const r = selRow(); if (r) editCell(r.i, selCol(), fx.value); });

/* ---------- table find ---------- */
function tableFind(q) {
  const F = G.find; F.q = q; F.hits = []; F.set = new Set(); F.i = -1; const s = q.toLowerCase();
  if (s) for (let k = 0; k < G.order.length; k++) { const row = P.rows[G.order[k]]; for (let j = 0; j < G.cols.length; j++) if (String(row.cells[G.cols[j]] ?? '').toLowerCase().includes(s)) { F.hits.push([k, j]); F.set.add(k + ':' + j); } }
  if (F.hits.length) { const cur = G.sel ? F.hits.findIndex(h => h[0] > G.sel.k || (h[0] === G.sel.k && h[1] >= G.sel.j)) : 0; F.i = cur < 0 ? 0 : cur; gotoHit(); } else { $('#tfn').textContent = s ? 'no match' : ''; repaintCells(); }
}
function gotoHit(d = 0) { const F = G.find; if (!F.hits.length) return; F.i = (F.i + d + F.hits.length) % F.hits.length; $('#tfn').textContent = `${F.i + 1} / ${F.hits.length}`; const [k, j] = F.hits[F.i]; select(k, j); }
$('#tfq').addEventListener('input', e => tableFind(e.target.value));
$('#tfq').addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); gotoHit(e.shiftKey ? -1 : 1); } else if (e.key === 'Escape') closeFind('t'); });
$('#tfnx').onclick = () => gotoHit(1); $('#tfp').onclick = () => gotoHit(-1); $('#tfx').onclick = () => closeFind('t');
function openFind(which) { if (which === 't') $('#tfind').style.top = (grid.offsetTop + 68) + 'px'; const box = $(which === 't' ? '#tfind' : '#pfind'), inp = $(which === 't' ? '#tfq' : '#pfq'); box.hidden = false; inp.focus(); inp.select(); }
function closeFind(which) { if (which === 't') { $('#tfind').hidden = true; G.find = { q: '', hits: [], i: -1, set: new Set() }; repaintCells(); grid.focus(); } else { $('#pfind').hidden = true; setHits([], ''); $('#pscroll').focus(); } }
let lastPane = 't';
$('#left').addEventListener('mousedown', () => lastPane = 't', true); $('#right').addEventListener('mousedown', () => lastPane = 'p', true);
addEventListener('keydown', e => {
  if (!P) return; const mod = e.metaKey || e.ctrlKey, key = e.key.toLowerCase();
  if (mod && key === 'f') { e.preventDefault(); openFind($('#right').contains(document.activeElement) || (lastPane === 'p' && !$('#left').contains(document.activeElement)) ? 'p' : 't'); }
  else if (mod && key === 'z' && !/^(INPUT|TEXTAREA)$/.test(document.activeElement.tagName)) { e.preventDefault(); e.shiftKey ? redo() : undo(); }
  else if (mod && key === 'y' && !/^(INPUT|TEXTAREA)$/.test(document.activeElement.tagName)) { e.preventDefault(); redo(); }
  else if (mod && key === 's') { e.preventDefault(); exportFiles(); }
  else if (e.key === 'Escape') { hideMenu(); $('#vdlg').hidden = true; $('#typemenu').hidden = true; if (PV.draw) setDraw(false); $('#papers').hidden = true; $('#settings').hidden = true; }
});

/* ---------- tooltip, menu, toast ---------- */
let tipT = null; const tip = $('#tip');
function tipFor(c) {
  hideTip(); tipT = setTimeout(() => {
    const k = +c.parentNode.dataset.k, j = +c.dataset.j, row = P.rows[G.order[k]], col = G.cols[j]; if (!row) return; const f = P.fv.get(vid(row.id, col)), val = row.cells[col];
    const lines = []; if (val && (c.scrollWidth > c.clientWidth || val.length > 24)) lines.push(val);
    if (isEdited(row, col)) lines.push('Corrected here. Was: ' + (row.orig[col] || '(empty)'));
    if (f) { lines.push('Extraction: ' + f.status.replace(/_/g, ' ') + (f.page_number ? ' · page ' + String(f.page_number).replace(/\.0$/, '') : '')); if (f.quote) lines.push('“' + f.quote.slice(0, 220) + '”'); }
    if (!lines.length) return; tip.textContent = lines.join('\n'); tip.hidden = false; const r = c.getBoundingClientRect(); tip.style.left = Math.min(r.left, innerWidth - tip.offsetWidth - 8) + 'px'; tip.style.top = (r.bottom + 4 + tip.offsetHeight > innerHeight ? r.top - tip.offsetHeight - 4 : r.bottom + 4) + 'px';
  }, 450);
}
function hideTip() { clearTimeout(tipT); tip.hidden = true; }
const menuEl = $('#menu');
function menu(anchor, items) { menuEl.textContent = ''; for (const [label, fn] of items) { const b = el('button', '', label); b.onclick = () => { hideMenu(); fn(); }; menuEl.append(b); } menuEl.hidden = false; const r = anchor.getBoundingClientRect(); menuEl.style.left = Math.max(4, Math.min(r.left, innerWidth - menuEl.offsetWidth - 6)) + 'px'; menuEl.style.top = Math.min(r.bottom + 3, innerHeight - menuEl.offsetHeight - 6) + 'px'; }
function hideMenu() { menuEl.hidden = true; }
addEventListener('mousedown', e => { if (!menuEl.hidden && !menuEl.contains(e.target)) hideMenu(); }, true);
let toastT = null;
function toast(msg, action) { const t = $('#toast'); t.textContent = ''; t.append(el('span', '', msg)); if (action) { const b = el('button', '', action[0]); b.onclick = () => { t.hidden = true; action[1](); }; t.append(b); } t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => t.hidden = true, action ? 7000 : 4200); }

/* ---------- PDF pane ---------- */
const PV = { doc: null, rel: null, pages: [], scale: 1, fit: true, hits: [], hi: -1, focus: [], draw: false, token: 0, io: null };
const pscroll = $('#pscroll');
const normCh = ch => { let s = ch.normalize('NFKC').toLowerCase(); if (/\s/.test(s) || s === '') return ''; return s.replace(/[‐-―−­]/g, '-').replace(/[·∙⋅]/g, '.').replace(/[‘’“”"']/g, '').replace(/\s/g, ''); };
const norm = s => { let o = ''; for (const ch of String(s)) o += normCh(ch); return o; };
async function openPdf(rel) {
  if (!rel) { toast('No PDF is recorded for this paper.'); return false; } if (PV.rel === rel && PV.doc) return true;
  const token = ++PV.token; $('#pnote').textContent = 'Opening…';
  try {
    const bytes = await P.io.readBytes(P.annRoot + rel); if (token !== PV.token) return false;
    const doc = await pdfjsLib.getDocument({ data: bytes, isEvalSupported: false }).promise; if (token !== PV.token) return false;
    if (PV.doc) PV.doc.destroy().catch(() => {});
    PV.doc = doc; PV.rel = rel; PV.pages = []; PV.hits = []; PV.hi = -1; PV.focus = []; PV.io?.disconnect();
    pscroll.textContent = ''; pscroll.scrollTop = 0;
    for (let i = 1; i <= doc.numPages; i++) { const page = await doc.getPage(i); if (token !== PV.token) return false; const vp = page.getViewport({ scale: 1 }); const div = el('div', 'pg'); div.dataset.i = i - 1; PV.pages.push({ page, w: vp.width, h: vp.height, vp1: vp, div, state: 0, text: null }); pscroll.append(div); }
    if (PV.fit) PV.scale = fitScale(); sizePages();
    PV.io = new IntersectionObserver(es => { for (const e of es) if (e.isIntersecting) renderPage(+e.target.dataset.i); }, { root: pscroll, rootMargin: '500px 0px' });
    for (const p of PV.pages) PV.io.observe(p.div);
    const rowsOfPaper = P.rows.filter(r => P.pdfFor(r.pmid) === rel); $('#ptitle').textContent = rowsOfPaper[0]?.cells[P.studyCol] || rel.split('/').pop().replace(/\.pdf$/i, ''); $('#ptitle').title = rel; $('#pfile').textContent = rel.split('/').pop(); $('#pfile').title = rel; $('#pcount').textContent = doc.numPages; $('#pnum').value = 1; $('#pnote').textContent = '';
    showDetail(); markPaper(); return true;
  } catch (e) { if (token === PV.token) { $('#pnote').textContent = ''; pscroll.textContent = ''; pscroll.append(el('div', '', 'Could not open ' + rel + '\n' + (e.message || e))); pscroll.firstChild.style.cssText = 'color:var(--pen);white-space:pre-wrap;padding:30px'; PV.doc = null; PV.rel = null; } return false; }
}
const fitScale = () => { const w = Math.max(...PV.pages.map(p => p.w), 1); return Math.max(.4, Math.min(3, (pscroll.clientWidth - 26) / w)); };
function sizePages() { for (const p of PV.pages) { p.div.style.width = p.w * PV.scale + 'px'; p.div.style.height = p.h * PV.scale + 'px'; if (p.state) { p.state = 0; p.div.textContent = ''; } } requestAnimationFrame(() => { const top = pscroll.scrollTop, h = pscroll.clientHeight; PV.pages.forEach((p, i) => { if (p.div.offsetTop < top + h + 500 && p.div.offsetTop + p.div.offsetHeight > top - 500) renderPage(i); }); }); }
function setZoom(s, fit = false) { const cur = currentPage(), frac = PV.pages[cur] ? (pscroll.scrollTop - PV.pages[cur].div.offsetTop) / (PV.pages[cur].h * PV.scale) : 0; PV.fit = fit; PV.scale = Math.max(.4, Math.min(4, s)); sizePages(); if (PV.pages[cur]) pscroll.scrollTop = PV.pages[cur].div.offsetTop + frac * PV.pages[cur].h * PV.scale; }
async function pageText(i) {
  const p = PV.pages[i]; if (p.text) return p.text;
  const tc = await p.page.getTextContent(); const items = []; let ns = ''; const map = [];
  for (const it of tc.items) { if (!it.str) continue; const tx = pdfjsLib.Util.transform(p.vp1.transform, it.transform); const fh = Math.hypot(tx[2], tx[3]) || it.height || 8; const idx = items.length; items.push({ s: it.str, x: tx[4], y: tx[5] - fh * .86, w: it.width, h: fh * 1.12, fh, bx: tx[4], by: tx[5] }); let ci = 0; for (const ch of it.str) { const n = normCh(ch); for (const c of n) { ns += c; map.push([idx, ci]); } ci += ch.length; } }
  return p.text = { items, norm: ns, map };
}
async function renderPage(i) {
  const p = PV.pages[i]; if (!p || p.state) return; p.state = 1; const token = PV.token, scale = PV.scale;
  const dpr = Math.min(2, devicePixelRatio || 1), vp = p.page.getViewport({ scale: scale * dpr });
  const cv = el('canvas'); cv.width = Math.floor(vp.width); cv.height = Math.floor(vp.height);
  const tl = el('div', 'tl'), ov = el('div', 'ov'); p.div.textContent = ''; p.div.append(cv, tl, ov); p.ov = ov;
  try { await p.page.render({ canvasContext: cv.getContext('2d'), viewport: vp }).promise; } catch { return; }
  if (token !== PV.token || scale !== PV.scale) return;
  const t = await pageText(i); if (token !== PV.token || scale !== PV.scale) return;
  const ctx = cv.getContext('2d'), frag = document.createDocumentFragment();
  for (const it of t.items) { const s = el('span', '', it.s); const fs = it.fh * scale; s.style.left = it.bx * scale + 'px'; s.style.top = (it.by * scale - fs * .86) + 'px'; s.style.fontSize = fs + 'px'; ctx.font = fs + 'px sans-serif'; const mw = ctx.measureText(it.s).width; if (mw > 0 && it.w > 0) s.style.transform = `scaleX(${(it.w * scale) / mw})`; frag.append(s); }
  tl.append(frag); p.state = 2; drawOverlay(i);
}
function drawOverlay(i) {
  const p = PV.pages[i]; if (!p?.ov) return; const ov = p.ov, S = PV.scale; ov.textContent = '';
  const put = (cls, x, y, w, h, colour) => { const d = el('div', cls); d.style.left = x * S + 'px'; d.style.top = y * S + 'px'; d.style.width = w * S + 'px'; d.style.height = h * S + 'px'; if (colour) d.style.background = colour; ov.append(d); return d; };
  const rr = (a, r) => { const kx = a.pw ? p.w / a.pw : 1, ky = a.ph ? p.h / a.ph : 1; return [r[0] * kx, r[1] * ky, (r[2] - r[0]) * kx, (r[3] - r[1]) * ky]; };
  const sel = selVid();
  for (const m of P.log.manual) if (m.pdf_rel === PV.rel && m.page_index === i) { const a = { pw: m.page_width, ph: m.page_height }; const stale = (() => { const [rid, ...c] = m.value_id.split('|'); const row = P.rowById.get(rid); return !row || row.cells[c.join('|')] !== m.for_value; })(); for (const r of m.rects) put('man', ...rr(a, r), stale ? 'rgba(120,120,120,.25)' : hexA(m.colour_hex, .42)); }
  for (const a of PV.focus) if (a.page === i && a.rel === PV.rel) for (const r of a.rects) { const d = put(a.obsolete ? 'obs' : 'foc' + (Date.now() < (PV.flashUntil || 0) ? ' fl' : ''), ...rr(a, r)); if (!a.obsolete) d.style.setProperty('--fc', a.colour || '#FFD966'); }
  PV.hits.forEach((h, n) => { if (h.page === i) for (const r of h.rects) put('hit' + (n === PV.hi ? ' cur' : ''), r.x, r.y, r.w, r.h); });
  if (PV.box && PV.box.i === i) put('box', PV.box.x, PV.box.y, PV.box.w, PV.box.h);
}
const hexA = (h, a) => { h = (h || '#FFD966').replace('#', ''); return `rgba(${parseInt(h.slice(0, 2), 16)},${parseInt(h.slice(2, 4), 16)},${parseInt(h.slice(4, 6), 16)},${a})`; };
function drawOverlays() { if (G.sel && PV.doc) { const v = selVid(); PV.focus = annsOf(v).filter(a => a.rel === PV.rel); } PV.pages.forEach((_, i) => drawOverlay(i)); }
function scrollToRect(i, y) { const p = PV.pages[i]; if (!p) return; pscroll.scrollTop = Math.max(0, p.div.offsetTop + y * PV.scale - pscroll.clientHeight * .3); renderPage(i); }
function currentPage() { const mid = pscroll.scrollTop + pscroll.clientHeight * .35; let c = 0; PV.pages.forEach((p, i) => { if (p.div.offsetTop <= mid) c = i; }); return c; }
pscroll.addEventListener('scroll', () => { if (PV.doc && document.activeElement !== $('#pnum')) $('#pnum').value = currentPage() + 1; });
$('#pnum').addEventListener('change', e => { const i = Math.max(1, Math.min(PV.pages.length, +e.target.value || 1)) - 1; scrollToRect(i, 0); pscroll.scrollTop = PV.pages[i]?.div.offsetTop - 8; });
$('#pnum').addEventListener('keydown', e => e.stopPropagation());
$('#zin').onclick = () => setZoom(PV.scale * 1.15); $('#zout').onclick = () => setZoom(PV.scale / 1.15); $('#zfit').onclick = () => setZoom(fitScale(), true);
new ResizeObserver(() => { if (PV.doc && PV.fit) { const s = fitScale(); if (Math.abs(s - PV.scale) > .01) setZoom(s, true); } if (P) renderRows(); }).observe(pscroll);

// selecting a cell: open its paper, show its highlight; with no highlight, search the value
let focusSeq = 0;
async function focusCellInPdf() {
  const row = selRow(); if (!row) return; const seq = ++focusSeq, v = selVid(), col = selCol();
  const anns = annsOf(v); const rel = anns.find(a => !a.obsolete)?.rel || anns[0]?.rel || P.pdfFor(row.pmid);
  if (!rel) { $('#pnote').textContent = row.pmid ? 'No PDF found for ' + row.pmid : ''; return; }
  if (!(await openPdf(rel)) || seq !== focusSeq) return;
  setHits([], ''); PV.flashUntil = Date.now() + 1500; PV.focus = anns.filter(a => a.rel === rel); PV.pages.forEach((_, i) => drawOverlay(i));
  const first = PV.focus.find(a => !a.obsolete) || PV.focus[0];
  if (first) { focusAnn(first, true); const n = PV.focus.length, o = PV.focus.filter(a => a.obsolete).length; $('#pnote').textContent = `${n} highlight${n > 1 ? 's' : ''}${o ? ` · ${o} obsolete` : ''}`; }
  else if (P.colBy.get(col)?.annotate && row.cells[col] && row.cells[col] !== 'NR') { $('#pnote').textContent = 'No highlight linked · searching the text'; await searchCell(true); }
  else $('#pnote').textContent = 'No highlight linked to this cell';
}
function focusAnn(a, quiet) { if (a.rel !== PV.rel) return void openPdf(a.rel).then(ok => ok && (drawOverlays(), focusAnn(a, quiet))); const p = PV.pages[a.page]; if (!p || !a.rects.length) return; const ky = a.ph ? p.h / a.ph : 1; scrollToRect(a.page, Math.min(...a.rects.map(r => r[1])) * ky); if (!quiet) { PV.flashUntil = Date.now() + 1500; drawOverlay(a.page); } }
function markPaper() { document.querySelectorAll('#plist button').forEach(b => b.classList.toggle('cur', b.dataset.rel === PV.rel)); }

// search in the paper
async function findAll(q) {
  const hits = []; if (q.length < 2) return hits;
  for (let i = 0; i < PV.pages.length; i++) { const t = await pageText(i); let at = 0, pos; while ((pos = t.norm.indexOf(q, at)) >= 0) { hits.push({ page: i, rects: spanRects(t, pos, pos + q.length) }); at = pos + Math.max(1, q.length); if (hits.length > 400) return hits; } }
  return hits;
}
function spanRects(t, a, b) {
  const out = []; let k = a;
  while (k < b) { const [idx, c0] = t.map[k]; let e = k; while (e + 1 < b && t.map[e + 1][0] === idx) e++; const it = t.items[idx], len = it.s.length || 1, c1 = t.map[e][1] + 1; out.push({ x: it.x + it.w * (c0 / len), y: it.y, w: Math.max(2, it.w * ((c1 - c0) / len)), h: it.h }); k = e + 1; }
  return out;
}
function setHits(hits, label, quiet) { PV.hits = hits; PV.hi = hits.length ? 0 : -1; $('#pfn').textContent = hits.length ? `1 / ${hits.length}` : (label ? 'no match' : ''); PV.pages.forEach((_, i) => drawOverlay(i)); if (hits.length && !quiet) gotoPdfHit(0); }
function gotoPdfHit(d) { if (!PV.hits.length) return; const prev = PV.hits[PV.hi]?.page; PV.hi = (PV.hi + d + PV.hits.length) % PV.hits.length; const h = PV.hits[PV.hi]; $('#pfn').textContent = `${PV.hi + 1} / ${PV.hits.length}`; scrollToRect(h.page, h.rects[0].y); drawOverlay(h.page); if (prev != null && prev !== h.page) drawOverlay(prev); }
async function searchCell(auto) {
  const row = selRow(); if (!row || !PV.doc) return; const col = selCol(), val = String(row.cells[col] ?? ''), f = P.fv.get(selVid()); const seq = focusSeq;
  const cands = []; if (f?.quote && f.quote.length <= 180 && !isEdited(row, col)) cands.push(f.quote); if (val) cands.push(val);
  for (const c of cands) { const h = await findAll(norm(c)); if (seq !== focusSeq) return; if (h.length) { setHits(h, c); note(h.length, c); if (!auto) { $('#pfind').hidden = false; $('#pfq').value = c; } return; } }
  const toks = [...new Set((val.match(/\d+(?:[.,·]\d+)?/g) || []).filter(t => t.length >= 2))].slice(0, 8);
  if (toks.length) {
    const per = []; for (const t of toks) per.push(await findAll(norm(t))); if (seq !== focusSeq) return;
    const cov = new Map(); per.forEach(h => new Set(h.map(x => x.page)).forEach(pg => cov.set(pg, (cov.get(pg) || 0) + 1))); const best = Math.max(0, ...cov.values());
    if (best) { const h = per.flat().filter(x => cov.get(x.page) === best).sort((a, b) => a.page - b.page || a.rects[0].y - b.rects[0].y); setHits(h, val); $('#pnote').textContent = `Value not found as written · ${best} of ${toks.length} of its numbers appear together on ${new Set(h.map(x => x.page)).size} page(s)`; return; }
  }
  setHits([], val); $('#pnote').textContent = 'Value not found in the text layer of this paper';
  function note(n, c) { $('#pnote').textContent = `${n} match${n > 1 ? 'es' : ''} for “${c.length > 28 ? c.slice(0, 28) + '…' : c}”`; }
}
$('#cellfind').onclick = () => searchCell(false);
$('#pfbtn').onclick = () => openFind('p');
let pfT = null; $('#pfq').addEventListener('input', e => { clearTimeout(pfT); pfT = setTimeout(async () => { if (PV.doc) setHits(await findAll(norm(e.target.value)), e.target.value); }, 180); });
$('#pfq').addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter') { e.preventDefault(); gotoPdfHit(e.shiftKey ? -1 : 1); } else if (e.key === 'Escape') closeFind('p'); });
$('#pfnx').onclick = () => gotoPdfHit(1); $('#pfp').onclick = () => gotoPdfHit(-1); $('#pfx').onclick = () => closeFind('p');

// click a highlight in the paper → select its cell
let lastHit = { id: null, n: 0 };
pscroll.addEventListener('click', e => {
  if (PV.draw || !PV.doc || !getSelection().isCollapsed) return; const pg = e.target.closest('.pg'); if (!pg) return; const i = +pg.dataset.i, p = PV.pages[i], b = pg.getBoundingClientRect(), x = (e.clientX - b.left) / PV.scale, y = (e.clientY - b.top) / PV.scale;
  const inside = (a, r) => { const kx = a.pw ? p.w / a.pw : 1, ky = a.ph ? p.h / a.ph : 1; return x >= r[0] * kx - 1 && x <= r[2] * kx + 1 && y >= r[1] * ky - 1 && y <= r[3] * ky + 1; };
  const m = P.log.manual.find(a => a.pdf_rel === PV.rel && a.page_index === i && a.rects.some(r => inside({ pw: a.page_width, ph: a.page_height }, r)));
  if (m) return selectVid(m.value_id), drawOverlays();
  const a = (P.annByPdf.get(PV.rel)?.get(i) || []).find(a => a.rects.some(r => inside(a, r))); if (!a) return;
  const vs = P.annLinks.get(a.id) || []; if (!vs.length) return; lastHit = { id: a.id, n: lastHit.id === a.id ? (lastHit.n + 1) % vs.length : 0 };
  selectVid(vs[lastHit.n]); drawOverlays(); $('#pnote').textContent = vs.length > 1 ? `Highlight ${a.id} supports ${vs.length} cells · click again for the next (${lastHit.n + 1}/${vs.length})` : 'Highlight ' + a.id;
});

// reviewer highlights: selected text or a drawn box, linked to the selected cell
function updateLinkBtn() { const s = getSelection(); const ok = !!G.sel && !!PV.doc && s && !s.isCollapsed && pscroll.contains(s.anchorNode); $('#linktext').disabled = !ok; }
document.addEventListener('selectionchange', updateLinkBtn);
function addManual(i, rects, quote, method) {
  if (isMiss(selCol())) return void toast('This column is not in the master data, so a highlight cannot be linked to it.');
  const row = selRow(), col = selCol(); if (!row) return; const p = PV.pages[i], pm = row.pmid || 'x';
  const n = Math.max(0, ...P.log.manual.concat(U.done.map(o => o.addAnn).filter(Boolean)).filter(a => a.annotation_id.startsWith('V' + pm + '-')).map(a => +a.annotation_id.split('-').pop() || 0)) + 1;
  const a = { annotation_id: `V${pm}-${String(n).padStart(4, '0')}`, value_id: vid(row.id, col), master_row_id: row.id, column_name: col, pmid: row.pmid, pdf_rel: PV.rel, page_index: i, page_number: i + 1, page_width: +p.w.toFixed(2), page_height: +p.h.toFixed(2), rects: rects.map(r => r.map(v => +v.toFixed(2))), colour_hex: P.colBy.get(col)?.colour || '#FFD966', for_value: row.cells[col], quote: quote || '', method, reviewer: reviewer(), created: new Date().toISOString(), status: 'active' };
  doOp({ addAnn: a }); afterData(); toast(`Linked a new highlight on page ${i + 1} to ${row.id} · ${col}`, ['Undo', undo]);
}
$('#linktext').onclick = () => {
  const s = getSelection(); if (!s || s.isCollapsed) return; const range = s.getRangeAt(0); const pg = (range.startContainer.parentNode.closest?.('.pg')) || null; if (!pg) return; const b = pg.getBoundingClientRect(), i = +pg.dataset.i;
  const lines = []; for (const r of range.getClientRects()) { if (r.width < 1 || r.height < 1) continue; const q = [(r.left - b.left) / PV.scale, (r.top - b.top) / PV.scale, (r.right - b.left) / PV.scale, (r.bottom - b.top) / PV.scale]; const l = lines.find(m => Math.abs(m[1] - q[1]) < 3 && q[0] <= m[2] + 6 && q[2] >= m[0] - 6); if (l) { l[0] = Math.min(l[0], q[0]); l[2] = Math.max(l[2], q[2]); l[3] = Math.max(l[3], q[3]); } else lines.push(q); }
  if (!lines.length) return; const quote = s.toString().replace(/\s+/g, ' ').trim(); s.removeAllRanges(); addManual(i, lines, quote, 'manual_text');
};
function setDraw(on) { PV.draw = on; $('#drawbox').classList.toggle('on', on); pscroll.classList.toggle('draw', on); if (!on) { PV.box = null; } }
$('#drawbox').onclick = () => setDraw(!PV.draw);
pscroll.addEventListener('mousedown', e => {
  if (!PV.draw) return; const pg = e.target.closest('.pg'); if (!pg) return; e.preventDefault(); const i = +pg.dataset.i, b = pg.getBoundingClientRect(), pt = ev => [Math.max(0, Math.min(b.width, ev.clientX - b.left)) / PV.scale, Math.max(0, Math.min(b.height, ev.clientY - b.top)) / PV.scale]; const [x0, y0] = pt(e);
  const mv = ev => { const [x, y] = pt(ev); PV.box = { i, x: Math.min(x0, x), y: Math.min(y0, y), w: Math.abs(x - x0), h: Math.abs(y - y0) }; drawOverlay(i); };
  const up = () => { removeEventListener('mousemove', mv); removeEventListener('mouseup', up); const bx = PV.box; setDraw(false); if (bx && bx.w > 3 && bx.h > 3) addManual(i, [[bx.x, bx.y, bx.x + bx.w, bx.y + bx.h]], '', 'manual_box'); else drawOverlay(i); };
  addEventListener('mousemove', mv); addEventListener('mouseup', up);
});

/* ---------- papers browser ---------- */
function buildPapers() {
  const q = $('#pq').value.toLowerCase(), list = $('#plist'); list.textContent = ''; const byRel = new Map();
  for (const r of liveRows()) { const rel = P.pdfFor(r.pmid); if (rel) { const o = byRel.get(rel) || { n: 0, study: r.cells[P.studyCol] || '' }; o.n++; byRel.set(rel, o); } }
  let dir = null, shown = 0;
  for (const rel of P.pdfs) {
    const o = byRel.get(rel), label = rel.split('/').pop(); if (q && !(rel + ' ' + (o?.study || '')).toLowerCase().includes(q)) continue;
    const d = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : '(top folder)'; if (d !== dir) { list.append(el('div', 'dir', d)); dir = d; }
    const b = el('button', rel === PV.rel ? 'cur' : ''); b.dataset.rel = rel; b.append(el('span', 'fn', o?.study ? o.study + ' — ' + label : label), el('span', 'tg', o ? o.n + ' row' + (o.n > 1 ? 's' : '') : 'not in table'));
    b.onclick = async () => { const r = P.rows.find(r => P.pdfFor(r.pmid) === rel); if (r) { if (!G.order.includes(r.i)) { G.filters = {}; G.editedOnly = false; $('#editedonly').classList.remove('on'); computeOrder(); layout(); } select(G.order.indexOf(r.i), 0, { quiet: true }); } PV.focus = []; setHits([], ''); await openPdf(rel); pscroll.scrollTop = 0; $('#pnote').textContent = r ? '' : 'This PDF has no rows in the table'; };
    list.append(b); shown++;
  }
  if (!shown) list.append(el('div', 'dir', P.pdfs.length ? 'No PDF matches the filter' : 'No PDFs found in the project folder'));
}
$('#papersbtn').onclick = () => { $('#settings').hidden = true; $('#papers').hidden = !$('#papers').hidden; if (!$('#papers').hidden) { buildPapers(); $('#pq').focus(); } };
$('#pclose').onclick = () => $('#papers').hidden = true; $('#pq').addEventListener('input', buildPapers); $('#pq').addEventListener('keydown', e => e.stopPropagation());

/* ---------- table views: named column sets over the same master rows ---------- */
// A view never holds data. It lists master columns (with a display name each), optional placeholder columns that the
// master data lacks, and remembered filters. Every edit made in a view is an edit to the master cell itself.
const V = () => (P && typeof G.view === 'string' && G.view.startsWith('v:') ? P.views.find(v => !v.deleted && v.id === G.view.slice(2)) : null) || null;
const vkey = c => c.column ?? MISS + c.id;
const viewCol = (v, key) => v.columns.find(c => vkey(c) === key) || null;
const viewsFile = () => ({ ...(P.viewsMeta || {}), format: 'cell-verify views 1', master: P.base + 'db_exports/master_rows.csv', saved_at: new Date().toISOString(), views: P.views });
function touchView(v) { v.updated_at = new Date().toISOString(); v.updated_by = reviewer(); G.viewsDirty = true; changed(); paintViewBar(); }
const viewFilterState = () => JSON.stringify({ f: Object.fromEntries(Object.entries(G.filters).filter(([, t]) => t).sort()), s: G.sort || null, t: [...G.types].sort(), r: G.onePer ? 'paper' : 'all' });
const savedFilterState = v => JSON.stringify({ f: Object.fromEntries(Object.entries(v.filters || {}).filter(([, t]) => t).sort()), s: v.sort || null, t: [...(v.types || [])].sort(), r: v.row_mode });
function renderViewBtns() {
  const box = $('#vbtns'); box.textContent = ''; for (const v of P.views) { if (v.deleted) continue; const b = el('button', 'btn vbtn' + (G.view === 'v:' + v.id ? ' on' : ''), v.name); b.title = (v.title || v.name) + (v.source ? '\nFrom: ' + v.source : ''); b.onclick = () => setView(G.view === 'v:' + v.id ? 'all' : 'v:' + v.id); box.append(b); }
}
function paintViewBar() {
  if (!P?.views) return; const v = V(), bar = $('#vbar'); bar.hidden = !v; if (!v) return;
  if (document.activeElement !== $('#vname')) $('#vname').value = v.name; const nm = v.columns.filter(c => c.column == null).length, ns = v.columns.filter(c => c.role === 'supporting').length;
  $('#vinfo').textContent = [v.title, `${v.columns.length} columns`, ns ? `${ns} supporting` : '', nm ? `${nm} not in master data` : ''].filter(Boolean).join(' · '); $('#vinfo').title = [v.title, v.source ? 'From: ' + v.source : '', v.notes].filter(Boolean).join('\n');
  $('#vone').checked = !!G.onePer; const dirtyV = viewFilterState() !== savedFilterState(v); $('#vsave').textContent = dirtyV ? 'Save view filters' : 'View filters saved'; $('#vsave').disabled = !dirtyV; $('#vsave').classList.toggle('pri', dirtyV);
}
$('#vname').addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Enter') e.target.blur(); });
$('#vname').addEventListener('change', e => { const v = V(); if (!v) return; const n = e.target.value.trim().slice(0, 40); if (!n) { e.target.value = v.name; return; } v.name = n; touchView(v); renderViewBtns(); });
$('#vone').onchange = e => { G.onePer = e.target.checked; G.sel = null; computeOrder(); layout(); showDetail(); };
$('#vsave').onclick = () => { const v = V(); if (!v) return; v.filters = Object.fromEntries(Object.entries(G.filters).filter(([, t]) => t)); v.sort = G.sort ? { ...G.sort } : null; v.types = [...G.types]; v.row_mode = G.onePer ? 'paper' : 'all'; touchView(v); toast(`Saved the filters, sort and row setting of “${v.name}”. They load with this view from now on.`); };
function missPrompt(v, c) {
  const root = P.io.root || P.name;
  return `In the project folder ${root}, the cell-verify table view "${v.name}"${v.title ? ' (' + v.title + ')' : ''} needs a column that the master data does not have: "${c.display}".${c.note ? ' Note from the view: ' + c.note : ''}\n\nPlease add it with the srma-extract-annotate skill: add the column to the data dictionary and the master table (${P.base}), fill it for every row it applies to (from the annotated full texts with highlights if it is extracted from the papers, or from the analysis outputs if it is derived, such as a pooled estimate), then re-run the merge so db_exports is updated.\n\nWhen the column exists, edit ${P.base}${VIEWS_REL}: in the view with id "${v.id}", set "column" of the placeholder with id "${c.id}" to the new column name, set its "role" to "requested", and set the view's "updated_at" to the current time.`;
}
function copyMissPrompt(v, c) { if (!v || !c) return; const t = missPrompt(v, c); navigator.clipboard.writeText(t).then(() => toast('Prompt copied. Paste it into Claude to create “' + c.display + '” in the master data.'), () => { $('#fx').disabled = false; $('#fx').value = t; fitFx(); toast('Copy was blocked here. The prompt is shown in the value box above the table: select and copy it.'); }); }

// Edit view: choose which master columns the view shows and what each is called in the finished table
function openViewDialog() {
  const v = V(); if (!v) return; const dlg = $('#vdlg'), list = $('#vd-list'); list.textContent = ''; $('#vd-q').value = ''; $('#vd-title').value = v.title || ''; $('#vd-h').textContent = 'Edit view: ' + v.name;
  const st = new Map(); for (const c of P.columns) { const vc = v.columns.find(x => x.column === c.name); st.set(c.name, { on: !!vc, display: vc ? vc.display : '', role: vc?.role || 'requested' }); }
  const ph = v.columns.filter(c => c.column == null).map(c => ({ ...c }));
  let grp = null; const rows = [];
  for (const c of P.columns) { if (c.group_id !== grp) { grp = c.group_id; const g = el('div', 'vd-g', P.groups[grp]?.name || grp); g.dataset.g = grp; list.append(g); }
    const o = st.get(c.name), r = el('label', 'vd-r'); r.dataset.n = c.name.toLowerCase(); r.dataset.g = c.group_id; const cb = el('input'); cb.type = 'checkbox'; cb.checked = o.on; const sw = el('i'); sw.style.background = c.colour || '#BFBFBF';
    const nm = el('span', 'vd-n', c.name); nm.title = c.name; const dn = el('input', 'vd-d'); dn.type = 'text'; dn.placeholder = 'display name in the table'; dn.value = o.display; dn.disabled = !o.on; dn.setAttribute('aria-label', 'Display name for ' + c.name);
    const sup = el('select', 'vd-s'); for (const [val, t] of [['requested', 'In table'], ['supporting', 'Supporting']]) { const op = el('option', '', t); op.value = val; sup.append(op); } sup.value = o.role === 'supporting' ? 'supporting' : 'requested'; sup.disabled = !o.on; sup.setAttribute('aria-label', 'Role of ' + c.name);
    cb.onchange = () => { o.on = cb.checked; dn.disabled = sup.disabled = !o.on; if (o.on && !dn.value) { dn.value = o.display = c.name; } count(); }; dn.oninput = () => { o.display = dn.value; }; sup.onchange = () => { o.role = sup.value; };
    r.append(cb, sw, nm, dn, sup); list.append(r); rows.push(r); }
  const pbox = $('#vd-ph'); const drawPh = () => { pbox.textContent = ''; if (!ph.length) pbox.append(el('div', 'vd-e', 'None. Every column of this view exists in the master data.')); ph.forEach((c, i) => { const r = el('div', 'vd-r'); const dn = el('input', 'vd-d'); dn.type = 'text'; dn.value = c.display || ''; dn.placeholder = 'display name in the table'; dn.setAttribute('aria-label', 'Display name of placeholder column'); dn.oninput = () => { c.display = dn.value; };
    const cp = el('button', 'btn', 'Copy prompt for Claude'); cp.onclick = () => copyMissPrompt(v, c); const rm = el('button', 'btn', 'Remove'); rm.onclick = () => { ph.splice(i, 1); drawPh(); count(); }; r.append(dn, cp, rm); pbox.append(r); }); };
  const count = () => { $('#vd-n').textContent = `${[...st.values()].filter(o => o.on).length} of ${P.columns.length} master columns shown` + (ph.length ? ` · ${ph.length} placeholder` : ''); };
  drawPh(); count();
  $('#vd-q').oninput = e => { const q = e.target.value.toLowerCase(); const seen = new Set(); for (const r of rows) { const ok = !q || r.dataset.n.includes(q); r.hidden = !ok; if (ok) seen.add(r.dataset.g); } list.querySelectorAll('.vd-g').forEach(g => g.hidden = !seen.has(g.dataset.g)); };
  $('#vd-q').onkeydown = e => e.stopPropagation(); list.onkeydown = pbox.onkeydown = $('#vd-title').onkeydown = e => e.stopPropagation();
  $('#vd-addph').onclick = () => { ph.push({ column: null, id: 'x' + Date.now().toString(36), display: '', role: 'missing' }); drawPh(); count(); };
  const del = $('#vd-del'); del.textContent = 'Delete view'; del.dataset.arm = ''; del.onclick = () => { if (!del.dataset.arm) { del.dataset.arm = '1'; del.textContent = 'Click again to delete this view'; return; } v.deleted = true; touchView(v); dlg.hidden = true; setView('all'); toast(`Deleted the view “${v.name}”. The master data is unchanged.`); };
  $('#vd-cancel').onclick = () => { dlg.hidden = true; };
  $('#vd-done').onclick = () => {
    const out = []; // keep the current order; requested first, placeholders next, supporting at the far right
    for (const c of v.columns) { if (c.column == null) { const p = ph.find(x => x.id === c.id); if (p) out.push({ ...c, display: (p.display || '').trim() }); } else { const o = st.get(c.column); if (o?.on) out.push({ ...c, display: (o.display || '').trim() || c.column, role: o.role }); } }
    for (const c of P.columns) { const o = st.get(c.name); if (o.on && !out.some(x => x.column === c.name)) out.push({ column: c.name, display: (o.display || '').trim() || c.name, role: o.role }); }
    for (const p of ph) if (!out.some(x => x.column == null && x.id === p.id)) out.push({ column: null, id: p.id, display: (p.display || '').trim() || 'New column', role: 'missing' });
    v.columns = [...out.filter(c => c.role !== 'supporting'), ...out.filter(c => c.role === 'supporting')]; v.title = $('#vd-title').value.trim();
    for (const k of Object.keys(G.filters)) if (!v.columns.some(c => c.column === k) && k !== P.idCol) delete G.filters[k];
    touchView(v); dlg.hidden = true; G.sel = null; computeOrder(); layout(); showDetail();
  };
  dlg.hidden = false; $('#vd-q').focus();
}
$('#vedit').onclick = openViewDialog;

/* ---------- rows: add (for later population) and remove ---------- */
function addRow(samePaper) {
  const anchor = samePaper ? selRow() : null, init = {};
  if (anchor) for (const c of P.columns) if (c.level === 'study' || c.name === P.pmidCol || c.name === P.studyCol) init[c.name] = anchor.cells[c.name];
  const n = Math.max(0, ...P.rows.map(r => +(/^NEW-(\d+)$/.exec(r.id)?.[1] || 0))) + 1, id = 'NEW-' + String(n).padStart(3, '0');
  const row = makeRow(P, id, anchor ? anchor.id : '', init, { at: new Date().toISOString(), by: reviewer() }); row.void = true;
  if (!anchor) { G.filters = {}; G.types.clear(); G.editedOnly = false; $('#editedonly').classList.remove('on'); }
  doOp({ rowFlag: [{ ri: row.i, key: 'void', old: true, new: false }] }); afterData();
  let k = G.order.indexOf(row.i); if (k < 0) { G.filters = {}; G.types.clear(); G.editedOnly = false; $('#editedonly').classList.remove('on'); computeOrder(); layout(); k = G.order.indexOf(row.i); }
  select(k, Math.min(G.nid, G.cols.length - 1), { quiet: true }); showDetail(); grid.focus();
  toast(`Added row ${id}${anchor ? ' under ' + (anchor.cells[P.studyCol] || anchor.id) : ''}. It is listed in cell_verify_row_changes.csv as to populate.`, ['Undo', undo]);
}
function selectedRows() { const r = range(); if (!r) return []; const out = []; for (let k = r.k0; k <= r.k1; k++) out.push(P.rows[G.order[k]]); return out; }
function removeRows(restore) {
  const rows = selectedRows().filter(r => !!r.removed === !!restore); if (!rows.length) return;
  doOp({ rowFlag: rows.map(r => ({ ri: r.i, key: 'removed', old: !restore, new: !!restore ? false : true })) }); afterData(); showDetail();
  toast(restore ? `Restored ${rows.length} row(s).` : `Removed ${rows.length} row(s): ${rows.slice(0, 4).map(r => r.id).join(', ')}${rows.length > 4 ? '…' : ''}. They are left out of the verified table.`, ['Undo', undo]);
}
function rowMenu(anchor) {
  const rows = selectedRows(), nLive = rows.filter(r => !r.removed).length, nGone = rows.length - nLive, items = [];
  if (rows.length) items.push(['Add row below (same paper)', () => addRow(true)]);
  items.push(['Add blank row at the end', () => addRow(false)]);
  if (nLive) items.push([nLive > 1 ? `Remove ${nLive} selected rows` : `Remove row ${rows.find(r => !r.removed).id}`, () => removeRows(false)]);
  if (nGone) items.push([nGone > 1 ? `Restore ${nGone} removed rows` : 'Restore this row', () => removeRows(true)]);
  menu(anchor, items);
}
$('#rowbtn').onclick = e => rowMenu(e.currentTarget);
grid.addEventListener('contextmenu', e => { const c = e.target.closest('.c'), d = G.lastDown; let k, j; if (c) { k = +c.parentNode.dataset.k; j = +c.dataset.j; } else if (d && Date.now() - d.t < 700 && d.k < G.order.length) { k = d.k; j = d.j; } else return; e.preventDefault(); if (!inRange(k, j) && !(G.sel && G.sel.k === k && G.sel.j === j)) select(k, j, { quiet: true }); const x = e.clientX, y = e.clientY; rowMenu({ getBoundingClientRect: () => ({ left: x, bottom: y }) }); });
$('#sremoved').onclick = () => { G.showRemoved = !G.showRemoved; G.sel = null; computeOrder(); layout(); showDetail(); };

/* ---------- cell highlight + cell-type filter ---------- */
const TYPES = [['confirmed', 'Confirmed', '#3E9B6A'], ['extracted', 'Extracted', '#4A86C5'], ['corrected', 'Corrected by agent', '#D98B1F'], ['review', 'Awaiting review (two values)', '#D98B1F'], ['derived', 'Derived', '#8E72C4'], ['unv', 'Pre-fill, unchecked', '#8A9499'], ['ext', 'External source', '#2B8C8C'], ['na', 'Not reported / not applicable', '#B9C0BC'], ['nl', 'Not located', '#C4122F'], ['here', 'Corrected here', '#C4122F']];
function paintTypeBtn() { const b = $('#typebtn'); b.textContent = G.types.size ? `Cell types (${G.types.size})` : 'Cell types'; b.classList.toggle('on', G.types.size > 0); }
function buildTypeMenu() {
  const m = $('#typemenu'); m.textContent = ''; computeCols(); const n = {};
  for (const r of liveRows()) for (const c of G.cols) { const t = cellType(r, c); if (t) n[t] = (n[t] || 0) + 1; if (isPending(r, c)) n.review = (n.review || 0) + 1; }
  m.append(el('div', 'tm-h', 'Show only rows that contain'));
  for (const [id, label, colour] of TYPES) { const l = el('label'); const cb = el('input'); cb.type = 'checkbox'; cb.id = 'ty-' + id; cb.checked = G.types.has(id); cb.onchange = () => { cb.checked ? G.types.add(id) : G.types.delete(id); G.sel = null; computeOrder(); layout(); showDetail(); }; const sw = el('i'); sw.style.background = colour; l.append(cb, sw, el('span', '', label), el('span', 'tm-n', String(n[id] || 0))); m.append(l); }
  const c = el('button', 'btn', 'Clear'); c.onclick = () => { G.types.clear(); computeOrder(); layout(); buildTypeMenu(); }; m.append(c);
}
$('#typebtn').onclick = e => { const m = $('#typemenu'); if (!m.hidden) { m.hidden = true; return; } buildTypeMenu(); m.hidden = false; const r = e.currentTarget.getBoundingClientRect(); m.style.left = Math.max(4, Math.min(r.left, innerWidth - m.offsetWidth - 6)) + 'px'; m.style.top = r.bottom + 3 + 'px'; };
addEventListener('mousedown', e => { const m = $('#typemenu'); if (!m.hidden && !m.contains(e.target) && e.target !== $('#typebtn')) m.hidden = true; }, true);
$('#hl').checked = !!LS.get('hl', false); grid.classList.toggle('hl', $('#hl').checked);
$('#hl').onchange = e => { grid.classList.toggle('hl', e.target.checked); LS.set('hl', e.target.checked); };

/* ---------- review queue: cells where two candidate values exist ---------- */
// kind 'corrected': the extraction agent replaced the pre-filled value (a = pre-fill, b = agent, in the table now)
// kind 'duplicate': the merge received two records for one cell (a = the other record, b = the one kept)
const R = { on: false, list: [], i: -1, filt: 'numeric' };
const nums = s => (String(s).match(/\d+(?:\.\d+)?(?:e[-+]?\d+)?/gi) || []).map(Number);
function category(a, b) { const x = nums(a), y = nums(b); if (!x.length && !y.length) return 'text'; return x.length === y.length && x.every((v, i) => v === y[i]) ? 'format' : 'numeric'; }
function buildQueue() {
  const poolCol = P.columns.find(c => /pool/i.test(c.name))?.name, groups = new Map();
  const add = (kind, row, col, a, b, f) => { const gk = [kind, row.pmid || row.id, col, a, b].join('\u0001'); let g = groups.get(gk); if (!g) groups.set(gk, g = { kind, col, a, b, rows: [], pmid: row.pmid, note: f?.note || '', quote: f?.quote || '', page: f?.page_number || '' }); if (!g.rows.includes(row.id)) g.rows.push(row.id); };
  for (const f of P.fv.values()) { if (f.status !== 'corrected') continue; const row = P.rowById.get(f.master_row_id), col = f.column_name; if (!row || !(col in row.orig)) continue; const a = f.previous_value ?? '', b = row.orig[col]; if (a === '' || a === b) continue; add('corrected', row, col, a, b, f); }
  const unq = s => s.replace(/\\(['"\\])/g, '$1');
  for (const q of P.qa || []) { const m = /^(.+?)\|(.+?): two records: (['"])(.*)\3 vs (['"])(.*)\5; last kept$/.exec(q.issue || ''); if (!m) continue; const row = P.rowById.get(m[1]), col = m[2]; if (!row || !(col in row.orig)) continue; const v1 = unq(m[4]), v2 = unq(m[6]), b = row.orig[col], a = v1 !== b ? v1 : v2; if (a === b) continue; add('duplicate', row, col, a, b, P.fv.get(vid(row.id, col))); }
  P.queue = []; P.rvByVid = new Map();
  for (const g of groups.values()) {
    const first = P.rowById.get(g.rows[0]); g.key = (g.kind === 'duplicate' ? 'D|' : 'C|') + g.rows[0] + '|' + g.col; g.cat = category(g.a, g.b); g.study = first.cells[P.studyCol] || first.pmid;
    g.pool = viewOf(P.colBy.get(g.col)) === 'results' && (!poolCol || g.rows.some(r => P.rowById.get(r).orig[poolCol])); g.idx = first.i;
    for (const r of g.rows) { const v = vid(r, g.col); if (!P.rvByVid.has(v) || g.kind === 'duplicate') P.rvByVid.set(v, g); }
    P.queue.push(g);
  }
  P.queue.sort((x, y) => (y.pool - x.pool) || (x.idx - y.idx) || x.col.localeCompare(y.col));
}
function rvState(it) { const cur = P.rowById.get(it.rows[0]).cells[it.col]; if (cur !== it.b) return cur === it.a ? 'rejected' : 'edited'; return P.log.reviews[it.key]?.decision === 'accept' ? 'accepted' : 'undecided'; }
function reviewRecords() {
  const out = []; for (const it of P.queue || []) { const st = rvState(it); if (st === 'undecided') continue; const rec = P.log.reviews[it.key], row = P.rowById.get(it.rows[0]), m = P.log.meta[vid(row.id, it.col)] || {};
    out.push({ key: it.key, kind: it.kind, pmid: it.pmid, column_name: it.col, master_row_ids: it.rows, value_a: it.a, value_b: it.b, decision: st === 'accepted' ? 'accept' : st === 'rejected' ? 'reject' : 'edit', final_value: row.cells[it.col], category: it.cat, feeds_pool: it.pool ? 'yes' : 'no', reviewer: rec?.by || m.by || reviewer(), decided_at: rec?.at || m.at || '' }); }
  return out;
}
const FILT = [['numeric', 'Numeric changes', it => it.kind === 'corrected' && it.cat === 'numeric'], ['pool', 'Numeric, feeding a pool', it => it.kind === 'corrected' && it.cat === 'numeric' && it.pool], ['text', 'Text changes', it => it.kind === 'corrected' && it.cat === 'text'], ['format', 'Format only (same numbers)', it => it.kind === 'corrected' && it.cat === 'format'], ['duplicate', 'Two records for one cell', it => it.kind === 'duplicate'], ['all', 'All', () => true]];
function setReviewList(keepItem) { const f = FILT.find(x => x[0] === R.filt) || FILT[5]; R.list = P.queue.filter(f[2]); R.i = keepItem ? R.list.indexOf(keepItem) : -1; }
function initReviewUi() {
  const sel = $('#rvfilt'); sel.textContent = ''; for (const [id, label, fn] of FILT) { const o = el('option', '', `${label} (${P.queue.filter(fn).length})`); o.value = id; sel.append(o); }
  R.filt = P.queue.some(FILT[0][2]) ? 'numeric' : 'all'; sel.value = R.filt; setReviewList(); const n = P.queue.filter(it => rvState(it) === 'undecided').length;
  $('#rvbtn').textContent = P.queue.length ? `Review (${n})` : 'Review'; $('#rvbtn').disabled = !P.queue.length; $('#rvbtn').title = P.queue.length ? 'Cells where the extraction agent changed a pre-filled value: choose which value stands' : 'No cells with two candidate values were found in this project';
}
function openReview(item) { R.on = true; $('#rvbtn').classList.add('on'); if (item && !R.list.includes(item)) { R.filt = 'all'; $('#rvfilt').value = 'all'; setReviewList(); } if (item) R.i = R.list.indexOf(item); else if (R.i < 0) { const u = R.list.findIndex(it => rvState(it) === 'undecided'); R.i = u >= 0 ? u : (R.list.length ? 0 : -1); } renderReview(); if (R.i >= 0) gotoItem(R.i); renderRows(); }
function closeReview() { R.on = false; $('#rvbtn').classList.remove('on'); renderReview(); renderRows(); grid.focus(); }
function gotoItem(i) { if (!R.list.length) return; R.i = (i + R.list.length) % R.list.length; const it = R.list[R.i]; selectVid(vid(it.rows[0], it.col)); focusCellInPdf(); renderReview(); grid.focus({ preventScroll: true }); }
function nextUndecided() { const n = R.list.length; for (let d = 1; d <= n; d++) { const j = (R.i + d) % n; if (rvState(R.list[j]) === 'undecided') return gotoItem(j); } renderReview(); toast('Every item in this list has a decision.'); }
function syncReview() { if (!R.on || !G.sel) return; const it = P.rvByVid.get(selVid()); const j = it ? R.list.indexOf(it) : -1; if (j >= 0 && j !== R.i) { R.i = j; renderReview(); } }
function decide(it, d) {
  const val = d === 'accept' ? it.b : d === 'reject' ? it.a : it.b, cells = [];
  for (const rid of it.rows) { const r = P.rowById.get(rid); if (r.cells[it.col] !== val) cells.push({ ri: r.i, col: it.col, old: r.cells[it.col], new: val }); }
  const op = { rev: { key: it.key, old: P.log.reviews[it.key] || null, new: d === 'clear' ? null : { decision: d, at: new Date().toISOString(), by: reviewer() } } }; if (cells.length) op.cells = cells;
  doOp(op); afterData(); if (d !== 'clear' && R.on) nextUndecided();
}
const curItem = () => R.on && R.i >= 0 ? R.list[R.i] : null;
function reviewKey(e) {
  const it = curItem(); if (!it || !G.sel || P.rvByVid.get(selVid()) !== it) return false; const k = e.key.toLowerCase();
  if (k === 'a') decide(it, 'accept'); else if (k === 'r') decide(it, 'reject'); else if (k === 'e') { fx.focus(); fx.select(); } else if (k === 'n') gotoItem(R.i + 1); else if (k === 'p') gotoItem(R.i - 1); else return false;
  e.preventDefault(); return true;
}
function renderReview() {
  if (!P?.queue) return; const box = $('#review'); box.hidden = !R.on; const und = P.queue.filter(it => rvState(it) === 'undecided').length; $('#rvbtn').textContent = P.queue.length ? `Review (${und})` : 'Review';
  if (!R.on) return; const it = curItem(), left = R.list.filter(x => rvState(x) === 'undecided').length;
  $('#rvpos').textContent = R.list.length ? `${R.i + 1} of ${R.list.length} · ${left} undecided` : 'Nothing in this list'; $('#rvbody').hidden = !it; if (!it) return;
  const st = rvState(it), dup = it.kind === 'duplicate', cur = P.rowById.get(it.rows[0]).cells[it.col];
  $('#rvwhat').textContent = `${it.study} · ${it.col}`; $('#rvrows').textContent = it.rows.length > 4 ? `${it.rows.slice(0, 3).join(', ')} +${it.rows.length - 3} rows` : it.rows.join(', '); $('#rvrows').title = it.rows.join(', ');
  const tags = $('#rvtags'); tags.textContent = ''; tags.append(el('span', 'pill' + (st === 'undecided' ? ' pen' : ''), st)); if (it.pool) tags.append(el('span', 'pill', 'feeds a pool')); tags.append(el('span', 'pill', dup ? 'two records' : it.cat === 'format' ? 'format only' : it.cat + ' change'));
  $('#rva-l').textContent = dup ? 'Other record' : 'Pre-filled value'; $('#rvb-l').textContent = dup ? 'Record kept by the merge' : 'Agent’s value (in the table now)';
  $('#rva-v').textContent = it.a; $('#rvb-v').textContent = it.b === '' ? '(empty)' : it.b; $('#rva').classList.toggle('pick', st === 'rejected'); $('#rvb').classList.toggle('pick', st === 'accepted');
  $('#rvrej').textContent = dup ? 'Use this record (R)' : 'Use pre-fill (R)'; $('#rvacc').textContent = dup ? 'Keep this record (A)' : 'Accept agent (A)';
  $('#rved-v').textContent = st === 'edited' ? 'Typed here: ' + cur : ''; $('#rvclr').hidden = st === 'undecided';
  const nt = [it.page ? 'p.' + String(it.page).replace(/\.0$/, '') : '', it.quote ? '“' + it.quote + '”' : '', it.note ? 'Agent note: ' + it.note : ''].filter(Boolean).join('  ·  '); $('#rvnote').textContent = nt; $('#rvnote').title = nt;
}
$('#rvbtn').onclick = () => R.on ? closeReview() : openReview(); $('#rvclose').onclick = closeReview;
$('#rvprev').onclick = () => gotoItem(R.i - 1); $('#rvnext').onclick = () => gotoItem(R.i + 1); $('#rvskip').onclick = nextUndecided;
$('#rvfilt').onchange = e => { R.filt = e.target.value; setReviewList(); const u = R.list.findIndex(it => rvState(it) === 'undecided'); R.i = u >= 0 ? u : (R.list.length ? 0 : -1); if (R.i >= 0) gotoItem(R.i); else renderReview(); };
$('#rvacc').onclick = () => curItem() && decide(curItem(), 'accept'); $('#rvrej').onclick = () => curItem() && decide(curItem(), 'reject');
$('#rvedit').onclick = () => { const it = curItem(); if (!it) return; selectVid(vid(it.rows[0], it.col)); fx.focus(); fx.select(); }; $('#rvclr').onclick = () => curItem() && decide(curItem(), 'clear');

/* ---------- settings ---------- */
function buildSettings() {
  $('#reviewer').value = reviewer(); const gm = $('#gmap'); gm.textContent = '';
  for (const g of Object.values(P.groups)) { const c = P.columns.find(c => c.group_id === g.id); const row = el('div', 'g'); const sw = el('span', 'sw'); sw.style.background = g.colour; const s = el('select'); s.id = 'gv-' + g.id; s.setAttribute('aria-label', 'View for ' + g.name); for (const [v, t] of [['definitions', 'Definitions'], ['results', 'Results'], ['keys', 'All columns only']]) { const o = el('option', '', t); o.value = v; s.append(o); } s.value = viewOf(c); s.onchange = () => { P.log.view_map[g.id] = s.value; changed(); layout(); }; row.append(sw, el('span', '', `${g.name} (${P.columns.filter(c => c.group_id === g.id).length})`), s); gm.append(row); }
  $('#projinfo').textContent = `${P.name} · ${P.rows.length} rows, ${P.columns.length} columns, ${P.ann.size} extraction highlights, ${P.pdfs.length} PDFs. Master: ${P.base || './'} · PDFs: ${P.annRoot || './'} · Source: ${P.io.where}` + (P.warnings.length ? '\nNotes: ' + P.warnings.join('; ') : ''); $('#projinfo').style.whiteSpace = 'pre-wrap';
  $('#fontstate').textContent = fontState;
}
$('#setbtn').onclick = () => { $('#papers').hidden = true; $('#settings').hidden = !$('#settings').hidden; if (!$('#settings').hidden) buildSettings(); };
$('#sclose').onclick = () => $('#settings').hidden = true;
$('#reviewer').addEventListener('change', e => LS.set('reviewer', e.target.value.trim())); $('#reviewer').addEventListener('keydown', e => e.stopPropagation());
$('#closeproj').onclick = async () => { if (P) await save(); location.reload(); };

/* ---------- toolbar wiring ---------- */
document.querySelectorAll('#views button').forEach(b => b.onclick = () => setView(b.dataset.v));
$('#editedonly').onclick = e => { G.editedOnly = !G.editedOnly; e.currentTarget.classList.toggle('on', G.editedOnly); G.sel = null; computeOrder(); layout(); showDetail(); };
$('#clearf').onclick = () => { G.filters = {}; G.sort = null; G.types.clear(); computeOrder(); layout(); };
$('#undo').onclick = undo; $('#redo').onclick = redo; $('#export').onclick = exportFiles;
$('#gutter').addEventListener('mousedown', e => { e.preventDefault(); const L = $('#left'), x0 = e.clientX, w0 = L.offsetWidth; const mv = ev => { L.style.flexBasis = Math.max(280, Math.min(innerWidth - 270, w0 + ev.clientX - x0)) + 'px'; }; const up = () => { removeEventListener('mousemove', mv); removeEventListener('mouseup', up); LS.set('split', L.style.flexBasis); renderRows(); }; addEventListener('mousemove', mv); addEventListener('mouseup', up); });

/* ---------- typeface: Meta from disk when present, otherwise the bundled fallback ---------- */
let fontState = 'Using the fallback typeface (Fira Sans). Put meta-normal.ttf and Meta-Bold.otf in a "fonts" folder inside the project to use Meta.';
async function loadFonts(io) {
  const reg = async (family, bytes, weight) => { const f = new FontFace(family, bytes, { weight }); await f.load(); document.fonts.add(f); };
  const tries = [];
  const files = P?.files || []; const pick = re => files.find(f => re.test(f.split('/').pop()));
  const n = pick(/^meta[-_ ]?(normal|regular|book)\.(ttf|otf|woff2?)$/i), b = pick(/^meta[-_ ]?bold\.(ttf|otf|woff2?)$/i);
  if (n) tries.push(['Meta', () => io.readBytes(n), '400']); if (b) tries.push(['Meta Bold', () => io.readBytes(b), '700'], ['Meta', () => io.readBytes(b), '700']);
  if (desktop?.fs && !n) tries.push(['Meta', () => desktop.fs.readFile('~/Downloads/Meta-Font 2/Meta-Font/meta-normal.ttf'), '400']);
  if (desktop?.fs && !b) tries.push(['Meta Bold', () => desktop.fs.readFile('~/Downloads/Meta-Bold.otf'), '700'], ['Meta', () => desktop.fs.readFile('~/Downloads/Meta-Bold.otf'), '700']);
  let ok = 0; for (const [fam, get, w] of tries) { try { const d = await get(); await reg(fam, d.buffer ? d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength) : d, w); ok++; } catch {} }
  if (ok) fontState = 'Meta loaded from this computer.';
}

/* ---------- start ---------- */
const sayStart = m => $('#startmsg').textContent = m;
async function start(io) {
  try {
    P = await loadProject(io, sayStart);
    G.w = LS.get('w:' + projKey(P), {}); const sp = LS.get('split', null); if (sp) $('#left').style.flexBasis = sp;
    $('#start').hidden = true; $('#app').hidden = false; $('#proj').textContent = P.name; $('#proj').title = P.io.where; document.title = 'cell-verify';
    buildQueue(); initReviewUi(); restoreUi(); computeOrder(); layout(); G.ready = true; renderViewBtns(); if (G.pendingView) { const pv = G.pendingView; G.pendingView = null; setView(pv); } G.lastUi = JSON.stringify(uiState()); showDetail(); paintSave(); $('#sedit').textContent = countEdits() + ' corrected cell(s)';
    if (G.order.length) { select(0, Math.min(1, G.cols.length - 1), { quiet: true }); showDetail(); openPdf(P.pdfFor(P.rows[G.order[0]].pmid)).then(() => showDetail()); } grid.focus();
    if (P.warnings.length) toast(P.warnings[0]);
    loadFonts(io).catch(() => {});
    if (io instanceof DeskIO) { const r = [io.root, ...LS.get('recent', []).filter(x => x !== io.root)].slice(0, 6); LS.set('recent', r); }
  } catch (e) { P = null; sayStart(e.message || String(e)); console.error(e); }
}
$('#pickbtn').onclick = () => $('#pick').click();
{ const h = $('#presets'); for (const p of PRESETS) { const d = el('div'); d.append(el('b', '', p.name + ': '), el('span', 'mono', p.root)); h.append(d); } }
$('#pick').addEventListener('change', e => { if (e.target.files.length) start(new PickedIO(e.target.files)); });
function drawIcon() { const c = el('canvas'); c.width = c.height = 256; const x = c.getContext('2d'); x.fillStyle = '#191D21'; x.beginPath(); x.roundRect(8, 8, 240, 240, 48); x.fill(); x.fillStyle = '#fff'; x.fillRect(40, 56, 80, 144); x.fillStyle = '#F6B26B'; x.fillRect(40, 104, 80, 28); x.fillStyle = '#EEF0EE'; x.fillRect(136, 56, 80, 144); x.fillStyle = '#FFD966'; x.fillRect(148, 108, 56, 20); x.strokeStyle = '#C4122F'; x.lineWidth = 10; x.beginPath(); x.moveTo(120, 118); x.lineTo(148, 118); x.stroke(); return c.toDataURL('image/png'); }
(async () => {
  use('downloads').then(d => downloads = d);
  desktop = await use('desktop');
  if (desktop?.fs) {
    desktop.app?.dock?.setIcon(drawIcon()).catch(() => {});
    $('#open-desktop').hidden = false; $('#ob-title').textContent = 'Or pick a folder for a read-only session'; $('#pickbtn').classList.remove('pri');
    const rec = LS.get('recent', []); $('#rootpath').value = rec[0] || PRESETS[0]?.root || ''; for (const r of rec) { const b = el('button', '', r); b.onclick = () => { $('#rootpath').value = r; openDesk(); }; $('#recents').append(b); }
    for (const p of PRESETS) if (!rec.includes(p.root)) { const b = el('button', '', p.name + ' — ' + p.root); b.onclick = () => { $('#rootpath').value = p.root; openDesk(); }; $('#recents').append(b); }
    const openDesk = async () => { const v = $('#rootpath').value.trim(); if (!v) return sayStart('Enter or choose the project folder first.'); try { if (!(await desktop.fs.exists(v))) return sayStart('That folder does not exist: ' + v); } catch (e) { return sayStart(/EPERM/.test(e.message) ? 'cell-verify needs file access to open a project. Allow it in the permission prompt, then press Open again.' : e.message); } start(new DeskIO(desktop.fs, v)); };
    $('#opendesk').onclick = openDesk; $('#rootpath').addEventListener('keydown', e => { if (e.key === 'Enter') openDesk(); });
    $('#choose').onclick = async () => {
      try {
        const plat = await desktop.os.platform();
        const cmd = plat === 'darwin' ? `osascript -e 'POSIX path of (choose folder with prompt "Choose the project folder")'` : plat === 'win32' ? `powershell -NoProfile -Command "Add-Type -AssemblyName System.Windows.Forms; $d=New-Object System.Windows.Forms.FolderBrowserDialog; if($d.ShowDialog() -eq 'OK'){$d.SelectedPath}"` : `zenity --file-selection --directory`;
        const r = await desktop.childProcess.exec(cmd, { timeout: 300000 }); const path = r.stdout.trim(); if (path) { $('#rootpath').value = path; openDesk(); }
      } catch (e) { sayStart('Could not open the folder chooser. Paste the folder path instead.'); }
    };
  } else if (desktop?.install) {
    const st = await desktop.install.state().catch(() => 'unavailable'); const b = $('#install');
    if (st === 'available' || (st === 'installed' && desktop.install.open)) { b.hidden = false; b.textContent = st === 'installed' ? 'Open the desktop app' : 'Install as app (saves into the project)'; b.onclick = () => desktop.install[st === 'installed' ? 'open' : 'request']().catch(() => {}); }
  }
})();
