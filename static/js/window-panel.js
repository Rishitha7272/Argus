/* Step 3: attendance time window controls, shown above "Give attendance". */
(() => {
  "use strict";
  const $ = (s) => document.querySelector(s);
  const form = $("#livForm");
  if (!form) return;

  const box = document.createElement("section");
  box.className = "win";
  box.id = "winBox";
  box.setAttribute("aria-label", "Attendance time window");
  box.innerHTML = `
    <div class="win-head">
      <span class="win-dot" aria-hidden="true"></span>
      <strong id="winState">Attendance window</strong>
      <span class="win-timer" id="winTimer" aria-live="polite"></span>
    </div>
    <div class="win-row">
      <label>Opens<input type="datetime-local" id="winStart"></label>
      <label>Closes<input type="datetime-local" id="winEnd"></label>
      <button type="button" class="btn btn-outline btn-sm" id="winSave">Save window</button>
    </div>
    <div class="win-row">
      <button type="button" class="btn btn-primary btn-sm" id="winOpen">Open now for</button>
      <select id="winMins" aria-label="Minutes"><option>5</option><option selected>10</option><option>15</option><option>30</option></select>
      <span class="win-unit">min</span>
      <button type="button" class="btn btn-danger btn-sm" id="winClose">Close now</button>
    </div>`;
  form.before(box);

  let win = null, skew = 0;
  const pad = (n) => String(n).padStart(2, "0");
  const local = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const hhmm = (iso) => iso.slice(11, 16);
  const ev = () => {
    const e = window.Argus && window.Argus.event ? window.Argus.event() : null;
    if (e) return e;
    const v = $("#eventSelect") && $("#eventSelect").value;
    return v ? { id: v } : null;
  };
  const ses = () => (window.Argus && window.Argus.session ? window.Argus.session() : 0);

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
  const send = (method, path, data) => api(path, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(data) });

  function fmtLeft(sec) {
    sec = Math.max(0, Math.round(sec));
    const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
    return h ? `${h}h ${pad(m)}m` : `${pad(m)}:${pad(s)}`;
  }

  function render() {
    const e = ev();
    const label = $("#winState"), timer = $("#winTimer");
    if (!e) { box.dataset.state = "not_set"; label.textContent = "Choose an event to set the attendance window"; timer.textContent = ""; gate(false); return; }
    if (!win) return;
    box.dataset.state = win.state;
    const now = new Date(Date.now() + skew);
    if (win.state === "open") {
      label.textContent = `Open until ${hhmm(win.end_at)}`;
      timer.textContent = `${fmtLeft((new Date(win.end_at) - now) / 1000)} left`;
      if (new Date(win.end_at) <= now) load();
    } else if (win.state === "upcoming") {
      label.textContent = `Opens at ${hhmm(win.start_at)}`;
      timer.textContent = `in ${fmtLeft((new Date(win.start_at) - now) / 1000)}`;
      if (new Date(win.start_at) <= now) load();
    } else if (win.state === "ended") {
      label.textContent = `Closed at ${hhmm(win.end_at)}`;
      timer.textContent = "";
    } else {
      label.textContent = "Attendance window not set";
      timer.textContent = "Students cannot give attendance yet";
    }
    $("#winClose").disabled = win.state !== "open";
    gate(win.state === "open");
  }

  /* Block "Give attendance" (and so the camera) unless the window is open. */
  let gated = false;
  function gate(open) {
    form.dataset.win = open ? "open" : "closed";
    const b = $("#livBtn");
    if (!b) return;
    if (!open) { b.disabled = true; gated = true; }
    else if (gated) { b.disabled = false; gated = false; }  // re-enable once when it opens
  }

  function fillInputs() {
    const s = $("#winStart"), e = $("#winEnd");
    if (win && win.start_at) { s.value = win.start_at.slice(0, 16); e.value = win.end_at.slice(0, 16); return; }
    const now = new Date(Date.now() + skew); now.setSeconds(0, 0);
    s.value = local(now); e.value = local(new Date(now.getTime() + 10 * 60000));
  }

  async function load() {
    const e = ev();
    if (!e) { render(); return; }
    try {
      win = await api(`/events/${e.id}/window?session=${ses()}`);
      skew = new Date(win.now) - Date.now();
      fillInputs(); render();
    } catch (err) { if (err.message !== "Signed out") toast(err.message); }
  }

  async function act(fn, done) {
    const e = ev();
    if (!e) return toast("Choose an event first.");
    try { win = await fn(e); skew = new Date(win.now) - Date.now(); fillInputs(); render(); toast(done); }
    catch (err) { if (err.message !== "Signed out") toast(err.message); }
  }

  $("#winSave").addEventListener("click", () => act(
    (e) => send("PUT", `/events/${e.id}/window`, { session: ses(), start: $("#winStart").value, end: $("#winEnd").value }),
    "Attendance window saved."));
  $("#winOpen").addEventListener("click", () => act(
    (e) => send("POST", `/events/${e.id}/window/open-now`, { session: ses(), minutes: parseInt($("#winMins").value, 10) }),
    "Attendance is open."));
  $("#winClose").addEventListener("click", () => {
    if (!window.confirm("Close attendance now? Students will not be able to give attendance.")) return;
    act((e) => send("POST", `/events/${e.id}/window/close-now`, { session: ses() }), "Attendance closed.");
  });

  ["#eventSelect", "#sessionSelect"].forEach((id) => {
    const el = $(id); if (el) el.addEventListener("change", () => { win = null; setTimeout(load, 150); });
  });
  $("#eventsTable") && $("#eventsTable").addEventListener("click", () => setTimeout(load, 600));

  setInterval(render, 1000);
  setInterval(load, 20000);
  setTimeout(load, 400);
})();
