# Architecture

How the face attendance system is built: components, data, algorithm, hardware and failure handling. For day-to-day use see [WORKFLOW.md](WORKFLOW.md), and for setup see [README.md](README.md).

## 1. Overview

A single Python application runs on one laptop. It reads reference photos, converts them to embeddings with a pre-trained model, and at the event compares live webcam faces against those embeddings. Results are saved to a CSV file. There is no server, no database and no cloud dependency at event time.

## 2. Component diagram

```mermaid
flowchart TB
  subgraph Inputs
    A["Reference photos<br/>REGNO.jpg"]
    B["students.csv"]
    C["Webcam, live video"]
  end

  subgraph App["Python application"]
    E["enroll.py<br/>build embeddings"]
    D["face_engine.py<br/>detect and embed"]
    F["matcher.py<br/>cosine search"]
    G["recognize.py<br/>live loop"]
    H["attendance.py<br/>dedupe and CSV"]
  end

  subgraph Model["Pre-trained model"]
    M["InsightFace buffalo_l<br/>ArcFace on ONNX Runtime, CPU"]
  end

  subgraph Storage["Local files"]
    S1[("embeddings.npz")]
    S2[("attendance/event.csv")]
  end

  A --> E
  B --> E
  B --> H
  E --> D
  D --> M
  E --> S1
  C --> G
  G --> D
  S1 --> F
  G --> F
  F --> G
  G --> H
  H --> S2
```

## 3. Components

| Component | File | Responsibility |
|---|---|---|
| Configuration | `config.py` | Paths, model name, thresholds, timing |
| Face engine | `face_engine.py` | Loads the model once, detects faces, returns 512-number embeddings, rejects images with zero or several faces |
| Enrolment (batch) | `enroll.py` | Reads `enroll_photos/`, checks each photo against `students.csv`, writes `embeddings.npz`, reports problem photos |
| Enrolment (webcam) | `enroll_webcam.py` | Captures one student's photo at the desk (exactly one face required) |
| Matcher | `matcher.py` | Cosine similarity of a live embedding against all enrolled embeddings, applies threshold and margin |
| Attendance | `attendance.py` | Creates the event CSV, marks each student once, resolves names from `students.csv` |
| Live recogniser | `recognize.py` | Webcam loop, multi-frame confirmation, on-screen feedback, cooldown |
| Evaluation | `evaluate.py` | Tests extra photos against the embeddings and reports correct, wrong and unsure counts for several thresholds |

## 4. Data model

All data is local files. No database.

| File | Format | Content |
|---|---|---|
| `data/students.csv` | CSV | `register_no, name, section, email` |
| `data/enroll_photos/REGNO.jpg` | Image | One reference photo per student |
| `data/test_photos/REGNO_n.jpg` | Image | Extra photos used only for evaluation |
| `data/embeddings.npz` | NumPy archive | `reg_nos` (N strings) and `vectors` (N x 512 float32, L2-normalised) |
| `data/attendance/<event>.csv` | CSV | `register_no, name, timestamp, similarity, source` |

Register numbers are trimmed and upper-cased everywhere so file names, the student list and the embeddings always match.

## 5. Recognition algorithm

1. **Detect:** the model finds faces in the frame and gives each a detection score. Faces below `MIN_DET_SCORE` are ignored.
2. **Embed:** each detected face is aligned and converted to a 512-number vector. Vectors are normalised to length 1.
3. **Compare:** similarity to each enrolled student is the dot product of the two vectors, which equals cosine similarity.
4. **Decide:** the best match is accepted only if both conditions hold:
   - best similarity is at least `MATCH_THRESHOLD`
   - best similarity exceeds the second-best by at least `MARGIN`
5. **Confirm:** the same student must be accepted in `STREAK_NEEDED` consecutive frames before attendance is written.
6. **Record:** if the student is not already marked for this event, a row is appended to the event CSV. Repeat sightings only show "already marked".

The threshold, margin and streak values are starting points. They must be tuned on real photos with `evaluate.py`, because accuracy depends on camera, lighting and the quality of reference photos.

## 6. Technology stack

| Layer | Choice | Why |
|---|---|---|
| Language | Python 3.10 or 3.11 | Simple, strong ML ecosystem |
| Face model | InsightFace `buffalo_l` (detector plus ArcFace recogniser) | Accurate, free, pre-trained, one-shot |
| Runtime | ONNX Runtime (CPU) | No GPU needed at this scale |
| Video and drawing | OpenCV | Webcam capture and on-screen overlay |
| Maths | NumPy | Fast similarity search over a few hundred vectors |
| Data handling | pandas, csv | Student list and attendance files |

## 7. Hardware

| Item | Purpose | Notes |
|---|---|---|
| Laptop (8 GB RAM or more recommended) | Runs everything | No GPU required for up to about 400 students |
| Webcam, ideally external 1080p USB | Live face capture | Mount at face height |
| Lighting | Even light on faces | Light in front of the person, not behind. A ring light or a well-lit entrance helps |
| Power supply | Keeps the laptop running | Keep it plugged in during the event |

## 8. Performance

- Enrolment: a few hundred photos take a few minutes on CPU, done once before the event.
- Matching: comparing one face with 400 vectors is effectively instant.
- Live loop: the detector and recogniser on CPU determine the frame rate. If it is slow, reduce `DET_SIZE`, use `buffalo_s`, or process every second frame.

## 9. Security and privacy

- Everything stays on the event laptop. No data is sent anywhere at event time.
- The model downloads once on first run, then works offline.
- Store embeddings rather than photos after enrolment, and delete both when the agreed retention period ends.
- Keep `data/` out of version control.
- Obtain the college's permission and student consent before using any photos.

## 10. Failure modes and handling

| Failure | Effect | Handling |
|---|---|---|
| Poor reference photo | Student often "Unsure" | Re-enrol with a better photo using `enroll_webcam.py` |
| Bad lighting at the door | Many unsure results | Fix lighting, re-test with `evaluate.py` |
| Lookalike students | Risk of wrong match | Margin rule, and a volunteer confirms low-margin cases |
| Photo or screen held to camera | Proxy attendance | Volunteer supervision now, liveness check later |
| Webcam fails | Cannot check in | Backup webcam, or barcode and manual entry fallback |
| Laptop crash mid-event | Lose in-memory state | Attendance is written to CSV on every mark, and the file is reloaded on restart so no one is marked twice |
| Student not in registration list | Cannot be matched | Show unsure, volunteer handles as a walk-in |

## 11. Possible extensions

```mermaid
flowchart LR
  A["Current: laptop and webcam"] --> B["Barcode plus face check<br/>one-to-one verification"]
  A --> C["Liveness detection"]
  A --> D["Google Sheet sync"]
  A --> E["Phone or web front end<br/>for volunteers"]
```

- **Barcode plus face:** scan the register number first, then verify the face against only that student. More accurate and blocks proxy attendance.
- **Liveness:** blink or head-turn prompt, or an open-source anti-spoofing model.
- **Sheet sync:** append each attendance row to the registration sheet.
- **Phone or web front end:** wrap the matching logic in a small service so volunteer phones can send camera frames.
