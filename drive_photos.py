"""Download student photos from Google Drive links and save each one as REGISTERNO.jpeg.

The trainee import file (Import student details) has a Photo column holding a Google Drive link per
student, e.g. from a Google Form upload:
    https://drive.google.com/file/d/<id>/view?usp=sharing
    https://drive.google.com/open?id=<id>
    https://drive.google.com/uc?id=<id>

Private photos (Google Form uploads are private): Argus signs in to Google Drive with its own service
account and downloads through the Drive API, read-only. One-time setup:
  1. Put the service account's JSON key at data/google-service-account.json
     (or set GOOGLE_SERVICE_ACCOUNT_FILE in .env). It is git-ignored; never share or commit it.
  2. In Drive, share the form's upload folder with the service account's e-mail (Viewer).
     Photos added to that folder later are covered too.
Without a key, only files shared as "Anyone with the link" can be downloaded.

The Training page runs this on import (then checks each face and enrols it). It can also be run on its own:
    python drive_photos.py students.xlsx            download every link -> data/enroll_photos/REG.jpeg
    python drive_photos.py students.xlsx --dry-run  only check the links
A report of failed rows is written to data/drive_photos_report.csv.
"""
import io
import json
import os
import re
import sys
import threading
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor

import cv2
import numpy as np

MAX_BYTES = 15_000_000      # one photo
TIMEOUT = 25                # seconds per download
WORKERS = 8                 # downloads at the same time
GOOGLE_HOSTS = ('google.com', 'googleusercontent.com')
_ID = re.compile(r'^[A-Za-z0-9_-]{20,}$')


def _google(host):
    host = (host or '').lower()
    return any(host == h or host.endswith('.' + h) for h in GOOGLE_HOSTS)


def is_link(value):
    return isinstance(value, str) and value.strip().lower().startswith(('http://', 'https://'))


def drive_id(link):
    """The Drive file id in a share link, or None if it is not a Google Drive link."""
    try:
        u = urllib.parse.urlparse(link.strip())
    except ValueError:
        return None
    if u.scheme not in ('http', 'https') or not _google(u.hostname):
        return None
    m = re.search(r'/d/([A-Za-z0-9_-]{20,})', u.path)
    if m:
        return m.group(1)
    fid = (urllib.parse.parse_qs(u.query).get('id') or [''])[0]
    return fid if _ID.match(fid) else None


class _GoogleOnly(urllib.request.HTTPRedirectHandler):
    """Follow redirects only while they stay on Google."""
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        if not _google(urllib.parse.urlparse(newurl).hostname):
            raise urllib.error.URLError('redirected away from Google')
        return super().redirect_request(req, fp, code, msg, headers, newurl)


_opener = urllib.request.build_opener(_GoogleOnly)


# ---------- private access: service account (read-only Drive) ----------
SCOPE = 'https://www.googleapis.com/auth/drive.readonly'
_lock = threading.Lock()
_creds = {'obj': None, 'path': None}


def key_file():
    """Path of the service-account key: GOOGLE_SERVICE_ACCOUNT_FILE (env or .env), else data/google-service-account.json."""
    p = os.environ.get('GOOGLE_SERVICE_ACCOUNT_FILE', '').strip()
    if not p:
        env = os.path.join(os.path.dirname(os.path.abspath(__file__)), '.env')
        if os.path.isfile(env):
            for line in open(env, encoding='utf-8', errors='ignore'):
                k, _, v = line.partition('=')
                if k.strip() == 'GOOGLE_SERVICE_ACCOUNT_FILE':
                    p = v.strip().strip('"\'')
    if p:
        return os.path.expanduser(p)
    import config
    return str(config.DATA / 'google-service-account.json')


def account():
    """The service account's e-mail (share the photo folder with it), or None if no usable key is set up."""
    try:
        with open(key_file(), encoding='utf-8') as f:
            info = json.load(f)
        return info['client_email'] if info.get('type') == 'service_account' and info.get('private_key') else None
    except (OSError, ValueError, KeyError):
        return None


def _token():
    """A fresh access token for the service account (cached and refreshed when it expires)."""
    from google.oauth2 import service_account
    from google.auth.transport.requests import Request as GRequest
    path = key_file()
    with _lock:
        if _creds['obj'] is None or _creds['path'] != path:
            _creds['obj'] = service_account.Credentials.from_service_account_file(path, scopes=[SCOPE])
            _creds['path'] = path
        c = _creds['obj']
        if not c.valid:
            try:
                c.refresh(GRequest())
            except Exception as e:
                raise ValueError('Google sign-in failed: check the service account key (%s)' % type(e).__name__)
        return c.token


def _fetch_private(fid, email):
    url = f'https://www.googleapis.com/drive/v3/files/{fid}?alt=media&supportsAllDrives=true'
    req = urllib.request.Request(url, headers={'Authorization': 'Bearer ' + _token(),
                                               'User-Agent': 'Argus photo import'})
    try:
        with _opener.open(req, timeout=TIMEOUT) as r:
            data = r.read(MAX_BYTES + 1)
    except urllib.error.HTTPError as e:
        if e.code in (403, 404):
            raise ValueError(f'not shared with Argus: share the photo folder with {email}')
        raise ValueError('could not download (Drive said %d)' % e.code)
    except (urllib.error.URLError, TimeoutError, OSError) as e:
        raise ValueError('could not download (%s)' % getattr(e, 'reason', e))
    if len(data) > MAX_BYTES:
        raise ValueError('photo larger than 15 MB')
    return data


def fetch(fid):
    """Raw bytes of a Drive file (raises ValueError with a short reason).
    Uses the service account when a key is set up, otherwise the public link."""
    email = account()
    if email:
        return _fetch_private(fid, email)
    url = 'https://drive.google.com/uc?export=download&id=' + fid
    req = urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0 (photo import)'})
    try:
        with _opener.open(req, timeout=TIMEOUT) as r:
            ctype = (r.headers.get('Content-Type') or '').lower()
            data = r.read(MAX_BYTES + 1)
    except urllib.error.HTTPError as e:
        raise ValueError('file not found or not shared (Drive said %d)' % e.code)
    except (urllib.error.URLError, TimeoutError, OSError) as e:
        raise ValueError('could not download (%s)' % getattr(e, 'reason', e))
    if len(data) > MAX_BYTES:
        raise ValueError('photo larger than 15 MB')
    if 'text/html' in ctype:
        raise ValueError('private photo: in Drive, share the photo folder as "Anyone with the link"')
    return data


def to_jpeg(data):
    """Decode any common image and return (jpeg_bytes, image). Raises ValueError."""
    img = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR)
    if img is None:
        try:                                   # HEIC / unusual formats through Pillow if it can
            from PIL import Image, ImageOps
            try:
                import pillow_heif
                pillow_heif.register_heif_opener()
            except ImportError:
                pass
            im = ImageOps.exif_transpose(Image.open(io.BytesIO(data))).convert('RGB')
            img = cv2.cvtColor(np.array(im), cv2.COLOR_RGB2BGR)
        except Exception:
            head = data[:16]
            if b'ftypheic' in head or b'ftypheif' in head or b'ftypmif1' in head:
                raise ValueError('HEIC photo: upload a JPG/PNG (or pip install pillow-heif)')
            raise ValueError('not an image')
    ok, buf = cv2.imencode('.jpeg', img, [cv2.IMWRITE_JPEG_QUALITY, 95])
    if not ok:
        raise ValueError('not an image')
    return buf.tobytes(), img


def download_all(links):
    """links: [(reg, link)] -> (photos [(f'{reg}.jpeg', jpeg_bytes)], failed [{reg, reason}])."""
    def one(item):
        reg, link = item
        fid = drive_id(link)
        if not fid:
            return reg, None, 'not a Google Drive link'
        try:
            return reg, to_jpeg(fetch(fid))[0], None
        except ValueError as e:
            return reg, None, str(e)

    photos, failed = [], []
    with ThreadPoolExecutor(WORKERS) as pool:
        for reg, data, why in pool.map(one, links):
            if data:
                photos.append((f'{reg}.jpeg', data))
            else:
                failed.append({'reg': reg, 'reason': why})
    return photos, failed


def main(argv):
    import csv
    import config
    from roster_parser import parse_registration_file
    if not argv or argv[0].startswith('-'):
        print(__doc__)
        return 1
    import os
    path, dry = os.path.expanduser(argv[0]), '--dry-run' in argv
    if not os.path.isfile(path):
        print(f'File not found: {path}')
        print('Give the path of your import file, e.g.  python drive_photos.py ~/Downloads/trainees.xlsx')
        print('(tip: type "python drive_photos.py " and drag the file from Finder into the terminal)')
        return 1
    with open(path, 'rb') as f:
        records, _ = parse_registration_file(path, f.read())
    links = [(r['reg'], r['photo_link']) for r in records if r.get('photo_link')]
    print(f'{len(records)} students, {len(links)} with a photo link')
    email = account()
    print(f'Google Drive: signed in as {email}' if email else
          f'Google Drive: no service account key at {key_file()} (only public links will download)')
    if dry:
        bad = [(reg, link) for reg, link in links if not drive_id(link)]
        for reg, link in bad:
            print(f'  {reg}: not a Google Drive link: {link[:80]}')
        print(f'{len(links) - len(bad)} links look fine')
        return 0
    photos, failed = download_all(links)
    config.PHOTOS.mkdir(parents=True, exist_ok=True)
    for name, data in photos:
        (config.PHOTOS / name).write_bytes(data)
    report = config.DATA / 'drive_photos_report.csv'
    with open(report, 'w', newline='') as f:
        w = csv.writer(f)
        w.writerow(['register_no', 'reason'])
        w.writerows([(x['reg'], x['reason']) for x in failed])
    print(f'saved {len(photos)} photos to {config.PHOTOS} as REG.jpeg; {len(failed)} failed (see {report})')
    print('Next: python enroll.py   (or import the file on the Training page, which also enrols the faces)')
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
