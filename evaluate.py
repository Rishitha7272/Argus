import numpy as np
import config
from face_engine import embed_image_file


def main():
    data = np.load(config.EMB_FILE, allow_pickle=False)
    reg_nos, V = data['reg_nos'], data['vectors']

    tests = []
    for p in sorted(config.TEST_PHOTOS.glob('*')):
        if p.suffix.lower() not in {'.jpg', '.jpeg', '.png'}:
            continue
        emb, msg = embed_image_file(p)
        if emb is None:
            print('SKIPPED', p.name, '-', msg)
            continue
        tests.append((p.stem.split('_')[0].upper(), emb))
    print(f'{len(tests)} test images')
    if not tests:
        return

    for thr in [0.25, 0.30, 0.35, 0.40, 0.45, 0.50]:
        correct = wrong = unsure = 0
        for truth, emb in tests:
            sims = V @ emb
            order = np.argsort(-sims)
            best = order[0]
            second = sims[order[1]] if len(order) > 1 else -1
            if sims[best] >= thr and (sims[best] - second) >= config.MARGIN:
                if reg_nos[best] == truth:
                    correct += 1
                else:
                    wrong += 1
            else:
                unsure += 1
        print(f'thr={thr:.2f}  correct={correct}  WRONG={wrong}  unsure={unsure}')
    print('Pick the lowest threshold where WRONG is 0 and set MATCH_THRESHOLD in config.py')


if __name__ == '__main__':
    main()
