/* =========================================================
   Argus · Attendance page (frontend only)
   All data below is mock data held in memory. Replace the
   functions marked "BACKEND" with fetch() calls when the API is ready.
   ========================================================= */
(function () {
  "use strict";

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const ROLE = document.body.dataset.role || "volunteer";
  const isAdmin = ROLE === "admin";

  /* ---------------- Mock data (BACKEND: replace) ---------------- */
  const students = [
    { reg: "99230041001", name: "Aarav Krishnan",   dept: "CSE (AI & ML)", year: "3rd year", email: "aarav.k@klu.ac.in" },
    { reg: "99230041002", name: "Divya Lakshmi",    dept: "CSE",           year: "3rd year", email: "divya.l@klu.ac.in" },
    { reg: "99230041003", name: "Harish Raj",       dept: "IT",            year: "2nd year", email: "harish.r@klu.ac.in" },
    { reg: "99230041004", name: "Meenakshi S",      dept: "CSE (AI & ML)", year: "3rd year", email: "meenakshi.s@klu.ac.in" },
    { reg: "99230041005", name: "Karthik Venkat",   dept: "ECE",           year: "2nd year", email: "karthik.v@klu.ac.in" },
    { reg: "99230041006", name: "Nandhini P",       dept: "CSE",           year: "4th year", email: "nandhini.p@klu.ac.in" },
    { reg: "99230041007", name: "Rohit Sharma",     dept: "IT",            year: "3rd year", email: "rohit.s@klu.ac.in" },
    { reg: "99230041008", name: "Sneha Iyer",       dept: "CSE (AI & ML)", year: "2nd year", email: "sneha.i@klu.ac.in" },
    { reg: "99230041009", name: "Tarun Balaji",     dept: "EEE",           year: "3rd year", email: "tarun.b@klu.ac.in" },
    { reg: "99230041010", name: "Vaishnavi R",      dept: "CSE",           year: "2nd year", email: "vaishnavi.r@klu.ac.in" },
    { reg: "99230041011", name: "Yogesh Kumar",     dept: "Mechanical",    year: "4th year", email: "yogesh.k@klu.ac.in" },
    { reg: "99230041012", name: "Zoya Fatima",      dept: "CSE (AI & ML)", year: "3rd year", email: "zoya.f@klu.ac.in" }
  ];

  const events = [
    { id: 3, name: "Intro to Machine Learning Workshop", date: "2026-11-28", sessions: 3, status: "live" },
    { id: 2, name: "Web Development Bootcamp",           date: "2026-10-14", sessions: 2, status: "closed" },
    { id: 1, name: "Competitive Programming Contest",    date: "2026-09-02", sessions: 1, status: "closed" }
  ];

  // attendance[eventId][sessionIndex][reg] = { status, time, by, reason? }
  const attendance = {
    3: {
      0: {
        "99230041001": { status: "present", time: "10:02", by: "Face" },
        "99230041002": { status: "present", time: "10:04", by: "Face" },
        "99230041004": { status: "present", time: "10:07", by: "Manual" },
        "99230041006": { status: "unsure",  time: "10:09", by: "Face" },
        "99230041008": { status: "present", time: "10:11", by: "Face" },
        "99230041010": { status: "unsure",  time: "10:12", by: "Face" }
      }
    }
  };

  /* ---------------- State ---------------- */
  const state = { session: 0, filter: "all", query: "", lookedUp: null };

  const liveEvent = () => events.find((e) => e.status === "live") || null;

  function records() {
    const ev = liveEvent();
    if (!ev) return {};
    attendance[ev.id] = attendance[ev.id] || {};
    attendance[ev.id][state.session] = attendance[ev.id][state.session] || {};
    return attendance[ev.id][state.session];
  }

  function statusOf(reg) {
    const r = records()[reg];
    return r ? r.status : "absent";
  }

  function counts() {
    const c = { present: 0, unsure: 0, absent: 0 };
    students.forEach((s) => { c[statusOf(s.reg)]++; });
    return c;
  }

  const now = () => {
    const d = new Date();
    return String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
  };

  /* BACKEND: POST the change, then re-render on success. */
  function mark(reg, status, by, reason) {
    const ev = liveEvent();
    if (!ev) return false;
    const recs = records();
    if (status === "absent") {
      delete recs[reg];
      if (reason) recs[reg] = { status: "absent", time: now(), by: by, reason: reason };
    } else {
      recs[reg] = { status: status, time: now(), by: by };
      if (reason) recs[reg].reason = reason;
    }
    renderData();
    renderLive();
    return true;
  }

  /* Hook for the face engine: Argus.mark("99230041003", "present", "Face") */
  window.Argus = { mark: (reg, status, by) => mark(reg, status, by || "Face") };

  /* ---------------- Helpers ---------------- */
  const esc = (v) => String(v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
  const initials = (name) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]).join("").toUpperCase();

  function fmtDate(iso) {
    const d = new Date(iso + "T00:00:00");
    return isNaN(d) ? iso : d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
  }

  let toastTimer;
  function toast(msg) {
    const t = $("#toast");
    t.textContent = msg;
    t.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove("show"), 2600);
  }

  function downloadCSV(filename, rows) {
    const csv = rows.map((r) => r.map((c) => '"' + String(c).replace(/"/g, '""') + '"').join(",")).join("\r\n");
    const blob = new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 500);
  }

  const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

  /* ---------------- Navigation ---------------- */
  const navToggle = $("#navToggle");
  const navLinks = $("#navLinks");
  navToggle.addEventListener("click", () => {
    const open = navLinks.classList.toggle("open");
    navToggle.setAttribute("aria-expanded", String(open));
  });

  const profile = $("#profileMenu");
  const profileBtn = $("#profileBtn");
  function setProfile(open) {
    profile.classList.toggle("open", open);
    profileBtn.setAttribute("aria-expanded", String(open));
  }
  profileBtn.addEventListener("click", (e) => { e.stopPropagation(); setProfile(!profile.classList.contains("open")); });
  document.addEventListener("click", (e) => { if (!profile.contains(e.target)) setProfile(false); });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") { setProfile(false); profileBtn.focus(); }
  });

  /* ---------------- 1. Manage events ---------------- */
  const evDate = $("#evDate");
  evDate.value = new Date().toISOString().slice(0, 10);

  $("#toggleCreate").addEventListener("click", (e) => {
    const grid = $(".events-grid");
    const collapsed = grid.classList.toggle("collapsed");
    e.currentTarget.textContent = collapsed ? "Show form" : "Hide form";
    e.currentTarget.setAttribute("aria-expanded", String(!collapsed));
  });

  $("#createForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const form = e.target;
    const submitBtn = form.querySelector("button[type='submit']");
    if (submitBtn && submitBtn.dataset.ceBusy === "1") return;

    const err = $("#createError");
    const name = $("#evName").value.trim();
    const date = evDate.value;
    const sessions = parseInt($("#evSessions").value, 10);

    let msg = "";
    if (!name) msg = "Enter a name for the event.";
    else if (!date) msg = "Pick the event date.";
    else if (!sessions || sessions < 1 || sessions > 10) msg = "Sessions must be between 1 and 10.";
    err.hidden = !msg;
    err.textContent = msg;
    if (msg) return;

    const commitEvent = () => {
      /* BACKEND: POST /events */
      events.push({ id: Date.now(), name, date, sessions, status: "ready" });
      form.reset();
      evDate.value = new Date().toISOString().slice(0, 10);
      $("#evSessions").value = 1;
      renderEvents();
      toast("Event created. Open it when you are ready to start.");
    };

    if (submitBtn && typeof submitBtn._cePlay === "function") {
      submitBtn._cePlay(commitEvent);
    } else {
      commitEvent();
    }
  });

  function renderEvents() {
    const live = liveEvent();
    const order = { live: 0, ready: 1, closed: 2 };
    const list = events.slice().sort((a, b) => order[a.status] - order[b.status] || b.date.localeCompare(a.date));
    const tbody = $("#eventsTable tbody");

    tbody.innerHTML = list.map((ev) => {
      let action = "";
      if (ev.status === "live") {
        action = `<button class="btn btn-danger btn-sm" data-act="close" data-id="${ev.id}">Close event</button>`;
      } else {
        const blocked = live && live.id !== ev.id;
        action = `<button class="btn btn-outline btn-sm" data-act="open" data-id="${ev.id}" ${blocked ? 'disabled title="Close the live event first"' : ""}>${ev.status === "closed" ? "Reopen" : "Open"}</button>`;
      }
      const label = ev.status === "ready" ? "Not started" : cap(ev.status);
      return `<tr class="${ev.status === "live" ? "row-live" : ""}">
        <td class="name">${esc(ev.name)}</td>
        <td>${esc(fmtDate(ev.date))}</td>
        <td>${ev.sessions}</td>
        <td><span class="pill ${ev.status}">${label}</span></td>
        <td class="right">${action}</td>
      </tr>`;
    }).join("") || `<tr><td colspan="5" class="empty-row">No events yet. Create your first event.</td></tr>`;
  }

  $("#eventsTable").addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-act]");
    if (!btn) return;
    const ev = events.find((x) => String(x.id) === btn.dataset.id);
    if (!ev) return;

    if (btn.dataset.act === "open") {
      if (liveEvent() && liveEvent().id !== ev.id) return toast("Only one event can be live. Close the current one first.");
      /* BACKEND: POST /events/:id/open */
      ev.status = "live";
      state.session = 0;
      toast(`${ev.name} is now live.`);
    } else {
      if (!window.confirm(`Close "${ev.name}"? Scanning will stop.`)) return;
      /* BACKEND: POST /events/:id/close */
      ev.status = "closed";
      stopCamera();
      toast(`${ev.name} is closed.`);
    }
    renderAll();
  });

  /* ---------------- Summary line + session select ---------------- */
  function renderHeader() {
    const ev = liveEvent();
    const sub = $("#liveSummary");
    const sel = $("#sessionSelect");

    if (!ev) {
      sub.textContent = "No event is live right now.";
      sel.innerHTML = "";
      sel.disabled = true;
      return;
    }
    sub.innerHTML = `Live event: <strong>${esc(ev.name)}</strong> on ${esc(fmtDate(ev.date))}`;
    sel.disabled = false;
    if (state.session >= ev.sessions) state.session = 0;
    sel.innerHTML = Array.from({ length: ev.sessions }, (_, i) =>
      `<option value="${i}" ${i === state.session ? "selected" : ""}>Session ${i + 1} of ${ev.sessions}</option>`
    ).join("");
  }

  $("#sessionSelect").addEventListener("change", (e) => {
    state.session = parseInt(e.target.value, 10) || 0;
    state.lookedUp = null;
    renderData();
    renderLive();
    resetLookup();
  });

  /* ---------------- 2. Data ---------------- */
  const tabs = [$("#tabFace"), $("#tabManual")];
  const panels = [$("#panelFace"), $("#panelManual")];

  function selectTab(i) {
    tabs.forEach((t, idx) => {
      const on = idx === i;
      t.classList.toggle("active", on);
      t.setAttribute("aria-selected", String(on));
      t.tabIndex = on ? 0 : -1;
      panels[idx].hidden = !on || !liveEvent();
    });
    if (i === 1) stopCamera();
  }
  tabs.forEach((t, i) => {
    t.addEventListener("click", () => selectTab(i));
    t.addEventListener("keydown", (e) => {
      if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
        const next = (i + (e.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length;
        selectTab(next); tabs[next].focus();
      }
    });
  });

  function renderData() {
    const ev = liveEvent();
    const has = !!ev;
    $("#dataEmpty").hidden = has;
    const activeIdx = tabs.findIndex((t) => t.classList.contains("active"));
    panels.forEach((p, i) => { p.hidden = !has || i !== activeIdx; });
    tabs.forEach((t) => { t.disabled = !has; });
    $("#exportMain").disabled = !has;
    $("#openRegistration").disabled = !has;

    const c = counts();
    $("#statTotal").textContent = has ? students.length : 0;
    $("#statPresent").textContent = has ? c.present : 0;
    $("#statUnsure").textContent = has ? c.unsure : 0;
    $("#statAbsent").textContent = has ? c.absent : 0;
    $("#btnStart").disabled = !has || camState !== "idle";
  }

  /* ---- Camera ---- */
  const video = $("#video");
  const preview = $("#preview");
  const chip = $("#scanStatus");
  const camErr = $("#camError");
  let stream = null;
  let camState = "idle"; // idle | scanning | paused

  function setCam(stateName) {
    camState = stateName;
    chip.dataset.state = stateName;
    chip.textContent = { idle: "Idle", scanning: "Scanning", paused: "Paused" }[stateName];
    preview.classList.toggle("live", stateName !== "idle");
    $("#btnStart").disabled = stateName !== "idle" || !liveEvent();
    $("#btnPause").disabled = stateName === "idle";
    $("#btnStop").disabled = stateName === "idle";
    $("#btnPause").textContent = stateName === "paused" ? "Resume" : "Pause";
  }

  async function startCamera() {
    camErr.hidden = true;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      camErr.textContent = "This browser cannot access a camera. Open the page over HTTPS or on localhost.";
      camErr.hidden = false;
      return;
    }
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user" }, audio: false });
      video.srcObject = stream;
      await video.play();
      setCam("scanning");
      /* BACKEND: start sending frames to the face engine here. */
    } catch (err) {
      camErr.textContent = err && err.name === "NotAllowedError"
        ? "Camera permission was blocked. Allow camera access in the browser and try again."
        : "No camera could be started. Check that one is connected and not in use elsewhere.";
      camErr.hidden = false;
      setCam("idle");
    }
  }

  function pauseCamera() {
    if (camState === "scanning") { video.pause(); setCam("paused"); }
    else if (camState === "paused") { video.play(); setCam("scanning"); }
  }

  function stopCamera() {
    if (stream) { stream.getTracks().forEach((t) => t.stop()); stream = null; }
    video.srcObject = null;
    setCam("idle");
  }

  $("#btnStart").addEventListener("click", startCamera);
  $("#btnPause").addEventListener("click", pauseCamera);
  $("#btnStop").addEventListener("click", stopCamera);
  window.addEventListener("pagehide", stopCamera);

  /* ---- Manual entry ---- */
  const resultBox = $("#lookupResult");

  function resetLookup() {
    state.lookedUp = null;
    resultBox.className = "result";
    resultBox.innerHTML = `
      <div class="result-empty">
        <span class="result-empty-icon" aria-hidden="true">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="12" cy="10" r="3"/><path d="M7 17c1-2.2 3-3.2 5-3.2s4 1 5 3.2"/></svg>
        </span>
        <strong>Student details will appear here</strong>
        <p class="muted">Enter a register number on the left to view photo, section, and attendance status.</p>
      </div>`;
  }

  /* BACKEND: GET /students/:reg for this event */
  $("#lookupForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const reg = $("#regInput").value.trim();
    if (!reg) {
      resultBox.className = "result error";
      resultBox.textContent = "Type a register number to look up.";
      return;
    }
    const s = students.find((x) => x.reg === reg);
    if (!s) {
      state.lookedUp = null;
      resultBox.className = "result error";
      resultBox.textContent = `No registered student with number ${reg}. Check the number and try again.`;
      return;
    }
    state.lookedUp = s.reg;
    renderLookup();
  });

  function renderLookup() {
    const s = students.find((x) => x.reg === state.lookedUp);
    if (!s) return resetLookup();
    const st = statusOf(s.reg);
    const statusLabel = st === "present" ? "Marked Present" : st === "unsure" ? "Yet to be reviewed" : "Marked Absent";
    const sectionText = s.section ? s.section : `${s.dept} · ${s.year}`;
    const photoHtml = s.photo
      ? `<img src="${esc(s.photo)}" alt="${esc(s.name)}">`
      : `<span>${esc(initials(s.name))}</span>`;
    resultBox.className = "result filled";
    resultBox.innerHTML = `
      <div class="student-card">
        <div class="avatar avatar--center" aria-hidden="true">${photoHtml}</div>
        <h3 class="student-name">${esc(s.name)}</h3>
        <div class="student-meta">
          <div class="student-meta-item">
            <span class="student-meta-label">Register No.</span>
            <span class="student-meta-val">${esc(s.reg)}</span>
          </div>
          <div class="student-meta-item">
            <span class="student-meta-label">Section</span>
            <span class="student-meta-val">${esc(sectionText)}</span>
          </div>
        </div>
        <span class="student-status-pill is-${st}">
          <i class="dot ${st}" aria-hidden="true"></i>${statusLabel}
        </span>
        <button class="btn btn-primary student-action" id="confirmManual" ${st === "present" ? "disabled" : ""}>
          ${st === "present" ? "Already marked present" : "Mark present"}
        </button>
      </div>`;
  }

  resultBox.addEventListener("click", (e) => {
    if (!e.target.closest("#confirmManual") || !state.lookedUp) return;
    const s = students.find((x) => x.reg === state.lookedUp);
    mark(s.reg, "present", "Manual");
    renderLookup();
    toast(`${s.name} marked present.`);
    $("#regInput").value = "";
    $("#regInput").focus();
  });

  /* ---------------- 3. Live attendance ---------------- */
  function visibleRows() {
    const q = state.query.trim().toLowerCase();
    return students.filter((s) => {
      const st = statusOf(s.reg);
      if (state.filter !== "all" && st !== state.filter) return false;
      return !q || s.name.toLowerCase().includes(q) || s.reg.includes(q);
    });
  }

  function renderLive() {
    const has = !!liveEvent();
    const c = counts();
    $("#cAll").textContent = has ? students.length : 0;
    $("#cPresent").textContent = has ? c.present : 0;
    $("#cUnsure").textContent = has ? c.unsure : 0;
    $("#cAbsent").textContent = has ? c.absent : 0;

    $$(".chip").forEach((ch) => ch.classList.toggle("active", ch.dataset.filter === state.filter));
    $$(".volunteer-only").forEach((n) => { n.hidden = isAdmin; });

    const tbody = $("#liveTable tbody");
    if (!has) {
      tbody.innerHTML = `<tr><td colspan="6" class="empty-row">No live event. Open an event to see attendance here.</td></tr>`;
      return;
    }
    const rows = visibleRows();
    tbody.innerHTML = rows.map((s) => {
      const r = records()[s.reg];
      const st = r ? r.status : "absent";
      let review = `<span class="muted">–</span>`;
      if (st === "unsure") {
        review = `<span class="actions">
          <button class="btn btn-outline btn-sm" data-act="present" data-reg="${s.reg}">Mark present</button>
          <button class="btn btn-danger btn-sm" data-act="absent" data-reg="${s.reg}">Mark absent</button></span>`;
      } else if (st === "present") {
        review = `<button class="btn btn-ghost btn-sm" data-act="correct-absent" data-reg="${s.reg}">Correct to absent</button>`;
      } else {
        review = `<button class="btn btn-ghost btn-sm" data-act="correct-present" data-reg="${s.reg}">Correct to present</button>`;
      }
      return `<tr>
        <td class="reg">${esc(s.reg)}</td>
        <td class="name">${esc(s.name)}</td>
        <td><span class="pill ${st}">${cap(st)}</span></td>
        <td>${r ? esc(r.time) : "–"}</td>
        <td>${r ? esc(r.by) : "–"}</td>
        <td class="right">${review}</td>
      </tr>`;
    }).join("") || `<tr><td colspan="6" class="empty-row">No students match this filter.</td></tr>`;
  }

  $(".chips").addEventListener("click", (e) => {
    const ch = e.target.closest(".chip");
    if (!ch) return;
    state.filter = ch.dataset.filter;
    renderLive();
  });
  $("#searchInput").addEventListener("input", (e) => { state.query = e.target.value; renderLive(); });

  $("#liveTable").addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-act]");
    if (!btn) return;
    const reg = btn.dataset.reg;
    const s = students.find((x) => x.reg === reg);
    const act = btn.dataset.act;

    if (act === "present") { mark(reg, "present", "Reviewed"); toast(`${s.name} marked present.`); }
    else if (act === "absent") { mark(reg, "absent", "Reviewed"); toast(`${s.name} marked absent.`); }
    else {
      const to = act === "correct-present" ? "present" : "absent";
      const reason = window.prompt(`Reason for changing ${s.name} to ${to}:`);
      if (reason === null) return;
      if (!reason.trim()) return toast("A reason is required for corrections.");
      mark(reg, to, "Correction", reason.trim());
      toast(`${s.name} corrected to ${to}.`);
    }
    if (state.lookedUp === reg) renderLookup();
  });

  /* ---------------- Export (BACKEND: replace with .xlsx download) ---------------- */
  function rowFor(s) {
    const r = records()[s.reg];
    return [s.reg, s.name, s.dept, s.year, r ? r.time : "", r ? r.by : "", r && r.reason ? r.reason : ""];
  }
  const head = ["Register number", "Name", "Department", "Year", "Time", "Marked by", "Reason"];

  $("#exportMain").addEventListener("click", () => {
    const ev = liveEvent();
    if (!ev) return;
    const by = (st) => students.filter((s) => statusOf(s.reg) === st);
    const c = counts();
    const rows = [
      [`${ev.name} · Session ${state.session + 1}`], [],
      ["Summary"], ["Total registered", students.length], ["Present", c.present], ["Unsure", c.unsure], ["Absent", c.absent], [],
      ["Present"], head, ...by("present").map(rowFor), [],
      ["Unsure"], head, ...by("unsure").map(rowFor), [],
      ["Absent"], head, ...by("absent").map(rowFor)
    ];
    downloadCSV(`${slug(ev.name)}-session-${state.session + 1}.csv`, rows);
    toast("Exported attendance.");
  });

  /* ---------------- Registration data (admin) ---------------- */
  const regModal = $("#regModal");
  const regSheet = $("#regSheet");
  const regPhotos = $("#regPhotos");
  const regSave = $("#regSave");
  const regError = $("#regError");
  let regOpener = null;

  const IMG_RE = /\.(jpe?g|png|webp)$/i;
  const SHEET_RE = /\.(xlsx|xls|csv)$/i;

  function photoFiles() { return Array.from(regPhotos.files || []).filter((f) => IMG_RE.test(f.name)); }

  function refreshReg() {
    const sheet = regSheet.files && regSheet.files[0];
    const photos = photoFiles();
    $("#regSheetName").textContent = sheet ? sheet.name : "Excel or CSV, no file chosen";
    $("#regPhotosName").textContent = regPhotos.files && regPhotos.files.length
      ? photos.length + " photo" + (photos.length === 1 ? "" : "s") + " found"
      : "No folder chosen";
    regSave.disabled = !(sheet && photos.length);
    regError.hidden = true;
  }

  function openReg() {
    const ev = liveEvent();
    if (!ev) return;
    regOpener = document.activeElement;
    $("#regEvent").textContent = "For " + ev.name;
    regModal.hidden = false;
    requestAnimationFrame(() => regModal.classList.add("open"));
    $("#regClose").focus();
  }

  function closeReg() {
    regModal.classList.remove("open");
    setTimeout(() => { regModal.hidden = true; }, 200);
    $("#regForm").reset();
    refreshReg();
    if (regOpener && regOpener.focus) regOpener.focus();
  }

  $("#openRegistration").addEventListener("click", openReg);
  $("#regClose").addEventListener("click", closeReg);
  $("#regCancel").addEventListener("click", closeReg);
  regModal.addEventListener("mousedown", (e) => { if (e.target === regModal) closeReg(); });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !regModal.hidden) closeReg();
    // keep Tab inside the dialog
    if (e.key === "Tab" && !regModal.hidden) {
      const f = $$("button:not([disabled]), input, [href]", regModal).filter((n) => n.offsetParent !== null || n.type === "file");
      if (!f.length) return;
      const first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
  });
  regSheet.addEventListener("change", refreshReg);
  regPhotos.addEventListener("change", refreshReg);

  $("#regForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const sheet = regSheet.files && regSheet.files[0];
    const photos = photoFiles();
    let msg = "";
    if (!sheet) msg = "Choose the registration sheet.";
    else if (!SHEET_RE.test(sheet.name)) msg = "The sheet must be an Excel (.xlsx, .xls) or CSV file.";
    else if (!photos.length) msg = "The folder has no photos. Use .jpg, .jpeg, .png or .webp files.";
    regError.hidden = !msg;
    regError.textContent = msg;
    if (msg) return;

    /* BACKEND: POST multipart/form-data to /events/<id>/registration
       with the sheet and every photo (use photo.webkitRelativePath for the name). */
    const sheetName = sheet.name;
    closeReg();
    toast("Saved " + sheetName + " and " + photos.length + " photo" + (photos.length === 1 ? "" : "s") + ".");
  });

  /* ---------------- Init ---------------- */
  function renderAll() {
    renderHeader();
    renderEvents();
    renderData();
    renderLive();
    resetLookup();
  }

  setCam("idle");
  renderAll();
})();
