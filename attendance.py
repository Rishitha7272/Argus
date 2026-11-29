import csv
import datetime as dt
import pandas as pd
import config


class Attendance:
    def __init__(self, event_id):
        config.ATTENDANCE_DIR.mkdir(parents=True, exist_ok=True)
        self.file = config.ATTENDANCE_DIR / f'{event_id}.csv'
        self.students = pd.read_csv(config.STUDENTS_CSV, dtype=str).set_index('register_no')
        self.students.index = self.students.index.str.strip().str.upper()
        self.marked = set()
        if self.file.exists():
            self.marked = set(pd.read_csv(self.file, dtype=str)['register_no'])
        else:
            with open(self.file, 'w', newline='') as f:
                csv.writer(f).writerow(['register_no', 'name', 'timestamp', 'similarity', 'source'])

    def name_of(self, reg):
        return self.students.loc[reg, 'name'] if reg in self.students.index else reg

    def mark(self, reg, sim, source='face'):
        if reg in self.marked:
            return False
        self.marked.add(reg)
        with open(self.file, 'a', newline='') as f:
            csv.writer(f).writerow([reg, self.name_of(reg),
                                    dt.datetime.now().isoformat(timespec='seconds'),
                                    f'{sim:.3f}', source])
        return True
