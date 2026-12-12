# Connecting Upstride to Argus: checklist for the Upstride team

Students give attendance on **Upstride**. **Argus** (on the organiser's laptop) checks their face and records
attendance. Argus is admin-only: students never sign in to it.

```
Student's browser on Upstride ──(pass + photos)──▶ Cloudflare Tunnel (https) ──▶ Argus ──▶ Argus admin dashboard
        ▲
        └── Upstride server gives the logged-in student a signed pass
```

---

## Why two pieces of setup are needed

### 1. The shared secret: so Argus can trust that a check-in really came from Upstride

Argus never sees a student log in; only Upstride does. So when a request arrives saying "this is student
9924051005", Argus needs proof that **Upstride** said it, not a student who typed someone else's register number.

That proof is the **pass**. Upstride's server writes the student's register number and phone id into a pass and
**signs** it with a secret key. Argus has the same key and checks the signature:

- If anyone changes the register number, the signature no longer matches, and Argus rejects it.
- Nobody can make a pass without the key, and the key lives only on the Upstride server and the Argus laptop.
  Even someone who finds the Argus tunnel address can't mark attendance.

Think of it as a stamp that only Upstride owns and only Argus can verify. This is why the secret must
**never** be in Upstride's web page, browser code or git: anyone holding it could forge passes.

### 2. Upstride's web address in Argus: so only Upstride's page can send check-ins

Browsers protect websites from each other. When a page on one website (Upstride) sends data to another
(Argus), the browser first asks Argus: "Do you accept requests from this website?" This is called **CORS**.
Argus answers yes **only** for the address in its `UPSTRIDE_ORIGIN` setting, and refuses every other website.

So Argus must know Upstride's address:
- **Without it**, browsers block Upstride's page from talking to Argus at all.
- **With it**, a copy-cat website elsewhere still can't use a student's browser to send check-ins.

The secret proves *who* the student is. The address controls *which website* may send. Both are needed.

---

## Checklist

### A. Shared secret (once)
- [ ] Get the `UPSTRIDE_SECRET=...` line from the Argus laptop's `.env` file (ask the Argus admin; it is never
      shared over chat or committed to git).
- [ ] Put it in the **Upstride server's** environment settings as `UPSTRIDE_SECRET`. Exactly the same value.
- [ ] Make sure it is **not** in any front-end code, `.env` that ships to the browser, or the git repository.

### B. Upstride server: one route that gives out passes
- [ ] Copy [`make-pass.js`](make-pass.js) into the server (Node.js). For Python, use `make_pass()` from
      `upstride_pass.py` in the Argus project.
- [ ] Add a route that **only logged-in students** can call, for example (Express with `cookie-parser`):
  ```js
  const { makeArgusPass, phoneId } = require("./make-pass");

  app.post("/api/argus-pass", requireLogin, (req, res) => {
    const device = phoneId(req, res);                          // permanent id for this browser (Upstride cookie)
    res.json({ pass: makeArgusPass(req.user.registerNumber, device) });
  });
  ```
- [ ] Take the register number from the **logged-in account** (`req.user`), never from the request body or URL.
      Otherwise a student could ask for a pass for someone else.
- [ ] Keep `phoneId()` as it is. It gives each browser a permanent id in Upstride's own cookie, and Argus uses it
      to allow **one student per phone per session**.
- [ ] Not on Express? Same logic: read the `upstride_phone` cookie, or create a random one (22+ characters,
      HttpOnly, Secure, SameSite=Lax, 1 year) and set it, then sign the pass.

### C. Upstride web page: the check-in screen
- [ ] Served over **https** (phone cameras only work on https pages).
- [ ] Has a `<video playsinline muted>` element, a place to show prompts, and a **Give attendance** button.
- [ ] Includes [`argus-checkin.js`](argus-checkin.js), and on the button tap (it must start from a tap):
  ```js
  const { pass } = await (await fetch("/api/argus-pass", { method: "POST" })).json();
  try {
    const result = await ArgusCheckin.run({
      argusUrl: "https://<Argus tunnel address>",
      pass,
      video: document.getElementById("cam"),
      onPrompt: (text) => { promptEl.textContent = text; },
    });
    // result.status: "present" | "already" | "failed"  (result.reason says why it failed)
  } catch (err) {
    // err.message is readable: attendance closed, pass expired, phone already used, camera blocked…
  }
  ```
- [ ] While Argus checks, keep the page open: in a crowd the student waits in line ("You are number 12 in line,
      about 20 s"). `argus-checkin.js` handles the waiting; pass `onQueue` to show the line your own way.
- [ ] Shows the student the result: **present**, **already marked**, **failed + reason** (offer "Try again",
      which fetches a new pass), or the error message.
- [ ] Optional: name the event in the pass (`makeArgusPass(reg, device, { event, session })`) if a student can be
      in two sessions open at the same time. Otherwise Argus picks the open one by itself.

### D. Tell Argus about Upstride (done on the Argus laptop)
- [ ] In Argus's `.env`, replace the placeholder with Upstride's real address (no trailing slash):
  ```
  UPSTRIDE_ORIGIN=https://<Upstride's address>
  ```
  For local development add the dev address too, comma-separated, e.g. `,http://localhost:3000`.
- [ ] Restart Argus.

### E. Connect through Cloudflare
- [ ] On the Argus laptop: `python app.py`, then `cloudflared tunnel --url http://localhost:8000`.
- [ ] Use the printed `https://….trycloudflare.com` address as `argusUrl` on the Upstride page.
- [ ] For real use, set up a **named** Cloudflare tunnel with a fixed address. A quick tunnel gets a new address
      every time it starts, and Upstride would have to be updated each time.

### F. Handle a crowd (e.g. 200 students in the same window)
Upstride's own load is light: each student loads the page once and asks for one pass. The heavy part (face
checks) happens on Argus, which queues them. Still:
- [ ] The pass route must be quick: no slow database queries or outside calls (it only signs a short text).
- [ ] The check-in page should be static or cached, and its JavaScript small, so 200 phones load it at once.
- [ ] Students' browsers talk to Argus directly through Cloudflare (photos and "am I done yet" checks every 2 s),
      so that traffic never passes through Upstride's server.
- [ ] Load-test the login and pass routes with ~200 simultaneous users before the event (for example with
      `npx autocannon -c 200 -d 20 <url>` against a test copy).
- [ ] Tell students to keep the page open while waiting in line; closing it does not lose the check, but they
      will not see the result.

### G. Test end to end
- [ ] Argus dashboard: event **live**, attendance window **open**, the student on the event's roster with a photo.
- [ ] A student logs in to Upstride on their phone and checks in. They should appear in the Argus dashboard as
      **Upstride+Face**.
- [ ] A **second student on the same phone** should be refused: "This phone has already checked in another student".
- [ ] After the window closes, a check-in should be refused: "Attendance closed at …".

---

## What Argus does with each check-in (for reference)

Argus marks attendance only if **all** of these hold:
1. The pass is signed with the shared secret, unchanged, not expired (5 minutes) and not already used.
2. The request comes from Upstride's address.
3. The event is live and its attendance window is open.
4. The student is on that event's roster.
5. This phone hasn't checked in a different student in this session.
5a. If the event has a venue location set: the phone's location is within the venue radius.
5b. If the event has a venue Wi-Fi set: the check-in comes from that router's public internet address.
6. The face matches the student's registered photo and passes the liveness steps.

Limits: 5 tries per pass, 10 tries per student per 10 minutes.

## Common errors (shown as `err.message`)

| Message | Meaning / fix |
|---|---|
| Check-in pass is not valid | Secret differs between Upstride and Argus, or the pass was changed. |
| Check-in pass has expired | Older than 5 minutes: fetch a new pass. Also check both servers' clocks. |
| This website may not send check-ins to Argus | Upstride's address is missing or wrong in Argus's `UPSTRIDE_ORIGIN`. |
| Attendance is not open for you right now | No open window, or the student is not on that event's roster. |
| This phone has already checked in another student | One student per phone per session. |
| Upstride check-in is not set up on Argus yet | `UPSTRIDE_SECRET` missing in Argus's `.env`. |
| Too many tries | Wait a few minutes. |
| You are about N m from the venue | The phone is outside the venue radius. |
| Your location is too imprecise | Turn on Precise Location / GPS; move near a window. |
| Connect to the venue Wi-Fi | Not on the venue router (mobile data, VPN, iCloud Private Relay, another network). |
| Allow location access | The browser blocked location; allow it for the Upstride site. |
| Argus is very busy right now | More than 400 checks waiting. Wait a minute and try again. |

Full API details: [README.md](README.md).
