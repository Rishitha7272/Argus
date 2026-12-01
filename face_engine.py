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

import cv2
from insightface.app import FaceAnalysis
import config

_app = None


def get_app():
    global _app
    if _app is None:
        _app = FaceAnalysis(
            name=config.MODEL_NAME,
            root=str(config.MODEL_ROOT),
            providers=['CPUExecutionProvider'],
        )
        _app.prepare(ctx_id=-1, det_size=config.DET_SIZE)
    return _app


def get_faces(img_bgr):
    faces = get_app().get(img_bgr)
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
