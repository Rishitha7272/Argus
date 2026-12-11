"""Step 2 web part: the liveness API used by the Face recognition panel.
Hooked into app.py with:  import liveness_api; liveness_api.register(app, globals())"""
import time

import cv2
import numpy as np
from fastapi import Depends, HTTPException, Request
from pydantic import BaseModel, Field

from liveness import STEPS, check_liveness, new_challenge
from window_api import require_open
from face_queue import face_queue

MAX_FRAMES_PER_STEP = 4
MAX_FRAME_BYTES = 1_500_000


async def read_uploads(form):
    """The uploaded key frames of each liveness step, still compressed (small while waiting in the queue)."""
    raw = {}
    for name in STEPS:
        raw[name] = []
        for f in form.getlist(name)[:MAX_FRAMES_PER_STEP]:
            data = await f.read(MAX_FRAME_BYTES + 1)
            if len(data) > MAX_FRAME_BYTES:
                raise HTTPException(413, 'Frame too large.')
            raw[name].append(data)
    return raw


def decode_frames(raw):
    """Decode the frames when it is this check's turn."""
    frames = {}
    for name, blobs in raw.items():
        imgs = []
        for data in blobs:
            img = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR)
            if img is not None:
                if max(img.shape[:2]) > 960:
                    k = 960 / max(img.shape[:2])
                    img = cv2.resize(img, None, fx=k, fy=k)
                imgs.append(img)
        frames[name] = imgs
    return frames


def register(app, h):
    guard, event, q, log = h['guard'], h['event'], h['q'], h['log']
    upsert_attendance, REG_RE = h['upsert_attendance'], h['REG_RE']

    # Face marking must go through the liveness check: remove the old no-liveness scan route.
    app.router.routes[:] = [r for r in app.router.routes
                            if getattr(r, 'path', '') != '/api/events/{eid}/recognize']

    def live_event(eid, session):
        e = event(eid)
        if e['status'] != 'live':
            raise HTTPException(409, 'This event is not live.')
        if not 0 <= session < e['sessions']:
            raise HTTPException(422, 'Invalid session.')
        return e

    def student(eid, reg):
        reg = reg.strip().upper()
        if not REG_RE.match(reg):
            raise HTTPException(422, 'Invalid register number.')
        r = q('SELECT reg, name FROM roster WHERE event_id=? AND reg=?', eid, reg)
        if not r:
            raise HTTPException(404, 'Not registered for this event.')
        return r[0]

    def already_present(eid, session, reg):
        a = q('SELECT status FROM attendance WHERE event_id=? AND session=? AND reg=?', eid, session, reg)
        return bool(a and a[0]['status'] == 'present')

    class Start(BaseModel):
        reg: str = Field(max_length=20)
        session: int = Field(0, ge=0, le=9)

    @app.post('/api/events/{eid}/liveness/start')
    def liveness_start(eid: int, body: Start, request: Request, sid: str = Depends(guard)):
        live_event(eid, body.session)
        require_open(eid, body.session)
        s = student(eid, body.reg)
        if already_present(eid, body.session, s['reg']):
            return {'status': 'already', 'name': s['name']}
        ch = new_challenge(s['reg'], f'{eid}/{body.session}')
        return {'status': 'challenge', 'name': s['name'], **ch}

    @app.post('/api/events/{eid}/liveness/finish')
    async def liveness_finish(eid: int, request: Request, sid: str = Depends(guard)):
        if int(request.headers.get('content-length') or 0) > 20 * MAX_FRAME_BYTES:
            raise HTTPException(413, 'Upload too large.')
        form = await request.form()
        try:
            session = int(form.get('session', 0))
        except ValueError:
            raise HTTPException(422, 'Invalid session.')
        live_event(eid, session)
        require_open(eid, session, finishing=True)
        s = student(eid, str(form.get('reg', '')))
        token = str(form.get('token', ''))[:64]
        raw = await read_uploads(form)
        arrived = time.time()
        ip = request.client.host if request.client else '-'

        def check():                          # runs in the face queue, one check at a time
            t0 = time.time()
            res = check_liveness(token, s['reg'], decode_frames(raw), f'{eid}/{session}', at=arrived)
            if not res['ok']:
                log('liveness_failed', f"{eid}/{session} {s['reg']} {res['reason']}", ip)
                return {'status': 'failed', 'reason': res['reason'], 'name': s['name']}
            if already_present(eid, session, s['reg']):
                return {'status': 'already', 'name': s['name']}
            upsert_attendance(eid, session, s['reg'], 'present', 'Face+Liveness')
            log('liveness_present', f"{eid}/{session} {s['reg']} {time.time() - t0:.1f}s", ip)
            return {'status': 'present', 'name': s['name']}

        return await face_queue.run(check)

    # Shared with upstride_api.py (student check-in from the Upstride website).
    return {'live_event': live_event, 'student': student, 'already_present': already_present}
