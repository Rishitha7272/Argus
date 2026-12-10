"""Test the 1:1 face check.
  Photo : python test_verify.py photo.jpg 9924051005
  Webcam: python test_verify.py --cam 9924051005   (press SPACE to check, q to quit)"""
import sys

import cv2

import config
from verify import verify_frame


def from_photo(path, reg):
    img = cv2.imread(path)
    if img is None:
        sys.exit(f'Cannot read image: {path} (check the path, and that it is a JPG or PNG)')
    print(reg, '->', verify_frame(img, reg))


def from_cam(reg):
    cap = cv2.VideoCapture(config.CAMERA_INDEX)
    print('Press SPACE to check, q to quit')
    while True:
        ok, frame = cap.read()
        if not ok:
            sys.exit('Camera not available')
        cv2.imshow(f'Verify {reg} (SPACE = check, q = quit)', frame)
        key = cv2.waitKey(1) & 0xFF
        if key == ord('q'):
            break
        if key == 32:
            print(reg, '->', verify_frame(frame, reg))
    cap.release()
    cv2.destroyAllWindows()


if __name__ == '__main__':
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    if sys.argv[1] == '--cam':
        from_cam(sys.argv[2].upper())
    else:
        from_photo(sys.argv[1], sys.argv[2].upper())