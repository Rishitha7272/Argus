# import cv2
# from insightface.app import FaceAnalysis
# import config

# _app = None


# def get_app():
#     global _app
#     if _app is None:
#         _app = FaceAnalysis(name=config.MODEL_NAME, providers=['CPUExecutionProvider'])
#         _app.prepare(ctx_id=-1, det_size=config.DET_SIZE)
#     return _app


# def get_faces(img_bgr):
#     faces = get_app().get(img_bgr)
#     return [f for f in faces if f.det_score >= config.MIN_DET_SCORE]


# def embed_image_file(path):
#     img = cv2.imread(str(path))
#     if img is None:
#         return None, 'unreadable image'
#     faces = get_faces(img)
#     if len(faces) == 0:
#         return None, 'no face found'
#     if len(faces) > 1:
#         return None, 'more than one face'
#     return faces[0].normed_embedding, 'ok'

import os
import queue
import threading
from contextlib import contextmanager

import cv2
import onnxruntime as ort
from insightface.app import FaceAnalysis
import config

_app = None


def _new_app(threads=0):
    """One copy of the face model. threads=0 lets ONNX Runtime use every core."""
    kw = {}
    if threads:
        so = ort.SessionOptions()
        so.intra_op_num_threads = threads
        kw['sess_options'] = so
    app = FaceAnalysis(name=config.MODEL_NAME, root=str(config.MODEL_ROOT),
                       providers=['CPUExecutionProvider'], **kw)
    app.prepare(ctx_id=-1, det_size=config.DET_SIZE)
    return app


def get_app():
    """A single copy for one-off scripts (e.g. prepare_photos.py), which may re-prepare it."""
    global _app
    if _app is None:
        _app = _new_app()
    return _app


# Copies of the model for the server, so FACE_WORKERS checks can run at the same time.
# One copy is not safe to use from two threads at once, so each call borrows a whole copy.
# Copies are made when first needed (up to FACE_WORKERS) and the cores are shared between them.
_free = queue.LifoQueue()
_made = 0
_made_lock = threading.Lock()


def _threads_per_copy():
    n = config.FACE_WORKERS
    return 0 if n <= 1 else max(1, (os.cpu_count() or n) // n)


@contextmanager
def _borrow():
    global _made
    try:
        app = _free.get_nowait()
    except queue.Empty:
        with _made_lock:
            grow = _made < config.FACE_WORKERS
            if grow:
                _made += 1
        if grow:
            try:
                app = _new_app(_threads_per_copy())
            except Exception:
                with _made_lock:
                    _made -= 1
                raise
        else:
            app = _free.get()                # wait for a copy to come back
    try:
        yield app
    finally:
        _free.put(app)


def get_faces(img_bgr, app=None):
    """Faces in one photo. Safe to call from several threads; pass app to use a specific copy."""
    if app is not None:
        faces = app.get(img_bgr)
    else:
        with _borrow() as a:
            faces = a.get(img_bgr)
    return [f for f in faces if f.det_score >= config.MIN_DET_SCORE]


def embed_image_file(path):
    img = cv2.imread(str(path))
    if img is None:
        return None, 'unreadable image'
    faces = get_faces(img)
    if len(faces) == 0:
        return None, 'no face found'
    if len(faces) > 1:
        return None, 'more than one face'
    return faces[0].normed_embedding, 'ok'
