"""1:1 face check: is the person in this frame the logged-in student?
Compares one live frame with ONLY that student's stored face in data/embeddings.npz."""
import threading

import numpy as np

import config
from face_engine import get_faces

THRESHOLD = getattr(config, 'VERIFY_THRESHOLD', config.MATCH_THRESHOLD)
_LOCK = threading.Lock()                   # the face model is not safe to call from many threads at once
_CACHE = {'mtime': None, 'emb': {}}


def stored_embedding(reg):
    """Stored face vector for one register number (None if not enrolled).
    Reloads automatically when enroll.py rewrites embeddings.npz."""
    if not config.EMB_FILE.exists():
        return None
    mtime = config.EMB_FILE.stat().st_mtime
    if _CACHE['mtime'] != mtime:
        d = np.load(config.EMB_FILE, allow_pickle=False)
        _CACHE['emb'] = {str(r).strip().upper(): v for r, v in zip(d['reg_nos'], d['vectors'])}
        _CACHE['mtime'] = mtime
    return _CACHE['emb'].get(str(reg).strip().upper())


def verify_frame(img_bgr, reg):
    """Returns a dict with 'status': match | no_match | no_face | multiple_faces | no_face_data | bad_image,
    plus 'similarity' when a face was compared."""
    if img_bgr is None or getattr(img_bgr, 'size', 0) == 0:
        return {'status': 'bad_image'}
    ref = stored_embedding(reg)
    if ref is None:
        return {'status': 'no_face_data'}
    with _LOCK:
        faces = get_faces(img_bgr)
    if not faces:
        return {'status': 'no_face'}
    if len(faces) > 1:
        return {'status': 'multiple_faces'}
    sim = float(faces[0].normed_embedding @ ref)
    return {'status': 'match' if sim >= THRESHOLD else 'no_match',
            'similarity': round(sim, 3), 'threshold': THRESHOLD}