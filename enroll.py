import numpy as np
import pandas as pd
import config
from face_engine import embed_image_file


def main():
    students = pd.read_csv(config.STUDENTS_CSV, dtype=str)
    known = set(students['register_no'].str.strip().str.upper())
    reg_nos, vectors, problems = [], [], []

    for p in sorted(config.PHOTOS.glob('*')):
        if p.suffix.lower() not in {'.jpg', '.jpeg', '.png'}:
            continue
        reg = p.stem.strip().upper()
        if reg not in known:
            problems.append((p.name, 'not in students.csv'))
            continue
        emb, msg = embed_image_file(p)
        if emb is None:
            problems.append((p.name, msg))
            continue
        reg_nos.append(reg)
        vectors.append(emb)

    if not reg_nos:
        print('No students enrolled. Check data/enroll_photos and data/students.csv')
    else:
        np.savez(config.EMB_FILE,
                 reg_nos=np.array(reg_nos),
                 vectors=np.array(vectors, dtype=np.float32))
        print(f'Enrolled {len(reg_nos)} students -> {config.EMB_FILE}')

    missing = known - set(reg_nos)
    if missing:
        print(f'{len(missing)} students in students.csv have no usable photo yet')
    for name, msg in problems:
        print('PROBLEM:', name, '-', msg)


if __name__ == '__main__':
    main()
