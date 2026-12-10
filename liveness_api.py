"""Step 2 web part: the liveness API used by the Face recognition panel.
Hooked into app.py with:  import liveness_api; liveness_api.register(app, globals())"""
import time

import cv2
import numpy as np
from fastapi import Depends, HTTPException, Request
from pydantic import BaseModel, Field
from starlette.concurrency import run_in_threadpool

from liveness import STEPS, check_liveness, new_challenge

MAX_FRAMES_PER_STEP = 4
MAX_FRAME_BYTES = 1_500_000
MAX_ATTEMPTS = 3                       # per student, event and session


def register(app, h):
    guard, event, q, log = h['guard'], h['event'], h['q'], h['log']
    upsert_attendance, REG_RE = h['upsert_attendance'], h['REG_RE']
    attempts = {}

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
    def liveness_start(eid: int, body: Start, sid: str = Depends(guard)):
        live_event(eid, body.session)
        s = student(eid, body.reg)
        if already_present(eid, body.session, s['reg']):
            return {'status': 'already', 'name': s['name']}
        n = attempts.get((eid, body.session, s['reg']), 0)
        if n >= MAX_ATTEMPTS:
            raise HTTPException(429, 'Too many attempts. Ask an admin to mark you manually.')
        ch = new_challenge(s['reg'], f'{eid}/{body.session}')
        return {'status': 'challenge', 'name': s['name'], 'attempts_left': MAX_ATTEMPTS - n, **ch}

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
        s = student(eid, str(form.get('reg', '')))
        token = str(form.get('token', ''))[:64]
        frames = {}
        for name in STEPS:
            imgs = []
            for f in form.getlist(name)[:MAX_FRAMES_PER_STEP]:
                data = await f.read(MAX_FRAME_BYTES + 1)
                if len(data) > MAX_FRAME_BYTES:
                    raise HTTPException(413, 'Frame too large.')
                img = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR)
                if img is not None:
                    if max(img.shape[:2]) > 960:
                        k = 960 / max(img.shape[:2])
                        img = cv2.resize(img, None, fx=k, fy=k)
                    imgs.append(img)
            frames[name] = imgs
        key = (eid, session, s['reg'])
        attempts[key] = attempts.get(key, 0) + 1
        t0 = time.time()
        res = await run_in_threadpool(check_liveness, token, s['reg'], frames, f'{eid}/{session}')
        ip = request.client.host if request.client else '-'
        if not res['ok']:
            log('liveness_failed', f"{eid}/{session} {s['reg']} {res['reason']}", ip)
            return {'status': 'failed', 'reason': res['reason'], 'name': s['name'],
                    'attempts_left': max(0, MAX_ATTEMPTS - attempts[key])}
        if already_present(eid, session, s['reg']):
            return {'status': 'already', 'name': s['name']}
        upsert_attendance(eid, session, s['reg'], 'present', 'Face+Liveness')
        log('liveness_present', f"{eid}/{session} {s['reg']} {time.time() - t0:.1f}s", ip)
        return {'status': 'present', 'name': s['name']}
