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

  let audio = null;
  function beep() {
    try {
      audio = audio || new (global.AudioContext || global.webkitAudioContext)();
      const o = audio.createOscillator(), g = audio.createGain();
      o.frequency.value = 880; g.gain.value = 0.15; o.connect(g); g.connect(audio.destination);
      o.start(); o.stop(audio.currentTime + 0.25);
    } catch (e) { /* no sound */ }
  }

  async function run({ argusUrl, pass, video, onPrompt = () => {}, onStep = () => {} }) {
    const base = argusUrl.replace(/\/+$/, "") + "/api/upstride";
    const say = (t) => onPrompt(t || "");

    // 1. Argus checks the pass and picks the actions (turn left/right, close eyes) in random order.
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
    const countdown = async (text, secs) => { for (let i = secs; i > 0; i--) { say(`${text}  ${i}`); await sleep(700); } say(text); };

    const fd = new FormData();
    fd.append("pass", pass);
    fd.append("token", start.token);
    fd.append("event", String(start.event.id));
    fd.append("session", String(start.event.session));
    const add = (name, blobs) => blobs.forEach((b, i) => fd.append(name, b, `${name}${i}.jpg`));
    try {
      video.srcObject = stream; await video.play();
      onStep("front");
      await countdown(`${start.name}: look straight at the camera`, 3);
      add("front", await burst(2, 200));
      for (const act of start.order) {
        onStep(act);
        if (act === "left" || act === "right") {
          await countdown(act === "left" ? "Turn your head LEFT" : "Turn your head RIGHT", 2);
          add(act, await burst(3, 200));
          say("Look straight again"); await sleep(900);
        } else {                                        // "blink": close eyes twice
          for (const n of ["blink1", "blink2"]) {
            await countdown(n === "blink1" ? "Close your eyes now" : "Close your eyes again", 2);
            await sleep(400);
            add(n, await burst(3, 180));
            beep(); say("Open your eyes"); await sleep(1100);
          }
        }
      }
    } finally {
      stream.getTracks().forEach((t) => t.stop());
      video.srcObject = null;
    }

    // 3. Argus checks the photos (same face as registered, really live) and marks attendance.
    say("Checking…");
    const res = await call(`${base}/finish`, { method: "POST", body: fd });
    say("");
    return res;
  }

  global.ArgusCheckin = { run };
})(window);
