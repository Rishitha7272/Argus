# #from pathlib import Path

# ROOT = Path(__file__).resolve().parent
# DATA = ROOT / 'data'
# PHOTOS = DATA / 'enroll_photos'
# TEST_PHOTOS = DATA / 'test_photos'
# EMB_FILE = DATA / 'embeddings.npz'
# STUDENTS_CSV = DATA / 'students.csv'
# ATTENDANCE_DIR = DATA / 'attendance'

# MODEL_NAME = 'buffalo_l'
# DET_SIZE = (640, 640)      # use (320, 320) if the live view is slow
# MIN_DET_SCORE = 0.60       # ignore weak face detections
# CAMERA_INDEX = 0           # change to 1 if the wrong camera opens

# # Starting values only. Choose the real ones with evaluate.py.
# MATCH_THRESHOLD = 0.40
# MARGIN = 0.08
# STREAK_NEEDED = 3
#COOLDOWN_SEC = 3


import os
from pathlib import Path

ROOT = Path(__file__).resolve().parent
# On Render, DATA_DIR=/var/data (the persistent disk). Locally it falls back to ./data
DATA = Path(os.environ.get('DATA_DIR', ROOT / 'data'))

PHOTOS = DATA / 'enroll_photos'
TEST_PHOTOS = DATA / 'test_photos'
RAW_UPLOADS = DATA / 'raw_uploads'
EMB_FILE = DATA / 'embeddings.npz'
STUDENTS_CSV = DATA / 'students.csv'
ATTENDANCE_DIR = DATA / 'attendance'
DB_FILE = DATA / 'argus.db'
SETTINGS_FILE = DATA / 'settings.json'
MODEL_ROOT = DATA / 'insightface'   # model files download here once and persist

# data/ is not in git, so create the folders on startup
for _d in (DATA, PHOTOS, TEST_PHOTOS, RAW_UPLOADS, ATTENDANCE_DIR, MODEL_ROOT):
    _d.mkdir(parents=True, exist_ok=True)

MODEL_NAME = 'buffalo_l'
DET_SIZE = (640, 640)      # use (320, 320) if the live view is slow
MIN_DET_SCORE = 0.60       # ignore weak face detections
# Face checks run at the same time (each gets its own copy of the model, ~0.5 GB RAM each).
# 4 was fastest on an M4 MacBook Air (10 cores): ~1.6x the checks per second of 1. More was slower.
FACE_WORKERS = max(1, int(os.environ.get('FACE_WORKERS', '4')))
CAMERA_INDEX = 0           # change to 1 if the wrong camera opens

# Starting values only. Choose the real ones with evaluate.py.
MATCH_THRESHOLD = 0.40
MARGIN = 0.08
STREAK_NEEDED = 3
COOLDOWN_SEC = 3