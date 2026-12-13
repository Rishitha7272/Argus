"""Placement training attendance (for Upstride), separate from events.

A weekly timetable lists the classes. The admin sets each class's attendance window (opens / closes, e.g.
16:55-17:10); it is saved with the class and repeats every week. There is no default: a class without a window
never opens. The window follows the clock, so it opens and closes on its own, and only when the checks that are
switched on (location, Wi-Fi: venue_api.CHECKS) are set up for that class; otherwise the page shows "Needs setup".

Location and Wi-Fi are saved per timetable slot (the same room every week) and checked by venue_api.
Students checking in from Upstride are matched to the open class (see upstride_api.py).

Tables:  tt_students (trainees)  tt_slots (timetable)  tt_venue / tt_networks (per slot)
         tt_attendance (per slot and date)  tt_device_marks (one phone, one student per class)
The trainee list is the same all semester: the admin imports it once from a CSV or Excel file with
Name, Register number and Photo (one shared list for every class). Photos are enrolled for the face check.
Each closed class can be exported as an Excel sheet: Name, Register number, Status (Present / Absent).

Hooked into app.py with:  import training_api; training_api.register(app, globals())"""
import io
import re
import time
from contextlib import closing
from datetime import date, datetime, timedelta

from fastapi import Depends, File, HTTPException, Request, UploadFile
from fastapi.responses import FileResponse, Response
from pydantic import BaseModel, Field
from starlette.concurrency import run_in_threadpool

import drive_photos
import venue_api
from venue_api import (DEFAULT_RADIUS, MAX_ACCURACY, MAX_NETWORKS, RADIUS_MAX, RADIUS_MIN, client_ip,
                       location_in, network_in, network_of)

GRACE = timedelta(minutes=2)          # a face check started just before closing may still finish
DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
UPCOMING_DAYS = 7
_h = {}

IMPORT_EXTS = ('.csv', '.xlsx', '.xls')
MAX_IMPORT = 25_000_000            # Excel sheets with photos are large


def _now():
    return datetime.now().replace(microsecond=0)


def at(day, hm):
    return datetime.combine(day, datetime.strptime(hm, '%H:%M').time())


def window_of(slot, day):
    """(opens, closes) set by the admin for this class, or None if not set yet."""
    if not slot.get('win_open') or not slot.get('win_close'):
        return None
    return at(day, slot['win_open']), at(day, slot['win_close'])


def finish_of(slot, day):
    """When attendance for this class is over: the window's close, or the class end if no window was set."""
    w = window_of(slot, day)
    return w[1] if w else at(day, slot['end'])


def setup_of(slot_id):
    q = _h['q']
    v = q('SELECT lat, lng, radius_m, accuracy_m, samples, updated_at FROM tt_venue WHERE slot_id=?', slot_id)
    nets = [r['network'] for r in q('SELECT network FROM tt_networks WHERE slot_id=? ORDER BY added_at', slot_id)]
    return (dict(v[0]) if v else None), nets


def is_ready(v, nets):
    """Attendance can open: each check that is switched on has been set up (venue_api.CHECKS)."""
    return bool((v or not venue_api.CHECKS['location']) and (nets or not venue_api.CHECKS['wifi']))


def state_of(slot, day, now=None):
    """closed | nowindow (no window set) | open | blocked (window now, setup missing) | scheduled |
    setup (future, setup missing)."""
    now = now or _now()
    if now >= finish_of(slot, day):
        return 'closed'
    w = window_of(slot, day)
    if not w:
        return 'nowindow'
    a, b = w
    ready = is_ready(*setup_of(slot['id']))
    if now >= a:
        return 'open' if ready else 'blocked'
    return 'scheduled' if ready else 'setup'


def slot(slot_id):
    r = _h['q']('SELECT * FROM tt_slots WHERE id=?', slot_id)
    if not r:
        raise HTTPException(404, 'Class not found.')
    return r[0]


def parse_day(s):
    try:
        return date.fromisoformat(s)
    except (TypeError, ValueError):
        raise HTTPException(422, 'Use a valid date.')


def occurrence(slot_id, day):
    s = slot(slot_id)
    if day.weekday() != s['weekday']:
        raise HTTPException(404, 'This class is not on that day.')
    return s


def present_count(slot_id, day):
    return _h['q']("SELECT COUNT(*) n FROM tt_attendance WHERE slot_id=? AND date=? AND status='present'",
                   slot_id, day.isoformat())[0]['n']


def photo_path(reg):
    """The enrolled photo of a student (same folder the face check uses), or None."""
    import config
    for ext in ('.jpeg', '.jpg', '.png', '.webp'):
        p = config.PHOTOS / f'{reg}{ext}'
        if p.exists():
            return p
    return None


def registered_count():
    return _h['q']('SELECT COUNT(*) n FROM tt_students')[0]['n']


def item(s, day, now=None):
    w = window_of(s, day)
    v, nets = setup_of(s['id'])
    return {'slot': s['id'], 'date': day.isoformat(), 'day': DAYS[s['weekday']], 'title': s['title'],
            'trainer': s['trainer'], 'room': s['room'], 'start': s['start'], 'end': s['end'],
            'opens': w[0].strftime('%H:%M') if w else '', 'closes': w[1].strftime('%H:%M') if w else '',
            'state': state_of(s, day, now),
            'location': bool(v), 'wifi': bool(nets), 'present': present_count(s['id'], day),
            'registered': registered_count()}


def open_classes(now=None):
    """(slot, date) pairs whose window is open right now."""
    now = now or _now()
    out = []
    for d in (now.date(), now.date() + timedelta(days=1)):     # a window can start before midnight
        for s in _h['q']('SELECT * FROM tt_slots WHERE weekday=?', d.weekday()):
            if state_of(s, d, now) == 'open':
                out.append((s, d))
    return out


class ClassTarget:
    """One training class on one date, as seen by the Upstride check-in (same methods as an event session)."""
    kind = 'class'

    def __init__(self, s, day):
        self.s, self.day = s, day
        self.id = f"class:{s['id']}:{day.isoformat()}"
        self.session = 0
        self.key = self.id
        self.name = f"{s['title']} · {s['start']}–{s['end']}"

    def require_open(self, finishing=False):
        now = _now()
        st = state_of(self.s, self.day, now)
        if st == 'open':
            return
        w = window_of(self.s, self.day)
        if finishing and st == 'closed' and w and now <= w[1] + GRACE:
            return
        if st == 'nowindow' or not w:
            raise HTTPException(403, 'Attendance for this class has no time window yet. Ask the admin.')
        a, b = w
        if st in ('blocked', 'setup'):
            raise HTTPException(403, 'Attendance for this class is not set up yet. Ask the admin.')
        if st == 'scheduled':
            raise HTTPException(403, f"Attendance opens at {a:%H:%M}.")
        raise HTTPException(403, f"Attendance closed at {b:%H:%M}.")

    def student(self, reg):
        reg = reg.strip().upper()
        r = _h['q']('SELECT reg, name FROM tt_students WHERE reg=?', reg)
        if not r:
            raise HTTPException(404, 'Not registered for placement training.')
        return r[0]

    def already_present(self, reg):
        r = _h['q']('SELECT status FROM tt_attendance WHERE slot_id=? AND date=? AND reg=?',
                    self.s['id'], self.day.isoformat(), reg)
        return bool(r and r[0]['status'] == 'present')

    def check_network(self, request):
        return network_in(setup_of(self.s['id'])[1], request)

    def check_location(self, loc):
        return location_in(setup_of(self.s['id'])[0], loc)

    def phone_used_for(self, device):
        r = _h['q']('SELECT reg FROM tt_device_marks WHERE slot_id=? AND date=? AND device=?',
                    self.s['id'], self.day.isoformat(), device)
        return r[0]['reg'] if r else None

    def claim_phone(self, device, reg):
        _h['x']('''INSERT INTO tt_device_marks(slot_id,date,device,reg,ts) VALUES(?,?,?,?,?)
                   ON CONFLICT(slot_id,date,device) DO NOTHING''',
                self.s['id'], self.day.isoformat(), device, reg, time.strftime('%Y-%m-%dT%H:%M:%S'))
        return self.phone_used_for(device) == reg

    def mark(self, reg, status, by):
        mark(self.s['id'], self.day, reg, status, by)


def target(raw):
    """The class named by a 'class:<slot>:<date>' id (sent back by the check-in page)."""
    try:
        _, sid, d = raw.split(':')
        s = occurrence(int(sid), date.fromisoformat(d))
    except (ValueError, HTTPException):
        raise HTTPException(422, 'Send back the class from the start step.')
    return ClassTarget(s, date.fromisoformat(d))


def open_targets_for(reg):
    reg = reg.strip().upper()
    if 'q' not in _h:                 # training not set up in this app
        return []
    if not _h['q']('SELECT 1 FROM tt_students WHERE reg=?', reg):
        return []
    return [ClassTarget(s, d) for s, d in open_classes()]


def mark(slot_id, day, reg, status, by):
    _h['x']('''INSERT INTO tt_attendance(slot_id,date,reg,status,time,marked_by) VALUES(?,?,?,?,?,?)
               ON CONFLICT(slot_id,date,reg) DO UPDATE SET status=excluded.status, time=excluded.time,
               marked_by=excluded.marked_by''',
            slot_id, day.isoformat(), reg, status, _now().strftime('%H:%M:%S'), by)


def register(app, h):
    _h.update(h)
    q, x, log, guard = h['q'], h['x'], h['log'], h['guard']
    safe = h['safe']
    # Trainees: the same list all semester, imported from one CSV / Excel file (name, register number, photo).
    # photo = file name in data/enroll_photos (the face Upstride check-ins are compared with), '' if none.
    have = {r['name'] for r in q('PRAGMA table_info(tt_students)')}
    if have and have != {'reg', 'name', 'photo', 'added_at'}:          # older layout
        keep = q('SELECT reg, name, added_at FROM tt_students')
        x('DROP TABLE tt_students')
    else:
        keep = []
    x('''CREATE TABLE IF NOT EXISTS tt_students(reg TEXT PRIMARY KEY, name TEXT NOT NULL,
           photo TEXT NOT NULL DEFAULT '', added_at TEXT NOT NULL)''')
    for r in keep:
        x('INSERT OR IGNORE INTO tt_students(reg,name,photo,added_at) VALUES(?,?,?,?)', r['reg'], r['name'], '', r['added_at'])
    x('''CREATE TABLE IF NOT EXISTS tt_slots(id INTEGER PRIMARY KEY, weekday INTEGER NOT NULL,
           start TEXT NOT NULL, end TEXT NOT NULL, title TEXT NOT NULL, trainer TEXT DEFAULT '',
           room TEXT DEFAULT '')''')
    cols = {r['name'] for r in q('PRAGMA table_info(tt_slots)')}
    for col in ('win_open', 'win_close'):            # attendance window, HH:MM, NULL = not set
        if col not in cols:
            x(f'ALTER TABLE tt_slots ADD COLUMN {col} TEXT')
    who = drive_photos.account()
    print(f'Drive photos: signed in as {who}' if who else
          'Drive photos: no Google service account key yet (see drive_photos.py); private photo links will fail.')
    x('''CREATE TABLE IF NOT EXISTS tt_venue(slot_id INTEGER PRIMARY KEY REFERENCES tt_slots(id) ON DELETE CASCADE,
           lat REAL NOT NULL, lng REAL NOT NULL, radius_m INTEGER NOT NULL, accuracy_m REAL NOT NULL,
           samples INTEGER NOT NULL, updated_at TEXT NOT NULL)''')
    x('''CREATE TABLE IF NOT EXISTS tt_networks(slot_id INTEGER NOT NULL REFERENCES tt_slots(id) ON DELETE CASCADE,
           network TEXT NOT NULL, added_at TEXT NOT NULL, PRIMARY KEY(slot_id, network))''')
    x('''CREATE TABLE IF NOT EXISTS tt_attendance(slot_id INTEGER NOT NULL REFERENCES tt_slots(id) ON DELETE CASCADE,
           date TEXT NOT NULL, reg TEXT NOT NULL, status TEXT NOT NULL, time TEXT NOT NULL,
           marked_by TEXT NOT NULL, PRIMARY KEY(slot_id, date, reg))''')
    x('''CREATE TABLE IF NOT EXISTS tt_device_marks(slot_id INTEGER NOT NULL REFERENCES tt_slots(id) ON DELETE CASCADE,
           date TEXT NOT NULL, device TEXT NOT NULL, reg TEXT NOT NULL, ts TEXT NOT NULL,
           PRIMARY KEY(slot_id, date, device))''')

    ip = lambda request: client_ip(request) or '-'

    # ---------- overview: timetable + upcoming windows ----------
    @app.get('/api/training')
    def overview(sid: str = Depends(guard)):
        now = _now()
        slots = q('SELECT * FROM tt_slots ORDER BY weekday, start')
        upcoming = []
        for i in range(UPCOMING_DAYS):
            d = now.date() + timedelta(days=i)
            for s in (t for t in slots if t["weekday"] == d.weekday()):
                upcoming.append(item(s, d, now))
        return {'now': now.isoformat(), 'today': DAYS[now.weekday()], 'days': DAYS, 'checks': dict(venue_api.CHECKS),
                'registered': registered_count(),
                'slots': [{**s, 'day': DAYS[s['weekday']],
                           'ready': bool(s['win_open'] and s['win_close']) and is_ready(*setup_of(s['id']))}
                          for s in slots],
                'upcoming': upcoming}

    # ---------- timetable ----------
    class NewSlot(BaseModel):
        weekday: int = Field(ge=0, le=6)
        start: str = Field(pattern=r'^([01]\d|2[0-3]):[0-5]\d$')
        end: str = Field(pattern=r'^([01]\d|2[0-3]):[0-5]\d$')
        title: str = Field(min_length=1, max_length=60)
        trainer: str = Field('', max_length=60)
        room: str = Field('', max_length=60)
        win_open: str = Field('', pattern=r"^(|([01]\d|2[0-3]):[0-5]\d)$")
        win_close: str = Field('', pattern=r"^(|([01]\d|2[0-3]):[0-5]\d)$")

    def check_window(o, c):
        if bool(o) != bool(c):
            raise HTTPException(422, 'Set both the opening and the closing time.')
        if o and c <= o:
            raise HTTPException(422, 'The window must close after it opens.')

    @app.post('/api/training/slots')
    def add_slot(body: NewSlot, request: Request, sid: str = Depends(guard)):
        if body.end <= body.start:
            raise HTTPException(422, 'The class must end after it starts.')
        check_window(body.win_open, body.win_close)
        clash = q('SELECT title FROM tt_slots WHERE weekday=? AND start<? AND end>?', body.weekday, body.end, body.start)
        if clash:
            raise HTTPException(409, f"Overlaps {clash[0]['title']}.")
        new = x('INSERT INTO tt_slots(weekday,start,end,title,trainer,room,win_open,win_close) VALUES(?,?,?,?,?,?,?,?)',
                body.weekday, body.start, body.end, body.title.strip(), body.trainer.strip(), body.room.strip(),
                body.win_open or None, body.win_close or None)
        log('tt_slot_added', f'{new} {DAYS[body.weekday]} {body.start}-{body.end} {body.title}', ip(request))
        return {'id': new}

    class SetWindow(BaseModel):
        opens: str = Field('', pattern=r"^(|([01]\d|2[0-3]):[0-5]\d)$")
        closes: str = Field('', pattern=r"^(|([01]\d|2[0-3]):[0-5]\d)$")
        date: str

    @app.put('/api/training/slots/{slot_id}/window')
    def set_window(slot_id: int, body: SetWindow, request: Request, sid: str = Depends(guard)):
        """Set (or clear, with both empty) the attendance window of a class; it repeats every week."""
        slot(slot_id)
        check_window(body.opens, body.closes)
        x('UPDATE tt_slots SET win_open=?, win_close=? WHERE id=?', body.opens or None, body.closes or None, slot_id)
        log('tt_window_set', f"{slot_id} {body.opens or '-'}-{body.closes or '-'}", ip(request))
        return details(slot_id, parse_day(body.date), request)

    @app.delete('/api/training/slots/{slot_id}')
    def delete_slot(slot_id: int, request: Request, sid: str = Depends(guard)):
        s = slot(slot_id)
        x('DELETE FROM tt_slots WHERE id=?', slot_id)
        log('tt_slot_deleted', f"{slot_id} {s['title']}", ip(request))
        return {'ok': True}

    # ---------- one class on one date ----------
    def details(slot_id, day, request):
        s = occurrence(slot_id, day)
        v, nets = setup_of(slot_id)
        st = state_of(s, day)
        marks = {r['reg']: r for r in q('SELECT reg, status, time, marked_by FROM tt_attendance WHERE slot_id=? AND date=?',
                                         slot_id, day.isoformat())}
        students = []
        for r in q('SELECT reg, name, photo FROM tt_students ORDER BY reg'):
            m = marks.get(r['reg'])
            status = m['status'] if m else ('absent' if st == 'closed' else 'pending')
            students.append({**r, 'status': status, 'time': m['time'] if m else '', 'by': m['marked_by'] if m else ''})
        mine = network_of(client_ip(request))
        return {**item(s, day), 'venue': v, 'networks': nets, 'your_network': mine,
                'on_wifi': bool(mine and mine in nets), 'max_accuracy': MAX_ACCURACY, 'checks': dict(venue_api.CHECKS),
                'default_radius': DEFAULT_RADIUS, 'students': students,
                'absent': sum(1 for t in students if t["status"] == "absent")}

    @app.get('/api/training/classes/{slot_id}/{day}')
    def get_class(slot_id: int, day: str, request: Request, sid: str = Depends(guard)):
        return details(slot_id, parse_day(day), request)

    class Mark(BaseModel):
        reg: str = Field(max_length=20)
        status: str = Field(pattern=r'^(present|absent)$')

    @app.post('/api/training/classes/{slot_id}/{day}/mark')
    def mark_one(slot_id: int, day: str, body: Mark, request: Request, sid: str = Depends(guard)):
        d = parse_day(day)
        occurrence(slot_id, d)
        reg = body.reg.strip().upper()
        if not q('SELECT 1 FROM tt_students WHERE reg=?', reg):
            raise HTTPException(404, 'Student not found.')
        mark(slot_id, d, reg, body.status, 'Admin')
        log('tt_mark', f'{slot_id}/{d} {reg} {body.status}', ip(request))
        return details(slot_id, d, request)

    # ---------- location and Wi-Fi for a slot (kept for every week) ----------
    class SetVenue(BaseModel):
        lat: float = Field(ge=-90, le=90)
        lng: float = Field(ge=-180, le=180)
        radius: int = Field(DEFAULT_RADIUS, ge=RADIUS_MIN, le=RADIUS_MAX)
        accuracy: float = Field(gt=0, le=10000)
        samples: int = Field(1, ge=1, le=1000)
        date: str

    @app.put('/api/training/slots/{slot_id}/venue')
    def set_venue(slot_id: int, body: SetVenue, request: Request, sid: str = Depends(guard)):
        slot(slot_id)
        x('''INSERT INTO tt_venue(slot_id,lat,lng,radius_m,accuracy_m,samples,updated_at) VALUES(?,?,?,?,?,?,?)
             ON CONFLICT(slot_id) DO UPDATE SET lat=excluded.lat, lng=excluded.lng, radius_m=excluded.radius_m,
               accuracy_m=excluded.accuracy_m, samples=excluded.samples, updated_at=excluded.updated_at''',
          slot_id, round(body.lat, 7), round(body.lng, 7), body.radius, round(body.accuracy, 1), body.samples,
          time.strftime('%Y-%m-%dT%H:%M:%S'))
        log('tt_venue_set', f'{slot_id} {body.lat:.6f},{body.lng:.6f} r={body.radius}m', ip(request))
        return details(slot_id, parse_day(body.date), request)

    class SetRadius(BaseModel):
        radius: int = Field(ge=RADIUS_MIN, le=RADIUS_MAX)
        date: str

    @app.patch('/api/training/slots/{slot_id}/venue')
    def set_radius(slot_id: int, body: SetRadius, request: Request, sid: str = Depends(guard)):
        slot(slot_id)
        if not setup_of(slot_id)[0]:
            raise HTTPException(409, 'Set the location first.')
        x('UPDATE tt_venue SET radius_m=? WHERE slot_id=?', body.radius, slot_id)
        return details(slot_id, parse_day(body.date), request)

    @app.delete('/api/training/slots/{slot_id}/venue')
    def clear_venue(slot_id: int, day: str, request: Request, sid: str = Depends(guard)):
        slot(slot_id)
        x('DELETE FROM tt_venue WHERE slot_id=?', slot_id)
        log('tt_venue_cleared', str(slot_id), ip(request))
        return details(slot_id, parse_day(day), request)

    @app.post('/api/training/slots/{slot_id}/networks')
    def add_network(slot_id: int, day: str, request: Request, sid: str = Depends(guard)):
        slot(slot_id)
        net = network_of(client_ip(request))
        if not net:
            raise HTTPException(422, 'No public address seen. Open Argus through its https address on the class Wi-Fi.')
        nets = setup_of(slot_id)[1]
        if net not in nets:
            if len(nets) >= MAX_NETWORKS:
                raise HTTPException(409, f'At most {MAX_NETWORKS} networks. Clear them and add again.')
            x('INSERT INTO tt_networks(slot_id,network,added_at) VALUES(?,?,?)',
              slot_id, net, time.strftime('%Y-%m-%dT%H:%M:%S'))
            log('tt_wifi_added', f'{slot_id} {net}', ip(request))
        return details(slot_id, parse_day(day), request)

    @app.delete('/api/training/slots/{slot_id}/networks')
    def clear_networks(slot_id: int, day: str, request: Request, sid: str = Depends(guard)):
        slot(slot_id)
        x('DELETE FROM tt_networks WHERE slot_id=?', slot_id)
        log('tt_wifi_cleared', str(slot_id), ip(request))
        return details(slot_id, parse_day(day), request)

    # ---------- trainee list: one file for every class ----------
    @app.post('/api/training/students/import')
    async def import_students(request: Request, file: UploadFile = File(...), sid: str = Depends(guard)):
        """Replace the trainee list. Columns: Name, Register number, Photo. Photo is a Google Drive link
        (shared "Anyone with the link"); each is downloaded, saved as REG.jpeg and enrolled for the face check.
        A picture placed in an Excel row also works."""
        name = (file.filename or '').lower()
        if not name.endswith(IMPORT_EXTS):
            raise HTTPException(415, 'Upload a CSV or Excel file (.csv, .xlsx, .xls).')
        data = await file.read(MAX_IMPORT + 1)
        if len(data) > MAX_IMPORT:
            raise HTTPException(413, 'File too large (limit 25 MB).')
        from roster_parser import parse_registration_file
        try:
            records, photos = await run_in_threadpool(parse_registration_file, name, data)
        except ValueError as err:
            raise HTTPException(422, str(err))
        if not records:
            raise HTTPException(422, 'No students found. The file needs a Name and a Register number column.')
        seen, rows = set(), []
        for r in records:
            if r['reg'] not in seen:
                seen.add(r['reg'])
                rows.append(r)
        ts = time.strftime('%Y-%m-%dT%H:%M:%S')
        with closing(_h['db']()) as c, c:   # replace the whole list in one step
            c.execute('DELETE FROM tt_students')
            c.executemany('INSERT INTO tt_students(reg,name,photo,added_at) VALUES(?,?,?,?)',
                          [(r['reg'], r['name'], '', ts) for r in rows])
        enrolled, rejected = 0, []
        links = [(r['reg'], r['photo_link']) for r in rows if r.get('photo_link')]
        if links:                           # Google Drive links -> REG.jpeg
            got, failed = await run_in_threadpool(drive_photos.download_all, links)
            have = {n.split('.')[0] for n, _ in got}
            photos = [p for p in photos if p[0].split('.')[0] not in have] + got
            rejected += [{'file': f['reg'], 'reason': f['reason']} for f in failed]
        if photos:                          # check each face and save it for the face check
            enrolled, bad, _ = await run_in_threadpool(_h['enroll_uploaded_photos'], None, photos, seen, '.jpeg')
            rejected += bad
        for r in rows:                      # link every trainee who has an enrolled photo (new or from before)
            if photo_path(r['reg']):
                x('UPDATE tt_students SET photo=? WHERE reg=?', photo_path(r['reg']).name, r['reg'])
        with_photo = q("SELECT COUNT(*) n FROM tt_students WHERE photo<>''")[0]['n']
        log('tt_students_imported', f'{len(rows)} from {name[:60]} photos={enrolled} rejected={len(rejected)}', ip(request))
        return {'imported': len(rows), 'total': registered_count(), 'photos': enrolled,
                'drive_account': drive_photos.account() or '',
                'with_photo': with_photo, 'rejected': rejected[:30]}

    @app.get('/api/training/photos/{reg}')
    def trainee_photo(reg: str, sid: str = Depends(guard)):
        reg = reg.strip().upper()
        if not _h['REG_RE'].match(reg) or not q('SELECT 1 FROM tt_students WHERE reg=?', reg):
            raise HTTPException(404, 'No photo')
        p = photo_path(reg)
        if not p:
            raise HTTPException(404, 'No photo')
        return FileResponse(p)

    # ---------- attendance report for one class ----------
    @app.get('/api/training/classes/{slot_id}/{day}/export')
    def export_class(slot_id: int, day: str, request: Request, sid: str = Depends(guard)):
        """Excel sheet for one class: Name, Register number, Status (Present / Absent). Ready once the window closes."""
        d = parse_day(day)
        s = occurrence(slot_id, d)
        if state_of(s, d) != 'closed':
            raise HTTPException(409, f"The report is ready after {finish_of(s, d):%H:%M}.")
        present = {r['reg'] for r in q("SELECT reg FROM tt_attendance WHERE slot_id=? AND date=? AND status='present'",
                                       slot_id, d.isoformat())}
        import openpyxl
        from openpyxl.styles import Font
        wb = openpyxl.Workbook()
        ws = wb.active
        ws.title = 'Attendance'
        ws.append(['Name', 'Register number', 'Status'])
        for cell in ws[1]:
            cell.font = Font(bold=True)
        for r in q('SELECT reg, name FROM tt_students ORDER BY reg'):
            ws.append([safe(r['name']), r['reg'], 'Present' if r['reg'] in present else 'Absent'])
        ws.column_dimensions['A'].width, ws.column_dimensions['B'].width, ws.column_dimensions['C'].width = 32, 18, 12
        out = io.BytesIO()
        wb.save(out)
        log('tt_export', f'{slot_id}/{d}', ip(request))
        fname = re.sub(r'[^a-z0-9]+', '-', s['title'].lower()).strip('-') or 'class'
        return Response(out.getvalue(),
                        media_type='application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
                        headers={'Content-Disposition': f'attachment; filename="{fname}-{d.isoformat()}-attendance.xlsx"'})
