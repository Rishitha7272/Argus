/* =========================================================
   Argus · Attendance page (connected to FastAPI backend)
   ========================================================= */
(function () {
  "use strict";

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => Array.from(root.querySelectorAll(sel));
  const ROLE = document.body.dataset.role || "admin";
  const isAdmin = ROLE === "admin";

  /* ---------------- In-memory mirror of server state ---------------- */
  let students = [];
  let events = [];
  let attendance = {}; // attendance[eventId][sessionIndex][reg] = { status, time, by, reason }

  const state = { selectedEventId: null, session: 0, filter: "all", query: "", lookedUp: null, lookedUpStudent: null };

  const liveEvent = () => events.find((e) => e.status === "live") || null;
  const activeEvent = () => {
    if (state.selectedEventId != null && state.selectedEventId !== "") {
      return events.find((e) => String(e.id) === String(state.selectedEventId)) || null;
    }
    return null;
  };

  function records() {
    const ev = activeEvent();
    if (!ev) return {};
    attendance[ev.id] = attendance[ev.id] || {};
    attendance[ev.id][state.session] = attendance[ev.id][state.session] || {};
    return attendance[ev.id][state.session];
  }

  function statusOf(reg) {
    const r = records()[reg];
    return r ? r.status : "unsure";
  }

  function counts() {
    const c = { present: 0, unsure: 0, absent: 0 };
    students.forEach((s) => { c[statusOf(s.reg)]++; });
    return c;
  }

  /* ---------------- API helper ---------------- */
  async function api(url, opts = {}) {
    const res = await fetch(url, { credentials: "same-origin", ...opts });
    if (res.status === 401) {
      window.location.href = "/";
      throw new Error("Sign in required");
    }
    const ct = res.headers.get("content-type") || "";
    const data = ct.includes("application/json") ? await res.json().catch(() => ({})) : null;
    if (!res.ok) {
      const msg = (data && (data.detail || data.message)) || `Request failed (${res.status})`;
      throw new Error(typeof msg === "string" ? msg : JSON.stringify(msg));
    }
    return data;
  }

  async function loadEvents() {
    events = await api("/api/events");
    if (state.selectedEventId != null && !events.some((e) => String(e.id) === String(state.selectedEventId))) {
      state.selectedEventId = null;
    }
    if (state.selectedEventId == null) {
      const live = liveEvent();
      state.selectedEventId = live ? live.id : null;
    }
  }

  async function loadAttendance() {
    const ev = activeEvent();
    if (!ev) {
      students = [];
      return;
    }
    const rows = await api(`/api/events/${ev.id}/attendance?session=${state.session}`);
    students = rows.map((r) => ({
      reg: r.reg,
      name: r.name,
      dept: r.dept || "",
      year: r.year || "",
      email: r.email || "",
      photo: r.photo || ""
    }));
    attendance[ev.id] = attendance[ev.id] || {};
    const map = {};
    rows.forEach((r) => {
      if (r.status !== "unsure" || r.reason || r.time) {
        map[r.reg] = { status: r.status, time: r.time || "", by: r.by || "", reason: r.reason || "" };
      }
    });
    attendance[ev.id][state.session] = map;
    if (state.lookedUp) {
      state.lookedUpStudent = students.find((x) => x.reg === state.lookedUp) || state.lookedUpStudent;
    }
  }

  async function mark(reg, status, by, reason) {
    const ev = activeEvent();
    if (!ev) return false;
    try {
      await api(`/api/events/${ev.id}/attendance`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reg,
          session: state.session,
          status,
          by,
          reason: reason || ""
        })
      });
      await loadAttendance();
      renderData();
      renderLive();
      return true;
    } catch (err) {
      toast(err.message || "Could not save attendance.");
      return false;
    }
  }

  /* Hook for external triggers: Argus.mark("99230041003", "present", "Admin", "Reason") */
  window.Argus = { mark: (reg, status, by, reason) => mark(reg, status, by || "Admin", reason || "") };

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
    toastTimer = setTimeout(() => t.classList.remove("show"), 3000);
  }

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

  $("#createForm").addEventListener("submit", async (e) => {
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

    try {
      const created = await api("/api/events", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name, date, sessions })
      });
      const commitEvent = () => {
        events.unshift(created);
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
    } catch (ex) {
      err.hidden = false;
      err.textContent = ex.message || "Could not create event.";
    }
  });

  function renderEvents() {
    const live = liveEvent();
    const order = { live: 0, upcoming: 1, ready: 1, closed: 2 };
    const list = events.slice().sort((a, b) => (order[a.status] ?? 1) - (order[b.status] ?? 1) || b.date.localeCompare(a.date));
    const tbody = $("#eventsTable tbody");

    tbody.innerHTML = list.map((ev) => {
      let action = "";
      if (ev.status === "live") {
        action = `<button class="btn btn-danger btn-sm" data-act="close" data-id="${ev.id}">Close event</button>`;
      } else {
        const blocked = live && live.id !== ev.id;
        action = `<button class="btn btn-outline btn-sm" data-act="open" data-id="${ev.id}" ${blocked ? 'disabled title="Close the live event first"' : ""}>${ev.status === "closed" ? "Reopen" : "Open"}</button>`;
      }
      const delBtn = `<button class="btn btn-danger btn-sm" data-act="delete" data-id="${ev.id}">Delete</button>`;
      const label = (ev.status === "ready" || ev.status === "upcoming") ? "Not started" : cap(ev.status);
      return `<tr class="${ev.status === "live" ? "row-live" : ""}">
        <td class="name">${esc(ev.name)}</td>
        <td>${esc(fmtDate(ev.date))}</td>
        <td>${ev.sessions}</td>
        <td><span class="pill ${ev.status}">${label}</span></td>
        <td class="right"><span class="actions">${action}${delBtn}</span></td>
      </tr>`;
    }).join("") || `<tr><td colspan="5" class="empty-row">No events yet. Create your first event.</td></tr>`;
  }

  $("#eventsTable").addEventListener("click", async (e) => {
    const btn = e.target.closest("button[data-act]");
    if (!btn) return;
    const ev = events.find((x) => String(x.id) === btn.dataset.id);
    if (!ev) return;

    try {
      if (btn.dataset.act === "open") {
        if (liveEvent() && liveEvent().id !== ev.id) return toast("Only one event can be live. Close the current one first.");
        await api(`/api/events/${ev.id}/open`, { method: "POST" });
        state.selectedEventId = ev.id;
        state.session = 0;
        await loadEvents();
        await loadAttendance();
        toast(`${ev.name} is now live.`);
      } else if (btn.dataset.act === "close") {
        if (!window.confirm(`Close "${ev.name}"? Scanning will stop.`)) return;
        await api(`/api/events/${ev.id}/close`, { method: "POST" });
        stopCamera();
        await loadEvents();
        await loadAttendance();
        toast(`${ev.name} is closed.`);
      } else if (btn.dataset.act === "delete") {
        if (!window.confirm(`Delete "${ev.name}"? This permanently removes the event, its roster, and all attendance records.`)) return;
        await api(`/api/events/${ev.id}`, { method: "DELETE" });
        if (ev.status === "live" || String(state.selectedEventId) === String(ev.id)) {
          stopCamera();
          state.selectedEventId = null;
          state.session = 0;
        }
        delete attendance[ev.id];
        await loadEvents();
        await loadAttendance();
        toast(`${ev.name} deleted.`);
      }
      renderAll();
    } catch (err) {
      toast(err.message || "Could not update event.");
    }
  });

  /* ---------------- Summary line + event & session select ---------------- */
  function renderHeader() {
    const live = liveEvent();
    const sub = $("#liveSummary");
    const evSel = $("#eventSelect");
    const sel = $("#sessionSelect");

    if (!live) {
      sub.textContent = "No event is live right now.";
    } else {
      sub.innerHTML = `Live event: <strong>${esc(live.name)}</strong> on ${esc(fmtDate(live.date))}`;
    }

    if (evSel) {
      const opts = [`<option value="">Choose an event…</option>`].concat(
        events.map((e) => {
          const tag = e.status === "live" ? " (Live)" : "";
          const selected = String(e.id) === String(state.selectedEventId) ? "selected" : "";
          return `<option value="${e.id}" ${selected}>${esc(e.name)}${tag}</option>`;
        })
      );
      evSel.innerHTML = opts.join("");
      evSel.disabled = events.length === 0;
    }

    const ev = activeEvent();
    if (!ev) {
      sel.innerHTML = `<option value="0">No session</option>`;
      sel.disabled = true;
      return;
    }
    sel.disabled = false;
    if (state.session >= ev.sessions) state.session = 0;
    sel.innerHTML = Array.from({ length: ev.sessions }, (_, i) =>
      `<option value="${i}" ${i === state.session ? "selected" : ""}>Session ${i + 1} of ${ev.sessions}</option>`
    ).join("");
  }

  if ($("#eventSelect")) {
    $("#eventSelect").addEventListener("change", async (e) => {
      const val = e.target.value;
      stopCamera();
      state.selectedEventId = val ? val : null;
      state.session = 0;
      state.lookedUp = null;
      state.lookedUpStudent = null;
      await loadAttendance();
      renderHeader();
      renderData();
      renderLive();
      resetLookup();
    });
  }

  $("#sessionSelect").addEventListener("change", async (e) => {
    state.session = parseInt(e.target.value, 10) || 0;
    state.lookedUp = null;
    state.lookedUpStudent = null;
    await loadAttendance();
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
      panels[idx].hidden = !on;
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
    const ev = activeEvent();
    const has = !!ev;
    const isLive = !!(ev && ev.status === "live");
    $("#dataEmpty").hidden = true;
    const activeIdx = tabs.findIndex((t) => t.classList.contains("active"));
    panels.forEach((p, i) => { p.hidden = i !== activeIdx; });
    tabs.forEach((t) => { t.disabled = false; });
    $("#exportMain").disabled = !has;
    $("#openRegistration").disabled = !has;

    const c = counts();
    $("#statTotal").textContent = has ? students.length : 0;
    $("#statPresent").textContent = has ? c.present : 0;
    $("#statUnsure").textContent = has ? c.unsure : 0;
    $("#statAbsent").textContent = has ? c.absent : 0;
    $("#btnStart").disabled = !isLive || camState !== "idle";
  }

  /* ---- Camera & Face Recognition loop ---- */
  const video = $("#video");
  const preview = $("#preview");
  const chip = $("#scanStatus");
  const camErr = $("#camError");
  const frameCanvas = document.createElement("canvas");
  let stream = null;
  let camState = "idle"; // idle | scanning | paused
  let scanTimer = null;
  let scanInFlight = false;
  let lastUnsureToast = 0;

  function setCam(stateName) {
    camState = stateName;
    chip.dataset.state = stateName;
    chip.textContent = { idle: "Idle", scanning: "Scanning", paused: "Paused" }[stateName];
    preview.classList.toggle("live", stateName !== "idle");
    const act = activeEvent();
    $("#btnStart").disabled = stateName !== "idle" || !(act && act.status === "live");
    $("#btnPause").disabled = stateName === "idle";
    $("#btnStop").disabled = stateName === "idle";
    $("#btnPause").textContent = stateName === "paused" ? "Resume" : "Pause";
  }

  function stopScanLoop() {
    if (scanTimer) {
      clearTimeout(scanTimer);
      scanTimer = null;
    }
  }

  async function scanFrameOnce() {
    if (camState !== "scanning" || scanInFlight) return;
    const ev = liveEvent();
    if (!ev || !video.videoWidth || !video.videoHeight) {
      scanTimer = setTimeout(scanFrameOnce, 500);
      return;
    }
    scanInFlight = true;
    try {
      const scale = Math.min(1, 640 / Math.max(video.videoWidth, video.videoHeight));
      frameCanvas.width = Math.round(video.videoWidth * scale);
      frameCanvas.height = Math.round(video.videoHeight * scale);
      const ctx = frameCanvas.getContext("2d");
      ctx.drawImage(video, 0, 0, frameCanvas.width, frameCanvas.height);

      const blob = await new Promise((resolve) => frameCanvas.toBlob(resolve, "image/jpeg", 0.82));
      if (blob && camState === "scanning") {
        const res = await fetch(`/api/events/${ev.id}/recognize?session=${state.session}`, {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/octet-stream" },
          body: blob
        });
        if (res.status === 401) {
          window.location.href = "/";
          return;
        }
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          camErr.textContent = data.detail || "Face recognition failed.";
          camErr.hidden = false;
          if (res.status === 409) {
            stopCamera();
            return;
          }
        } else {
          camErr.hidden = true;
          if (data.status === "present") {
            toast(`${data.name} marked present.`);
            await loadAttendance();
            renderData();
            renderLive();
          } else if (data.status === "unsure") {
            if (data.reg) {
              await loadAttendance();
              renderData();
              renderLive();
            }
            const tNow = Date.now();
            if (tNow - lastUnsureToast > 4000) {
              lastUnsureToast = tNow;
              toast(data.name ? `${data.name} marked unsure — review manually.` : "Face not recognised — check manually.");
            }
          }
        }
      }
    } catch (_) {
      // Transient network error; continue polling
    } finally {
      scanInFlight = false;
      if (camState === "scanning") {
        scanTimer = setTimeout(scanFrameOnce, 750);
      }
    }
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
      stopScanLoop();
      scanTimer = setTimeout(scanFrameOnce, 450);
    } catch (err) {
      camErr.textContent = err && err.name === "NotAllowedError"
        ? "Camera permission was blocked. Allow camera access in the browser and try again."
        : "No camera could be started. Check that one is connected and not in use elsewhere.";
      camErr.hidden = false;
      setCam("idle");
    }
  }

  function pauseCamera() {
    if (camState === "scanning") {
      stopScanLoop();
      video.pause();
      setCam("paused");
    } else if (camState === "paused") {
      video.play();
      setCam("scanning");
      scanTimer = setTimeout(scanFrameOnce, 450);
    }
  }

  async function stopCamera(finalizeAbsentees = false) {
    stopScanLoop();
    if (stream) { stream.getTracks().forEach((t) => t.stop()); stream = null; }
    video.srcObject = null;
    setCam("idle");
    if (finalizeAbsentees === true) {
      const ev = activeEvent();
      if (ev) {
        try {
          await api(`/api/events/${ev.id}/finalize?session=${state.session}`, { method: "POST" });
          await loadAttendance();
          renderData();
          renderLive();
        } catch (err) {
          toast(err.message || "Could not finalize absentees.");
        }
      }
    }
  }

  $("#btnStart").addEventListener("click", startCamera);
  $("#btnPause").addEventListener("click", pauseCamera);
  $("#btnStop").addEventListener("click", () => stopCamera(true));
  window.addEventListener("pagehide", stopCamera);

  /* ---- Manual entry & Walk-in approval ---- */
  const resultBox = $("#lookupResult");

  function resetLookup() {
    state.lookedUp = null;
    state.lookedUpStudent = null;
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

  function renderWalkinForm(reg) {
    resultBox.className = "result filled";
    resultBox.innerHTML = `
      <form class="walkin-card" id="walkinForm" novalidate>
        <div class="walkin-head">
          <span class="walkin-badge">Not on roster</span>
          <h3>Approve Walk-in Student</h3>
          <p class="muted">Register number <strong>${esc(reg)}</strong> is not in the roster. Enter details below to approve &amp; mark present.</p>
        </div>
        <div class="walkin-fields">
          <div class="field">
            <label for="walkinName">Full name</label>
            <input id="walkinName" type="text" placeholder="e.g. Ananya Rao" required>
          </div>
          <div class="field-row">
            <div class="field">
              <label for="walkinDept">Section / Dept</label>
              <input id="walkinDept" type="text" placeholder="e.g. CSE-A">
            </div>
            <div class="field">
              <label for="walkinYear">Year</label>
              <input id="walkinYear" type="text" placeholder="e.g. 2nd year">
            </div>
          </div>
        </div>
        <p class="form-error" id="walkinError" role="alert" hidden></p>
        <button type="submit" class="btn btn-primary student-action" id="approveWalkinBtn">Approve &amp; Mark Present</button>
      </form>`;
    const nameInput = $("#walkinName");
    if (nameInput) nameInput.focus();
  }

  $("#lookupForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const ev = activeEvent();
    if (!ev) return;
    const reg = $("#regInput").value.trim().toUpperCase();
    if (!reg) {
      resultBox.className = "result error";
      resultBox.textContent = "Type a register number to look up.";
      return;
    }
    try {
      const s = await api(`/api/events/${ev.id}/students/${encodeURIComponent(reg)}?session=${state.session}`);
      state.lookedUp = s.reg;
      state.lookedUpStudent = s;
      renderLookup();
    } catch (err) {
      state.lookedUp = null;
      state.lookedUpStudent = null;
      if (/not registered/i.test(err.message)) {
        state.lookedUp = reg;
        renderWalkinForm(reg);
      } else {
        resultBox.className = "result error";
        resultBox.textContent = err.message || "Could not look up student.";
      }
    }
  });

  function renderLookup() {
    const s = state.lookedUpStudent || students.find((x) => x.reg === state.lookedUp);
    if (!s) return resetLookup();
    const st = statusOf(s.reg);
    const statusLabel = st === "present" ? "Marked Present" : st === "unsure" ? "Yet to be reviewed" : "Marked Absent";
    const sectionText = s.section ? s.section : [s.dept, s.year].filter(Boolean).join(" · ") || "—";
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

  resultBox.addEventListener("click", async (e) => {
    if (!e.target.closest("#confirmManual") || !state.lookedUp) return;
    const s = state.lookedUpStudent || students.find((x) => x.reg === state.lookedUp);
    if (!s) return;
    const ok = await mark(s.reg, "present", "Manual");
    if (ok) {
      renderLookup();
      toast(`${s.name} marked present.`);
      $("#regInput").value = "";
      $("#regInput").focus();
    }
  });

  resultBox.addEventListener("submit", async (e) => {
    const form = e.target.closest("#walkinForm");
    if (!form || !state.lookedUp) return;
    e.preventDefault();
    const ev = activeEvent();
    if (!ev) return;
    const name = $("#walkinName").value.trim();
    const dept = $("#walkinDept").value.trim();
    const year = $("#walkinYear").value.trim();
    const errEl = $("#walkinError");
    if (!name) {
      errEl.hidden = false;
      errEl.textContent = "Enter the student's full name.";
      return;
    }
    errEl.hidden = true;
    try {
      const created = await api(`/api/events/${ev.id}/walkin`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reg: state.lookedUp,
          name,
          dept,
          year,
          session: state.session
        })
      });
      await loadAttendance();
      state.lookedUp = created.reg;
      state.lookedUpStudent = created;
      renderData();
      renderLive();
      renderLookup();
      toast(`${created.name} approved as walk-in and marked present.`);
      $("#regInput").value = "";
    } catch (err) {
      errEl.hidden = false;
      errEl.textContent = err.message || "Could not approve walk-in.";
    }
  });

  /* ---------------- 3. Live attendance ---------------- */
  function visibleRows() {
    const q = state.query.trim().toLowerCase();
    return students.filter((s) => {
      const st = statusOf(s.reg);
      if (state.filter !== "all" && st !== state.filter) return false;
      return !q || s.name.toLowerCase().includes(q) || s.reg.toLowerCase().includes(q);
    });
  }

  function renderLive() {
    const has = !!activeEvent();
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
        <td>${r && r.time ? esc(r.time) : "–"}</td>
        <td>${r && r.by ? esc(r.by) : "–"}</td>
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

  $("#liveTable").addEventListener("click", async (e) => {
    const btn = e.target.closest("button[data-act]");
    if (!btn) return;
    const reg = btn.dataset.reg;
    const s = students.find((x) => x.reg === reg);
    if (!s) return;
    const act = btn.dataset.act;

    if (act === "present") {
      if (await mark(reg, "present", "Admin", "Reviewed unsure match")) toast(`${s.name} marked present.`);
    } else if (act === "absent") {
      if (await mark(reg, "absent", "Admin", "Reviewed unsure match")) toast(`${s.name} marked absent.`);
    } else {
      const to = act === "correct-present" ? "present" : "absent";
      const reason = window.prompt(`Reason for changing ${s.name} to ${to} (min 5 characters):`);
      if (reason === null) return;
      if (reason.trim().length < 5) return toast("A reason of at least 5 characters is required.");
      if (await mark(reg, to, "Admin", reason.trim())) toast(`${s.name} corrected to ${to}.`);
    }
    if (state.lookedUp === reg) renderLookup();
  });

  /* ---------------- Export ---------------- */
  $("#exportMain").addEventListener("click", () => {
    const ev = activeEvent();
    if (!ev) return;
    window.location.href = `/api/events/${ev.id}/export`;
    toast("Exporting attendance CSV...");
  });

  /* ---------------- Registration data & web photo enrolment ---------------- */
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
      : "No folder chosen (optional)";
    regSave.disabled = !sheet;
    regError.hidden = true;
  }

  function openReg() {
    const ev = activeEvent();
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

  $("#regForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const ev = activeEvent();
    if (!ev) return;
    const sheet = regSheet.files && regSheet.files[0];
    const photos = photoFiles();
    let msg = "";
    if (!sheet) msg = "Choose the registration sheet.";
    else if (!SHEET_RE.test(sheet.name)) msg = "The sheet must be an Excel (.xlsx, .xls) or CSV file.";
    regError.hidden = !msg;
    regError.textContent = msg;
    if (msg) return;

    const fd = new FormData();
    fd.append("file", sheet);
    photos.forEach((p) => fd.append("photos", p, p.name));

    regSave.disabled = true;
    try {
      const res = await api(`/api/events/${ev.id}/registration`, {
        method: "POST",
        body: fd
      });
      await loadEvents();
      await loadAttendance();
      renderAll();

      closeReg();
      toast(`Imported ${res.imported} students${res.enrolled ? ` and enrolled ${res.enrolled} photos` : ""}.`);
    } catch (err) {
      regError.hidden = false;
      regError.textContent = err.message || "Failed to save registration data.";
    } finally {
      regSave.disabled = !regSheet.files[0];
    }
  });

  /* ---------------- Init ---------------- */
  function renderAll() {
    renderHeader();
    renderEvents();
    renderData();
    renderLive();
    resetLookup();
  }

  async function init() {
    setCam("idle");
    try {
      await loadEvents();
      await loadAttendance();
    } catch (err) {
      toast(err.message || "Could not load data from server.");
    }
    renderAll();
  }

  init();
})();
