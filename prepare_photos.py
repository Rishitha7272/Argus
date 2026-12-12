"""Turn photos uploaded through the registration form (passport-size photos
or ID card photos) into clean reference photos for enrolment.

Input : data/raw_uploads/<files>   and   data/photo_map.csv
        photo_map.csv has two columns: file_name,register_no
Output: data/enroll_photos/<REGNO>.jpg   cropped face with a margin
        data/photo_report.csv            accepted or rejected, and why

Usage: python prepare_photos.py
Then : python enroll.py
"""
import cv2
import pandas as pd
import config
from face_engine import get_app, get_faces

RAW = config.RAW_UPLOADS
MAP = config.DATA / 'photo_map.csv'
REPORT = config.DATA / 'photo_report.csv'

MIN_FACE_PX = 60        # smallest face width accepted
MIN_SHARPNESS = 30.0    # blur check on the face (starting value; review the sharpness column in photo_report.csv)
MARGIN = 0.35           # extra space around the face when cropping
OUT_SIZE = 400          # longer side of the saved crop in pixels


def area(face):
    x1, y1, x2, y2 = face.bbox
    return (x2 - x1) * (y2 - y1)


def sharpness(img, face):
    x1, y1, x2, y2 = [max(0, int(v)) for v in face.bbox]
    region = img[y1:y2, x1:x2]
    if region.size == 0:
        return 0.0
    gray = cv2.cvtColor(cv2.resize(region, (160, 160)), cv2.COLOR_BGR2GRAY)
    return float(cv2.Laplacian(gray, cv2.CV_64F).var())


def crop_face(img, face):
    x1, y1, x2, y2 = face.bbox
    w, h = x2 - x1, y2 - y1
    cx1 = int(max(0, x1 - MARGIN * w))
    cy1 = int(max(0, y1 - MARGIN * h))
    cx2 = int(min(img.shape[1], x2 + MARGIN * w))
    cy2 = int(min(img.shape[0], y2 + MARGIN * h))
    crop = img[cy1:cy2, cx1:cx2]
    scale = OUT_SIZE / max(crop.shape[:2])
    return cv2.resize(crop, None, fx=scale, fy=scale, interpolation=cv2.INTER_CUBIC)


# Detector sizes to try, in order. A larger size finds small faces (ID card
# photos), a smaller size finds big faces (tight passport photos).
DET_SIZES = [(640, 640), (1280, 1280), (320, 320)]


def detect(img):
    for size in DET_SIZES:
        get_app().prepare(ctx_id=-1, det_size=size)
        faces = get_faces(img, app=get_app())
        if faces:
            return faces
    return []


def check_one(path):
    """Return (reason, face_px, sharp, crop). reason is '' when the photo is accepted."""
    img = cv2.imread(str(path))
    if img is None:
        return 'unreadable image (convert to JPG or PNG)', 0, 0.0, None
    faces = sorted(detect(img), key=area, reverse=True)
    if not faces:
        return 'no face found', 0, 0.0, None
    if len(faces) > 1 and area(faces[1]) > 0.5 * area(faces[0]):
        return 'more than one face', 0, 0.0, None
    face = faces[0]
    face_px = int(face.bbox[2] - face.bbox[0])
    sharp = sharpness(img, face)
    if face_px < MIN_FACE_PX:
        return 'face too small', face_px, sharp, None
    if sharp < MIN_SHARPNESS:
        return 'photo too blurry', face_px, sharp, None
    return '', face_px, sharp, crop_face(img, face)


def main():
    RAW.mkdir(parents=True, exist_ok=True)
    config.PHOTOS.mkdir(parents=True, exist_ok=True)
    mapping = pd.read_csv(MAP, dtype=str)
    students = pd.read_csv(config.STUDENTS_CSV, dtype=str)
    known = set(students['register_no'].str.strip().str.upper())

    rows, accepted = [], 0
    for _, r in mapping.iterrows():
        fname = str(r['file_name']).strip()
        reg = str(r['register_no']).strip().upper()
        path = RAW / fname
        face_px, sharp, crop = 0, 0.0, None
        if reg not in known:
            reason = 'register number not in students.csv'
        elif not path.exists():
            reason = 'file not found'
        else:
            reason, face_px, sharp, crop = check_one(path)
        if crop is not None:
            cv2.imwrite(str(config.PHOTOS / f'{reg}.jpg'), crop)
            accepted += 1
        rows.append({'file_name': fname, 'register_no': reg,
                     'status': 'accepted' if crop is not None else 'rejected',
                     'reason': reason, 'face_px': face_px, 'sharpness': round(sharp, 1)})

    pd.DataFrame(rows).to_csv(REPORT, index=False)
    print(f'Accepted {accepted} of {len(rows)} photos -> {config.PHOTOS}')
    print(f'Report: {REPORT}')
    for row in rows:
        if row['status'] == 'rejected':
            print('REJECTED:', row['file_name'], '-', row['reason'])
    print('Next: run python enroll.py, then python check_duplicates.py')


if __name__ == '__main__':
    main()
