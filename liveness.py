"""Step 2: liveness. Random order of actions (blink twice, turn left, turn right).
The browser sends a few key frames per action; the server picks the best frame for
each one and checks it, plus the 1:1 face check on every frame."""
import random
import secrets
import time

import numpy as np

import config
from face_engine import get_faces
from verify import THRESHOLD, stored_embedding

ACTIONS = ['blink', 'left', 'right']
STEPS = ('front', 'left', 'right', 'blink1', 'blink2')
CHALLENGE_TTL = 120                     # seconds a challenge stays valid
FRONT_MAX_YAW = 15                      # degrees: "looking straight"
TURN_MIN_YAW = 20                       # degrees: a real head turn
BLINK_RATIO = getattr(config, 'BLINK_RATIO', 0.6)     # closed eye must be below 60% of the open eye
TURN_THRESHOLD = THRESHOLD - 0.10       # turned faces match a little lower

_CHALLENGES = {}


def new_challenge(reg, key=''):
    """key ties the challenge to an event and session, e.g. '3/0'."""
    now = time.time()
    for t in [t for t, c in _CHALLENGES.items() if c['exp'] < now]:
        _CHALLENGES.pop(t, None)
    order = ACTIONS[:]
    random.shuffle(order)
    token = secrets.token_urlsafe(16)
    _CHALLENGES[token] = {'reg': reg, 'key': key, 'order': order, 'exp': now + CHALLENGE_TTL}
    return {'token': token, 'order': order}


def one_face(img):
    faces = get_faces(img)                    # safe from several threads: face_engine lends whole copies
    if len(faces) != 1:
        return None, 'no face' if not faces else 'more than one face'
    return faces[0], ''


def yaw(face):
    return float(face.pose[1]) if getattr(face, 'pose', None) is not None else None


def eye_openness(face):
    """Eye height / width from the 106 landmarks around each eye. Lower = more closed."""
    lm, kps = getattr(face, 'landmark_2d_106', None), face.kps
    if lm is None:
        return None
    radius = 0.22 * np.linalg.norm(kps[0] - kps[1])
    vals = []
    for centre in kps[:2]:
        pts = lm[np.linalg.norm(lm - centre, axis=1) < radius]
        if len(pts) < 4:
            return None
        vals.append(np.ptp(pts[:, 1]) / max(np.ptp(pts[:, 0]), 1e-6))
    return float(np.mean(vals))


def _measure(img, ref):
    face, why = one_face(img)
    if face is None:
        return None, why
    return {'sim': round(float(face.normed_embedding @ ref), 3), 'yaw': yaw(face), 'eye': eye_openness(face)}, ''


def _best(images, ref, score):
    """Measure each image and keep the one with the highest score(); returns (measurement, reason)."""
    best, why = None, 'no frames'
    for img in images:
        m, w = _measure(img, ref)
        if m is None:
            why = w
            continue
        if best is None or score(m) > score(best):
            best = m
    return best, why


def check_liveness(token, reg, frames, key='', at=None):
    """frames: {'front': [img], 'left': [img, ...], 'right': [...], 'blink1': [...], 'blink2': [...]}
    at: when the photos arrived (a check that waited in the queue is judged by its arrival time).
    Returns {'ok': bool, 'reason': str, 'details': {...}}. A token works only once."""
    ch = _CHALLENGES.pop(token, None)
    if not ch or ch['reg'] != reg or ch['key'] != key or (at or time.time()) > ch['exp']:
        return {'ok': False, 'reason': 'Challenge expired or invalid. Start again.'}
    ref = stored_embedding(reg)
    if ref is None:
        return {'ok': False, 'reason': 'No face data for this student.'}

    scores = {
        'front': lambda m: -abs(m['yaw'] or 99),
        'left': lambda m: abs(m['yaw'] or 0),
        'right': lambda m: abs(m['yaw'] or 0),
        'blink1': lambda m: -(m['eye'] if m['eye'] is not None else 9),
        'blink2': lambda m: -(m['eye'] if m['eye'] is not None else 9),
    }
    d = {}
    for name in STEPS:
        imgs = frames.get(name) or []
        if not imgs:
            return {'ok': False, 'reason': f'Missing {name} frame.'}
        m, why = _best(imgs, ref, scores[name])
        if m is None:
            return {'ok': False, 'reason': f'{name}: {why}.'}
        d[name] = m

    for name in ('front', 'blink1', 'blink2'):
        if d[name]['sim'] < THRESHOLD:
            return {'ok': False, 'reason': 'Face does not match this student.', 'details': d}
    for name in ('left', 'right'):
        if d[name]['sim'] < TURN_THRESHOLD:
            return {'ok': False, 'reason': 'Face does not match this student.', 'details': d}
    if d['front']['yaw'] is None or abs(d['front']['yaw']) > FRONT_MAX_YAW:
        return {'ok': False, 'reason': 'Look straight at the camera at the start.', 'details': d}
    yl, yr = d['left']['yaw'] or 0, d['right']['yaw'] or 0
    if abs(yl) < TURN_MIN_YAW:
        return {'ok': False, 'reason': 'Turn your head further when asked to turn LEFT.', 'details': d}
    if abs(yr) < TURN_MIN_YAW:
        return {'ok': False, 'reason': 'Turn your head further when asked to turn RIGHT.', 'details': d}
    if (yl > 0) == (yr > 0):
        return {'ok': False, 'reason': 'Turn LEFT and RIGHT in opposite directions.', 'details': d}
    open_eye = d['front']['eye']
    for name in ('blink1', 'blink2'):
        if open_eye is None or d[name]['eye'] is None or d[name]['eye'] > BLINK_RATIO * open_eye:
            return {'ok': False, 'reason': 'Eyes were not closed. Close them fully when asked.', 'details': d}
    return {'ok': True, 'reason': 'Live check passed.', 'details': d}