"""Student check-in from the Upstride website.

Students never sign in to Argus. They sign in to Upstride, and Upstride's server gives the
check-in page a short-lived signed pass that says which student this is. Upstride's page runs
the camera and sends the photos here together with the pass. Argus checks the pass signature
(with a secret only Upstride and Argus know), then runs the same face + liveness check as the
admin panel and marks the student present.

Settings in .env:
    UPSTRIDE_SECRET=<shared secret>          make one with:  python upstride_pass.py new-secret
    UPSTRIDE_ORIGIN=https://upstride.example.com   Upstride's web address (placeholder until it is live);
                                             several allowed, separated by commas

Pass format (see upstride_pass.py and docs/upstride/):
    v1.<base64url(JSON payload)>.<base64url(HMAC-SHA256(secret, "v1." + payload part))>
    payload: {"reg": "9924051005", "device": "<phone id from Upstride's own cookie>",
              "exp": <unix seconds>, "nonce": "<random>",
              "event": <Argus event id, optional>, "session": <0-based session, optional>}

At the venue (venue_api.py): if the admin added the venue Wi-Fi, /start is accepted only from that router's
public IP; if the admin set a venue location, the page sends the phone's location and Argus refuses phones
outside the radius. Either, both or neither can be set per event.

One phone, one student: Upstride keeps a permanent random id for each phone in its own cookie and
puts it in the pass. Argus refuses a pass whose phone already checked in a different student in
the same event session.

Hooked into app.py with:  import upstride_api; upstride_api.register(app, globals(), shared)"""
import base64
import hashlib
import hmac
import json
import os
import time

from fastapi import HTTPException, Request
from fastapi.responses import Response
from pydantic import BaseModel, Field

from liveness import check_liveness, new_challenge
from face_queue import face_queue
from liveness_api import MAX_FRAME_BYTES, decode_frames, read_uploads
from venue_api import Location, check_location, check_network, client_ip, network_of
from window_api import require_open, window_state
import training_api

PLACEHOLDER_ORIGIN = 'https://upstride.example.com'   # replace in .env once Upstride is live
MAX_PASS_LIFE = 10 * 60          # a pass may be valid for at most 10 minutes (Upstride uses 5)
CLOCK_SLACK = 60                 # allow a minute of clock difference between the two servers
STARTS_PER_PASS = 5              # tries with one pass (a failed liveness check can be retried)
STARTS_PER_STUDENT = 10          # tries per student per 10 minutes, across passes
MARKED_BY = 'Upstride+Face'
ONE_PER_PHONE = ('This phone has already checked in another student for this session. '
                 'Each phone can check in only one student.')


def b64d(part):
    return base64.urlsafe_b64decode(part + '=' * (-len(part) % 4))


def read_pass(raw, secret, now=None):
    """Check a pass and return its payload. Raises 401 if it is forged, broken or expired."""
    now = time.time() if now is None else now
    bad = HTTPException(401, 'Check-in pass is not valid. Open the check-in page from Upstride again.')
    if not secret or not isinstance(raw, str) or len(raw) > 1024:
        raise bad
    parts = raw.split('.')
    if len(parts) != 3 or parts[0] != 'v1':
        raise bad
    want = hmac.new(secret.encode(), f'v1.{parts[1]}'.encode(), hashlib.sha256).digest()
    try:
        got, data = b64d(parts[2]), json.loads(b64d(parts[1]))
    except (ValueError, TypeError):
        raise bad
    if not hmac.compare_digest(want, got) or not isinstance(data, dict):
        raise bad
    exp = data.get('exp')
    if not isinstance(exp, (int, float)) or exp > now + MAX_PASS_LIFE + CLOCK_SLACK:
        raise bad
    if exp < now - CLOCK_SLACK:
        raise HTTPException(401, 'Check-in pass has expired. Open the check-in page from Upstride again.')
    if not isinstance(data.get('reg'), str) or not isinstance(data.get('nonce'), str) or len(data['nonce']) > 64:
        raise bad
    dev = data.get('device')
    if not isinstance(dev, str) or not 16 <= len(dev) <= 128:
        raise bad
    for k in ('event', 'session'):
        if data.get(k) is not None and not isinstance(data[k], int):
            raise bad
    return data


def register(app, h, shared):
    q, x, log, ENV = h['q'], h['x'], h['log'], h.get('ENV', {})
    upsert_attendance = h['upsert_attendance']
    live_event, student, already_present = shared['live_event'], shared['student'], shared['already_present']
    setting = lambda k, d='': os.environ.get(k) or ENV.get(k) or d
    secret = setting('UPSTRIDE_SECRET')
    origins = {o.strip().rstrip('/') for o in setting('UPSTRIDE_ORIGIN', PLACEHOLDER_ORIGIN).split(',') if o.strip()}
    uses, tries = {}, {}           # nonce -> {'n', 'exp', 'done'};  reg -> [start times]
    sent = {}                      # (challenge token, pass) -> job: a re-sent upload gets the same place in line

    # ---------- which website may call these addresses (CORS) ----------
    @app.middleware('http')
    async def upstride_cors(request: Request, call_next):
        if not request.url.path.startswith('/api/upstride/'):
            return await call_next(request)
        origin = (request.headers.get('origin') or '').rstrip('/')
        allowed = origin in origins
        if origin and not allowed:            # a browser on some other website
            return Response('{"detail":"This website may not send check-ins to Argus."}', 403,
                            media_type='application/json')
        if request.method == 'OPTIONS':
            resp = Response(status_code=204)
        else:
            resp = await call_next(request)
        if allowed:
            resp.headers['Access-Control-Allow-Origin'] = origin
            resp.headers['Access-Control-Allow-Methods'] = 'GET, POST, OPTIONS'
            resp.headers['Access-Control-Allow-Headers'] = 'Content-Type'
            resp.headers['Access-Control-Max-Age'] = '600'
            resp.headers['Vary'] = 'Origin'
        return resp

    # ---------- helpers ----------
    def check_pass(raw):
        if not secret:
            raise HTTPException(503, 'Upstride check-in is not set up on Argus yet (UPSTRIDE_SECRET is missing).')
        p = read_pass(raw, secret)
        now = time.time()
        for n in [n for n, u in uses.items() if u['exp'] < now - CLOCK_SLACK]:
            uses.pop(n, None)
        u = uses.setdefault(p['nonce'], {'n': 0, 'exp': p['exp'], 'done': False})
        if u['done']:
            raise HTTPException(409, 'This check-in pass was already used. Open the check-in page from Upstride again.')
        return p, u

    class EventTarget:
        """One event session. A training class (training_api.ClassTarget) has the same methods."""
        kind = 'event'

        def __init__(self, eid, ses):
            self.id, self.session, self.key = eid, ses, f'{eid}/{ses}'
            self.name = q('SELECT name FROM events WHERE id=?', eid)[0]['name']

        def require_open(self, finishing=False):
            live_event(self.id, self.session)
            require_open(self.id, self.session, finishing=finishing)

        def student(self, reg):
            return student(self.id, reg)

        def already_present(self, reg):
            return already_present(self.id, self.session, reg)

        def check_network(self, request):
            return check_network(self.id, request)

        def check_location(self, loc):
            return check_location(self.id, loc)

        def phone_used_for(self, device):
            return phone_used_for(self.id, self.session, device)

        def claim_phone(self, device, reg):
            return claim_phone(self.id, self.session, device, reg)

        def mark(self, reg, status, by):
            upsert_attendance(self.id, self.session, reg, status, by)

    def where(p):
        """What this pass checks in to: the event named in it, or the one open event session or
        placement-training class the student belongs to."""
        reg = p['reg'].strip().upper()
        if p.get('event') is not None:
            t = EventTarget(live_event(p['event'], p.get('session') or 0)['id'], p.get('session') or 0)
            t.require_open()
            return t
        found = []
        for e in q("""SELECT e.id, e.sessions FROM events e JOIN roster r ON r.event_id=e.id
                      WHERE e.status='live' AND e.archived=0 AND r.reg=?""", reg):
            found += [EventTarget(e['id'], s) for s in range(e['sessions'])
                      if window_state(e['id'], s)['state'] == 'open']
        found += training_api.open_targets_for(reg)
        if not found:
            raise HTTPException(403, 'Attendance is not open for you right now.')
        if len(found) > 1:
            raise HTTPException(409, 'More than one session is open. Upstride must name the event in the pass.')
        return found[0]

    def sent_back(raw_event, raw_session):
        """The event session or class Argus picked at start, as the check-in page sends it back."""
        if str(raw_event).startswith('class:'):
            return training_api.target(str(raw_event)[:40])
        try:
            eid, ses = int(raw_event), int(raw_session)
        except (TypeError, ValueError):
            raise HTTPException(422, 'Send back the event and session from the start step.')
        live_event(eid, ses)
        return EventTarget(eid, ses)

    # One phone -> one student per event session.
    x('''CREATE TABLE IF NOT EXISTS device_marks(
           event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
           session INTEGER NOT NULL, device TEXT NOT NULL, reg TEXT NOT NULL, ts TEXT NOT NULL,
           PRIMARY KEY(event_id, session, device))''')
    def phone_used_for(eid, ses, device):
        r = q('SELECT reg FROM device_marks WHERE event_id=? AND session=? AND device=?', eid, ses, 'up:' + device)
        return r[0]['reg'] if r else None

    def claim_phone(eid, ses, device, reg):
        x('''INSERT INTO device_marks(event_id,session,device,reg,ts) VALUES(?,?,?,?,?)
             ON CONFLICT(event_id,session,device) DO NOTHING''',
          eid, ses, 'up:' + device, reg, time.strftime('%Y-%m-%dT%H:%M:%S'))
        return phone_used_for(eid, ses, device) == reg

    def ip(request):                       # the student's real address (through Cloudflare Tunnel too)
        return client_ip(request) or '-'

    # ---------- the two steps Upstride's page calls ----------
    class Start(BaseModel):
        # "pass" is a Python keyword, so the field is named pass_ and read from "pass".
        pass_: str = Field(alias='pass', max_length=1024)
        # The phone's position {lat, lng, accuracy}; checked against the event's venue (venue_api.py).
        location: Location | None = None

    @app.post('/api/upstride/start')
    def upstride_start(body: Start, request: Request):
        p, u = check_pass(body.pass_)
        t = where(p)
        s = t.student(p['reg'])
        now = time.time()
        tries[s['reg']] = [t for t in tries.get(s['reg'], []) if now - t < 600]
        if u['n'] >= STARTS_PER_PASS or len(tries[s['reg']]) >= STARTS_PER_STUDENT:
            raise HTTPException(429, 'Too many tries. Wait a few minutes and try again.')
        u['n'] += 1
        tries[s['reg']].append(now)
        other = t.phone_used_for(p['device'])
        if other and other != s['reg']:
            log('upstride_phone_reused', f"{t.key} {s['reg']} (phone used for {other})", ip(request))
            raise HTTPException(403, ONE_PER_PHONE)
        if t.already_present(s['reg']):
            return {'status': 'already', 'name': s['name']}
        try:
            t.check_network(request)
        except HTTPException as e:
            log('upstride_off_wifi', f"{t.key} {s['reg']} from {network_of(client_ip(request)) or 'private/unknown'}",
                ip(request))
            raise e
        try:
            dist = t.check_location(body.location)
        except HTTPException as e:
            where_at = (f"{body.location.lat:.6f},{body.location.lng:.6f} ±{body.location.accuracy:.0f}m"
                        if body.location else 'no location')
            log('upstride_outside', f"{t.key} {s['reg']} {where_at}", ip(request))
            raise e
        ch = new_challenge(s['reg'], t.key)
        at = f' at {round(dist)} m' if dist is not None else ''
        log('upstride_start', f"{t.key} {s['reg']}{at}", ip(request))
        return {'status': 'challenge', 'name': s['name'],
                'event': {'id': t.id, 'name': t.name, 'session': t.session, 'kind': t.kind}, **ch}

    @app.post('/api/upstride/finish')
    async def upstride_finish(request: Request):
        if int(request.headers.get('content-length') or 0) > 20 * MAX_FRAME_BYTES:
            raise HTTPException(413, 'Upload too large.')
        form = await request.form()
        token = str(form.get('token', ''))[:64]
        again = (token, str(form.get('pass', ''))[:1024])
        if again in sent:                     # the page re-sent its photos (e.g. after a dropped connection)
            try:
                return {'job': sent[again], **face_queue.status(sent[again])}
            except HTTPException:
                sent.pop(again, None)
        p, u = check_pass(str(form.get('pass', '')))
        t = sent_back(form.get('event', ''), form.get('session', ''))   # what Argus picked at start
        if p.get('event') is not None and (t.id, t.session) != (p['event'], p.get('session') or 0):
            raise HTTPException(403, 'This pass is for a different event session.')
        t.require_open(finishing=True)
        s = t.student(p['reg'])
        other = t.phone_used_for(p['device'])
        if other and other != s['reg']:
            raise HTTPException(403, ONE_PER_PHONE)
        raw = await read_uploads(form)
        arrived, addr = time.time(), ip(request)

        def check():                          # runs in the face queue, one check at a time
            res = check_liveness(token, s['reg'], decode_frames(raw), t.key, at=arrived)
            if not res['ok']:
                log('upstride_failed', f"{t.key} {s['reg']} {res['reason']}", addr)
                return {'status': 'failed', 'reason': res['reason'], 'name': s['name']}
            u['done'] = True                  # one pass marks attendance once
            if t.already_present(s['reg']):
                return {'status': 'already', 'name': s['name']}
            if not t.claim_phone(p['device'], s['reg']):   # another student finished first on this phone
                log('upstride_phone_reused', f"{t.key} {s['reg']}", addr)
                raise HTTPException(403, ONE_PER_PHONE)
            t.mark(s['reg'], 'present', MARKED_BY)
            log('upstride_present', f"{t.key} {s['reg']}", addr)
            return {'status': 'present', 'name': s['name']}

        # Answer at once with a place in line; the page asks /api/upstride/result/<job> until it is done.
        # (Cloudflare Tunnel ends any single request after 100 seconds, and a crowd can take longer.)
        job = face_queue.submit(check)
        if len(sent) > 5000:                  # forget the oldest
            for k in list(sent)[:1000]:
                sent.pop(k, None)
        sent[again] = job
        return {'job': job, **face_queue.status(job)}

    @app.get('/api/upstride/result/{job}')
    def upstride_result(job: str):
        """'queued' (with place in line and seconds to wait), 'checking', or the final result."""
        if len(job) > 64:
            raise HTTPException(404, 'Unknown check.')
        return face_queue.status(job)

    if not secret:
        print('Upstride check-in is off: set UPSTRIDE_SECRET in .env (python upstride_pass.py new-secret).')
