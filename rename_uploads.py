"""Rename photos uploaded through the registration form to REGISTERNO.jpg
and build data/photo_map.csv for prepare_photos.py.

How a file is matched to a student (in this order):
  1. data/manual_matches.csv  (columns: file_name,register_no) - your own fixes
  2. a register number from students.csv appears in the file name
  3. the student's name matches the file name. Google Forms usually puts the
     uploader's name in the file name, like 'Photo (File responses) - Name.jpg'

What it does with the files in data/raw_uploads:
  - saves each matched photo as REGISTERNO.jpg (a real JPG, rotated upright)
  - moves the original files into data/raw_uploads/_originals (nothing is deleted)
  - if a student uploaded twice, the newest file is used
  - lists everything it could not match in data/rename_report.csv

Usage:
  python rename_uploads.py --dry-run     show what would happen, change nothing
  python rename_uploads.py               rename the files and write photo_map.csv
Then:
  python prepare_photos.py
"""
import argparse
import difflib
import re
import shutil
import cv2
import numpy as np
import pandas as pd
import config

RAW = config.DATA / 'raw_uploads'
ORIGINALS = RAW / '_originals'
MAP = config.DATA / 'photo_map.csv'
MANUAL = config.DATA / 'manual_matches.csv'
REPORT = config.DATA / 'rename_report.csv'
EXTS = {'.jpg', '.jpeg', '.png', '.webp', '.bmp', '.heic', '.heif'}
FUZZY_MIN = 0.85    # how similar a name must be to count as a spelling variant
FUZZY_GAP = 0.05    # best match must beat the second best by this much


def norm(text):
    text = re.sub(r'[^a-z\s]', ' ', str(text).lower())
    return ' '.join(text.split())


def name_part(stem):
    """Google Forms names files 'Question title - Uploader name'."""
    part = stem.rsplit(' - ', 1)[-1]
    part = re.sub(r'\(\d+\)\s*$', '', part)      # trailing (1), (2)
    return norm(part)


def match_by_reg(stem, regs):
    text = stem.upper()
    hits = [r for r in regs if r in text]
    if not hits:
        return None
    hits.sort(key=len, reverse=True)
    if len(hits) > 1 and len(hits[0]) == len(hits[1]):
        return None
    return hits[0]


def match_by_name(cand, names):
    """names: list of (register_no, normalised name). Returns (reg, method, note)."""
    if not cand:
        return None, '', 'no name in the file name'
    ctoks = set(cand.split())
    exact = [r for r, n in names if n and set(n.split()) == ctoks]
    if len(exact) == 1:
        return exact[0], 'name_exact', ''
    if len(exact) > 1:
        return None, '', 'ambiguous: several students share this name'
    inside = [r for r, n in names if n and set(n.split()) <= ctoks]
    if len(inside) == 1:
        return inside[0], 'name_contained', ''
    if len(inside) > 1:
        return None, '', 'ambiguous: ' + ', '.join(inside[:4])
    scored = sorted(((difflib.SequenceMatcher(None, cand, n).ratio(), r)
                     for r, n in names if n), reverse=True)
    if scored and scored[0][0] >= FUZZY_MIN and (
            len(scored) == 1 or scored[0][0] - scored[1][0] >= FUZZY_GAP):
        return scored[0][1], 'name_fuzzy', f'similarity {scored[0][0]:.2f}, please check'
    return None, '', 'no matching name'


def read_image(path):
    # imdecode copes with file names that have unusual characters
    data = np.fromfile(str(path), dtype=np.uint8)
    return cv2.imdecode(data, cv2.IMREAD_COLOR) if data.size else None


def park(path):
    """Move a file into _originals without overwriting anything."""
    ORIGINALS.mkdir(parents=True, exist_ok=True)
    dest = ORIGINALS / path.name
    i = 1
    while dest.exists():
        dest = ORIGINALS / f'{path.stem}_{i}{path.suffix}'
        i += 1
    shutil.move(str(path), str(dest))


def main(dry_run):
    RAW.mkdir(parents=True, exist_ok=True)
    students = pd.read_csv(config.STUDENTS_CSV, dtype=str)
    students['register_no'] = students['register_no'].str.strip().str.upper()
    regs = list(students['register_no'])
    names = [(r, norm(n)) for r, n in zip(regs, students['name'].fillna(''))]

    manual = {}
    if MANUAL.exists():
        m = pd.read_csv(MANUAL, dtype=str)
        manual = {str(a).strip(): str(b).strip().upper()
                  for a, b in zip(m['file_name'], m['register_no'])}

    files = sorted(p for p in RAW.glob('*') if p.is_file() and p.suffix.lower() in EXTS)
    report, by_reg = [], {}

    for p in files:
        reg, method, note = None, '', ''
        if p.name in manual:
            reg, method = manual[p.name], 'manual'
            if reg not in regs:
                reg, note = None, 'manual register number is not in students.csv'
        else:
            reg = match_by_reg(p.stem, regs)
            if reg:
                method = 'reg_in_name'
            else:
                reg, method, note = match_by_name(name_part(p.stem), names)
        if reg:
            by_reg.setdefault(reg, []).append((p, method, note))
        else:
            report.append({'original_name': p.name, 'register_no': '', 'method': '',
                           'status': 'UNMATCHED', 'note': note or 'no match'})

    map_rows = []
    for reg, items in sorted(by_reg.items()):
        items.sort(key=lambda t: t[0].stat().st_mtime, reverse=True)   # newest first
        (win, method, note), losers = items[0], items[1:]
        target = RAW / f'{reg}.jpg'

        for lp, lm, _ in losers:
            report.append({'original_name': lp.name, 'register_no': reg, 'method': lm,
                           'status': 'older duplicate, not used', 'note': ''})
            if not dry_run:
                park(lp)

        if win.name == target.name:
            status, ok = 'already named', True
        elif dry_run:
            status, ok = 'would rename', True
        else:
            img = read_image(win)
            if img is None:
                status, ok = 'UNREADABLE', False
                note = 'cannot open this image (HEIC? convert it to JPG)'
            else:
                if target.exists():
                    park(target)
                cv2.imwrite(str(target), img, [cv2.IMWRITE_JPEG_QUALITY, 95])
                park(win)
                status, ok = 'renamed', True
        report.append({'original_name': win.name, 'register_no': reg, 'method': method,
                       'status': status, 'note': note})
        if ok:
            map_rows.append({'file_name': target.name, 'register_no': reg})

    pd.DataFrame(report).to_csv(REPORT, index=False)
    if not dry_run:
        pd.DataFrame(map_rows, columns=['file_name', 'register_no']).to_csv(MAP, index=False)

    bad = [r for r in report if r['status'] in ('UNMATCHED', 'UNREADABLE')]
    fuzzy = [r for r in report if r['method'] == 'name_fuzzy']
    have = {r['register_no'] for r in map_rows}
    print(f"{'DRY RUN: ' if dry_run else ''}{len(map_rows)} photos matched to students, "
          f"{len(bad)} need attention")
    print(f'{len(set(regs) - have)} students in students.csv have no photo yet')
    print('Report:', REPORT)
    if not dry_run:
        print('Map   :', MAP)
    for r in fuzzy:
        print('CHECK (spelling differs):', r['original_name'], '->', r['register_no'])
    for r in bad:
        print(r['status'] + ':', r['original_name'], '-', r['note'])
    if bad:
        print('Fix these by adding lines "file_name,register_no" to', MANUAL,
              'and running this script again.')


if __name__ == '__main__':
    ap = argparse.ArgumentParser()
    ap.add_argument('--dry-run', action='store_true',
                    help='show what would happen without changing any files')
    main(ap.parse_args().dry_run)
