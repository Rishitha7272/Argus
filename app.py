"""Argus backend (FastAPI): login, sessions, events, roster, face recognition, attendance, export.
Replaces server.py.  Run:  python app.py   ->  http://127.0.0.1:8000"""
import base64, csv, hashlib, hmac, io, json, os, re, secrets, sqlite3, threading, time
import asyncio
from contextlib import closing
from datetime import datetime
from pathlib import Path
from typing import Literal
from urllib.parse import parse_qs

import cv2
import numpy as np
from fastapi import Depends, FastAPI, File, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse, RedirectResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field
from starlette.concurrency import run_in_threadpool

import config

ROOT = Path(__file__).resolve().parent
DB = config.DB_FILE
SETTINGS_FILE = config.SETTINGS_FILE

def apply_saved_settings():
    if not SETTINGS_FILE.exists():
        return
    try:
        s = json.loads(SETTINGS_FILE.read_text())
        if 'match_threshold' in s:
            config.MATCH_THRESHOLD = float(s['match_threshold'])
        if 'margin' in s:
            config.MARGIN = float(s['margin'])
        if 'streak_needed' in s:
            config.STREAK_NEEDED = int(s['streak_needed'])
        if 'cooldown_sec' in s:
            config.COOLDOWN_SEC = int(s['cooldown_sec'])
        if 'det_size' in s and int(s['det_size']) in (320, 640):
            sz = int(s['det_size'])
            config.DET_SIZE = (sz, sz)
    except Exception:
        pass

apply_saved_settings()

# ---------- settings (.env written by make_password_hash.py) ----------
def load_env():
    out, p = {}, ROOT / '.env'
    if p.exists():
        for line in p.read_text().splitlines():
            if '=' in line and not line.lstrip().startswith('#'):
                k, v = line.split('=', 1)
                out[k.strip()] = v.strip()
    return out

ENV = load_env()
ADMIN_USER, ADMIN_HASH = ENV.get('ADMIN_USER'), ENV.get('ADMIN_PASSWORD_HASH')
if not ADMIN_USER or not ADMIN_HASH:
    raise SystemExit('No admin login found. Run:  python make_password_hash.py')
# HTTPS for phones on the Wi-Fi: on when certs/ exists (made by make_cert.py), unless HTTPS=false.
setting = lambda k, d='': os.environ.get(k) or ENV.get(k) or d
CERT, CERT_KEY = ROOT / 'certs' / 'cert.pem', ROOT / 'certs' / 'key.pem'
HTTPS = CERT.exists() and CERT_KEY.exists() and setting('HTTPS', 'true').lower() != 'false'
COOKIE_SECURE = HTTPS or ENV.get('COOKIE_SECURE', 'false').lower() == 'true'

IDLE, ABSOLUTE = 30 * 60, 8 * 3600          # session limits in seconds
MAX_FAILS, LOCK_WINDOW = 5, 15 * 60         # 5 wrong logins in 15 minutes locks the address
SESS, FAILS, STREAK = {}, {}, {}
FACE_LOCK = threading.Lock()

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
app.mount('/static', StaticFiles(directory=ROOT / 'static'), name='static')

CSP = ("default-src 'self'; script-src 'self'; style-src 'self' https://fonts.googleapis.com; "
       "font-src https://fonts.gstatic.com; img-src 'self' data: blob:; media-src 'self'; connect-src 'self'; "
       "object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'")

@app.middleware('http')
async def security_headers(request: Request, call_next):
    resp = await call_next(request)
    resp.headers['Content-Security-Policy'] = CSP
    resp.headers['X-Content-Type-Options'] = 'nosniff'
    resp.headers['Referrer-Policy'] = 'same-origin'
    resp.headers['Permissions-Policy'] = 'camera=(self), microphone=(), geolocation=(self)'   # self: venue panel reads location
    if not request.url.path.startswith('/static/'):
        resp.headers['Cache-Control'] = 'no-store'
    return resp

# ---------- database ----------
SCHEMA = '''
CREATE TABLE IF NOT EXISTS events(id INTEGER PRIMARY KEY, name TEXT NOT NULL, date TEXT NOT NULL,
  sessions INTEGER NOT NULL DEFAULT 1, status TEXT NOT NULL DEFAULT 'upcoming',
  archived INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS roster(event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  reg TEXT NOT NULL, name TEXT NOT NULL, dept TEXT DEFAULT '', year TEXT DEFAULT '',
  section TEXT DEFAULT '', phone TEXT DEFAULT '', email TEXT DEFAULT '',
  team_no TEXT DEFAULT '',
  PRIMARY KEY(event_id, reg));
CREATE TABLE IF NOT EXISTS attendance(event_id INTEGER NOT NULL, session INTEGER NOT NULL DEFAULT 0,
  reg TEXT NOT NULL, status TEXT NOT NULL, time TEXT NOT NULL, marked_by TEXT NOT NULL, reason TEXT DEFAULT '',
  PRIMARY KEY(event_id, session, reg),
  FOREIGN KEY(event_id, reg) REFERENCES roster(event_id, reg) ON DELETE CASCADE);
CREATE TABLE IF NOT EXISTS audit(id INTEGER PRIMARY KEY, ts TEXT, action TEXT, detail TEXT, ip TEXT);
'''
config.DATA.mkdir(exist_ok=True)

def db():
    c = sqlite3.connect(DB, timeout=10)
    c.row_factory = sqlite3.Row
    c.execute('PRAGMA foreign_keys=ON')
    return c

with closing(db()) as _c:
    _c.execute('PRAGMA journal_mode=WAL')
    _c.executescript(SCHEMA)
    _cols = {r['name'] for r in _c.execute('PRAGMA table_info(roster)').fetchall()}
    if 'section' not in _cols:
        _c.execute("ALTER TABLE roster ADD COLUMN section TEXT DEFAULT ''")
    if 'phone' not in _cols:
        _c.execute("ALTER TABLE roster ADD COLUMN phone TEXT DEFAULT ''")
    if 'team_no' not in _cols:
        _c.execute("ALTER TABLE roster ADD COLUMN team_no TEXT DEFAULT ''")
    _ev_cols = {r['name'] for r in _c.execute('PRAGMA table_info(events)').fetchall()}
    if 'archived' not in _ev_cols:
        _c.execute("ALTER TABLE events ADD COLUMN archived INTEGER NOT NULL DEFAULT 0")

def q(sql, *a):
    with closing(db()) as c:
        return [dict(r) for r in c.execute(sql, a).fetchall()]

def x(sql, *a):
    with closing(db()) as c:
        with c:
            return c.execute(sql, a).lastrowid

def log(action, detail='', ip=''):
    x('INSERT INTO audit(ts,action,detail,ip) VALUES(?,?,?,?)',
      datetime.now().isoformat(timespec='seconds'), action, str(detail)[:200], ip)

# ---------- authentication ----------
def verify(password, stored):
    try:
        _, salt, digest = stored.split('$')
        calc = hashlib.scrypt(password.encode(), salt=base64.b64decode(salt), n=2**14, r=8, p=1, dklen=32)
        return hmac.compare_digest(calc, base64.b64decode(digest))
    except Exception:
        return False

def hash_password(password: str) -> str:
    salt = os.urandom(16)
    digest = hashlib.scrypt(password.encode(), salt=salt, n=2**14, r=8, p=1, dklen=32)
    b64 = lambda b: base64.b64encode(b).decode()
    return f'scrypt${b64(salt)}${b64(digest)}'

def save_env_password(new_hash: str):
    env_path = ROOT / '.env'
    lines = env_path.read_text().splitlines() if env_path.exists() else []
    updated, found = [], False
    for line in lines:
        if line.strip().startswith('ADMIN_PASSWORD_HASH='):
            updated.append(f'ADMIN_PASSWORD_HASH={new_hash}')
            found = True
        else:
            updated.append(line)
    if not found:
        if not any(l.strip().startswith('ADMIN_USER=') for l in updated):
            updated.append(f'ADMIN_USER={ADMIN_USER}')
        updated.append(f'ADMIN_PASSWORD_HASH={new_hash}')
    env_path.write_text('\n'.join(updated) + '\n')
    try:
        os.chmod(env_path, 0o600)
    except Exception:
        pass

def same_origin(request: Request):
    site = request.headers.get('sec-fetch-site')      # set by the browser, cannot be forged by page scripts
    if site:
        return site in ('same-origin', 'none')
    o = request.headers.get('origin')
    return not o or o.rstrip('/') == f"{request.url.scheme}://{request.headers.get('host')}"

def session_id(request: Request):
    sid, now = request.cookies.get('argus_session') or '', time.time()
    s = SESS.get(sid)
    if not s or now - s['last'] > IDLE or now - s['t0'] > ABSOLUTE:
        SESS.pop(sid, None)
        return None
    s['last'] = now
    return sid

def guard(request: Request):
    sid = session_id(request)
    if not sid:
        raise HTTPException(401, 'Sign in required')
    if request.method not in ('GET', 'HEAD') and not same_origin(request):
        raise HTTPException(403, 'Request blocked')
    return sid

def lock_left(ip):
    now = time.time()
    FAILS[ip] = [t for t in FAILS.get(ip, []) if now - t < LOCK_WINDOW]
    return int(FAILS[ip][0] + LOCK_WINDOW - now) if len(FAILS[ip]) >= MAX_FAILS else 0

@app.post('/api/auth/login')
async def login(request: Request):
    ip = request.client.host if request.client else '-'
    if not same_origin(request):
        log('login_blocked', 'origin check failed', ip)
        return RedirectResponse('/?error=1', 303)
    if lock_left(ip):
        log('login_locked', '', ip)
        return RedirectResponse('/?error=1&locked=1', 303)
    f = parse_qs((await request.body())[:4096].decode('utf-8', 'replace'))
    user, pw = f.get('username', [''])[0].strip()[:64], f.get('password', [''])[0][:128]
    ok_user = hmac.compare_digest(user.encode(), ADMIN_USER.encode())
    ok_pass = await run_in_threadpool(verify, pw, ADMIN_HASH)      # always checked, so timing does not reveal the username
    if ok_user and ok_pass:
        FAILS.pop(ip, None)
        sid = secrets.token_urlsafe(32)
        SESS[sid] = {'t0': time.time(), 'last': time.time()}
        log('login_ok', '', ip)
        resp = RedirectResponse('/attendance', 303)
        resp.set_cookie('argus_session', sid, httponly=True, samesite='strict', secure=COOKIE_SECURE,
                        max_age=ABSOLUTE, path='/')
        return resp
    FAILS.setdefault(ip, []).append(time.time())
    log('login_failed', '', ip)
    await asyncio.sleep(0.6)
    return RedirectResponse('/?error=1', 303)

@app.api_route('/api/auth/logout', methods=['GET', 'POST'])
@app.get('/logout')
def logout(request: Request):
    SESS.pop(request.cookies.get('argus_session') or '', None)
    resp = RedirectResponse('/', 303)
    resp.delete_cookie('argus_session', path='/')
    return resp

class ChangePasswordBody(BaseModel):
    current_password: str = Field(min_length=1, max_length=128)
    new_password: str = Field(min_length=8, max_length=128)
    repeat_password: str = Field(min_length=8, max_length=128)

@app.post('/api/auth/change-password')
async def change_password(body: ChangePasswordBody, request: Request, sid: str = Depends(guard)):
    global ADMIN_HASH
    ip = request.client.host if request.client else '-'
    if body.new_password != body.repeat_password:
        raise HTTPException(422, 'New passwords do not match')
    ok = await run_in_threadpool(verify, body.current_password, ADMIN_HASH)
    if not ok:
        log('password_change_failed', 'wrong current password', ip)
        raise HTTPException(403, 'Current password is incorrect')
    new_hash = await run_in_threadpool(hash_password, body.new_password)
    save_env_password(new_hash)
    ADMIN_HASH = new_hash
    log('password_changed', '', ip)
    return {'ok': True}

class SettingsBody(BaseModel):
    match_threshold: float = Field(0.40, ge=0.20, le=0.75)
    margin: float = Field(0.08, ge=0.01, le=0.25)
    streak_needed: int = Field(3, ge=1, le=6)
    cooldown_sec: int = Field(3, ge=1, le=15)
    det_size: Literal[320, 640] = 640

@app.get('/api/settings')
def get_settings(sid: str = Depends(guard)):
    return {
        'admin_user': ADMIN_USER,
        'match_threshold': config.MATCH_THRESHOLD,
        'margin': config.MARGIN,
        'streak_needed': config.STREAK_NEEDED,
        'cooldown_sec': config.COOLDOWN_SEC,
        'det_size': config.DET_SIZE[0],
    }

@app.post('/api/settings')
def update_settings(body: SettingsBody, request: Request, sid: str = Depends(guard)):
    config.MATCH_THRESHOLD = round(float(body.match_threshold), 2)
    config.MARGIN = round(float(body.margin), 2)
    config.STREAK_NEEDED = int(body.streak_needed)
    config.COOLDOWN_SEC = int(body.cooldown_sec)
    config.DET_SIZE = (int(body.det_size), int(body.det_size))
    SETTINGS_FILE.write_text(json.dumps({
        'match_threshold': config.MATCH_THRESHOLD,
        'margin': config.MARGIN,
        'streak_needed': config.STREAK_NEEDED,
        'cooldown_sec': config.COOLDOWN_SEC,
        'det_size': config.DET_SIZE[0],
    }, indent=2))
    log('settings_updated', f'thr={config.MATCH_THRESHOLD} det={config.DET_SIZE[0]}', request.client.host if request.client else '-')
    return get_settings(sid)

# ---------- pages ----------
def page(name):
    return FileResponse(ROOT / 'templates' / name)

@app.get('/')
@app.get('/login')
@app.get('/login.html')
def login_page(request: Request):
    return RedirectResponse('/attendance', 303) if session_id(request) else page('login.html')

@app.get('/attendance')
@app.get('/attendance.html')
@app.get('/dashboard.html')
def attendance_page(request: Request):
    return page('attendance.html') if session_id(request) else RedirectResponse('/', 303)

@app.get('/history')
@app.get('/history.html')
def history_page(request: Request):
    return page('history.html') if session_id(request) else RedirectResponse('/', 303)

@app.get('/training')
@app.get('/training.html')
def training_page(request: Request):
    return page('training.html') if session_id(request) else RedirectResponse('/', 303)

@app.get('/change-password')
def change_password_redirect(request: Request):
    return RedirectResponse('/attendance#change-password', 303) if session_id(request) else RedirectResponse('/', 303)

@app.get('/settings')
def settings_redirect(request: Request):
    return RedirectResponse('/attendance#settings', 303) if session_id(request) else RedirectResponse('/', 303)

# ---------- helpers ----------
REG_RE = re.compile(r'^[A-Z0-9]{4,20}$')

def event(eid):
    r = q('SELECT * FROM events WHERE id=?', eid)
    if not r:
        raise HTTPException(404, 'Event not found')
    return r[0]

def clean(v):
    if isinstance(v, float) and v.is_integer():
        v = int(v)
    return '' if v is None else str(v).strip()

def safe(v):                                   # stops spreadsheet formula injection in exports
    v = str(v)
    return "'" + v if v[:1] in ('=', '+', '-', '@') else v

def hhmm():
    return datetime.now().strftime('%H:%M')

def upsert_attendance(eid, ses, reg, status, by, reason=''):
    x('''INSERT INTO attendance(event_id,session,reg,status,time,marked_by,reason) VALUES(?,?,?,?,?,?,?)
         ON CONFLICT(event_id,session,reg) DO UPDATE SET status=excluded.status, time=excluded.time,
         marked_by=excluded.marked_by, reason=excluded.reason''', eid, ses, reg, status, hhmm(), by, reason[:200])

# ---------- events ----------
class NewEvent(BaseModel):
    name: str = Field(min_length=1, max_length=80)
    date: str = Field(pattern=r'^\d{4}-\d{2}-\d{2}$')
    sessions: int = Field(1, ge=1, le=10)

@app.get('/api/events')
def list_events(sid: str = Depends(guard)):
    return q('''SELECT e.*, (SELECT COUNT(*) FROM roster r WHERE r.event_id=e.id) AS registered,
                (SELECT COUNT(DISTINCT a.reg) FROM attendance a WHERE a.event_id=e.id AND a.status='present') AS present
                FROM events e WHERE COALESCE(e.archived, 0) = 0 ORDER BY e.date DESC, e.id DESC''')

@app.get('/api/history')
def list_history(sid: str = Depends(guard)):
    events_rows = q('''SELECT e.*,
                       (SELECT COUNT(*) FROM roster r WHERE r.event_id=e.id) AS registered,
                       (SELECT COUNT(DISTINCT a.reg) FROM attendance a WHERE a.event_id=e.id AND a.status='present') AS present,
                       (SELECT COUNT(DISTINCT a.reg) FROM attendance a WHERE a.event_id=e.id AND a.status='absent') AS absent
                       FROM events e
                       ORDER BY e.date DESC, e.id DESC''')
    for ev in events_rows:
        ev['archived'] = bool(ev.get('archived', 0))
        reg_total = ev['registered'] or 0
        sessions_summary = []
        for ses in range(ev['sessions']):
            counts = q('''SELECT status, COUNT(*) AS n FROM attendance
                          WHERE event_id=? AND session=? GROUP BY status''', ev['id'], ses)
            cmap = {c['status']: c['n'] for c in counts}
            p_cnt = cmap.get('present', 0)
            a_cnt = cmap.get('absent', 0)
            u_cnt = max(0, reg_total - p_cnt - a_cnt)
            sessions_summary.append({
                'session': ses + 1,
                'present': p_cnt,
                'absent': a_cnt,
                'unsure': u_cnt,
            })
        ev['sessions_summary'] = sessions_summary
    return events_rows

@app.post('/api/events')
def create_event(body: NewEvent, request: Request, sid: str = Depends(guard)):
    try:
        datetime.strptime(body.date, '%Y-%m-%d')
    except ValueError:
        raise HTTPException(422, 'Invalid date')
    eid = x('INSERT INTO events(name,date,sessions) VALUES(?,?,?)', body.name.strip(), body.date, body.sessions)
    log('event_created', f'{eid} {body.name.strip()}', request.client.host)
    return event(eid)

@app.post('/api/events/{eid}/open')
def open_event(eid: int, request: Request, sid: str = Depends(guard)):
    event(eid)
    x("UPDATE events SET status='closed' WHERE status='live'")
    x("UPDATE events SET status='live' WHERE id=?", eid)
    log('event_opened', eid, request.client.host)
    return event(eid)

@app.post('/api/events/{eid}/close')
def close_event(eid: int, request: Request, sid: str = Depends(guard)):
    event(eid)
    x("UPDATE events SET status='closed' WHERE id=?", eid)
    log('event_closed', eid, request.client.host)
    return event(eid)

@app.delete('/api/events/{eid}')
def delete_event(eid: int, request: Request, sid: str = Depends(guard)):
    ev = event(eid)
    x("UPDATE events SET archived=1, status='closed' WHERE id=?", eid)
    log('event_archived', f"{eid} {ev['name']}", request.client.host)
    return {'deleted': eid, 'archived': True}

# ---------- registration (roster + embedded photos) ----------
ALLOWED_REG_EXTS = ('.xlsx', '.xls', '.csv', '.numbers', '.pdf', '.doc', '.docx')

def import_roster_records(eid, records):
    ok = 0
    for rec in records:
        x('''INSERT INTO roster(event_id,reg,name,dept,year,section,phone,email,team_no) VALUES(?,?,?,?,?,?,?,?,?)
             ON CONFLICT(event_id,reg) DO UPDATE SET name=excluded.name, dept=excluded.dept,
             year=excluded.year, section=excluded.section, phone=excluded.phone, email=excluded.email, team_no=excluded.team_no''',
          eid, rec['reg'], rec['name'], rec['dept'], rec['year'], rec['section'], rec['phone'], rec['email'], rec.get('team_no', ''))
        ok += 1
    return ok

def check_photo_quality(img):
    if img is None or img.size == 0:
        return 'unreadable image'
    h, w = img.shape[:2]
    if min(h, w) < 120:
        return f'image too small ({w}x{h}, min 120px)'
    gray = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
    # Sharpness is measured at a normal size: big camera photos spread each edge over many pixels and
    # score low at full size even when sharp. Only this check uses the small copy; the photo is kept as is.
    scale = 1000 / max(h, w)
    if scale < 1:
        gray = cv2.resize(gray, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA)
    blur = float(cv2.Laplacian(gray, cv2.CV_64F).var())
    if blur < 35.0:
        return f'image too blurry (score {blur:.1f})'
    mean_b = float(gray.mean())
    if mean_b < 35.0 or mean_b > 235.0:
        return f'poor lighting (brightness {mean_b:.0f})'
    return None

def enroll_uploaded_photos(eid, photo_items, known=None, ext='.jpg'):
    """Validate quality, detect single face, check duplicates, save photos, and update embeddings.npz.
    `known`: register numbers allowed (default: the event's roster; the training page passes its trainees).
    `ext`: saved as REG + ext (the training page saves REG.jpeg)."""
    if known is None:
        known = {r['reg'] for r in q('SELECT reg FROM roster WHERE event_id=?', eid)}
    config.PHOTOS.mkdir(parents=True, exist_ok=True)

    # Load existing embeddings so we can update/append and check duplicates
    existing = {}
    if config.EMB_FILE.exists():
        data = np.load(config.EMB_FILE, allow_pickle=False)
        for r, v in zip(data['reg_nos'], data['vectors']):
            existing[str(r).upper()] = v.astype(np.float32)

    enrolled = 0
    rejected = []
    duplicates = []

    with FACE_LOCK:
        from face_engine import get_faces
        for fname, raw in photo_items:
            p = Path(fname)
            if p.suffix.lower() not in {'.jpg', '.jpeg', '.png', '.webp'}:
                continue
            reg = re.sub(r'\s+', '', p.stem).upper()
            if not REG_RE.match(reg) or reg not in known:
                rejected.append({'file': p.name, 'reason': 'register number not in roster'})
                continue
            img = cv2.imdecode(np.frombuffer(raw, np.uint8), cv2.IMREAD_COLOR)
            q_err = check_photo_quality(img)
            if q_err:
                rejected.append({'file': p.name, 'reason': q_err})
                continue
            faces = get_faces(img)
            if len(faces) == 0:
                rejected.append({'file': p.name, 'reason': 'no face found'})
                continue
            if len(faces) > 1:
                rejected.append({'file': p.name, 'reason': 'more than one face'})
                continue
            f = faces[0]
            fw, fh = f.bbox[2] - f.bbox[0], f.bbox[3] - f.bbox[1]
            if min(fw, fh) < 60:
                rejected.append({'file': p.name, 'reason': 'face too small in frame'})
                continue
            emb = f.normed_embedding.astype(np.float32)

            # Duplicate-face check against all other register numbers
            dup_reg = None
            for other_reg, other_emb in existing.items():
                if other_reg == reg:
                    continue
                if float(np.dot(emb, other_emb)) >= 0.65:
                    dup_reg = other_reg
                    break
            if dup_reg:
                duplicates.append({'file': p.name, 'matched_reg': dup_reg})
                rejected.append({'file': p.name, 'reason': f'duplicate face (matches {dup_reg})'})
                continue

            cv2.imwrite(str(config.PHOTOS / f'{reg}{ext}'), img)
            existing[reg] = emb
            enrolled += 1

    if existing:
        reg_nos = np.array(sorted(existing.keys()))
        vectors = np.array([existing[r] for r in reg_nos], dtype=np.float32)
        np.savez(config.EMB_FILE, reg_nos=reg_nos, vectors=vectors)

    return enrolled, rejected, duplicates

@app.post('/api/events/{eid}/registration')
async def registration(
    eid: int,
    request: Request,
    file: UploadFile = File(...),
    sid: str = Depends(guard),
):
    event(eid)
    name = (file.filename or '').lower()
    if not name.endswith(ALLOWED_REG_EXTS):
        raise HTTPException(415, 'Upload a .xlsx, .xls, .csv, .numbers, .pdf, .doc, or .docx file')
    data = await file.read(25_000_001)
    if len(data) > 25_000_000:
        raise HTTPException(413, 'File too large (limit 25 MB)')

    from roster_parser import parse_registration_file
    try:
        records, photo_items = await run_in_threadpool(parse_registration_file, name, data)
    except ValueError as err:
        raise HTTPException(422, str(err))

    ok = await run_in_threadpool(import_roster_records, eid, records)
    enrolled, rejected, duplicates = (0, [], [])
    if photo_items:
        enrolled, rejected, duplicates = await run_in_threadpool(enroll_uploaded_photos, eid, photo_items)

    log('roster_imported', f'{eid} rows={ok} photos_enrolled={enrolled} rejected={len(rejected)}', request.client.host)
    return {
        'imported': ok,
        'skipped': 0,
        'total': q('SELECT COUNT(*) AS n FROM roster WHERE event_id=?', eid)[0]['n'],
        'enrolled': enrolled,
        'rejected': rejected[:30],
        'duplicates': duplicates[:30],
    }

# ---------- face recognition ----------
_M = {'mtime': 0, 'm': None}

def get_matcher():
    if not config.EMB_FILE.exists():
        return None
    mt = config.EMB_FILE.stat().st_mtime
    if _M['mtime'] != mt:                      # picks up a new embeddings.npz without restarting
        from matcher import Matcher
        _M['m'], _M['mtime'] = Matcher(), mt
    return _M['m']

def recognise(img):
    with FACE_LOCK:
        from face_engine import get_faces
        faces = get_faces(img)
        if not faces:
            return None
        f = max(faces, key=lambda f: (f.bbox[2] - f.bbox[0]) * (f.bbox[3] - f.bbox[1]))
        m = get_matcher()
        if m is None:
            return 'noenroll'
        reg, sim = m.match(f.normed_embedding)
        if reg is not None:
            return reg, sim, None
        cand_reg, cand_sim = m.best_candidate(f.normed_embedding)
        return None, sim, (cand_reg, cand_sim)

@app.post('/api/events/{eid}/recognize')
async def recognize(eid: int, request: Request, session: int = 0, sid: str = Depends(guard)):
    e = event(eid)
    if e['status'] != 'live':
        raise HTTPException(409, 'Event is not live')
    if not 0 <= session < e['sessions']:
        raise HTTPException(422, 'Invalid session')
    if int(request.headers.get('content-length') or 0) > 2_000_000:
        raise HTTPException(413, 'Frame too large')
    img = cv2.imdecode(np.frombuffer(await request.body(), np.uint8), cv2.IMREAD_COLOR)
    if img is None:
        raise HTTPException(415, 'Send one JPEG or PNG frame')
    if max(img.shape[:2]) > 1280:
        s = 1280 / max(img.shape[:2])
        img = cv2.resize(img, None, fx=s, fy=s)
    res = await run_in_threadpool(recognise, img)
    key = (sid, eid, session)
    if res == 'noenroll':
        raise HTTPException(409, 'No face data yet. Run enroll.py first')
    if res is None:
        STREAK.pop(key, None)
        return {'status': 'none'}
    reg, sim, cand = res
    row = q('SELECT name FROM roster WHERE event_id=? AND reg=?', eid, reg) if reg else []
    if not row:
        STREAK.pop(key, None)
        if cand and cand[1] >= 0.20:
            cand_reg, cand_sim = cand
            cand_row = q('SELECT name FROM roster WHERE event_id=? AND reg=?', eid, cand_reg)
            if cand_row:
                cur = q('SELECT status FROM attendance WHERE event_id=? AND session=? AND reg=?', eid, session, cand_reg)
                if not cur or cur[0]['status'] != 'present':
                    upsert_attendance(eid, session, cand_reg, 'unsure', 'Face', f'Low confidence ({cand_sim:.2f})')
                return {'status': 'unsure', 'reg': cand_reg, 'name': cand_row[0]['name'], 'similarity': round(float(cand_sim), 2)}
        return {'status': 'unsure', 'similarity': round(float(sim), 2)}
    now, s = time.time(), STREAK.get(key)
    if s and s['reg'] == reg and now - s['t'] < 3:
        s['n'] += 1
        s['t'] = now
    else:
        s = STREAK[key] = {'reg': reg, 'n': 1, 't': now}
    out = {'reg': reg, 'name': row[0]['name'], 'similarity': round(float(sim), 2)}
    if s['n'] < config.STREAK_NEEDED:
        return {**out, 'status': 'pending'}
    cur = q('SELECT status FROM attendance WHERE event_id=? AND session=? AND reg=?', eid, session, reg)
    if cur and cur[0]['status'] == 'present':
        return {**out, 'status': 'already'}
    upsert_attendance(eid, session, reg, 'present', 'Face')
    return {**out, 'status': 'present'}

@app.post('/api/events/{eid}/finalize')
def finalize_absentees(eid: int, request: Request, session: int = 0, sid: str = Depends(guard)):
    """Mark all roster students not scanned at all in this session as absent."""
    e = event(eid)
    if not 0 <= session < e['sessions']:
        raise HTTPException(422, 'Invalid session')
    unscanned = q('''SELECT r.reg FROM roster r
                     LEFT JOIN attendance a ON a.event_id=r.event_id AND a.reg=r.reg AND a.session=?
                     WHERE r.event_id=? AND a.reg IS NULL''', session, eid)
    t = hhmm()
    for r in unscanned:
        x('''INSERT INTO attendance(event_id,session,reg,status,time,marked_by,reason) VALUES(?,?,?,?,?,?,?)
             ON CONFLICT(event_id,session,reg) DO NOTHING''',
          eid, session, r['reg'], 'absent', t, 'System', 'Not scanned')
    log('session_finalized', f'{eid}/{session} absent={len(unscanned)}', request.client.host)
    return {'marked_absent': len(unscanned)}

def student_photo_path(reg: str):
    for ext in ('.jpg', '.jpeg', '.png', '.webp'):
        p = config.PHOTOS / f'{reg}{ext}'
        if p.exists():
            return p
    return None

@app.get('/api/events/{eid}/photos/{reg}')
def student_photo(eid: int, reg: str, sid: str = Depends(guard)):
    event(eid)
    reg = reg.strip().upper()
    if not REG_RE.match(reg):
        raise HTTPException(422, 'Invalid register number')
    p = student_photo_path(reg)
    if not p:
        raise HTTPException(404, 'No photo enrolled')
    return FileResponse(p)

# ---------- students, attendance, manual entry, walk-in ----------
@app.get('/api/events/{eid}/students/{reg}')
def lookup(eid: int, reg: str, session: int = 0, sid: str = Depends(guard)):
    event(eid)
    reg = reg.strip().upper()
    if not REG_RE.match(reg):
        raise HTTPException(422, 'Invalid register number')
    r = q('SELECT reg,name,dept,year,section,phone,email,team_no FROM roster WHERE event_id=? AND reg=?', eid, reg)
    if not r:
        raise HTTPException(404, 'Not registered for this event')
    a = q('SELECT status,time FROM attendance WHERE event_id=? AND session=? AND reg=?', eid, session, reg)
    m = get_matcher()
    has_photo = student_photo_path(reg) is not None
    return {**r[0], 'status': a[0]['status'] if a else 'unsure', 'time': a[0]['time'] if a else '',
            'face_enrolled': bool(m is not None and reg in set(m.reg_nos)),
            'photo': f'/api/events/{eid}/photos/{reg}' if has_photo else ''}

@app.get('/api/events/{eid}/attendance')
def attendance(eid: int, session: int = 0, sid: str = Depends(guard)):
    event(eid)
    rows = q('''SELECT r.reg, r.name, r.dept, r.year, r.section, r.phone, r.email, r.team_no,
                COALESCE(a.status,'unsure') AS status,
                COALESCE(a.time,'') AS time, COALESCE(a.marked_by,'') AS marked_by, COALESCE(a.reason,'') AS reason
                FROM roster r LEFT JOIN attendance a ON a.event_id=r.event_id AND a.reg=r.reg AND a.session=?
                WHERE r.event_id=? ORDER BY r.reg''', session, eid)
    for r in rows:
        r['by'] = r.pop('marked_by')
        r['photo'] = f"/api/events/{eid}/photos/{r['reg']}" if student_photo_path(r['reg']) else ''
    return rows

class WalkIn(BaseModel):
    reg: str = Field(max_length=20)
    name: str = Field(min_length=1, max_length=120)
    dept: str = Field('', max_length=120)
    year: str = Field('', max_length=40)
    email: str = Field('', max_length=120)
    session: int = Field(0, ge=0, le=9)
    reason: str = Field('Walk-in approved', max_length=200)

@app.post('/api/events/{eid}/walkin')
def walkin(eid: int, body: WalkIn, request: Request, sid: str = Depends(guard)):
    e = event(eid)
    if e['status'] != 'live':
        raise HTTPException(409, 'Event is not live')
    if body.session >= e['sessions']:
        raise HTTPException(422, 'Invalid session')
    reg = re.sub(r'\s+', '', body.reg).upper()
    if not REG_RE.match(reg):
        raise HTTPException(422, 'Invalid register number')
    nm = body.name.strip()
    if not nm:
        raise HTTPException(422, 'Student name is required')
    if q('SELECT 1 FROM roster WHERE event_id=? AND reg=?', eid, reg):
        raise HTTPException(409, 'Student is already on the roster')
    dept = body.dept.strip()[:120]
    year = body.year.strip()[:40]
    email = body.email.strip()[:120]
    reason = (body.reason or 'Walk-in approved').strip()[:200]
    x('INSERT INTO roster(event_id,reg,name,dept,year,email) VALUES(?,?,?,?,?,?)',
      eid, reg, nm, dept, year, email)
    upsert_attendance(eid, body.session, reg, 'present', 'Walk-in', reason)
    log('walkin_approved', f'{eid}/{body.session} {reg} {nm}', request.client.host)
    return {
        'reg': reg,
        'name': nm,
        'dept': dept,
        'year': year,
        'email': email,
        'status': 'present',
        'time': hhmm(),
        'by': 'Walk-in',
        'reason': reason,
        'photo': f'/api/events/{eid}/photos/{reg}' if student_photo_path(reg) else '',
    }

class Mark(BaseModel):
    reg: str = Field(max_length=20)
    session: int = Field(0, ge=0, le=9)
    status: Literal['present', 'absent']
    by: Literal['Manual', 'Admin']
    reason: str = Field('', max_length=200)

@app.post('/api/events/{eid}/attendance')
def mark(eid: int, body: Mark, request: Request, sid: str = Depends(guard)):
    e = event(eid)
    reg = body.reg.strip().upper()
    if body.session >= e['sessions']:
        raise HTTPException(422, 'Invalid session')
    if not q('SELECT 1 FROM roster WHERE event_id=? AND reg=?', eid, reg):
        raise HTTPException(404, 'Not registered for this event')
    cur = q('SELECT status FROM attendance WHERE event_id=? AND session=? AND reg=?', eid, body.session, reg)
    if body.by == 'Manual':
        if e['status'] != 'live':
            raise HTTPException(409, 'Event is not live')
        if body.status != 'present':
            raise HTTPException(422, 'Manual entry can only mark present')
        if cur and cur[0]['status'] == 'present':
            return {'result': 'already'}
    elif len(body.reason.strip()) < 5:
        raise HTTPException(422, 'A reason of at least 5 characters is required')
    upsert_attendance(eid, body.session, reg, body.status, body.by, body.reason.strip())
    log('attendance_' + body.by.lower(), f'{eid}/{body.session} {reg} {body.status} {body.reason.strip()}', request.client.host)
    return {'result': 'saved'}

# ---------- export ----------
@app.get('/api/events/{eid}/export')
def export(eid: int, request: Request, sid: str = Depends(guard)):
    e = event(eid)
    out = io.StringIO()
    w = csv.writer(out)
    w.writerow(['Name', 'Register number', 'Year', 'Department', 'Section', 'Phone number', 'E mail id', 'Team no', 'Session', 'Status', 'Time', 'Marked by', 'Reason'])
    def _team_key(r):
        t = (r.get('team_no') or '').strip()
        if not t:
            return (1, [], r['reg'])
        parts = [(0, int(p)) if p.isdigit() else (1, p.lower()) for p in re.split(r'(\d+)', t) if p]
        return (0, parts, r['reg'])
    for ses in range(e['sessions']):
        for r in sorted(attendance(eid, ses, sid), key=_team_key):
            w.writerow([safe(v) for v in (r['name'], r['reg'], r['year'], r['dept'], r['section'], r['phone'], r['email'],
                                          r.get('team_no', ''), ses + 1,
                                          r['status'].capitalize(), r['time'], r['by'], r['reason'])])
    log('export', eid, request.client.host)
    fname = re.sub(r'[^a-z0-9]+', '-', e['name'].lower()).strip('-') or 'event'
    return Response(out.getvalue(), media_type='text/csv',
                    headers={'Content-Disposition': f'attachment; filename="{fname}-attendance.csv"'})
# ---------- step 2: liveness page and API ----------
import liveness_api
liveness_shared = liveness_api.register(app, globals())

# ---------- step 3: attendance time window ----------
import window_api
window_api.register(app, globals())

# ---------- student check-in from the Upstride website (signed passes, no Argus login) ----------
# ---------- venue geofence for Upstride check-ins ----------
import venue_api
venue_api.register(app, globals())

# Placement training: timetable classes with automatic attendance windows (training_api.py).
import training_api
training_api.register(app, globals())

import upstride_api
upstride_api.register(app, globals(), liveness_shared)

# Report this laptop's tunnel address to Upstride, so a new quick-tunnel address needs no manual update.
import argus_address
argus_address.register(app, setting)

if __name__ == '__main__':
    import uvicorn
    # With HTTPS the server listens on the Wi-Fi so phones can reach it; without, only this laptop.
    host = setting('HOST', '0.0.0.0' if HTTPS else '127.0.0.1')
    port = int(setting('PORT', '8443' if HTTPS else '8000'))
    if HTTPS:
        import make_cert
        print(f'Argus on this laptop:  https://localhost:{port}')
        print(f'Argus for phones:      https://{make_cert.wifi_ip() or "<laptop Wi-Fi IP>"}:{port}')
        uvicorn.run(app, host=host, port=port, ssl_certfile=str(CERT), ssl_keyfile=str(CERT_KEY))
    else:
        print('HTTPS is off, so phones cannot use the camera. Run  python make_cert.py  to turn it on.')
        uvicorn.run(app, host=host, port=port)
