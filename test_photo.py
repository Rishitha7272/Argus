"""Recognise faces in a still photo and mark attendance. Use this to test
the whole pipeline before using the webcam.

Usage: python test_photo.py <event_name> <image_path>
"""
import sys
import cv2
from face_engine import get_faces
from matcher import Matcher
from attendance import Attendance


def main(event_id, image_path):
    img = cv2.imread(image_path)
    if img is None:
        print('Cannot read image:', image_path)
        return
    faces = get_faces(img)
    if not faces:
        print('No face found in the image')
        return
    matcher = Matcher()
    att = Attendance(event_id)
    for i, f in enumerate(faces, 1):
        reg, sim = matcher.match(f.normed_embedding)
        if reg is None:
            print(f'Face {i}: UNSURE (best similarity {sim:.3f})')
        else:
            is_new = att.mark(reg, sim, source='photo')
            status = 'MARKED PRESENT' if is_new else 'already marked'
            print(f'Face {i}: {att.name_of(reg)} ({reg}) similarity {sim:.3f} -> {status}')


if __name__ == '__main__':
    if len(sys.argv) < 3:
        print('Usage: python test_photo.py <event_name> <image_path>')
    else:
        main(sys.argv[1], sys.argv[2])
