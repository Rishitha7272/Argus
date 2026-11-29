# Workflow

How the face attendance system is used from preparation to after the event. For setup see [README.md](README.md), and for internals see [ARCHITECTURE.md](ARCHITECTURE.md).

## 1. End-to-end overview

```mermaid
flowchart LR
  subgraph Before["Before the event"]
    A["Export registration list"] --> B["Collect reference photos"]
    B --> C["Run enroll.py"]
    C --> D["Test with evaluate.py"]
    D --> E["Set threshold"]
  end
  subgraph During["On event day"]
    F["Set up laptop, webcam, light"] --> G["Run recognize.py"]
    G --> H["Participants face the camera"]
    H --> I["Attendance saved to CSV"]
  end
  subgraph After["After the event"]
    J["Copy attendance CSV"] --> K["Check counts, handle exceptions"]
    K --> L["Delete photos and embeddings as agreed"]
  end
  E --> F
  I --> J
```

## 2. Before the event

| Step | Who | Action | Result |
|---|---|---|---|
| 1 | Admin | Export the registration list to `data/students.csv` | Student list with the header `register_no,name,section,email` |
| 2 | Admin | Collect one reference photo per student (selfie at registration, webcam at the desk, or college records with permission) | Photos named `REGNO.jpg` in `data/enroll_photos/` |
| 3 | Admin | Check photo quality: one face, front-facing, sharp, good light | Poor photos replaced |
| 4 | Admin | Run `python enroll.py` and fix every PROBLEM line | `data/embeddings.npz` created |
| 5 | Admin | Add extra test photos of 15-20 volunteers in realistic conditions to `data/test_photos/` | Test set ready |
| 6 | Admin | Run `python evaluate.py`, choose the lowest threshold with zero wrong matches, set it in `config.py` | Threshold decided from real data |
| 7 | Admin | Run a dry run with 20-30 people and two volunteers | Speed and lighting confirmed |

Students who did not provide a photo can be enrolled at the desk with `python enroll_webcam.py`, then `python enroll.py` again.

## 3. Event day

### Setup

1. Place the laptop and webcam at the entrance, camera at face height.
2. Put light in front of participants, not behind them.
3. Keep the laptop plugged in.
4. Run `python recognize.py <event_name>` and check the camera view.
5. Have a backup ready: register number entry or barcode scan.

### Check-in flow for one participant

1. The participant steps up and looks at the camera for a moment.
2. The screen shows a green box with their name and the banner PRESENT.
3. The participant walks in. The next person steps up.

### What happens for every detected face

```mermaid
flowchart TD
  A["Frame from webcam"] --> B["Detect faces"]
  B --> C{"Face found?"}
  C -- No --> A
  C -- Yes --> D["Compute embedding"]
  D --> E["Compare with all enrolled faces"]
  E --> F{"Best similarity above threshold?"}
  F -- No --> U["Show Unsure in red"]
  F -- Yes --> G{"Best beats second best by margin?"}
  G -- No --> U
  G -- Yes --> H{"Seen in enough consecutive frames?"}
  H -- No --> A
  H -- Yes --> I{"Already marked for this event?"}
  I -- Yes --> J["Show ALREADY MARKED in orange"]
  I -- No --> K["Write row to CSV, show PRESENT in green"]
  U --> V["Volunteer: retry, adjust position, or manual check"]
```

### Volunteer roles

| Role | Job |
|---|---|
| Camera desk volunteer | Guides people to face the camera, watches the screen, handles Unsure cases |
| Fallback volunteer | Takes register numbers manually or scans barcodes for anyone the camera cannot match |
| Admin | Watches the attendance file, handles walk-ins and exceptions |

## 4. Handling exceptions on event day

| Situation | What to do |
|---|---|
| Red Unsure box | Ask the person to face the camera, remove glasses or cap if possible, and try again |
| Unsure again | Use the fallback: take the register number manually and note the source as manual |
| ALREADY MARKED | Nothing to do, the person is already recorded |
| Person not in the registration list | Treat as a walk-in, record manually if the organisers approve |
| Two people in frame | Each face is processed separately, but ask them to step up one at a time for accuracy |
| Someone holds up a photo or phone | Volunteer stops it. The system has no liveness check |
| Camera stops | Use the backup webcam or the manual fallback, then restart `recognize.py` (it reloads the CSV so nobody is marked twice) |
| Laptop is slow | Close other programs, or restart with a smaller `DET_SIZE` |

## 5. After the event

1. Press `q` in the camera window to stop `recognize.py`.
2. Copy `data/attendance/<event_name>.csv` somewhere safe.
3. Compare the count with the registration list and note no-shows and walk-ins.
4. Handle exceptions (manual entries, corrections).
5. Delete photos and embeddings if that was the agreement, and keep only the attendance CSV.
6. Note any problems (bad lighting, repeated unsure students) to improve the next event.

## 6. Checklists

**One day before**

- [ ] Final registration list exported to `students.csv`
- [ ] Photos collected and `enroll.py` run with no unresolved problems
- [ ] Threshold set from `evaluate.py`
- [ ] Dry run completed
- [ ] Webcam, laptop charger and backup webcam packed

**At the venue**

- [ ] Camera at face height with light in front of participants
- [ ] `recognize.py` running and a test face recognised
- [ ] Fallback volunteer and register list ready

**After the event**

- [ ] Attendance CSV copied and checked
- [ ] Photos and embeddings deleted as agreed
- [ ] Issues recorded for next time
