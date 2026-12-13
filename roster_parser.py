"""Multi-format roster & embedded photo extractor.
Supports: .xlsx, .xls, .csv, .numbers, .pdf, .doc, .docx
Extracts fields: name, reg, year, dept, section, phone, email + embedded/referenced photos.
"""
import base64
import csv
import io
import re
import subprocess
import tempfile
import zipfile
from pathlib import Path

import config

REG_RE = re.compile(r'^[A-Z0-9]{4,20}$')
IMG_EXTS = {'.jpg', '.jpeg', '.png', '.webp'}


def _clean(v):
    if isinstance(v, float) and v.is_integer():
        v = int(v)
    return '' if v is None else str(v).strip()


def _find_cols(header):
    H = [str(h or '').strip().lower() for h in header]
    col = lambda *keys: next((i for i, h in enumerate(H) if any(k in h for k in keys)), -1)
    return {
        'reg': col('reg', 'roll'),
        'name': col('name'),
        'year': col('year'),
        'dept': col('dept', 'department', 'branch'),
        'section': col('section', 'sec'),
        'phone': col('phone', 'mobile', 'contact', 'tel'),
        'email': col('mail', 'email'),
        'photo': col('photo', 'image', 'pic', 'avatar'),
        'team': col('team_no', 'team no', 'team', 'group', 'grp'),
    }


def _photo_from_cell(val):
    s = _clean(val)
    if not s:
        return None
    if s.startswith('data:image/') and ';base64,' in s:
        try:
            return base64.b64decode(s.split(';base64,', 1)[1])
        except Exception:
            return None
    p = Path(s)
    if p.suffix.lower() in IMG_EXTS:
        for candidate in (p, config.PHOTOS / p.name):
            if candidate.exists() and candidate.is_file():
                return candidate.read_bytes()
    return None


def _parse_xlsx(data: bytes):
    import openpyxl
    wb = openpyxl.load_workbook(io.BytesIO(data), data_only=True)
    ws = wb.worksheets[0]
    rows = [[_clean(c) for c in r] for r in ws.iter_rows(values_only=True)]
    row_images = {}
    for img in getattr(ws, '_images', []):
        try:
            anchor = getattr(img, 'anchor', None)
            row_idx = anchor._from.row if hasattr(anchor, '_from') else None
            if row_idx is not None and row_idx not in row_images:
                row_images[row_idx] = img._data()
        except Exception:
            continue
    return rows, row_images


def _parse_csv(data: bytes):
    rows = [[_clean(c) for c in r] for r in csv.reader(io.StringIO(data.decode('utf-8-sig', 'replace')))]
    return rows, {}


def _parse_xls(data: bytes):
    import pandas as pd
    df = pd.read_excel(io.BytesIO(data), dtype=str).fillna('')
    rows = [[_clean(c) for c in df.columns.tolist()]]
    for _, r in df.iterrows():
        rows.append([_clean(v) for v in r.tolist()])
    return rows, {}


def _parse_numbers(data: bytes):
    from numbers_parser import Document
    with tempfile.NamedTemporaryFile(suffix='.numbers', delete=True) as tmp:
        tmp.write(data)
        tmp.flush()
        doc = Document(tmp.name)
        table = doc.sheets[0].tables[0]
        rows = [[_clean(c) for c in r] for r in table.rows(values_only=True)]

    # Apple Numbers stores embedded images under Data/ inside the zip package
    zip_imgs = []
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as zf:
            for name in sorted(zf.namelist()):
                if name.startswith('Data/') and Path(name).suffix.lower() in IMG_EXTS:
                    zip_imgs.append(zf.read(name))
    except Exception:
        pass

    row_images = {}
    if zip_imgs and len(rows) > 1:
        for idx, raw in enumerate(zip_imgs):
            if idx + 1 < len(rows):
                row_images[idx + 1] = raw
    return rows, row_images


def _parse_docx_bytes(data: bytes):
    import docx
    doc = docx.Document(io.BytesIO(data))
    rows = []
    row_images = {}
    if doc.tables:
        tbl = doc.tables[0]
        for r_idx, row in enumerate(tbl.rows):
            rows.append([_clean(cell.text) for cell in row.cells])
            for cell in row.cells:
                if r_idx in row_images:
                    break
                for el in cell._element.iter():
                    tag = el.tag.split('}')[-1]
                    if tag in ('blip', 'imagedata'):
                        for attr, rid in el.attrib.items():
                            if attr.endswith('embed') or attr.endswith('id'):
                                part = doc.part.related_parts.get(rid)
                                if part is not None:
                                    row_images[r_idx] = part.blob
                                    break
                    if r_idx in row_images:
                        break
    else:
        for line in doc.paragraphs:
            txt = _clean(line.text)
            if txt:
                rows.append([_clean(p) for p in re.split(r'\s*\|\s*|\t+|,', txt)])
    return rows, row_images


def _parse_doc(data: bytes):
    with tempfile.TemporaryDirectory() as td:
        src = Path(td) / 'input.doc'
        dst = Path(td) / 'input.docx'
        src.write_bytes(data)
        subprocess.run(['textutil', '-convert', 'docx', str(src), '-output', str(dst)], check=True)
        return _parse_docx_bytes(dst.read_bytes())


def _parse_pdf(data: bytes):
    import fitz
    doc = fitz.open(stream=data, filetype='pdf')
    rows = []
    row_images = {}

    for page in doc:
        page_imgs = []
        for info in page.get_images(full=True):
            xref = info[0]
            try:
                base = doc.extract_image(xref)
                raw = base.get('image')
                rects = page.get_image_rects(xref)
                if raw and rects:
                    cy = (rects[0].y0 + rects[0].y1) / 2.0
                    page_imgs.append((cy, raw))
            except Exception:
                continue

        tables = page.find_tables()
        if tables and tables.tables:
            for tbl in tables.tables:
                extracted = tbl.extract()
                tbl_rows = getattr(tbl, 'rows', None) or []
                for idx, r in enumerate(extracted):
                    cleaned = [_clean(c).replace('\n', ' ') for c in r]
                    if not any(cleaned):
                        continue
                    r_idx = len(rows)
                    rows.append(cleaned)
                    if idx < len(tbl_rows):
                        y0, y1 = tbl_rows[idx].bbox[1], tbl_rows[idx].bbox[3]
                        for cy, raw in page_imgs:
                            if y0 - 6 <= cy <= y1 + 6:
                                row_images[r_idx] = raw
                                break
        else:
            for line in page.get_text('text').splitlines():
                parts = [_clean(p) for p in re.split(r'\t+|\s{2,}|,', line) if _clean(p)]
                if len(parts) >= 2:
                    rows.append(parts)

    return rows, row_images


def parse_registration_file(filename: str, data: bytes):
    ext = Path(filename or '').suffix.lower()
    if ext == '.xlsx':
        rows, row_images = _parse_xlsx(data)
    elif ext == '.xls':
        rows, row_images = _parse_xls(data)
    elif ext == '.csv':
        rows, row_images = _parse_csv(data)
    elif ext == '.numbers':
        rows, row_images = _parse_numbers(data)
    elif ext == '.docx':
        rows, row_images = _parse_docx_bytes(data)
    elif ext == '.doc':
        rows, row_images = _parse_doc(data)
    elif ext == '.pdf':
        rows, row_images = _parse_pdf(data)
    else:
        raise ValueError('Unsupported file format')

    rows = rows[:5001]
    if len(rows) < 2:
        raise ValueError('The file has no data rows')

    cols = _find_cols(rows[0])
    if cols['reg'] < 0 or cols['name'] < 0:
        raise ValueError('The file needs at least a register number column and a name column')

    pick = lambda r, k: (r[cols[k]] if 0 <= cols[k] < len(r) else '')[:120]
    records = []
    photo_items = []

    for idx, r in enumerate(rows[1:], start=1):
        reg = re.sub(r'\s+', '', pick(r, 'reg')).upper()
        name = pick(r, 'name')
        if not REG_RE.match(reg) or not name:
            continue
        records.append({
            'reg': reg,
            'name': name,
            'year': pick(r, 'year'),
            'dept': pick(r, 'dept'),
            'section': pick(r, 'section'),
            'phone': pick(r, 'phone'),
            'email': pick(r, 'email'),
            'team_no': pick(r, 'team'),
            # a link in the Photo column (e.g. Google Drive); downloaded by drive_photos.py
            'photo_link': (lambda v: v if v.lower().startswith(('http://', 'https://')) else '')(
                _clean(r[cols['photo']]) if 0 <= cols['photo'] < len(r) else ''),
        })
        raw_img = row_images.get(idx)
        if raw_img is None and cols['photo'] >= 0 and cols['photo'] < len(r):
            raw_img = _photo_from_cell(r[cols['photo']])
        if raw_img:
            photo_items.append((f'{reg}.jpg', raw_img))

    return records, photo_items
