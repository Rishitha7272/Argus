/* =========================================================
   Argus · Button animations (vanilla JS)
   1. Scan Grid Button   -> Manual lookup button (#lookupForm button[type="submit"])
   2. Light Glass Button -> Login button + all other action buttons
   ========================================================= */
(function () {
  "use strict";

  const reduced = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  /* ---------------------------------------------------------
     1. Light Glass Button (Login + all buttons except Lookup)
     --------------------------------------------------------- */
  function initLightGlass(btn) {
    if (!btn || btn.dataset.lgInit || btn.classList.contains("sg-btn")) return;
    btn.dataset.lgInit = "1";
    btn.classList.add("lg-btn");

    const labelSpan = document.createElement("span");
    labelSpan.className = "lg-label";
    while (btn.firstChild) labelSpan.appendChild(btn.firstChild);

    const clip = document.createElement("span");
    clip.className = "lg-clip";
    clip.setAttribute("aria-hidden", "true");

    const light = document.createElement("span");
    light.className = "lg-light";
    clip.appendChild(light);

    const strokeBase = document.createElement("span");
    strokeBase.className = "lg-stroke-base";
    strokeBase.setAttribute("aria-hidden", "true");

    const strokeHot = document.createElement("span");
    strokeHot.className = "lg-stroke-hot";
    strokeHot.setAttribute("aria-hidden", "true");

    btn.appendChild(clip);
    btn.appendChild(labelSpan);
    btn.appendChild(strokeBase);
    btn.appendChild(strokeHot);

    if (reduced) return;

    const tgt = { x: 0.5, y: 0.5, on: 0 };
    const cur = { x: 0.5, y: 0.5, on: 0 };
    let raf = null;
    let last = 0;

    function updateMetrics() {
      const r = btn.getBoundingClientRect();
      if (!r.width || !r.height) return;
      const lr = Math.max(r.width, r.height) * 0.45;
      btn.style.setProperty("--lr", lr.toFixed(1) + "px");
      const cs = getComputedStyle(btn);
      const br = parseFloat(cs.borderTopLeftRadius) || 16;
      const capped = Math.min(br, Math.min(r.width, r.height) / 2);
      btn.style.setProperty("--lg-sr", (capped + 3).toFixed(1) + "px");
    }
    updateMetrics();
    if (typeof ResizeObserver !== "undefined") {
      new ResizeObserver(updateMetrics).observe(btn);
    }

    function paint() {
      btn.style.setProperty("--mx", (cur.x * 100).toFixed(2) + "%");
      btn.style.setProperty("--my", (cur.y * 100).toFixed(2) + "%");
      light.style.opacity = cur.on.toFixed(3);

      const r = btn.getBoundingClientRect();
      const w = r.width;
      const h = r.height;
      const d = Math.max(0, Math.min(1, Math.max(Math.abs(cur.x - 0.5), Math.abs(cur.y - 0.5)) * 2));

      let ang = 0;
      let half = 30;
      if (w > 0 && h > 0) {
        const px = cur.x * w;
        const py = cur.y * h;
        const s = Math.max(1, Math.min(w, h) * 0.18);
        const sides = [
          [px, 0, py],
          [w - px, w, py],
          [py, px, 0],
          [h - py, px, h],
        ];
        const near = Math.min(sides[0][0], sides[1][0], sides[2][0], sides[3][0]);
        let wt = 0, ax = 0, ay = 0;
        for (let i = 0; i < 4; i++) {
          const k = Math.exp(-(sides[i][0] - near) / s);
          wt += k;
          ax += k * sides[i][1];
          ay += k * sides[i][2];
        }
        const ex = ax / wt - w / 2;
        const ey = ay / wt - h / 2;
        ang = (Math.atan2(ey, ex) * 180) / Math.PI + 90;
        const L = Math.max(1, Math.hypot(ex, ey));
        const reach = Math.max(w, h) * 0.45 * 0.6;
        half = (Math.atan(reach / L) * 180) / Math.PI;
      }
      strokeHot.style.setProperty("--la", ang.toFixed(1));
      strokeHot.style.setProperty("--lw", Math.max(3, Math.min(70, half)).toFixed(1));
      strokeHot.style.opacity = Math.max(0, Math.min(1, cur.on * d * d)).toFixed(3);
    }

    function tick(t) {
      const dt = last ? Math.min(0.05, (t - last) / 1000) : 1 / 60;
      last = t;
      const per = 0.5 - 0.65 * 0.46;
      const k = 1 - Math.pow(1 - per, dt * 60);
      cur.x += (tgt.x - cur.x) * k;
      cur.y += (tgt.y - cur.y) * k;
      cur.on += (tgt.on - cur.on) * k;
      paint();

      const settled = Math.abs(tgt.x - cur.x) < 0.001 && Math.abs(tgt.y - cur.y) < 0.001 && Math.abs(tgt.on - cur.on) < 0.002;
      if (settled && tgt.on === 0) {
        cur.x = tgt.x;
        cur.y = tgt.y;
        cur.on = 0;
        paint();
        raf = null;
        last = 0;
        return;
      }
      raf = requestAnimationFrame(tick);
    }

    function kick() {
      if (raf == null) {
        last = 0;
        raf = requestAnimationFrame(tick);
      }
    }

    function track(e) {
      const r = btn.getBoundingClientRect();
      if (!r.width || !r.height) return;
      tgt.x = (e.clientX - r.left) / r.width;
      tgt.y = (e.clientY - r.top) / r.height;
      kick();
    }

    btn.addEventListener("pointerenter", function (e) {
      if (btn.disabled) return;
      const r = btn.getBoundingClientRect();
      if (r.width && r.height) {
        const x = (e.clientX - r.left) / r.width;
        const y = (e.clientY - r.top) / r.height;
        tgt.x = x;
        tgt.y = y;
        if (cur.on === 0) { cur.x = x; cur.y = y; }
      }
      tgt.on = 1;
      kick();
    });
    btn.addEventListener("pointermove", function (e) {
      if (btn.disabled) return;
      track(e);
    });
    btn.addEventListener("pointerleave", function (e) {
      track(e);
      tgt.on = 0;
      kick();
    });
  }

  /* ---------------------------------------------------------
     2. Scan Grid Button (Manual Lookup ONLY)
     --------------------------------------------------------- */
  function cornerPaths(w, h, r, pct) {
    const arm = ((pct / 100) * Math.min(w, h)) / 2;
    const clampedR = Math.min(r, w / 2, h / 2);
    const off = 0.75;
    const R = Math.max(0.01, clampedR - off);
    const availH = Math.max(0, h / 2 - clampedR);
    const availW = Math.max(0, w / 2 - clampedR);
    const armH = Math.min(arm, availH);
    const armW = Math.min(arm, availW);
    return {
      tl: `M ${off} ${clampedR + armH} L ${off} ${clampedR} A ${R} ${R} 0 0 1 ${clampedR} ${off} L ${clampedR + armW} ${off}`,
      tr: `M ${w - clampedR - armW} ${off} L ${w - clampedR} ${off} A ${R} ${R} 0 0 1 ${w - off} ${clampedR} L ${w - off} ${clampedR + armH}`,
      br: `M ${w - off} ${h - clampedR - armH} L ${w - off} ${h - clampedR} A ${R} ${R} 0 0 1 ${w - clampedR} ${h - off} L ${w - clampedR - armW} ${h - off}`,
      bl: `M ${clampedR + armW} ${h - off} L ${clampedR} ${h - off} A ${R} ${R} 0 0 1 ${off} ${h - clampedR} L ${off} ${h - clampedR - armH}`,
    };
  }

  function initScanGrid(btn) {
    if (!btn || btn.dataset.sgInit) return;
    btn.dataset.sgInit = "1";
    btn.classList.add("sg-btn");

    const text = btn.textContent.trim();
    btn.setAttribute("aria-label", text);
    btn.textContent = "";

    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("class", "sg-brackets");
    svg.setAttribute("preserveAspectRatio", "none");

    const paths = {};
    ["tl", "tr", "br", "bl"].forEach(function (k) {
      const p = document.createElementNS(ns, "path");
      p.setAttribute("class", "sg-path sg-" + k);
      p.setAttribute("fill", "none");
      p.setAttribute("stroke-width", "1.75");
      p.setAttribute("stroke-linecap", "round");
      p.setAttribute("stroke-linejoin", "round");
      svg.appendChild(p);
      paths[k] = p;
    });

    const scanline = document.createElement("div");
    scanline.className = "sg-scanline";
    scanline.setAttribute("aria-hidden", "true");

    const textWrap = document.createElement("span");
    textWrap.className = "sg-label";
    textWrap.setAttribute("aria-hidden", "true");
    text.split("").forEach(function (ch, idx) {
      const span = document.createElement("span");
      span.className = "sg-char";
      span.style.setProperty("--ci", idx);
      span.textContent = ch === " " ? "\u00A0" : ch;
      textWrap.appendChild(span);
    });

    btn.appendChild(svg);
    btn.appendChild(scanline);
    btn.appendChild(textWrap);

    let isHover = false;
    function syncBrackets() {
      const w = btn.clientWidth || 120;
      const h = btn.clientHeight || 44;
      const r = Math.min(w, h) / 2;
      svg.setAttribute("viewBox", "0 0 " + w + " " + h);
      const d = cornerPaths(w, h, r, isHover ? 65 : 10);
      paths.tl.setAttribute("d", d.tl);
      paths.tr.setAttribute("d", d.tr);
      paths.br.setAttribute("d", d.br);
      paths.bl.setAttribute("d", d.bl);
    }
    syncBrackets();
    if (typeof ResizeObserver !== "undefined") {
      new ResizeObserver(syncBrackets).observe(btn);
    }

    btn.addEventListener("mouseenter", function () { isHover = true; syncBrackets(); });
    btn.addEventListener("mouseleave", function () { isHover = false; syncBrackets(); });
    btn.addEventListener("focus", function () { isHover = true; syncBrackets(); });
    btn.addEventListener("blur", function () { isHover = false; syncBrackets(); });
  }

  /* ---------------------------------------------------------
     3. Save Morph Progress Button (#regSave after upload)
     --------------------------------------------------------- */
  function initSaveProgress(btn) {
    if (!btn || btn.dataset.rdInit) return;
    btn.dataset.rdInit = "1";
    btn.classList.add("rd-btn");

    const origText = btn.textContent.trim() || "Save";
    btn.textContent = "";

    const label = document.createElement("span");
    label.className = "rd-label";
    label.textContent = origText;

    const bar = document.createElement("span");
    bar.className = "rd-bar";
    bar.setAttribute("aria-hidden", "true");

    const fill = document.createElement("span");
    fill.className = "rd-fill";
    bar.appendChild(fill);

    btn.appendChild(label);
    btn.appendChild(bar);

    btn.addEventListener("click", function (e) {
      if (btn.disabled) return;
      if (btn.dataset.rdAllow === "1") {
        delete btn.dataset.rdAllow;
        return;
      }
      if (reduced) return;

      e.preventDefault();
      e.stopImmediatePropagation();
      if (btn.dataset.rdRunning === "1") return;
      btn.dataset.rdRunning = "1";

      const w = Math.max(btn.offsetWidth, 110);
      const h = btn.offsetHeight;
      btn.style.width = w + "px";
      btn.style.height = h + "px";

      // Step 1: collapse into thin progress bar
      btn.classList.add("is-loading");
      fill.style.width = "0%";

      requestAnimationFrame(function () {
        requestAnimationFrame(function () {
          fill.style.width = "100%";
        });
      });

      // Step 2: expand into Success!
      setTimeout(function () {
        btn.classList.remove("is-loading");
        btn.classList.add("is-success");
        label.textContent = "Success!";

        // Step 3: submit #regForm and reset after modal closes
        setTimeout(function () {
          btn.dataset.rdAllow = "1";
          btn.click();
          setTimeout(function () {
            btn.classList.remove("is-success");
            label.textContent = origText;
            fill.style.width = "0%";
            btn.style.width = "";
            btn.style.height = "";
            delete btn.dataset.rdRunning;
          }, 350);
        }, 550);
      }, 720);
    }, true);
  }

  /* ---------------------------------------------------------
     4. Create Event Button (Pill -> Spin -> Tick)
     --------------------------------------------------------- */
  function initCreateEvent(btn) {
    if (!btn || btn.dataset.ceInit) return;
    btn.dataset.ceInit = "1";
    btn.classList.add("ce-btn");

    const ns = "http://www.w3.org/2000/svg";
    const status = document.createElement("span");
    status.className = "ce-status";
    status.setAttribute("aria-hidden", "true");

    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("class", "ce-svg");
    svg.setAttribute("viewBox", "0 0 36 36");

    const track = document.createElementNS(ns, "circle");
    track.setAttribute("class", "ce-track");
    track.setAttribute("cx", "18");
    track.setAttribute("cy", "18");
    track.setAttribute("r", "11");

    const arc = document.createElementNS(ns, "circle");
    arc.setAttribute("class", "ce-arc");
    arc.setAttribute("cx", "18");
    arc.setAttribute("cy", "18");
    arc.setAttribute("r", "11");

    const tick = document.createElementNS(ns, "path");
    tick.setAttribute("class", "ce-tick");
    tick.setAttribute("d", "M 11.5 18.5 L 16 23 L 25 13.5");

    svg.appendChild(track);
    svg.appendChild(arc);
    svg.appendChild(tick);
    status.appendChild(svg);
    btn.appendChild(status);

    btn._cePlay = function (onSuccess) {
      if (btn.dataset.ceBusy === "1") return;
      btn.dataset.ceBusy = "1";
      btn.disabled = true;
      btn.setAttribute("aria-busy", "true");

      if (reduced) {
        if (typeof onSuccess === "function") onSuccess();
        btn.classList.add("is-success");
        btn.removeAttribute("aria-busy");
        setTimeout(function () {
          btn.classList.remove("is-success");
          btn.disabled = false;
          delete btn.dataset.ceBusy;
        }, 700);
        return;
      }

      const r = btn.getBoundingClientRect();
      const fullW = Math.max(120, Math.round(r.width));
      const circleSize = Math.max(38, Math.round(r.height));

      btn.style.width = fullW + "px";
      btn.style.height = circleSize + "px";
      void btn.offsetWidth;

      btn.classList.add("is-loading");
      btn.style.width = circleSize + "px";

      setTimeout(function () {
        btn.classList.remove("is-loading");
        btn.classList.add("is-success");
        btn.removeAttribute("aria-busy");
        if (typeof onSuccess === "function") onSuccess();

        setTimeout(function () {
          btn.classList.remove("is-success");
          btn.style.width = fullW + "px";

          setTimeout(function () {
            btn.style.width = "";
            btn.style.height = "";
            btn.disabled = false;
            delete btn.dataset.ceBusy;
          }, 440);
        }, 1050);
      }, 880);
    };
  }

  /* ---------------------------------------------------------
     5. 3D Press Down Button (#btnStart, #btnPause, #btnStop)
     --------------------------------------------------------- */
  function initPressDown(btn) {
    if (!btn || btn.dataset.pdInit) return;
    btn.dataset.pdInit = "1";
    btn.classList.add("pd-btn");

    if (reduced) return;

    let timer = null;
    function press() {
      btn.classList.add("is-pressed");
      if (timer) clearTimeout(timer);
      timer = setTimeout(function () {
        btn.classList.remove("is-pressed");
        timer = null;
      }, 190);
    }

    btn.addEventListener("pointerdown", function () {
      if (!btn.disabled) press();
    });
    btn.addEventListener("click", function () {
      press();
    });
  }

  function scanAndInit(root) {
    const scope = root || document;
    const loginBtn = scope.querySelector && scope.querySelector("#loginForm button.primary");
    if (loginBtn) initLightGlass(loginBtn);

    const lookupBtn = scope.querySelector && scope.querySelector("#lookupForm button[type='submit']");
    if (lookupBtn) initScanGrid(lookupBtn);

    const saveBtn = scope.querySelector && scope.querySelector("#regSave");
    if (saveBtn) initSaveProgress(saveBtn);

    const spsIds = { btnStart: true, btnPause: true, btnStop: true };
    ["btnStart", "btnPause", "btnStop"].forEach(function (id) {
      const el = scope.querySelector && scope.querySelector("#" + id);
      if (el) initPressDown(el);
    });

    if (scope.querySelectorAll) {
      scope.querySelectorAll(".btn-primary, .btn-outline, .file-btn").forEach(function (el) {
        if (el === lookupBtn || el === saveBtn || spsIds[el.id]) return;
        initLightGlass(el);
      });
    }

    const createBtn = scope.querySelector && scope.querySelector("#createForm button[type='submit']");
    if (createBtn) initCreateEvent(createBtn);

    const turnOnCamBtn = scope.querySelector && scope.querySelector("#btnTurnOnCam");
    const startBtn = document.querySelector("#btnStart");
    if (turnOnCamBtn && startBtn && !turnOnCamBtn.dataset.camWire) {
      turnOnCamBtn.dataset.camWire = "1";
      turnOnCamBtn.disabled = startBtn.disabled;
      turnOnCamBtn.addEventListener("click", function () {
        if (!startBtn.disabled) startBtn.click();
      });
      if (typeof MutationObserver !== "undefined") {
        new MutationObserver(function () {
          turnOnCamBtn.disabled = startBtn.disabled;
        }).observe(startBtn, { attributes: true, attributeFilter: ["disabled"] });
      }
    }

    initStatsAndRecent();
  }

  function initStatsAndRecent() {
    const statTotal = document.getElementById("statTotal");
    const statPresent = document.getElementById("statPresent");
    const statUnsure = document.getElementById("statUnsure");
    const statAbsent = document.getElementById("statAbsent");
    if (!statTotal || statTotal.dataset.statsWired) return;
    statTotal.dataset.statsWired = "1";

    function syncStats() {
      const total = parseInt(statTotal.textContent, 10) || 0;
      const present = parseInt(statPresent.textContent, 10) || 0;
      const unsure = parseInt(statUnsure.textContent, 10) || 0;
      const absent = parseInt(statAbsent.textContent, 10) || 0;
      const pct = function (n) { return total > 0 ? Math.round((n / total) * 100) : 0; };

      const pTotal = total > 0 ? 100 : 0;
      const pPres = pct(present);
      const pUns = pct(unsure);
      const pAbs = pct(absent);

      const elPctTotal = document.getElementById("pctTotal");
      const elPctPres = document.getElementById("pctPresent");
      const elPctUns = document.getElementById("pctUnsure");
      const elPctAbs = document.getElementById("pctAbsent");
      if (elPctTotal) elPctTotal.textContent = total > 0 ? "100% roster" : "0% roster";
      if (elPctPres) elPctPres.textContent = pPres + "% checked in";
      if (elPctUns) elPctUns.textContent = pUns + "% pending";
      if (elPctAbs) elPctAbs.textContent = pAbs + "% absent";

      const barTotal = document.getElementById("barTotal");
      const barPres = document.getElementById("barPresent");
      const barUns = document.getElementById("barUnsure");
      const barAbs = document.getElementById("barAbsent");
      if (barTotal) barTotal.style.width = pTotal + "%";
      if (barPres) barPres.style.width = pPres + "%";
      if (barUns) barUns.style.width = pUns + "%";
      if (barAbs) barAbs.style.width = pAbs + "%";
    }

    function syncRecent() {
      const list = document.getElementById("recentCheckinsList");
      const tbody = document.querySelector("#liveTable tbody");
      if (!list || !tbody) return;
      const rows = Array.from(tbody.querySelectorAll("tr"));
      const items = [];
      for (let i = 0; i < rows.length; i++) {
        const cells = rows[i].querySelectorAll("td");
        if (cells.length < 4) continue;
        const reg = cells[0].textContent.trim();
        const name = cells[1].textContent.trim();
        const status = cells[2].textContent.trim();
        const time = cells[3].textContent.trim();
        const lower = status.toLowerCase();
        const hasTime = time && time !== "–" && time !== "-";
        if (hasTime && (lower === "present" || lower === "unsure" || lower === "yet to be reviewed")) {
          items.push({ reg: reg, name: name, status: lower === "present" ? "present" : "unsure", time: time });
        }
      }
      items.sort(function (a, b) {
        return b.time.localeCompare(a.time);
      });
      const recent = items.slice(0, 3);
      list.textContent = "";
      if (!recent.length) {
        const li = document.createElement("li");
        li.className = "recent-empty";
        li.textContent = "No check-ins yet. Turn on the camera to start.";
        list.appendChild(li);
        return;
      }
      recent.forEach(function (item) {
        const li = document.createElement("li");
        li.className = "recent-item";

        const who = document.createElement("div");
        who.className = "recent-who";

        const av = document.createElement("span");
        av.className = "recent-avatar" + (item.status === "unsure" ? " is-unsure" : "");
        const parts = item.name.split(/\s+/).filter(Boolean);
        av.textContent = parts.length >= 2 ? (parts[0][0] + parts[1][0]).toUpperCase() : item.name.slice(0, 2).toUpperCase();

        const meta = document.createElement("div");
        meta.className = "recent-meta";
        const nm = document.createElement("div");
        nm.className = "recent-name";
        nm.textContent = item.name;
        const rg = document.createElement("div");
        rg.className = "recent-reg";
        rg.textContent = item.reg;
        meta.appendChild(nm);
        meta.appendChild(rg);

        who.appendChild(av);
        who.appendChild(meta);

        const tm = document.createElement("span");
        tm.className = "recent-time" + (item.status === "unsure" ? " is-unsure" : "");
        tm.textContent = item.status === "unsure" ? "Review · " + item.time : item.time;

        li.appendChild(who);
        li.appendChild(tm);
        list.appendChild(li);
      });
    }

    syncStats();
    syncRecent();

    if (typeof MutationObserver !== "undefined") {
      [statTotal, statPresent, statUnsure, statAbsent].forEach(function (el) {
        new MutationObserver(syncStats).observe(el, { childList: true, characterData: true, subtree: true });
      });
      const tbody = document.querySelector("#liveTable tbody");
      if (tbody) {
        new MutationObserver(syncRecent).observe(tbody, { childList: true, subtree: true });
      }
    }

    const unsureCard = document.getElementById("statUnsureCard");
    if (unsureCard && !unsureCard.dataset.clickWired) {
      unsureCard.dataset.clickWired = "1";
      function goReview() {
        const unsureChip = document.querySelector('#liveCard .chip[data-filter="unsure"]');
        if (unsureChip) unsureChip.click();
        const liveCard = document.getElementById("liveCard");
        if (liveCard && liveCard.scrollIntoView) {
          liveCard.scrollIntoView({ behavior: "smooth", block: "start" });
        }
      }
      unsureCard.addEventListener("click", goReview);
      unsureCard.addEventListener("keydown", function (e) {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          goReview();
        }
      });
    }
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", function () { scanAndInit(document); });
  } else {
    scanAndInit(document);
  }

  if (typeof MutationObserver !== "undefined") {
    new MutationObserver(function (mutations) {
      for (let i = 0; i < mutations.length; i++) {
        const added = mutations[i].addedNodes;
        for (let j = 0; j < added.length; j++) {
          if (added[j].nodeType === 1) scanAndInit(added[j]);
        }
      }
    }).observe(document.documentElement, { childList: true, subtree: true });
  }
})();
