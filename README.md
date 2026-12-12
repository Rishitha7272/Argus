# Argus — Face Recognition Attendance System

FastAPI web application for KARE ACM event attendance using InsightFace (`buffalo_l`), OpenCV, and SQLite.

## Features
- **Authentication**: Salted `scrypt` admin login (`.env`), rate-limited lockout, session cookies, and in-app **Change password** / **Settings** modals.
- **Event Management**: Create multi-session events, toggle `Live` / `Closed`, and archive from Manage Events without deleting permanent History.
- **Registration Import**: Single-file upload (`.xlsx`, `.xls`, `.csv`, `.numbers`, `.pdf`, `.doc`, `.docx`) extracting student fields (`team_no`, `register_no`, `name`, `year`, `dept`, `section`, `phone`, `email`) and enrolling embedded/linked photos with blur, resolution, and duplicate-face checks.
- **Live Recognition & Manual Entry**: Real-time webcam scanning (`Start` / `Pause` / `Stop`), `Yet to be reviewed` handling for low-confidence or unscanned entries, manual lookup, and walk-in registration.
- **Export & Permanent History**: Multi-session CSV export grouped by `Team no`, plus a permanent **History** page with session inspection and downloads.
- **Help Guide**: Built-in admin guide covering camera flow, manual entry, troubleshooting, and FAQ.

## Project Structure
```text
face-attendance/
├── app.py                  # FastAPI server, auth, API routes, SQLite schema
├── config.py               # Paths and recognition thresholds
├── face_engine.py          # InsightFace model loader and embedding extraction
├── matcher.py              # Cosine similarity matching and unsure candidate lookup
├── roster_parser.py        # Multi-format registration and photo extractor
├── make_password_hash.py   # Generates .env with ADMIN_USER and ADMIN_PASSWORD_HASH
├── requirements.txt
├── templates/              # login.html, attendance.html, history.html, help.html
└── static/                 # css/, js/, img/
```

## Setup & Run
```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
python make_password_hash.py
python app.py
```
Open `http://127.0.0.1:8000`.

### Phones on the college Wi-Fi (HTTPS)
Phone browsers only allow the camera on `https://` pages, so make a certificate once:
```bash
python make_cert.py
python app.py
```
The server then listens on the Wi-Fi at `https://<laptop Wi-Fi IP>:8443` (it prints the address).
The certificate is self-signed, so each phone shows a "not private" warning the first time:
tap **Advanced → Proceed** (Chrome) or **Show Details → visit this website** (Safari).
Run `python make_cert.py` again if the laptop's Wi-Fi address changes.
Settings (in `.env` or the environment): `HTTPS=false` turns HTTPS off, `PORT`, `HOST`.

### Student check-in from Upstride
Students give attendance on the Upstride website, which sends signed passes and photos to Argus
through a Cloudflare Tunnel. Argus stays admin-only. Set a **venue** per event to accept check-ins only from
phones at the venue: a location check, a venue Wi-Fi check (router's public IP), or both. Setup, code for Upstride and testing:
[docs/upstride/README.md](docs/upstride/README.md).

### Production (Gunicorn)
```bash
gunicorn -k uvicorn.workers.UvicornWorker app:app --bind 0.0.0.0:8000
```
