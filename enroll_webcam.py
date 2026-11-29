import cv2
import config
from face_engine import get_faces


def main():
    config.PHOTOS.mkdir(parents=True, exist_ok=True)
    reg = input('Register number: ').strip().upper()
    cap = cv2.VideoCapture(config.CAMERA_INDEX)
    print('Press SPACE to capture, Q to cancel')
    while True:
        ok, frame = cap.read()
        if not ok:
            print('Camera not available')
            break
        faces = get_faces(frame)
        view = frame.copy()
        for f in faces:
            x1, y1, x2, y2 = map(int, f.bbox)
            cv2.rectangle(view, (x1, y1), (x2, y2), (0, 200, 0), 2)
        cv2.imshow('Enroll', view)
        key = cv2.waitKey(1) & 0xFF
        if key == ord('q'):
            break
        if key == 32:
            if len(faces) != 1:
                print('Need exactly one face in view')
                continue
            cv2.imwrite(str(config.PHOTOS / f'{reg}.jpg'), frame)
            print('Saved', reg, '- now run enroll.py')
            break
    cap.release()
    cv2.destroyAllWindows()


if __name__ == '__main__':
    main()
