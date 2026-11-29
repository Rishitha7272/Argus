from pathlib import Path

ROOT = Path(__file__).resolve().parent
DATA = ROOT / 'data'
PHOTOS = DATA / 'enroll_photos'
TEST_PHOTOS = DATA / 'test_photos'
EMB_FILE = DATA / 'embeddings.npz'
STUDENTS_CSV = DATA / 'students.csv'
ATTENDANCE_DIR = DATA / 'attendance'

MODEL_NAME = 'buffalo_l'
DET_SIZE = (640, 640)      # use (320, 320) if the live view is slow
MIN_DET_SCORE = 0.60       # ignore weak face detections
CAMERA_INDEX = 0           # change to 1 if the wrong camera opens

# Starting values only. Choose the real ones with evaluate.py.
MATCH_THRESHOLD = 0.40
MARGIN = 0.08
STREAK_NEEDED = 3
COOLDOWN_SEC = 3
