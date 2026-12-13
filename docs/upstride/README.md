# Upstride → Argus check-in

Students give attendance on **Upstride**. Argus stays admin-only: students never sign in to Argus.

**Upstride team: start with the step-by-step [UPSTRIDE-CHECKLIST.md](UPSTRIDE-CHECKLIST.md).**

```
Student's phone → Upstride page (signed in) → Cloudflare Tunnel (https) → Argus on the laptop → argus.db → Argus admin dashboard
```

## How it works

1. The student is signed in to Upstride and taps **Give attendance**.
2. Upstride's **server** makes a signed **pass** for that student: register number, the phone's id, valid for
   5 minutes, signed with a secret that only Upstride and Argus know.
3. Upstride's **page** sends the pass to Argus (`/api/upstride/start`). Argus checks the signature, finds the
   session whose attendance window is open, and replies with random actions (turn left/right, close eyes).
4. The page runs the camera, takes a few photos of each action, and sends them with the pass to
   `/api/upstride/finish`.
5. Argus checks the photos are the registered student's face and that they are live, then marks the student
   present (shown as **Upstride+Face** in the admin dashboard).

Why this stops a friend marking others:
- The pass comes from the friend's own Upstride login, so they can only check in as themselves.
- The face must match that student, and the liveness steps prove a real person is in front of the camera.
- **One phone, one student per session:** Upstride gives each phone a permanent random id in its own cookie and
  puts it in the pass. Argus refuses a pass whose phone already checked in a different student in that session
  ("This phone has already checked in another student for this session").
- A pass works for one check-in only, expires after 5 minutes, and nobody without the secret can make one.

## At the venue (location check)

If the admin sets a **venue** for the event (Attendance page → **Venue location** → stand in the hall →
**Set venue here**), Argus also checks where the phone is:
- The page reads the phone's location (best reading within ~8 s) and sends `location: {lat, lng, accuracy}`
  with `/api/upstride/start`. Upstride asks the browser for location permission first.
- Argus allows the check-in if `distance <= radius + min(accuracy, radius)`. `accuracy` is the phone's own
  error estimate, so a student inside the hall isn't refused because indoor GPS drifts; the allowance is capped,
  so nobody further than 2 × radius gets in. Readings less precise than 100 m are refused.
- "Set venue here" averages the admin device's readings for 15 s (more accurate readings count more).
  Radius is 50 m by default (20–200 m in the dashboard). No venue set = no location check.
- Refusals are recorded as `upstride_outside` in the audit log (with the reported position); accepted check-ins
  record the distance.
- **Limit:** the position comes from the student's device. Fake-GPS apps and browser developer tools can report
  any location, and a web page can't detect that. This stops casual check-ins from home, not a determined cheat.

## At the venue (Wi-Fi check)

Second, independent check: the student must be on the **venue Wi-Fi**. Every device on one router reaches the
internet through the router's public IP, which Argus sees (through Cloudflare Tunnel, from the
`CF-Connecting-IP` header; students cannot fake it).
- Admin: connect a phone or laptop to the venue Wi-Fi, open Argus through its **https tunnel address**,
  Attendance page → **Venue Wi-Fi** → **Add this network**. Up to 5 networks per event (add once from an IPv4
  and once from an IPv6 device if the router has both). IPv4 matches exactly; IPv6 matches by its /64 network.
- Check-ins from any other network are refused: "Connect to the venue Wi-Fi…". Refusals are logged as
  `upstride_off_wifi` with the network they came from.
- Needs a **router with its own internet connection** (or a dedicated hotspot). On campus-wide Wi-Fi everyone
  shares the same public IPs, so the check would only prove "on campus".
- Students on mobile data, a VPN or iCloud Private Relay show another address: they must turn those off.
- The router's public IP can change (restart, provider): add the network again at the start of each session.

Location and Wi-Fi each apply when set up: location only, Wi-Fi only, or both (then both must pass).

## Set up

**1. Make the shared secret (once)** on the Argus laptop:
```bash
python upstride_pass.py new-secret
```
Put the printed `UPSTRIDE_SECRET=...` line in Argus's `.env`, and the same value in Upstride's server
settings. Never put it in Upstride's web page or in git.

**2. Tell Argus Upstride's web address.** In Argus's `.env`:
```
UPSTRIDE_ORIGIN=https://upstride.example.com
```
This is a **placeholder** until Upstride is live. While developing, list the local address too, separated by
commas, e.g. `UPSTRIDE_ORIGIN=https://upstride.example.com,http://localhost:3000`.
Browsers on any other website are refused.

**3. Upstride server:** add a route that returns a pass for the signed-in student.
[`make-pass.js`](make-pass.js) (Node.js) does it: `phoneId(req, res)` reads or sets the phone's id cookie, and
`makeArgusPass(reg, phoneId)` signs the pass. `make_pass()` in [`../../upstride_pass.py`](../../upstride_pass.py)
is the same in Python. Take the register number from Upstride's own login session, never from the request.
The phone id is required: Argus rejects a pass without one.

**4. Upstride page:** use [`argus-checkin.js`](argus-checkin.js). It runs the camera steps and returns
`present`, `already` or `failed`. The page must be on `https://` for phone cameras to work.

**5. Run Argus and the tunnel** (Cloudflare gives the https address):
```bash
python app.py
cloudflared tunnel --url http://localhost:8000
```
Use the tunnel's address as `argusUrl` in `argus-checkin.js`.

## Test before Upstride is ready

With the secret in `.env`, an event **live** and its attendance window **open** in the admin dashboard:
```bash
python upstride_pass.py make 9924051005
# same phone for two students (the second is refused):  add  --device test-phone-0001  to both
curl -X POST http://127.0.0.1:8000/api/upstride/start -H 'Content-Type: application/json' -d '{"pass":"<pass>"}'
```
A `challenge` reply means the pass and setup are right.

## API

| Step | Request | Reply |
|---|---|---|
| Start | `POST /api/upstride/start` JSON `{"pass": "...", "location": {"lat", "lng", "accuracy"}}` | `{"status":"challenge","name","event":{"id","name","session"},"token","order"}` or `{"status":"already","name"}` |
| Finish | `POST /api/upstride/finish` form: `pass`, `token`, `event`, `session`, photos for the 2 steps in `order` (any two of `front`, `left`, `right`) | `{"job","status":"queued","position","wait"}`: a place in the face-check line |
| Result | `GET /api/upstride/result/<job>` every ~2 s | `{"status":"queued","position","wait"}` / `{"status":"checking"}`, then `{"status":"present"\|"already"\|"failed","name","reason"?}` |

Errors come back as `{"detail": "readable message"}`: 401 bad or expired pass, 403 attendance closed, wrong
website, phone already used for another student, not on the venue Wi-Fi, outside the venue or location too imprecise, 404 student not registered for the event, 409 pass already used or more than one session open, 429 too many
tries, 503 secret not set on Argus.

**Pass format:** `v1.<base64url(JSON)>.<base64url(HMAC-SHA256(secret, "v1." + JSON part))>` with JSON
`{"reg", "device" (phone id, 16-128 characters), "exp" (unix seconds, at most 10 minutes ahead), "nonce", "event"?, "session"?}`.
Leave out `event`/`session` and Argus uses the open session the student is registered for; include them
(Argus event id, 0-based session) if a student can be in two open sessions at once.

## Crowds: the face-check queue

Argus checks faces **one at a time** (about 1–2 seconds each on the laptop). When many students finish at once,
they wait in line instead of overloading it:
- `finish` answers immediately with a place in line; the page asks `result/<job>` every 2 seconds.
  (`argus-checkin.js` does this and shows "You are number 12 in line".) A single long request would be cut off
  by Cloudflare Tunnel after 100 seconds, which is why it works this way.
- Waiting time counts from when the photos **arrived**, so students at the back of the line never fail with
  "expired".
- Up to 400 checks can wait; beyond that Argus answers "very busy, try again in a minute" (503) instead of crashing.
- Results stay available for 15 minutes.
- Re-sending the same photos (after a dropped connection) is safe: Argus returns the same place in line.

**Load test (this laptop, 10 cores):** 200 students uploading their photos at the same instant. The server stayed
up, memory rose from 1.27 GB to 1.55 GB, 199 checks were processed, and one upload connection dropped before it
reached Argus (it could not be reproduced in 400 more uploads; the page code now retries). One check took about
2.4 s under load, so the **200th student waited about 8 minutes**. Real students finish their camera steps at
different moments over the window, so actual waits are shorter, but keep the window long enough
(about 2.5 minutes per 60 students who all finish together).

## Limits

- One pass: at most 5 tries (a failed liveness check can be retried), and it is spent once attendance is marked.
- One student: at most 10 tries per 10 minutes.
- One phone: checks in one student per event session. The same student can retry on it; a different student cannot.
  This stops a borrowed phone, not someone with two phones or who clears Upstride's cookie: the face match is
  what stops anyone marking an absent student.
- Attendance is accepted only while the event is live and its window is open (2 minutes' grace to finish).
