/* Placement training page: weekly timetable, automatic attendance windows, and class details
   (location, Wi-Fi, students). Windows open and close on the server's clock; this page refreshes itself. */
(() => {
  "use strict";
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  const STATE = { open: "Open", scheduled: "Scheduled", setup: "Needs setup", blocked: "Not ready", closed: "Closed", nowindow: "No window" };
  const RADII = [20, 30, 50, 75, 100, 150, 200];
  const SAMPLE_MS = 15000;
  const ICON_PIN = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s7-6.2 7-12a7 7 0 1 0-14 0c0 5.8 7 12 7 12z"/></svg>';
  const ICON_WIFI = '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12.5a10 10 0 0 1 14 0"/><path d="M8.5 16a5 5 0 0 1 7 0"/><circle cx="12" cy="19.5" r="1"/></svg>';

  let data = null, cur = null, filter = "all", sampling = false, range = "today";

  /* ---------- helpers ---------- */
  function toast(msg) {
    const t = $("#toast");
    t.textContent = msg; t.classList.add("show");
    clearTimeout(toast.h); toast.h = setTimeout(() => t.classList.remove("show"), 3200);
  }
  async function api(path, opts) {
    const res = await fetch("/api" + path, Object.assign({ credentials: "same-origin" }, opts || {}));
    if (res.status === 401) { location.href = "/"; throw new Error("Signed out"); }
    let body = null; try { body = await res.json(); } catch (e) { /* no body */ }
    if (!res.ok) throw new Error(body && typeof body.detail === "string" ? body.detail : "Request failed (" + res.status + ")");
    return body;
  }
  const send = (method, path, body) => api(path, {
    method, headers: { "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined,
  });
  const fail = (err) => { if (err.message !== "Signed out") toast(err.message); };
  const statePill = (s) => `<span class="ev-status-pill" data-state="${esc(s)}"><span class="dot"></span>${STATE[s] || s}</span>`;
  const pct = (n, d) => (d ? Math.round((n / d) * 100) : 0);

  function dayLabel(iso) {
    const d = new Date(iso + "T00:00:00"), t = new Date(); t.setHours(0, 0, 0, 0);
    const diff = Math.round((d - t) / 86400000);
    if (diff === 0) return "Today";
    if (diff === 1) return "Tomorrow";
    return d.toLocaleDateString(undefined, { weekday: "short", day: "numeric", month: "short" });
  }

  /* ---------- overview ---------- */
  async function load() {
    try { data = await api("/training"); render(); } catch (err) { fail(err); }
  }

  function render() {
    const now = new Date(data.now);
    const cnt = $("#studentCount");
    cnt.textContent = data.registered;
    cnt.dataset.empty = data.registered ? "0" : "1";
    $("#ttClockText").textContent = now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

    renderCalendar();
    renderSchedule();
  }

  /* ---------- timetable: week calendar ---------- */
  let week = 0;                               // 0 = this week, -1 last week, +1 next week
  const HOUR_PX = 128;
  const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const mins = (hm) => +hm.slice(0, 2) * 60 + +hm.slice(3, 5);
  const ampm = (hm) => {
    const h = +hm.slice(0, 2), m = hm.slice(3, 5);
    return `${h % 12 || 12}${m === "00" ? "" : ":" + m} ${h < 12 ? "AM" : "PM"}`;
  };
  const initials = (name) => (name || "").replace(/^(dr|prof|mr|mrs|ms)\.?\s+/i, "").split(/\s+/).filter(Boolean)
    .slice(0, 2).map((w) => w[0].toUpperCase()).join("");
  const ICON_ROOM = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 22s7-6.2 7-12a7 7 0 1 0-14 0c0 5.8 7 12 7 12z"/><circle cx="12" cy="10" r="2.5"/></svg>';

  function renderCalendar() {
    const now = new Date(data.now);
    const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate() - ((now.getDay() + 6) % 7) + week * 7);
    const days = data.days.map((name, i) => ({ name, i, date: new Date(monday.getFullYear(), monday.getMonth(), monday.getDate() + i) }))
      .filter((d) => d.i < 6 || data.slots.some((s) => s.weekday === d.i));
    const todayIso = iso(now);

    // hours shown: from the earliest class to the latest (at least 8 AM - 6 PM)
    let lo = 8 * 60, hi = 18 * 60;
    data.slots.forEach((s) => { lo = Math.min(lo, mins(s.start)); hi = Math.max(hi, mins(s.end)); });
    const h0 = Math.floor(lo / 60), h1 = Math.ceil(hi / 60);
    const hours = Array.from({ length: h1 - h0 }, (_, k) => h0 + k);

    const last = days[days.length - 1].date;
    const fmt = (d, o) => d.toLocaleDateString(undefined, o);
    $("#calRange").textContent = monday.getMonth() === last.getMonth()
      ? `${fmt(monday, { day: "numeric" })} – ${fmt(last, { day: "numeric", month: "short", year: "numeric" })}`
      : `${fmt(monday, { day: "numeric", month: "short" })} – ${fmt(last, { day: "numeric", month: "short", year: "numeric" })}`;
    $("#calToday").setAttribute("aria-pressed", String(week === 0));

    const nowMin = now.getHours() * 60 + now.getMinutes();
    let html = '<div class="cal-corner"></div>' + days.map((d) => {
      const t = iso(d.date) === todayIso;
      return `<div class="cal-day-head${t ? " today" : ""}"><span><b>${String(d.date.getDate()).padStart(2, "0")}</b>${d.name}</span></div>`;
    }).join("");
    html += `<div class="cal-axis">${hours.map((h) => `<div class="cal-hour">${ampm(String(h).padStart(2, "0") + ":00")}</div>`).join("")}</div>`;
    for (const d of days) {
      const day = iso(d.date), t = day === todayIso;
      html += `<div class="cal-col${t ? " today" : ""}" data-h="${hours.length}">`;
      if (t && nowMin >= h0 * 60 && nowMin <= h1 * 60) html += `<div class="cal-now" data-top="${nowMin - h0 * 60}"></div>`;
      for (const s of data.slots.filter((x) => x.weekday === d.i)) {
        const live = t && mins(s.start) <= nowMin && nowMin < mins(s.end);
        const len = mins(s.end) - mins(s.start);
        const badge = live ? "Live" : t ? "Today" : "";
        html += `<button type="button" class="cal-ev${s.ready ? "" : " setup"}${live ? " live" : ""}${len < 50 ? " short" : ""}"
            data-slot="${s.id}" data-date="${day}" data-top="${mins(s.start) - h0 * 60}" data-len="${len}"
            aria-label="${esc(s.title)}, ${ampm(s.start)} to ${ampm(s.end)}">
          <span class="cal-ev-time"><span>${ampm(s.start)} – ${ampm(s.end)}</span>${badge ? `<span class="cal-ev-badge">${badge}</span>` : ""}</span>
          <span class="cal-ev-body">
            <span class="cal-ev-title">${esc(s.title)}</span>
            ${s.trainer ? `<span class="cal-ev-who"><span class="cal-avatar">${esc(initials(s.trainer))}</span><span>${esc(s.trainer)}</span></span>` : ""}
            ${s.room ? `<span class="cal-ev-room">${ICON_ROOM}<span>${esc(s.room)}</span></span>` : ""}
          </span>
        </button>`;
      }
      html += "</div>";
    }
    const cal = $("#ttGrid");
    cal.style.setProperty("--cols", days.length);
    cal.style.setProperty("--hour", HOUR_PX + "px");
    cal.innerHTML = html;
    // place classes by time (set from script: the page's security policy blocks inline style attributes)
    cal.querySelectorAll(".cal-col").forEach((c) => { c.style.height = (+c.dataset.h * HOUR_PX) + "px"; });
    cal.querySelectorAll("[data-top]").forEach((el) => {
      el.style.top = (+el.dataset.top / 60 * HOUR_PX + (el.classList.contains("cal-ev") ? 3 : 0)) + "px";
      if (el.dataset.len) el.style.height = (+el.dataset.len / 60 * HOUR_PX - 6) + "px";
    });
  }

  $("#calPrev").addEventListener("click", () => { week -= 1; if (data) renderCalendar(); });
  $("#calNext").addEventListener("click", () => { week += 1; if (data) renderCalendar(); });
  $("#calToday").addEventListener("click", () => { week = 0; if (data) renderCalendar(); });

  // a check switched off in .env (CHECK_LOCATION / CHECK_WIFI=false) shows as "off"
  const checkOn = (k) => !data || !data.checks || data.checks[k] !== false;
  const tag = (set, k, icon, label) => checkOn(k)
    ? `<i class="${set ? "on" : ""}">${icon}${label}</i>`
    : `<i class="off" title="Turned off for testing">${icon}${label} off</i>`;

  function renderSchedule() {
    const today = data.now.slice(0, 10);
    const items = data.upcoming.filter((u) => range === "week" || u.date === today);
    const grid = $("#upGrid");
    if (!items.length) {
      grid.innerHTML = '<div class="history-empty-state tt-empty-state"><strong>No classes</strong></div>';
      return;
    }
    grid.innerHTML = items.map((u) => {
      const done = u.state === "closed", live = u.state === "open";
      const absent = done ? u.registered - u.present : 0;
      const pending = done ? 0 : u.registered - u.present;
      return `<article class="event-card is-${u.state}" data-open="${u.slot}|${u.date}" tabindex="0" role="button" aria-label="${esc(u.title)} details">
        <div class="event-card-top">
          <div>
            <div class="event-card-title">${esc(u.title)}</div>
            <div class="event-card-meta">${dayLabel(u.date)} · ${u.start}–${u.end}${u.room ? " · " + esc(u.room) : ""}</div>
          </div>
          <div class="event-badges">${statePill(u.state)}</div>
        </div>
        ${u.opens ? `<div class="tt-window">${u.opens}<small>– ${u.closes}</small></div>` : `<div class="tt-window tt-window-none">Window not set</div>`}
        <div class="event-metrics">
          <div class="event-metric"><span>Registered</span><strong>${u.registered}</strong></div>
          <div class="event-metric event-metric--attended"><span>Present</span><strong>${u.present}</strong></div>
          <div class="event-metric event-metric--pending"><span>Pending</span><strong>${done ? "—" : pending}</strong></div>
          <div class="event-metric event-metric--absent"><span>Absent</span><strong>${done ? absent : "—"}</strong></div>
        </div>
        <div class="stacked-bar" aria-hidden="true">
          <span class="seg-attended" data-w="${pct(u.present, u.registered)}"></span>
          <span class="seg-pending" data-w="${live ? pct(pending, u.registered) : 0}"></span>
          <span class="seg-absent" data-w="${pct(absent, u.registered)}"></span>
        </div>
        <div class="event-card-foot">
          <span class="tt-ready">${tag(u.location, "location", ICON_PIN, "Location")}${tag(u.wifi, "wifi", ICON_WIFI, "Wi-Fi")}</span>
          <span class="tt-foot-actions">
            <button type="button" class="btn btn-outline btn-sm tt-export" data-export="${u.slot}|${u.date}"${done ? "" : " disabled"}
              title="${done ? "Download attendance" : "Available after " + (u.closes || u.end)}">
              <svg width="13" height="13" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2v8m0 0 3-3m-3 3L5 7M3 13h10" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>
              Export</button>
            <button type="button" class="btn btn-outline btn-sm" tabindex="-1">Details</button>
          </span>
        </div>
      </article>`;
    }).join("");    grid.querySelectorAll("[data-w]").forEach((el) => { el.style.width = el.dataset.w + "%"; });
  }

  $$(".tabs .tab").forEach((t) => t.addEventListener("click", () => {
    range = t.dataset.range;
    $$(".tabs .tab").forEach((x) => { x.classList.toggle("active", x === t); x.setAttribute("aria-selected", String(x === t)); });
    if (data) renderSchedule();
  }));

  const openFrom = (e) => {
    const x = e.target.closest("[data-export]");
    if (x) {                                   // download the class report, do not open details
      const [slot, date] = x.dataset.export.split("|");
      const a = document.createElement("a");
      a.href = `/api/training/classes/${slot}/${date}/export`;
      a.download = "";
      document.body.appendChild(a); a.click(); a.remove();
      return;
    }
    const b = e.target.closest("[data-open]"); if (!b) return;
    const [slot, date] = b.dataset.open.split("|");
    openClass(+slot, date);
  };
  $("#upGrid").addEventListener("click", openFrom);
  $("#upGrid").addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); openFrom(e); } });
  $("#ttGrid").addEventListener("click", (e) => {
    const b = e.target.closest(".cal-ev"); if (!b) return;
    openClass(+b.dataset.slot, b.dataset.date);
  });

  /* ---------- class details ---------- */
  async function openClass(slot, date) {
    try {
      cur = await api(`/training/classes/${slot}/${date}`);
      filter = "all"; $("#dSearch").value = "";
      $$(".chip").forEach((c) => c.classList.toggle("active", c.dataset.f === "all"));
      $("#dBackdrop").hidden = false;
      renderClass();
    } catch (err) { fail(err); }
  }
  function closeClass() { $("#dBackdrop").hidden = true; cur = null; }
  async function reloadClass() {
    if (!cur) return;
    try { cur = await api(`/training/classes/${cur.slot}/${cur.date}`); renderClass(); } catch (err) { fail(err); }
  }

  function renderClass() {
    const c = cur;
    $("#dTitle").textContent = c.title;
    $("#dState").dataset.state = c.state;
    $("#dState").lastElementChild.textContent = STATE[c.state];
    $("#dMeta").textContent = [dayLabel(c.date), `${c.start}–${c.end}`, c.room, c.trainer].filter(Boolean).join(" · ");
    const present = c.students.filter((s) => s.status === "present").length;
    const pending = c.students.filter((s) => s.status === "pending").length;
    $("#sReg").textContent = c.registered;
    $("#sPresent").textContent = present;
    $("#sAbsent").textContent = c.state === "closed" ? c.absent : "—";
    $("#sWindow").textContent = c.opens ? `${c.opens}–${c.closes}` : "Not set";
    $("#winTile").dataset.on = c.opens ? "1" : "0";
    $("#winState").textContent = c.opens ? `${c.opens} – ${c.closes}` : "Not set";
    if (document.activeElement !== $("#winOpen") && document.activeElement !== $("#winClose")) {
      $("#winOpen").value = c.opens || "";
      $("#winClose").value = c.closes || "";
    }
    $("#winClear").disabled = !c.opens;
    $("#pReg").textContent = "100% roster";
    $("#pPresent").textContent = pct(present, c.registered) + "%";
    $("#pAbsent").textContent = c.state === "closed" ? pct(c.absent, c.registered) + "%" : "";
    $("#pWindow").textContent = STATE[c.state];
    $("#bReg").style.width = "100%";
    $("#bPresent").style.width = pct(present, c.registered) + "%";
    $("#bAbsent").style.width = pct(c.absent, c.registered) + "%";
    $("#bWindow").style.width = c.state === "closed" ? "100%" : c.state === "open" ? "50%" : "0%";
    $("#cAll").textContent = c.students.length;
    $("#cPresent").textContent = present;
    $("#cAbsent").textContent = c.absent;
    $("#cPending").textContent = pending;

    // location
    const v = c.venue;
    const locOn = !c.checks || c.checks.location !== false, wifiOn = !c.checks || c.checks.wifi !== false;
    $("#locTile").dataset.on = !locOn ? "off" : v ? "1" : "0";
    $("#locState").textContent = !locOn ? "Off" : sampling ? "Reading…" : v ? `${v.radius_m} m` : "Not set";
    $("#locVal").textContent = v ? `${v.lat.toFixed(5)}, ${v.lng.toFixed(5)} · ±${Math.round(v.accuracy_m)} m` : "";
    const r = $("#locRadius");
    if (!r.options.length) r.innerHTML = RADII.map((x) => `<option value="${x}">${x} m</option>`).join("");
    r.value = String(v ? v.radius_m : c.default_radius);
    $("#locMap").hidden = !v;
    if (v) $("#locMap").href = `https://www.google.com/maps?q=${v.lat},${v.lng}`;
    $("#locSet").disabled = sampling;
    $("#locClear").disabled = !v || sampling;

    // wi-fi
    $("#wifiTile").dataset.on = !wifiOn ? "off" : c.networks.length ? "1" : "0";
    $("#wifiState").textContent = !wifiOn ? "Off" : c.networks.length ? (c.on_wifi ? "Connected" : `${c.networks.length} saved`) : "Not set";
    $("#wifiVal").textContent = c.networks.join(" · ");
    $("#wifiClear").disabled = !c.networks.length;

    renderRows();
  }

  function renderRows() {
    const q = $("#dSearch").value.trim().toLowerCase();
    const rows = cur.students.filter((s) => (filter === "all" || s.status === filter) &&
      (!q || s.reg.toLowerCase().includes(q) || s.name.toLowerCase().includes(q)));
    $("#dRows").innerHTML = rows.length ? rows.map((s) => `
      <tr>
        <td class="reg">${esc(s.reg)}</td>
        <td class="name"><span class="tt-person">${s.photo
          ? `<img class="tt-face" src="/api/training/photos/${encodeURIComponent(s.reg)}" alt="" loading="lazy">`
          : `<span class="tt-face tt-face-none">${esc(initials(s.name))}</span>`}${esc(s.name)}</span></td>
        <td><span class="pill ${esc(s.status)}">${s.status[0].toUpperCase() + s.status.slice(1)}</span></td>
        <td class="reg">${esc(s.time ? s.time.slice(0, 5) : "")}</td>
        <td class="right">${s.status === "present"
          ? `<button class="btn btn-ghost btn-sm flip" data-reg="${esc(s.reg)}" data-to="absent">Mark absent</button>`
          : `<button class="btn btn-outline btn-sm flip" data-reg="${esc(s.reg)}" data-to="present">Mark present</button>`}</td>
      </tr>`).join("") : '<tr><td colspan="5" class="empty-row">No students</td></tr>';
  }

  $("#dRows").addEventListener("click", async (e) => {
    const b = e.target.closest("[data-reg]"); if (!b) return;
    b.disabled = true;
    try {
      cur = await send("POST", `/training/classes/${cur.slot}/${cur.date}/mark`, { reg: b.dataset.reg, status: b.dataset.to });
      renderClass(); load();
    } catch (err) { fail(err); b.disabled = false; }
  });
  $$(".chip").forEach((c) => c.addEventListener("click", () => {
    filter = c.dataset.f;
    $$(".chip").forEach((x) => x.classList.toggle("active", x === c));
    renderRows();
  }));
  $("#dSearch").addEventListener("input", renderRows);
  $("#dClose").addEventListener("click", closeClass);
  $("#dBackdrop").addEventListener("click", (e) => { if (e.target.id === "dBackdrop") closeClass(); });

  /* location: average this device's readings for a few seconds (more accurate readings count more) */
  function sample(maxAccuracy) {
    return new Promise((resolve, reject) => {
      if (!navigator.geolocation) return reject(new Error("This browser cannot read location."));
      if (!window.isSecureContext) return reject(new Error("Location needs the https address of Argus."));
      const got = [];
      const id = navigator.geolocation.watchPosition(
        (p) => got.push({ lat: p.coords.latitude, lng: p.coords.longitude, acc: Math.max(1, p.coords.accuracy) }),
        (err) => { if (err.code === err.PERMISSION_DENIED) { done(); reject(new Error("Location permission was blocked.")); } },
        { enableHighAccuracy: true, maximumAge: 0, timeout: SAMPLE_MS },
      );
      const timer = setTimeout(() => {
        done();
        const good = got.filter((g) => g.acc <= maxAccuracy);
        if (!good.length) return reject(new Error(got.length ? "Location is too imprecise here. Turn on precise location." : "No location readings."));
        let w = 0, lat = 0, lng = 0;
        for (const g of good) { const k = 1 / (g.acc * g.acc); w += k; lat += g.lat * k; lng += g.lng * k; }
        const accs = good.map((g) => g.acc).sort((a, b) => a - b);
        resolve({ lat: lat / w, lng: lng / w, accuracy: accs[Math.floor(accs.length / 2)], samples: good.length });
      }, SAMPLE_MS);
      function done() { clearTimeout(timer); navigator.geolocation.clearWatch(id); }
    });
  }

  $("#locSet").addEventListener("click", async () => {
    const c = cur; sampling = true; renderClass();
    try {
      const p = await sample(c.max_accuracy || 100);
      cur = await send("PUT", `/training/slots/${c.slot}/venue`, {
        lat: p.lat, lng: p.lng, accuracy: p.accuracy, samples: p.samples, radius: +$("#locRadius").value, date: c.date,
      });
      toast("Location saved"); load();
    } catch (err) { fail(err); }
    finally { sampling = false; if (cur) renderClass(); }
  });
  $("#locRadius").addEventListener("change", async () => {
    if (!cur || !cur.venue) return;
    try { cur = await send("PATCH", `/training/slots/${cur.slot}/venue`, { radius: +$("#locRadius").value, date: cur.date }); renderClass(); }
    catch (err) { fail(err); }
  });
  $("#locClear").addEventListener("click", async () => {
    if (!confirm("Clear the location? Attendance will not open until it is set again.")) return;
    try { cur = await send("DELETE", `/training/slots/${cur.slot}/venue?day=${cur.date}`); renderClass(); load(); } catch (err) { fail(err); }
  });
  $("#wifiAdd").addEventListener("click", async () => {
    try { cur = await send("POST", `/training/slots/${cur.slot}/networks?day=${cur.date}`); renderClass(); load(); toast("Wi-Fi saved"); }
    catch (err) { fail(err); }
  });
  $("#wifiClear").addEventListener("click", async () => {
    if (!confirm("Clear the Wi-Fi? Attendance will not open until it is set again.")) return;
    try { cur = await send("DELETE", `/training/slots/${cur.slot}/networks?day=${cur.date}`); renderClass(); load(); } catch (err) { fail(err); }
  });
  $("#dRemove").addEventListener("click", async () => {
    if (!confirm(`Remove ${cur.title} (${cur.day} ${cur.start}) from the timetable? Its attendance records are deleted too.`)) return;
    try { await send("DELETE", `/training/slots/${cur.slot}`); closeClass(); load(); toast("Class removed"); } catch (err) { fail(err); }
  });

  /* ---------- trainee list: one CSV / Excel file for every class ---------- */
  $("#importFile").addEventListener("change", async (e) => {
    const f = e.target.files[0];
    e.target.value = "";
    if (!f) return;
    if (!/\.(csv|xlsx|xls)$/i.test(f.name)) return toast("Choose a CSV or Excel file.");
    if (data && data.registered && !confirm(`Replace the ${data.registered} students with this file?`)) return;
    const label = $("#importBtn");
    label.disabled = true;
    try {
      const fd = new FormData();
      fd.append("file", f);
      const r = await api("/training/students/import", { method: "POST", body: fd });
      toast(`${r.imported} students · ${r.with_photo} with photo` + (r.rejected.length ? ` · ${r.rejected.length} photos rejected` : ""));
      if (r.rejected.length) console.warn("Photos not used:", r.rejected);
      const unshared = r.rejected.filter((x) => /not shared with Argus|private photo/.test(x.reason)).length;
      if (unshared) setTimeout(() => toast(r.drive_account
        ? `Share the photo folder in Drive with ${r.drive_account}, then import again`
        : "Photos are private: in Drive, share the photo folder as \"Anyone with the link\", then import again"), 3500);
      await load();
      if (cur) reloadClass();
    } catch (err) { fail(err); }
    finally { label.disabled = false; }
  });
  $("#importBtn").addEventListener("click", () => $("#importFile").click());

  /* ---------- attendance window (per class, repeats every week) ---------- */
  $("#winForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const opens = $("#winOpen").value, closes = $("#winClose").value;
    if (!opens || !closes) return toast("Set both times.");
    if (closes <= opens) return toast("The window must close after it opens.");
    try {
      cur = await send("PUT", `/training/slots/${cur.slot}/window`, { opens, closes, date: cur.date });
      renderClass(); load(); toast("Window saved");
    } catch (err) { fail(err); }
  });
  $("#winClear").addEventListener("click", async () => {
    if (!confirm("Clear the window? Attendance will not open for this class until a window is set.")) return;
    try {
      cur = await send("PUT", `/training/slots/${cur.slot}/window`, { opens: "", closes: "", date: cur.date });
      $("#winOpen").value = ""; $("#winClose").value = "";
      renderClass(); load();
    } catch (err) { fail(err); }
  });

  /* ---------- add class ---------- */
  const addModal = $("#addModal");
  const openAdd = () => {
    $("#aDay").innerHTML = data.days.map((d, i) => `<option value="${i}"${d === data.today ? " selected" : ""}>${d}</option>`).join("");
    $("#addError").hidden = true;
    addModal.hidden = false; requestAnimationFrame(() => addModal.classList.add("open"));
    $("#aTitle").focus();
  };
  const closeAdd = () => { addModal.classList.remove("open"); setTimeout(() => { addModal.hidden = true; }, 180); };
  $("#addBtn").addEventListener("click", () => data && openAdd());
  $("#addClose").addEventListener("click", closeAdd);
  $("#addCancel").addEventListener("click", closeAdd);
  addModal.addEventListener("click", (e) => { if (e.target === addModal) closeAdd(); });
  $("#addForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const body = {
      weekday: +$("#aDay").value, start: $("#aStart").value, end: $("#aEnd").value,
      title: $("#aTitle").value.trim(), trainer: $("#aTrainer").value.trim(), room: $("#aRoom").value.trim(),
      win_open: $("#aWinOpen").value, win_close: $("#aWinClose").value,
    };
    const err = $("#addError");
    if (!body.title) { err.textContent = "Enter the class name."; err.hidden = false; return; }
    try { await send("POST", "/training/slots", body); closeAdd(); e.target.reset(); load(); toast("Class added"); }
    catch (x) { err.textContent = x.message; err.hidden = false; }
  });

  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    if (!addModal.hidden) closeAdd(); else if (cur) closeClass();
  });

  /* ---------- nav ---------- */
  const navToggle = $("#navToggle"), navLinks = $("#navLinks");
  navToggle.addEventListener("click", () => navToggle.setAttribute("aria-expanded", String(navLinks.classList.toggle("open"))));
  const pMenu = $("#profileMenu"), pBtn = $("#profileBtn");
  pBtn.addEventListener("click", (e) => { e.stopPropagation(); pBtn.setAttribute("aria-expanded", String(pMenu.classList.toggle("open"))); });
  document.addEventListener("click", (e) => { if (!pMenu.contains(e.target)) { pMenu.classList.remove("open"); pBtn.setAttribute("aria-expanded", "false"); } });

  /* windows follow the clock: refresh the page data and the open class */
  load();
  setInterval(load, 20000);
  setInterval(() => { if (cur && !sampling) reloadClass(); }, 15000);
})();
