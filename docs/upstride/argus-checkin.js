/* Upstride WEB PAGE code: run the Argus face + liveness check and send the photos to Argus.
   No framework needed. Same steps and timing as the Argus admin panel.

   Usage on the Upstride check-in page (must be served over https):
     <video id="cam" playsinline muted></video>
     <p id="prompt"></p>
     <script src="argus-checkin.js"></script>
     <script>
       button.onclick = async () => {                       // must start from a tap (camera + sound)
         const { pass } = await (await fetch("/api/argus-pass", { method: "POST" })).json();
         const result = await ArgusCheckin.run({
           argusUrl: "https://<your Cloudflare tunnel address>",
           pass,
           video: document.getElementById("cam"),
           onPrompt: (text) => { document.getElementById("prompt").textContent = text; },
           onQueue: (place, seconds) => { lineEl.textContent = `Number ${place} in line, about ${seconds} s`; },  // optional
         });
         // result.status: "present" | "already" | "failed"   (result.reason explains a failure)
       };
     </script>
   Errors (closed window, expired pass, camera blocked…) are thrown as Error with a readable message. */
(function (global) {
  "use strict";
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  async function call(url, opts) {
    const res = await fetch(url, opts);
    let body = null; try { body = await res.json(); } catch (e) { /* no body */ }
    if (!res.ok) throw new Error(body && typeof body.detail === "string" ? body.detail : `Argus error (${res.status})`);
    return body;
  }

  const TICK = 1000;          // one countdown second (ms)
  const SECS = 3;             // countdown for each step (the first step gets one more)
  const BACK = 1500;          // pause after a step so the student can look back at the screen (ms)

  let audio = null;
  function tone(freq, at, len) {
    const o = audio.createOscillator(), g = audio.createGain();
    o.frequency.value = freq; g.gain.value = 0.18; o.connect(g); g.connect(audio.destination);
    o.start(audio.currentTime + at); o.stop(audio.currentTime + at + len);
  }
  // beep(): start. beep(true): a step is done (two rising tones), so a student who turned away knows to look back.
  function beep(done) {
    try {
      audio = audio || new (global.AudioContext || global.webkitAudioContext)();
      if (audio.state === "suspended") audio.resume();
      if (done) { tone(660, 0, 0.12); tone(990, 0.15, 0.18); } else tone(880, 0, 0.25);
    } catch (e) { /* no sound */ }
  }

  async function run({ argusUrl, pass, video, onPrompt = () => {}, onStep = () => {}, onQueue = null }) {
    const base = argusUrl.replace(/\/+$/, "") + "/api/upstride";
    const say = (t) => onPrompt(t || "");

    // 1. Argus checks the pass and picks 2 random steps (look straight / turn left / turn right).
    const start = await call(`${base}/start`, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ pass }),
    });
    if (start.status === "already") return start;

    // 2. Camera on, follow the prompts, keep a few frames of each step.
    beep();
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 } }, audio: false,
    });
    const canvas = document.createElement("canvas");
    const grab = () => new Promise((resolve) => {
      const w = video.videoWidth, h = video.videoHeight, k = Math.min(1, 640 / w);
      canvas.width = Math.round(w * k); canvas.height = Math.round(h * k);
      canvas.getContext("2d").drawImage(video, 0, 0, canvas.width, canvas.height);
      canvas.toBlob(resolve, "image/jpeg", 0.85);
    });
    const burst = async (n, gap) => { const out = []; for (let i = 0; i < n; i++) { out.push(await grab()); if (i < n - 1) await sleep(gap); } return out; };
    const countdown = async (text, secs) => { for (let i = secs; i > 0; i--) { say(`${text}  ${i}`); await sleep(TICK); } say(text); };

    const fd = new FormData();
    fd.append("pass", pass);
    fd.append("token", start.token);
    fd.append("event", String(start.event.id));
    fd.append("session", String(start.event.session));
    const add = (name, blobs) => blobs.forEach((b, i) => fd.append(name, b, `${name}${i}.jpg`));
    try {
      video.srcObject = stream; await video.play();
      const steps = start.order;                        // e.g. ["front", "left"] or ["right", "left"]
      for (let i = 0; i < steps.length; i++) {
        const step = steps[i], first = i === 0, last = i === steps.length - 1;
        onStep(step);
        const text = step === "front" ? "Look straight at the camera" : `Turn your head ${step.toUpperCase()}`;
        await countdown(first ? `${start.name}: ${text}` : text, first ? SECS + 1 : SECS);
        add(step, await burst(3, 250));
        beep(true);                                     // step done: heard even with the head turned away
        if (!last) { say("Done. Look at the screen"); await sleep(BACK); }
      }
    } finally {
      stream.getTracks().forEach((t) => t.stop());
      video.srcObject = null;
    }

    // 3. Argus checks the photos (same face as registered, really live) and marks attendance.
    //    A few checks run at once (FACE_WORKERS, 4 by default), so in a crowd the student waits in line: Argus answers at once with a
    //    place in line, and this asks again every 2 seconds until the result is ready.
    say("Checking…");
    // Re-sending the same photos is safe: Argus gives back the same place in line.
    let res;
    for (let attempt = 1; ; attempt++) {
      try { res = await call(`${base}/finish`, { method: "POST", body: fd }); break; }
      catch (e) {
        const network = e instanceof TypeError;                 // fetch: connection dropped / offline
        if (!network || attempt >= 3) throw network ? new Error("Could not reach Argus. Check your connection and try again.") : e;
        await sleep(1500 * attempt);
      }
    }
    const job = res.job, until = Date.now() + 10 * 60 * 1000;
    while (res.status === "queued" || res.status === "checking") {
      if (res.status === "queued") {
        if (onQueue) onQueue(res.position, res.wait);
        else say(res.position > 1 ? `You are number ${res.position} in line (about ${res.wait} s). Keep this page open.` : "Checking…");
      } else {
        say("Checking…");
      }
      if (Date.now() > until) throw new Error("Argus is taking too long. Try again.");
      await sleep(2000);
      try { res = await call(`${base}/result/${job}`); }
      catch (e) {                                       // retry only network drops and Cloudflare gateway errors
        if (!(e instanceof TypeError) && !/Argus error \((502|503|504|52\d)\)/.test(e.message)) throw e;
      }
    }
    say("");
    return res;
  }

  global.ArgusCheckin = { run };
})(window);
