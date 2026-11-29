import sys
import time
import cv2
import config
from face_engine import get_faces
from matcher import Matcher
from attendance import Attendance


def main(event_id):
    matcher = Matcher()
    att = Attendance(event_id)
    cap = cv2.VideoCapture(config.CAMERA_INDEX)
    streak, last_marked = {}, {}
    banner, banner_color, banner_until = '', (255, 255, 255), 0

    while True:
        ok, frame = cap.read()
        if not ok:
            print('Camera not available')
            break
        seen_now = set()

        for f in get_faces(frame):
            x1, y1, x2, y2 = map(int, f.bbox)
            reg, sim = matcher.match(f.normed_embedding)
            if reg is None:
                color, label = (0, 0, 255), 'Unsure'
            else:
                color = (0, 200, 0)
                label = f'{att.name_of(reg)} ({sim:.2f})'
                seen_now.add(reg)
                streak[reg] = streak.get(reg, 0) + 1
                now = time.time()
                if (streak[reg] >= config.STREAK_NEEDED
                        and now - last_marked.get(reg, 0) > config.COOLDOWN_SEC):
                    last_marked[reg] = now
                    is_new = att.mark(reg, sim)
                    prefix = 'PRESENT: ' if is_new else 'ALREADY MARKED: '
                    banner = prefix + att.name_of(reg)
                    banner_color = (0, 200, 0) if is_new else (0, 165, 255)
                    banner_until = now + 2
            cv2.rectangle(frame, (x1, y1), (x2, y2), color, 2)
            cv2.putText(frame, label, (x1, max(20, y1 - 8)),
                        cv2.FONT_HERSHEY_SIMPLEX, 0.6, color, 2)

        for r in list(streak):
            if r not in seen_now:
                streak[r] = 0

        if time.time() < banner_until:
            cv2.putText(frame, banner, (20, 40),
                        cv2.FONT_HERSHEY_SIMPLEX, 1, banner_color, 2)
        cv2.imshow('Attendance (press q to quit)', frame)
        if cv2.waitKey(1) & 0xFF == ord('q'):
            break

    cap.release()
    cv2.destroyAllWindows()
    print(f'Attendance saved in {att.file}')


if __name__ == '__main__':
    main(sys.argv[1] if len(sys.argv) > 1 else 'event1')
