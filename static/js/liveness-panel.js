/* Liveness attendance inside the Face recognition panel:
   register number -> random actions on camera -> key frames sent to the server. */
(() => {
  "use strict";
  const $ = (s) => document.querySelector(s);
  const form = $("#livForm");
  if (!form) return;
  const video = $("#video"), preview = $("#preview"), chip = $("#scanStatus");
  const promptEl = $("#livPrompt"), countEl = $("#livCount"), stepsEl = $("#livSteps");
  const resultEl = $("#livResult"), btn = $("#livBtn"), regInput = $("#livReg");
  const canvas = document.createElement("canvas");
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const LABEL = { front: "Look straight", left: "Turn left", right: "Turn right", blink: "Close eyes ×2" };
  let stream = null, busy = false, audio = null;

  function toast(msg) {
    const t = $("#toast"); if (!t) return;
    t.textContent = msg; t.classList.add("show");
    clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove("show"), 2800);
  }

  async function api(path, opts) {
    const res = await fetch("/api" + path, Object.assign({ credentials: "same-origin" }, opts || {}));
    if (res.status === 401) { location.href = "/"; throw new Error("Signed out"); }
    let body = null; try { body = await res.json(); } catch (e) { /* no body */ }
    if (!res.ok) throw new Error(body && typeof body.detail === "string" ? body.detail : "Request failed (" + res.status + ")");
    return body;
  }

  async function liveEvent() {
    const list = await api("/events");
    return list.find((e) => e.status === "live") || null;
  }

  function currentSession() {
    if (window.Argus && typeof window.Argus.session === "function") return window.Argus.session();
    const sel = $("#sessionSelect");
    return sel ? parseInt(sel.value, 10) || 0 : 0;
  }

  async function openCamera() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error("This browser cannot use the camera. Open the page over https or on localhost.");
    }
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 } }, audio: false });
    video.srcObject = stream; await video.play();
    preview.classList.add("live", "liv-busy");
  }
  function closeCamera() {
    if (stream) { stream.getTracks().forEach((t) => t.stop()); stream = null; }
    video.srcObject = null;
    preview.classList.remove("live", "liv-busy");
  }

  function grab() {
    return new Promise((resolve) => {
      const w = video.videoWidth, h = video.videoHeight, k = Math.min(1, 640 / w);
      canvas.width = Math.round(w * k); canvas.height = Math.round(h * k);
      canvas.getContext("2d").drawImage(video, 0, 0, canvas.width, canvas.height);
      canvas.toBlob(resolve, "image/jpeg", 0.85);
    });
  }
  async function burst(n, gap) {
    const out = [];
    for (let i = 0; i < n; i++) { out.push(await grab()); if (i < n - 1) await sleep(gap); }
    return out;
  }

  function beep() {
    try {
      audio = audio || new (window.AudioContext || window.webkitAudioContext)();
      const o = audio.createOscillator(), g = audio.createGain();
      o.frequency.value = 880; g.gain.value = 0.15; o.connect(g); g.connect(audio.destination);
      o.start(); o.stop(audio.currentTime + 0.25);
    } catch (e) { /* no sound */ }
  }

  function say(text) { promptEl.hidden = !text; promptEl.textContent = text || ""; }
  async function countdown(text, secs) {
    say(text);
    for (let i = secs; i > 0; i--) { countEl.textContent = i; await sleep(700); }
    countEl.textContent = "";
  }

  function drawSteps(order, now, done) {
    stepsEl.innerHTML = "";
    ["front"].concat(order || []).forEach((k) => {
      const li = document.createElement("li"); li.textContent = LABEL[k];
      if (done.includes(k)) li.className = "done"; else if (k === now) li.className = "now";
      stepsEl.append(li);
    });
  }

  function show(kind, title, detail) {
    resultEl.hidden = false; resultEl.className = "liv-result " + kind; resultEl.textContent = title;
    if (detail) { const s = document.createElement("small"); s.textContent = detail; resultEl.append(s); }
  }

  async function run(e) {
    e.preventDefault();
    if (busy) return;
    if (form.dataset.win === "closed") return toast("Attendance is closed right now.");
    const reg = regInput.value.trim().toUpperCase();
    if (!/^[A-Z0-9]{4,20}$/.test(reg)) { regInput.focus(); return toast("Enter a valid register number."); }

    let failed = false;
    busy = true; btn.disabled = true; resultEl.hidden = true; stepsEl.innerHTML = "";
    try {
      // Use exactly the event and session shown in the dropdowns above the camera.
      const ev = (window.Argus && window.Argus.event) ? window.Argus.event() : await liveEvent();
      if (!ev) throw new Error("Choose an event in the dropdown first.");
      if (ev.status !== "live") throw new Error(`"${ev.name}" is not live. Open it in Manage events first.`);
      const session = currentSession();
      const where = `${ev.name}, session ${session + 1}`;
      const start = await api(`/events/${ev.id}/liveness/start`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ reg, session }),
      });
      if (start.status === "already") { show("already", `${start.name} is already marked present (${where}).`); if (window.Argus && window.Argus.reload) window.Argus.reload(); return; }

      beep();                                   // unlocks sound on phones; must follow the tap
      await openCamera();
      const fd = new FormData();
      fd.append("token", start.token); fd.append("reg", reg); fd.append("session", String(session));
      const add = (name, blobs) => blobs.forEach((b, i) => fd.append(name, b, `${name}${i}.jpg`));
      const done = [];

      drawSteps(start.order, "front", done);
      await countdown(`${start.name}: look straight at the camera`, 3);
      add("front", await burst(2, 200)); done.push("front");

      for (const act of start.order) {
        drawSteps(start.order, act, done);
        if (act === "left" || act === "right") {
          await countdown(act === "left" ? "Turn your head LEFT" : "Turn your head RIGHT", 2);
          add(act, await burst(3, 200));
          say("Look straight again"); await sleep(900);
        } else {
          for (const n of ["blink1", "blink2"]) {
            await countdown(n === "blink1" ? "Close your eyes now" : "Close your eyes again", 2);
            await sleep(400);
            add(n, await burst(3, 180));
            beep(); say("Open your eyes"); await sleep(1100);
          }
        }
        done.push(act);
      }
      drawSteps(start.order, null, done);
      say("Checking…");
      const res = await api(`/events/${ev.id}/liveness/finish`, { method: "POST", body: fd });
      if (res.status === "present") {
        show("present", `${res.name} marked present (${where}).`);
        regInput.value = "";
        if (window.Argus && window.Argus.reload) window.Argus.reload();
      } else if (res.status === "already") {
        show("already", `${res.name} is already marked present (${where}).`);
        if (window.Argus && window.Argus.reload) window.Argus.reload();
      } else {
        show("failed", "Not marked. Try again.", res.reason);
        failed = true;
      }
    } catch (err) {
      failed = true;
      if (err.message !== "Signed out") show("failed", "Not marked. Try again.", err.name === "NotAllowedError"
        ? "Camera permission was blocked. Allow camera access and try again." : err.message);
    } finally {
      closeCamera(); say(""); countEl.textContent = "";
      busy = false; btn.disabled = form.dataset.win === "closed";
      btn.textContent = failed ? "Try again" : "Give attendance";
      regInput.focus();
    }
  }

  form.addEventListener("submit", run);
  regInput.addEventListener("input", () => { btn.textContent = "Give attendance"; });
  window.addEventListener("pagehide", closeCamera);
})();
