"""Turn an event's attendance CSV into an Excel file with Present, Absent
and Summary sheets.

Usage: python export_excel.py <event_name>
"""
import sys
import pandas as pd
import config


def main(event_id):
    csv_path = config.ATTENDANCE_DIR / f'{event_id}.csv'
    if not csv_path.exists():
        print('No attendance file found:', csv_path)
        return
    present = pd.read_csv(csv_path, dtype=str)
    students = pd.read_csv(config.STUDENTS_CSV, dtype=str)
    students['register_no'] = students['register_no'].str.strip().str.upper()

    absent = students[~students['register_no'].isin(set(present['register_no']))]
    summary = pd.DataFrame({
        'Item': ['Event', 'Registered', 'Present', 'Absent'],
        'Value': [event_id, len(students), len(present), len(absent)],
    })

    out = config.ATTENDANCE_DIR / f'{event_id}.xlsx'
    with pd.ExcelWriter(out, engine='openpyxl') as writer:
        summary.to_excel(writer, sheet_name='Summary', index=False)
        present.to_excel(writer, sheet_name='Present', index=False)
        absent.to_excel(writer, sheet_name='Absent', index=False)
    print(f'Excel file created: {out}')


if __name__ == '__main__':
    main(sys.argv[1] if len(sys.argv) > 1 else 'event1')
