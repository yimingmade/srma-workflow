
"""srma annotate tools: highlight extracted values directly on canonical PDF copies, colour = column group.
Usage:
    import sys; sys.path.insert(0, '<analysis dir>/code'); import annotate_tools as at
    at.find('39172949', 'SCT') -> [(page_index, rect), ...]              # text search with normalisation fallbacks
    aid = at.annotate('39172949', page_index, 'exact text on page', column='Hazard Ratio (95% CI)',
                      value='0.989 (0.978 to 1.001)', rows=['M0123'], agent='A1')   # or rects=[fitz.Rect,...]
    aid = at.annotate_bbox('39172949', page_index, (x0,y0,x1,y1), ...)     # page fractions, top-left origin (image tables)
    at.render('39172949', page_index, '/tmp/check.png', clip=(0,0.4,1,0.7)) # visual check (keep renders OUT of host folders)
    at.delete('39172949', aid)                                             # remove a wrong annotation
    at.write_values('39172949', records)                                   # per-paper value records (see SKILL.md)
Ledger: master-data-extract-annotate/_ledger/{pmid}.jsonl ; values: master-data-extract-annotate/_values/{pmid}.json
"""
import os, re, json, datetime, unicodedata
import fitz, pandas as pd
# Project folders: set SRMA_PROJECT (the analysis folder) and, if needed, SRMA_ANNOTATED before importing.
NR=os.path.join(os.path.expanduser(os.environ.get('SRMA_PROJECT', os.getcwd())), '')
ANN=NR+os.environ.get('SRMA_ANNOTATED', 'fulltext-annotated/')
MD=NR+'master-data-extract-annotate/'
OPACITY=0.40
_dd=pd.read_csv(MD+'data_dictionary.csv'); COL2G=dict(zip(_dd.column,_dd.group_id)); G2HEX=dict(zip(_dd.group_id,_dd.colour_hex)); G2NAME=dict(zip(_dd.group_id,_dd.group_name))
_can=pd.read_csv(MD+'canonical_pdfs.csv',dtype={'pmid':str}); CANON=dict(zip(_can.pmid,_can.rel))
os.makedirs(MD+'_ledger',exist_ok=True); os.makedirs(MD+'_values',exist_ok=True)
def hex2rgb(h): h=h.lstrip('#'); return tuple(int(h[i:i+2],16)/255 for i in (0,2,4))
def pdf_path(pmid): return ANN+CANON[str(pmid)]
def open_doc(pmid): return fitz.open(pdf_path(pmid))
def n_pages(pmid):
    with open_doc(pmid) as d: return len(d)
def page_text(pmid,page):
    with open_doc(pmid) as d: return d[page].get_text()
def _variants(t):
    t=' '.join(str(t).split()); v=[t]
    for a,b in [('±','6'),('±','+/-'),('–','-'),('−','-'),('-','–'),(' (','('),('µ','m'),('fi','ﬁ'),('fl','ﬂ')]:
        if a in t: v.append(t.replace(a,b))
    return list(dict.fromkeys(v))
def find(pmid,text,pages=None):
    out=[]
    with open_doc(pmid) as d:
        for i in (pages if pages is not None else range(len(d))):
            for v in _variants(text):
                q=d[i].search_for(v,quads=True)
                if q: out.append((i,q)); break
    return out
def _ledger_path(pmid): return MD+f'_ledger/{pmid}.jsonl'
def ledger(pmid):
    p=_ledger_path(pmid)
    return [json.loads(l) for l in open(p)] if os.path.exists(p) else []
def _next_id(pmid):
    L=ledger(pmid); n=max([int(x['annotation_id'].split('-')[1]) for x in L],default=0)+1
    return f'A{pmid}-{n:04d}'
def _save(doc,path):
    try: doc.saveIncr()
    except Exception:
        tmp=path+'.tmp_save.pdf'; doc.save(tmp,garbage=0,deflate=True); doc.close(); os.replace(tmp,path); return
    doc.close()
def _add(pmid,page,quads_or_rects,column,value,rows,quote,method,agent,note):
    if column not in COL2G: raise ValueError(f'unknown column: {column}')
    g=COL2G[column]
    if g=='G0': raise ValueError('G0 columns are not annotated')
    path=pdf_path(pmid); doc=fitz.open(path); pg=doc[page]; aid=_next_id(pmid)
    annot=pg.add_highlight_annot(quads_or_rects)
    annot.set_colors(stroke=hex2rgb(G2HEX[g])); annot.set_opacity(OPACITY)
    rows=[rows] if isinstance(rows,str) else list(rows)
    annot.set_info(title=f'{G2NAME[g]} | {column}',content=f'{column}: {value} | rows: {",".join(rows)} | id: {aid}',subject=aid)
    annot.update(opacity=OPACITY)
    doc.xref_set_key(annot.xref,'NM',fitz.get_pdf_str(aid))
    rects=[]
    for q in (quads_or_rects if isinstance(quads_or_rects,(list,tuple)) else [quads_or_rects]):
        r=q.rect if hasattr(q,'rect') else fitz.Rect(q); rects.append([round(r.x0,2),round(r.y0,2),round(r.x1,2),round(r.y1,2)])
    under=quote if quote is not None else ' '.join(pg.get_textbox(fitz.Rect(*r)).split() for r in rects for _ in [0]) if False else (quote or ' '.join(' '.join(pg.get_textbox(fitz.Rect(*r)).split()) for r in rects))
    W,H=pg.rect.width,pg.rect.height; xref=annot.xref
    _save(doc,path)
    rec=dict(annotation_id=aid,pmid=str(pmid),pdf_rel=CANON[str(pmid)],page_index=page,page_number=page+1,page_width=W,page_height=H,rects=rects,
             column=column,group_id=g,group_name=G2NAME[g],colour_hex=G2HEX[g],opacity=OPACITY,value=str(value),rows=rows,quote=under,method=method,
             agent=agent,note=note,pdf_xref=xref,created=datetime.datetime.now().isoformat(timespec='seconds'),status='active')
    with open(_ledger_path(pmid),'a') as f: f.write(json.dumps(rec,ensure_ascii=False)+'\n')
    return aid
def annotate(pmid,page,text=None,*,column,value,rows,rects=None,quote=None,agent='lead',note='',occurrence=0):
    """Highlight `text` on page (0-based). occurrence = which match on that page (0 = first; 'all' = every match)."""
    if rects is None:
        hits=find(pmid,text,pages=[page])
        if not hits: raise ValueError(f'text not found on page {page}: {text!r}')
        q=hits[0][1]; q=q if occurrence=='all' else [q[occurrence]] if not isinstance(q[0],(list,tuple)) else q
        if occurrence!='all':
            # merge multi-line match: search_for returns one quad per line of a single hit only when the hit wraps;
            # keep all quads whose text belongs to the first hit
            q=_first_hit_quads(pmid,page,text,hits[0][1],occurrence)
        return _add(pmid,page,q,column,value,rows,quote if quote is not None else text,'text_search',agent,note)
    return _add(pmid,page,rects,column,value,rows,quote,'rects',agent,note)
def _first_hit_quads(pmid,page,text,quads,occurrence):
    # PyMuPDF returns quads per matched line; a wrapped hit gives consecutive quads. Group by matching text length.
    target=len(' '.join(str(text).split()).replace(' ',''))
    groups=[]; cur=[]; got=0
    with open_doc(pmid) as d:
        pg=d[page]
        for q in quads:
            t=pg.get_textbox(q.rect).replace(' ','').replace('\n','')
            cur.append(q); got+=len(t)
            if got>=target*0.9: groups.append(cur); cur=[]; got=0
        if cur: groups.append(cur)
    return groups[min(occurrence,len(groups)-1)]
def annotate_bbox(pmid,page,bbox_frac,*,column,value,rows,quote,agent='lead',note=''):
    """Image-only content: bbox as page fractions (x0,y0,x1,y1), top-left origin. Always render() afterwards to check placement."""
    with open_doc(pmid) as d: W,H=d[page].rect.width,d[page].rect.height
    x0,y0,x1,y1=bbox_frac; r=fitz.Rect(x0*W,y0*H,x1*W,y1*H)
    return _add(pmid,page,[r],column,value,rows,quote,'bbox',agent,note)
def delete(pmid,aid):
    path=pdf_path(pmid); doc=fitz.open(path); done=False
    for pg in doc:
        for a in pg.annots() or []:
            if a.info.get('subject')==aid:
                pg.delete_annot(a); done=True; break
        if done: break
    _save(doc,path)
    L=ledger(pmid)
    for x in L:
        if x['annotation_id']==aid: x['status']='deleted'
    with open(_ledger_path(pmid),'w') as f:
        for x in L: f.write(json.dumps(x,ensure_ascii=False)+'\n')
    return done
def render(pmid,page,out_png,clip=None,dpi=110):
    with open_doc(pmid) as d:
        pg=d[page]; cl=None
        if clip: W,H=pg.rect.width,pg.rect.height; cl=fitz.Rect(clip[0]*W,clip[1]*H,clip[2]*W,clip[3]*H)
        pg.get_pixmap(dpi=dpi,clip=cl,annots=True).save(out_png)
    return out_png
def write_values(pmid,records):
    """records: list of dicts {rows:[...] or 'ALL', column, value, status, previous_value, page_number, quote, annotation_ids:[...], note}"""
    with open(MD+f'_values/{pmid}.json','w') as f: json.dump(records,f,ensure_ascii=False,indent=1)
def rows_for(pmid):
    M=pd.read_csv(MD+'master_prefill.csv',dtype=str); return M[M.PMID==str(pmid)]
STATUSES={'confirmed','corrected','extracted','derived','not_reported','not_applicable','external_source','not_located'}
NEEDS_ANN={'confirmed','corrected','extracted','derived'}
def validate_values(pmid):
    """Check _values/{pmid}.json against the ledger and the PDF. Returns list of problems (empty = OK)."""
    p=MD+f'_values/{pmid}.json'
    if not os.path.exists(p): return ['no values file']
    recs=json.load(open(p)); L={x['annotation_id']:x for x in ledger(pmid) if x['status']=='active'}
    rows=set(rows_for(pmid).master_row_id); prob=[]
    with open_doc(pmid) as d: nm={a.info.get('subject') for pg in d for a in (pg.annots() or [])}
    for i,r in enumerate(recs):
        for k in ['rows','column','value','status']:
            if k not in r: prob.append(f'rec {i}: missing {k}')
        if r.get('column') not in COL2G or COL2G.get(r.get('column'))=='G0': prob.append(f'rec {i}: bad column {r.get("column")}')
        if r.get('status') not in STATUSES: prob.append(f'rec {i}: bad status {r.get("status")}')
        rr=r.get('rows'); 
        if rr!='ALL' and not set(rr if isinstance(rr,list) else [rr])<=rows: prob.append(f'rec {i}: unknown rows {rr}')
        ids=r.get('annotation_ids') or []
        if r.get('status') in NEEDS_ANN and not ids: prob.append(f'rec {i} ({r.get("column")}): status {r.get("status")} but no annotation')
        for a in ids:
            if a not in L: prob.append(f'rec {i}: annotation {a} not active in ledger')
            elif a not in nm: prob.append(f'rec {i}: annotation {a} missing from PDF')
            elif L[a]['column']!=r.get('column') and not r.get('status')=='derived': prob.append(f'rec {i}: annotation {a} column {L[a]["column"]} != {r.get("column")}')
    return prob

