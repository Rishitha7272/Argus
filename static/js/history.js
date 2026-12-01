(function () {
  "use strict";

  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[c]
  ));

  let allEvents = [];
  let statusFilter = "all";
  let selectedEvent = null;
  let selectedSession = 0;
  let sessionRows = [];

  async function api(url) {
    const res = await fetch(url, { credentials: "same-origin" });
    if (res.status === 401) {
      location.href = "/";
      throw new Error("Session expired");
    }
    if (!res.ok) throw new Error(await res.text() || "Request failed");
    return res.json();
  }

  function eventBreakdown(ev) {
    const reg = Number(ev.registered) || 0;
    const attended = Math.min(reg, Number(ev.present) || 0);
    const absent = Math.min(Math.max(0, reg - attended), Number(ev.absent) || 0);
    const pending = Math.max(0, reg - attended - absent);
    return { reg, attended, pending, absent };
  }

  function attendancePill(status) {
    if (status === "present") return '<span class="pill present">Present</span>';
    if (status === "absent") return '<span class="pill absent">Absent</span>';
    return '<span class="pill unsure">Yet to be reviewed</span>';
  }

  function initials(name) {
    const parts = String(name || "").trim().split(/\s+/).filter(Boolean);
    if (!parts.length) return "?";
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  }

  function teamSortKey(r) {
    const t = String(r.team_no || "").trim();
    if (!t) return [1, "", r.reg || ""];
    const num = Number(t);
    if (!Number.isNaN(num) && t !== "") return [0, num, r.reg || ""];
    return [0, t.toLowerCase(), r.reg || ""];
  }

  function compareRows(a, b) {
    const ka = teamSortKey(a);
    const kb = teamSortKey(b);
    if (ka[0] !== kb[0]) return ka[0] - kb[0];
    if (ka[1] < kb[1]) return -1;
    if (ka[1] > kb[1]) return 1;
    return String(ka[2]).localeCompare(String(kb[2]));
  }

  function renderSummary() {
    const totalEvents = allEvents.length;
    const totalSessions = allEvents.reduce((s, e) => s + (Number(e.sessions) || 0), 0);
    const totalReg = allEvents.reduce((s, e) => s + (Number(e.registered) || 0), 0);
    const totalPresent = allEvents.reduce((s, e) => s + Math.min(Number(e.registered) || 0, Number(e.present) || 0), 0);
    const rate = totalReg > 0 ? Math.round((totalPresent / totalReg) * 100) : 0;

    $("#statEvents").textContent = totalEvents;
    $("#statSessions").textContent = totalSessions;
    $("#statRegistered").textContent = totalReg;
    $("#statRate").textContent = `${rate}%`;
    $("#barRate").style.width = `${rate}%`;
  }

  function filteredEvents() {
    const q = ($("#historySearch").value || "").trim().toLowerCase();
    const from = $("#dateFrom").value;
    const to = $("#dateTo").value;

    return allEvents.filter((ev) => {
      if (statusFilter === "live" && ev.status !== "live") return false;
      if (statusFilter === "closed" && ev.status === "live") return false;
      if (from && ev.date < from) return false;
      if (to && ev.date > to) return false;
      if (!q) return true;
      return (ev.name || "").toLowerCase().includes(q) || (ev.date || "").toLowerCase().includes(q);
    });
  }

  function renderGrid() {
    const list = filteredEvents();
    const grid = $("#historyGrid");
    const empty = $("#historyEmpty");

    if (!list.length) {
      grid.innerHTML = "";
      if (allEvents.length === 0) {
        $("#historyEmptyTitle").textContent = "No events in history yet";
        $("#historyEmptySub").textContent = "Conducted events will appear here permanently.";
      } else {
        $("#historyEmptyTitle").textContent = "No events match your search";
        $("#historyEmptySub").textContent = "Try clearing your search text, date range, or status filter.";
      }
      empty.hidden = false;
      return;
    }
    empty.hidden = true;

    grid.innerHTML = list.map((ev) => {
      const { reg, attended, pending, absent } = eventBreakdown(ev);
      const attPct = reg ? (attended / reg) * 100 : 0;
      const penPct = reg ? (pending / reg) * 100 : 0;
      const absPct = reg ? (absent / reg) * 100 : 0;

      const isActive = ev.status === "live";
      const statusLabel = isActive ? "Active" : "Closed";
      const statusState = isActive ? "active" : "closed";
      const archBadge = ev.archived ? '<span class="pill-archived">Removed</span>' : "";

      const sesChips = (ev.sessions_summary || []).map((s, idx) =>
        `<button type="button" class="ses-chip" data-eid="${ev.id}" data-ses="${idx}" title="Open Session ${s.session}">S${s.session} · ${s.present}/${reg}</button>`
      ).join("");

      return `
        <article class="event-card" data-eid="${ev.id}" tabindex="0" role="button" aria-label="View ${esc(ev.name)}">
          <div class="event-card-top">
            <div>
              <div class="event-card-title">${esc(ev.name)}</div>
              <div class="event-card-meta">
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>
                <span>${esc(ev.date)} · ${ev.sessions} session${ev.sessions > 1 ? "s" : ""}</span>
              </div>
            </div>
            <div class="event-badges">
              <span class="ev-status-pill" data-state="${statusState}"><span class="dot"></span>${statusLabel}</span>
              ${archBadge}
            </div>
          </div>

          <div class="event-metrics">
            <div class="event-metric"><span>Registered</span><strong>${reg}</strong></div>
            <div class="event-metric event-metric--attended"><span>Attended</span><strong>${attended}</strong></div>
            <div class="event-metric event-metric--pending"><span>Pending</span><strong>${pending}</strong></div>
            <div class="event-metric event-metric--absent"><span>Absent</span><strong>${absent}</strong></div>
          </div>

          <div class="stacked-bar" aria-label="Attendance breakdown">
            <span class="seg-attended" style="width:${attPct.toFixed(1)}%"></span>
            <span class="seg-pending" style="width:${penPct.toFixed(1)}%"></span>
            <span class="seg-absent" style="width:${absPct.toFixed(1)}%"></span>
          </div>

          <div class="event-sessions-bar">${sesChips}</div>

          <div class="event-card-foot">
            <button type="button" class="btn btn-ghost btn-sm js-view" data-eid="${ev.id}">View sessions</button>
            <button type="button" class="btn btn-gradient-pill btn-sm js-export" data-eid="${ev.id}">
              <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 2v8m0 0 3-3m-3 3L5 7M3 13h10" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>
              Export Excel
            </button>
          </div>
        </article>`;
    }).join("");

    $$(".event-card", grid).forEach((card) => {
      const eid = Number(card.dataset.eid);
      const ev = allEvents.find((item) => item.id === eid);
      if (!ev) return;

      card.addEventListener("click", () => openDetail(ev, 0));
      card.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          openDetail(ev, 0);
        }
      });
    });

    $$(".ses-chip", grid).forEach((chip) => {
      chip.addEventListener("click", (e) => {
        e.stopPropagation();
        const eid = Number(chip.dataset.eid);
        const ses = Number(chip.dataset.ses);
        const ev = allEvents.find((item) => item.id === eid);
        if (ev) openDetail(ev, ses);
      });
    });

    $$(".js-view", grid).forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const eid = Number(btn.dataset.eid);
        const ev = allEvents.find((item) => item.id === eid);
        if (ev) openDetail(ev, 0);
      });
    });

    $$(".js-export", grid).forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const eid = Number(btn.dataset.eid);
        window.location.href = `/api/events/${eid}/export`;
      });
    });
  }

  function renderDrawerStats(rows) {
    const total = rows.length;
    const present = rows.filter((r) => r.status === "present").length;
    const absent = rows.filter((r) => r.status === "absent").length;
    const unsure = total - present - absent;

    const pct = (n) => (total > 0 ? Math.round((n / total) * 100) : 0);

    $("#dTotal").textContent = total;
    $("#dPresent").textContent = present;
    $("#dUnsure").textContent = unsure;
    $("#dAbsent").textContent = absent;

    $("#dPctPresent").textContent = `${pct(present)}% checked in`;
    $("#dPctUnsure").textContent = `${pct(unsure)}% pending`;
    $("#dPctAbsent").textContent = `${pct(absent)}% absent`;

    $("#dBarPresent").style.width = `${pct(present)}%`;
    $("#dBarUnsure").style.width = `${pct(unsure)}%`;
    $("#dBarAbsent").style.width = `${pct(absent)}%`;
  }

  function renderTimeline(rows) {
    const list = $("#drawerTimeline");
    const checkedIn = rows
      .filter((r) => r.status === "present" && r.time)
      .sort((a, b) => String(b.time).localeCompare(String(a.time)))
      .slice(0, 6);

    $("#drawerTimelineSub").textContent = checkedIn.length
      ? `${checkedIn.length} recent check-in${checkedIn.length > 1 ? "s" : ""}`
      : "Latest check-ins";

    if (!checkedIn.length) {
      list.innerHTML = '<li class="recent-empty">No check-ins recorded in this session.</li>';
      return;
    }

    list.innerHTML = checkedIn.map((r) => `
      <li class="recent-item">
        <div class="recent-who">
          <span class="recent-avatar">${esc(initials(r.name))}</span>
          <div class="recent-meta">
            <div class="recent-name">${esc(r.name)}</div>
            <div class="recent-reg">${esc(r.reg)}${r.team_no ? ` · Team ${esc(r.team_no)}` : ""}</div>
          </div>
        </div>
        <span class="recent-time">${esc(r.time)}</span>
      </li>
    `).join("");
  }

  function renderDrawerTable() {
    const q = ($("#drawerSearch").value || "").trim().toLowerCase();
    const st = $("#drawerStatusFilter").value;
    const tbody = $("#detailTable tbody");
    const empty = $("#detailEmpty");

    const filtered = sessionRows.filter((r) => {
      if (st !== "all" && r.status !== st) return false;
      if (!q) return true;
      return (r.name || "").toLowerCase().includes(q)
        || (r.reg || "").toLowerCase().includes(q)
        || (r.team_no || "").toLowerCase().includes(q);
    });

    if (!filtered.length) {
      tbody.innerHTML = "";
      empty.hidden = false;
      return;
    }
    empty.hidden = true;

    tbody.innerHTML = filtered.map((r) => `
      <tr>
        <td>
          <strong>${esc(r.name)}</strong>
          ${r.team_no ? `<div class="recent-reg">Team ${esc(r.team_no)}</div>` : ""}
        </td>
        <td>${esc(r.reg)}</td>
        <td>${esc(r.time || "—")}</td>
        <td>${attendancePill(r.status)}</td>
      </tr>
    `).join("");
  }

  async function loadSessionRows(eid, sesIdx) {
    const tbody = $("#detailTable tbody");
    const empty = $("#detailEmpty");
    tbody.innerHTML = '<tr><td colspan="4" class="history-empty">Loading session records…</td></tr>';
    empty.hidden = true;

    try {
      const rows = await api(`/api/events/${eid}/attendance?session=${sesIdx}`);
      rows.sort(compareRows);
      sessionRows = rows;
      renderDrawerStats(rows);
      renderTimeline(rows);
      renderDrawerTable();
    } catch (err) {
      sessionRows = [];
      tbody.innerHTML = "";
      empty.textContent = err.message || "Failed to load attendance records.";
      empty.hidden = false;
    }
  }

  function renderSessionTabs() {
    const wrap = $("#detailSessions");
    const count = Number(selectedEvent?.sessions) || 1;
    wrap.innerHTML = Array.from({ length: count }, (_, idx) => {
      const active = idx === selectedSession ? "active" : "";
      return `<button type="button" class="tab ${active}" role="tab" aria-selected="${idx === selectedSession}" data-ses="${idx}">S${idx + 1}</button>`;
    }).join("");

    $$(".tab", wrap).forEach((btn) => {
      btn.addEventListener("click", () => {
        selectedSession = Number(btn.dataset.ses);
        renderSessionTabs();
        loadSessionRows(selectedEvent.id, selectedSession);
      });
    });
  }

  function openDetail(ev, sesIdx = 0) {
    selectedEvent = ev;
    selectedSession = Math.max(0, Math.min((Number(ev.sessions) || 1) - 1, sesIdx));

    $("#detailTitle").textContent = ev.name;
    $("#detailMetaText").textContent = `${ev.date} · ${ev.sessions} session${ev.sessions > 1 ? "s" : ""}`;

    const isActive = ev.status === "live";
    const st = $("#detailStatus");
    st.setAttribute("data-state", isActive ? "active" : "closed");
    st.innerHTML = `<span class="dot"></span>${isActive ? "Active" : "Closed"}`;

    $("#detailArchived").hidden = !ev.archived;
    $("#drawerSearch").value = "";
    $("#drawerStatusFilter").value = "all";
    $("#detailBackdrop").hidden = false;

    renderSessionTabs();
    loadSessionRows(ev.id, selectedSession);
  }

  function closeDetail() {
    $("#detailBackdrop").hidden = true;
    selectedEvent = null;
  }

  function wireNav() {
    const toggle = $("#navToggle");
    const links = $("#navLinks");
    if (toggle && links) {
      toggle.addEventListener("click", () => {
        const open = links.classList.toggle("open");
        toggle.setAttribute("aria-expanded", String(open));
      });
    }
    const pBtn = $("#profileBtn");
    const pMenu = $("#profileMenu");
    if (pBtn && pMenu) {
      pBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        const open = pMenu.classList.toggle("open");
        pBtn.setAttribute("aria-expanded", String(open));
      });
      document.addEventListener("click", () => {
        pMenu.classList.remove("open");
        pBtn.setAttribute("aria-expanded", "false");
      });
    }
  }

  async function init() {
    wireNav();

    $$("#statusSeg .tab").forEach((btn) => {
      btn.addEventListener("click", () => {
        statusFilter = btn.dataset.filter;
        $$("#statusSeg .tab").forEach((b) => {
          const active = b === btn;
          b.classList.toggle("active", active);
          b.setAttribute("aria-selected", String(active));
        });
        renderGrid();
      });
    });

    const syncClearBtn = () => {
      $("#clearDates").hidden = !($("#dateFrom").value || $("#dateTo").value);
    };

    $("#historySearch").addEventListener("input", renderGrid);
    $("#dateFrom").addEventListener("change", () => { syncClearBtn(); renderGrid(); });
    $("#dateTo").addEventListener("change", () => { syncClearBtn(); renderGrid(); });
    $("#clearDates").addEventListener("click", () => {
      $("#dateFrom").value = "";
      $("#dateTo").value = "";
      syncClearBtn();
      renderGrid();
    });

    $("#drawerSearch").addEventListener("input", renderDrawerTable);
    $("#drawerStatusFilter").addEventListener("change", renderDrawerTable);

    $("#detailClose").addEventListener("click", closeDetail);
    $("#detailBackdrop").addEventListener("click", (e) => {
      if (e.target === $("#detailBackdrop")) closeDetail();
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && !$("#detailBackdrop").hidden) closeDetail();
    });

    $("#downloadAllBtn").addEventListener("click", () => {
      if (!selectedEvent) return;
      window.location.href = `/api/events/${selectedEvent.id}/export`;
    });

    try {
      allEvents = await api("/api/history");
      renderSummary();
      renderGrid();
    } catch (err) {
      $("#historyEmptyTitle").textContent = "Could not load event history";
      $("#historyEmptySub").textContent = err.message || "Please try refreshing the page.";
      $("#historyEmpty").hidden = false;
    }
  }

  init();
})();
