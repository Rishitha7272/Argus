"""Flag different register numbers whose enrolled faces look like the same
person (for example one student uploading a friend's photo, or two entries
for the same person).

Usage: python check_duplicates.py
"""
import numpy as np
import config

THRESHOLD = 0.5   # starting value; pairs at or above this are flagged


def main():
    data = np.load(config.EMB_FILE, allow_pickle=False)
    reg, V = data['reg_nos'], data['vectors']
    sims = V @ V.T
    found = 0
    for i in range(len(reg)):
        for j in range(i + 1, len(reg)):
            if sims[i, j] >= THRESHOLD:
                print(f'{reg[i]} and {reg[j]} look like the same person '
                      f'(similarity {sims[i, j]:.2f})')
                found += 1
    if found:
        print(f'{found} suspicious pair(s): check these photos')
    else:
        print('No suspicious pairs found')


if __name__ == '__main__':
    main()
