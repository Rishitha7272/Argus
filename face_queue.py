"""Queue for face checks, so a crowd (e.g. 200 students at once) waits in line instead of
overloading the laptop.

- config.FACE_WORKERS checks run at the same time (4 by default); the rest wait in order. Each running
  check borrows its own copy of the face model (face_engine), so they don't get in each other's way.
- Waiting checks keep only their compressed photos; photos are decoded when it is their turn.
- The line has a maximum length; past it, new checks are told to try again shortly (no crash).
- Each check gets a job id. Callers either await it (admin panel, local) or poll its status
  (Upstride, because Cloudflare Tunnel ends any single request after 100 seconds).
"""
import asyncio
import secrets
import time
from collections import deque

from fastapi import HTTPException
from starlette.concurrency import run_in_threadpool

import config

MAX_WAITING = 400        # checks allowed in line at once
KEEP_RESULTS = 15 * 60   # seconds a finished result can still be collected


class FaceQueue:
    def __init__(self, max_waiting=MAX_WAITING, workers=None):
        self.max_waiting = max_waiting
        self.workers = workers or config.FACE_WORKERS
        self.line = deque()          # job ids waiting, in order
        self.jobs = {}               # job id -> {'fn', 'state', 'result', 'error', 'done', 't0', 'future'}
        self.avg = 1.5               # seconds one check takes (while others run too), updated as checks run
        self.running = set()         # job ids being checked now
        self.tasks = []
        self.wake = None

    # ---------- adding work ----------
    def submit(self, fn):
        """Queue fn (a plain function run in a worker thread). Returns the job id."""
        self._tidy()
        if len(self.line) >= self.max_waiting:
            raise HTTPException(503, 'Argus is very busy right now. Wait a minute and try again.')
        loop = asyncio.get_running_loop()
        self.tasks = [t for t in self.tasks if not t.done()]
        if not self.tasks:
            self.wake = asyncio.Event()
        while len(self.tasks) < self.workers:
            self.tasks.append(loop.create_task(self._work()))
        job = secrets.token_urlsafe(16)
        self.jobs[job] = {'fn': fn, 'state': 'queued', 'result': None, 'error': None,
                          'done': None, 't0': time.time(), 'future': loop.create_future()}
        self.line.append(job)
        self.wake.set()
        return job

    async def run(self, fn):
        """Queue fn and wait for its result (raises the same error fn raised)."""
        job = self.submit(fn)
        await asyncio.shield(self.jobs[job]['future'])
        return self.collect(job)

    # ---------- reading results ----------
    def position(self, job):
        """1 = next in line, 0 = being checked now."""
        if job in self.running:
            return 0
        try:
            return self.line.index(job) + 1
        except ValueError:
            return 0

    def status(self, job):
        j = self.jobs.get(job)
        if not j:
            raise HTTPException(404, 'This check is unknown or too old. Start again.')
        if j['state'] in ('queued', 'checking'):
            pos = self.position(job)
            # `workers` checks finish every `avg` seconds, so place N starts after about N / workers rounds.
            return {'status': j['state'], 'position': pos,
                    'wait': round((-(-pos // self.workers) + 1) * self.avg)}
        return self.collect(job)

    def collect(self, job):
        j = self.jobs[job]
        if j['error'] is not None:
            raise j['error']
        return j['result']

    def stats(self):
        return {'waiting': len(self.line), 'checking': len(self.running), 'at_once': self.workers,
                'seconds_per_check': round(self.avg, 2)}

    # ---------- the workers (FACE_WORKERS of them, all taking from the same line) ----------
    async def _work(self):
        while True:
            if not self.line:
                self.wake.clear()
                await self.wake.wait()
                continue
            job = self.line.popleft()
            j = self.jobs.get(job)
            if not j:
                continue
            self.running.add(job)
            j['state'] = 'checking'
            t = time.time()
            try:
                j['result'] = await run_in_threadpool(j['fn'])
            except HTTPException as e:
                j['error'] = e
            except Exception as e:            # never let one bad check stop the line
                j['error'] = HTTPException(500, 'The face check failed on the server. Try again.')
                print('face check error:', repr(e))
            finally:
                self.avg = 0.8 * self.avg + 0.2 * (time.time() - t)
                j['state'], j['done'], j['fn'] = 'done', time.time(), None
                self.running.discard(job)
                if not j['future'].done():
                    j['future'].set_result(True)

    def _tidy(self):
        now = time.time()
        for k in [k for k, j in self.jobs.items() if j['done'] and now - j['done'] > KEEP_RESULTS]:
            self.jobs.pop(k, None)


face_queue = FaceQueue()
