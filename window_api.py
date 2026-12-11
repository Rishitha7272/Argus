"""Step 3: attendance time window for each event and session.
Students can give attendance only between the start and end time set by the admin.
Hooked into app.py with:  import window_api; window_api.register(app, globals())"""
from datetime import datetime, timedelta

from fastapi import Depends, HTTPException, Request
from pydantic import BaseModel, Field

GRACE = timedelta(minutes=2)        # a check started just before the end may still finish
MAX_LENGTH = timedelta(hours=12)
_h = {}


def _now():
    return datetime.now().replace(microsecond=0)


def _parse(v):
    try:
        return datetime.fromisoformat(v).replace(second=0, microsecond=0)
    except (TypeError, ValueError):
        raise HTTPException(422, 'Use a valid date and time.')


def window_state(eid, session):
    r = _h['q']('SELECT start_at, end_at FROM att_windows WHERE event_id=? AND session=?', eid, session)
    now = _now()
    out = {'state': 'not_set', 'now': now.isoformat()}
    if not r:
        return out
    s, e = datetime.fromisoformat(r[0]['start_at']), datetime.fromisoformat(r[0]['end_at'])
    out.update(start_at=s.isoformat(), end_at=e.isoformat(),
               state='upcoming' if now < s else 'open' if now < e else 'ended')
    return out


def require_open(eid, session, finishing=False):
    """Raise 403 unless attendance is open now for this event and session."""
    w = window_state(eid, session)
    if w['state'] == 'open':
        return
    if finishing and w['state'] == 'ended' and _now() <= datetime.fromisoformat(w['end_at']) + GRACE:
        return
    if w['state'] == 'not_set':
        raise HTTPException(403, 'Attendance is not open yet. Ask the admin to set the time window.')
    t = lambda k: datetime.fromisoformat(w[k]).strftime('%H:%M')
    if w['state'] == 'upcoming':
        raise HTTPException(403, f"Attendance opens at {t('start_at')}.")
    raise HTTPException(403, f"Attendance closed at {t('end_at')}.")


def register(app, h):
    _h.update(h)
    guard, event, x, log = h['guard'], h['event'], h['x'], h['log']
    x('''CREATE TABLE IF NOT EXISTS att_windows(
           event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
           session INTEGER NOT NULL, start_at TEXT NOT NULL, end_at TEXT NOT NULL,
           PRIMARY KEY(event_id, session))''')

    def check(eid, session):
        e = event(eid)
        if not 0 <= session < e['sessions']:
            raise HTTPException(422, 'Invalid session.')
        return e

    def save(eid, session, s, e, request, action):
        if e <= s:
            raise HTTPException(422, 'The end time must be after the start time.')
        if e - s > MAX_LENGTH:
            raise HTTPException(422, 'The window can be at most 12 hours long.')
        x('''INSERT INTO att_windows(event_id,session,start_at,end_at) VALUES(?,?,?,?)
             ON CONFLICT(event_id,session) DO UPDATE SET start_at=excluded.start_at, end_at=excluded.end_at''',
          eid, session, s.isoformat(), e.isoformat())
        log(action, f'{eid}/{session} {s:%Y-%m-%d %H:%M} to {e:%H:%M}', request.client.host if request.client else '-')
        return window_state(eid, session)

    @app.get('/api/events/{eid}/window')
    def get_window(eid: int, session: int = 0, sid: str = Depends(guard)):
        check(eid, session)
        return window_state(eid, session)

    class SetWindow(BaseModel):
        session: int = Field(0, ge=0, le=9)
        start: str = Field(max_length=25)
        end: str = Field(max_length=25)

    @app.put('/api/events/{eid}/window')
    def set_window(eid: int, body: SetWindow, request: Request, sid: str = Depends(guard)):
        check(eid, body.session)
        return save(eid, body.session, _parse(body.start), _parse(body.end), request, 'window_set')

    class OpenNow(BaseModel):
        session: int = Field(0, ge=0, le=9)
        minutes: int = Field(10, ge=1, le=720)

    @app.post('/api/events/{eid}/window/open-now')
    def open_now(eid: int, body: OpenNow, request: Request, sid: str = Depends(guard)):
        check(eid, body.session)
        s = _now().replace(second=0)
        return save(eid, body.session, s, s + timedelta(minutes=body.minutes), request, 'window_opened')

    class CloseNow(BaseModel):
        session: int = Field(0, ge=0, le=9)

    @app.post('/api/events/{eid}/window/close-now')
    def close_now(eid: int, body: CloseNow, request: Request, sid: str = Depends(guard)):
        check(eid, body.session)
        w = window_state(eid, body.session)
        if w['state'] != 'open':
            raise HTTPException(409, 'The window is not open.')
        x('UPDATE att_windows SET end_at=? WHERE event_id=? AND session=?', _now().isoformat(), eid, body.session)
        log('window_closed', f'{eid}/{body.session}', request.client.host if request.client else '-')
        return window_state(eid, body.session)