(function () {
  "use strict";

  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", "\"": "&quot;", "'": "&#39;" }[c]
  ));

  const SECTIONS = ["taking", "managing", "troubleshooting", "faq"];

  const STEPS = [
    {
      title: "Pick event and session",
      instr: "Select the live event and active session from the top dropdowns.",
      chips: ["Event dropdown", "Session dropdown"],
      state: "idle",
      chipText: "Idle",
      camLabel: "Select event & session above",
      pulse: "turnon",
    },
    {
      title: "Turn on camera",
      instr: "Click Turn On Camera and allow webcam access in your browser.",
      chips: ["Turn On Camera"],
      state: "idle",
      chipText: "Idle",
      camLabel: "Camera is ready",
      pulse: "turnon",
    },
    {
      title: "Start",
      instr: "Click Start to scan student faces and mark them present automatically.",
      chips: ["Start"],
      state: "scanning",
      chipText: "Scanning",
      camLabel: "Live face recognition active",
      pulse: "start",
    },
    {
      title: "Pause when needed",
      instr: "Click Pause during breaks without losing any recorded attendance.",
      chips: ["Pause", "Start"],
      state: "paused",
      chipText: "Paused",
      camLabel: "Scanning paused",
      pulse: "pause",
    },
    {
      title: "Stop",
      instr: "Click Stop when the session ends to finalize remaining absentees.",
      chips: ["Stop"],
      state: "idle",
      chipText: "Idle",
      camLabel: "Session finalized",
      pulse: "stop",
    },
  ];

  const TASKS = {
    pending: {
      steps: [
        "Click the amber Yet to be reviewed card.",
        "Review students who were unscanned or matched softly.",
        "Verify each student in person at the desk.",
        "Click Mark present or Mark absent.",
      ],
      callout: { type: "note", title: "Note", text: "Unscanned students stay Pending until you click Stop." },
      preview: `
        <div class="stat stat--unsure">
          <div class="stat-head"><dt>Yet to be reviewed</dt></div>
          <div class="stat-val"><dd>3</dd><span class="stat-pct">Pending</span></div>
        </div>
        <div class="mini-btn-group">
          <span class="btn btn-primary btn-sm">Mark present</span>
          <span class="btn btn-outline btn-sm">Mark absent</span>
        </div>`,
    },
    manual: {
      steps: [
        "Open the Manual entry tab beside Face recognition.",
        "Enter the student's register number and click Look up.",
        "Confirm their full photo and details on screen.",
        "Click Mark present or Mark absent with a reason.",
      ],
      callout: { type: "tip", title: "Tip", text: "Use Manual entry whenever a photo is missing or damaged." },
      preview: `
        <div class="mini-field">99230040244</div>
        <div class="mini-btn-group">
          <span class="btn btn-primary btn-sm">Look up</span>
          <span class="btn btn-outline btn-sm">Mark present</span>
          <span class="btn btn-outline btn-sm">Mark absent</span>
        </div>`,
    },
    walkin: {
      steps: [
        "Open the Manual entry tab during a live event.",
        "Scroll to the Walk-in registration card.",
        "Enter register number, name, department, and year.",
        "Submit to add and mark them present immediately.",
      ],
      callout: { type: "tip", title: "Tip", text: "Walk-in students appear in exports under Marked by: Walk-in." },
      preview: `
        <div class="mini-field">Register no. · Name · Dept</div>
        <div class="mini-btn-group">
          <span class="btn btn-primary btn-sm">Approve walk-in</span>
        </div>`,
    },
    export: {
      steps: [
        "Click Export Excel to download all sessions as CSV.",
        "Open History from the top bar for past events.",
        "Click any event card to inspect session tabs.",
        "Click Export Excel inside the drawer anytime.",
      ],
      callout: { type: "warning", title: "Permanent data", text: "Deleting in Manage events keeps all records permanently in History." },
      preview: `
        <div class="mini-btn-group">
          <span class="btn btn-primary btn-sm">Export Excel</span>
          <span class="pill closed">History · Permanent</span>
        </div>`,
    },
  };

  const SYMPTOMS = [
    {
      id: "cam",
      label: "Camera won't start",
      pill: "Camera blocked",
      why: "Browser camera permission is denied or another app is using the webcam.",
      steps: [
        "Allow camera access in your browser address bar.",
        "Close Zoom, Meet, or Photo Booth completely.",
        "Refresh the page and click Turn On Camera.",
      ],
    },
    {
      id: "unrecognised",
      label: "Face not recognised",
      pill: "No match",
      why: "Poor lighting, blurry reference photo, or missing face enrollment.",
      steps: [
        "Move students to brighter front-facing light.",
        "Check if their photo was rejected during upload.",
        "Use Manual entry and click Look up to mark them.",
      ],
    },
    {
      id: "wrong",
      label: "Wrong person matched",
      pill: "Mismatch",
      why: "Two students look similar or stood in the frame together.",
      steps: [
        "Open Manual entry and look up the wrongly marked student.",
        "Click Mark absent to revert their status.",
        "Look up the actual student and click Mark present.",
      ],
    },
    {
      id: "upload",
      label: "Upload failed",
      pill: "File error",
      why: "Required columns are missing or the file format is unsupported.",
      steps: [
        "Use .xlsx, .xls, .csv, .numbers, .pdf, .doc, or .docx.",
        "Ensure row 1 includes name and register_no columns.",
        "Remove blank or merged header rows and re-upload.",
      ],
    },
    {
      id: "counts",
      label: "Counts don't add up",
      pill: "Pending split",
      why: "Unscanned students sit in Yet to be reviewed until you click Stop.",
      steps: [
        "Check Total = Attended + Pending + Absent.",
        "Click Yet to be reviewed to inspect unscanned students.",
        "Click Stop after the session to finalize absentees.",
      ],
    },
    {
      id: "export",
      label: "Export disabled",
      pill: "No selection",
      why: "No event is selected or no registration data has been uploaded.",
      steps: [
        "Select an event in the top dropdown.",
        "Upload registration data if the roster is empty.",
        "Or open History to export any past event.",
      ],
    },
  ];

  const FAQS = [
    { cat: "setup", q: "What file formats work for Registration data?", a: "Upload a single .xlsx, .xls, .csv, .numbers, .pdf, .doc, or .docx file. Include name and register_no columns." },
    { cat: "setup", q: "Can I run multiple sessions per event?", a: "Yes, choose 1 to 10 sessions when creating an event. Switch sessions anytime using the top dropdown." },
    { cat: "setup", q: "Why were some student photos rejected on upload?", a: "Photos under 120px, blurry images, group shots, or duplicate faces are rejected. Replace only those images and re-upload." },
    { cat: "attendance", q: "What does Yet to be reviewed mean?", a: "It holds unscanned students and low-confidence matches. Click Stop to convert remaining pending entries to Absent." },
    { cat: "attendance", q: "Can I edit attendance after clicking Stop?", a: "Yes, while the event stays Live. Use Manual entry to look up a student and update their status." },
    { cat: "attendance", q: "How do I mark late or unregistered walk-ins?", a: "Open Manual entry and submit the Walk-in form. The student is added to the roster and marked present immediately." },
    { cat: "data", q: "How does Team no grouping work in Export Excel?", a: "Scanning happens in any arrival order during the event. Export Excel automatically sorts the CSV by Team no." },
    { cat: "data", q: "Does deleting an event erase its History?", a: "No, deleting in Manage events only hides it from the active list. All records stay permanently on the History page." },
  ];

  let activeSection = "taking";
  let activeStep = 0;
  let activeTask = "pending";
  let activeSymptom = SYMPTOMS[0].id;
  let faqCat = "all";
  let openFaqIndex = 0;

  function setSection(sec, pushHash = true) {
    if (!SECTIONS.includes(sec)) sec = "taking";
    activeSection = sec;
    const target = $(`#panel-${sec}`);
    if (target && pushHash) {
      target.scrollIntoView({ behavior: "smooth", block: "start" });
      if (location.hash !== `#${sec}`) {
        history.replaceState(null, "", `#${sec}`);
      }
    }
  }

  function renderStep() {
    const s = STEPS[activeStep];
    $$(".step-pill").forEach((b, i) => b.classList.toggle("active", i === activeStep));
    $("#stepProgressBar").style.width = `${((activeStep + 1) / STEPS.length) * 100}%`;
    $("#stepCounter").textContent = `Step ${activeStep + 1} of ${STEPS.length}`;
    $("#stepTitle").textContent = s.title;
    $("#stepInstruction").textContent = s.instr;
    $("#stepChips").innerHTML = s.chips.map((c) => `<span class="ui-chip">${esc(c)}</span>`).join("");
    $("#stepBack").disabled = activeStep === 0;
    $("#stepNext").disabled = activeStep === STEPS.length - 1;

    $("#camPreviewLabel").textContent = s.camLabel;
    const chip = $("#previewStatusChip");
    chip.setAttribute("data-state", s.state);
    chip.textContent = s.chipText;

    const map = {
      turnon: "#previewTurnOn",
      start: "#previewStart",
      pause: "#previewPause",
      stop: "#previewStop",
    };
    Object.values(map).forEach((sel) => $(sel).classList.remove("is-pulsing"));
    if (map[s.pulse]) $(map[s.pulse]).classList.add("is-pulsing");
  }

  function renderTask(key) {
    activeTask = key;
    $$(".task-tabs .tab").forEach((t) => {
      const on = t.dataset.task === key;
      t.classList.toggle("active", on);
      t.setAttribute("aria-selected", String(on));
    });
    const t = TASKS[key];
    $("#taskSteps").innerHTML = t.steps.map((s) => `<li>${esc(s)}</li>`).join("");
    $("#taskCallout").className = `help-callout ${t.callout.type}`;
    $("#taskCallout").innerHTML = `<strong>${esc(t.callout.title)}</strong>${esc(t.callout.text)}`;
    $("#taskPreview").innerHTML = t.preview;
  }

  function renderSymptoms() {
    $("#symptomGrid").innerHTML = SYMPTOMS.map((s) => `
      <button type="button" class="symptom-chip ${s.id === activeSymptom ? "active" : ""}"
              role="option" aria-selected="${s.id === activeSymptom}" data-sym="${s.id}">
        ${esc(s.label)}
      </button>
    `).join("");

    $$(".symptom-chip").forEach((btn) => {
      btn.addEventListener("click", () => {
        activeSymptom = btn.dataset.sym;
        renderSymptoms();
      });
    });

    const cur = SYMPTOMS.find((s) => s.id === activeSymptom) || SYMPTOMS[0];
    $("#symptomResult").innerHTML = `
      <div><span class="pill absent">${esc(cur.pill)}</span></div>
      <p class="symptom-why"><strong>Why it happens:</strong> ${esc(cur.why)}</p>
      <ol class="help-steps">${cur.steps.map((st) => `<li>${esc(st)}</li>`).join("")}</ol>
      <div><a href="#supportCard" class="btn btn-outline btn-sm">Still stuck? Contact support</a></div>
    `;
  }

  function renderFaq() {
    const q = ($("#faqSearch").value || "").trim().toLowerCase();
    const list = FAQS.filter((item) => {
      if (faqCat !== "all" && item.cat !== faqCat) return false;
      if (!q) return true;
      return item.q.toLowerCase().includes(q) || item.a.toLowerCase().includes(q);
    });

    const wrap = $("#faqList");
    const empty = $("#faqEmpty");
    if (!list.length) {
      wrap.innerHTML = "";
      empty.hidden = false;
      return;
    }
    empty.hidden = true;

    wrap.innerHTML = list.map((item, idx) => {
      const open = idx === openFaqIndex;
      return `
        <div class="faq-row ${open ? "open" : ""}">
          <button type="button" class="faq-q" aria-expanded="${open}" data-idx="${idx}">
            <span>${esc(item.q)}</span>
            <svg class="faq-chev" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="6 9 12 15 18 9"/></svg>
          </button>
          <div class="faq-a" ${open ? "" : "hidden"}>${esc(item.a)}</div>
        </div>`;
    }).join("");

    $$(".faq-q", wrap).forEach((btn) => {
      btn.addEventListener("click", () => {
        const idx = Number(btn.dataset.idx);
        openFaqIndex = openFaqIndex === idx ? -1 : idx;
        renderFaq();
      });
    });
  }

  function buildSearchIndex() {
    const items = [];
    STEPS.forEach((s, i) => items.push({ label: s.title, tag: "Taking attendance", action: () => { setSection("taking"); activeStep = i; renderStep(); } }));
    Object.entries(TASKS).forEach(([k, t]) => items.push({ label: `${k[0].toUpperCase() + k.slice(1)}: ${t.steps[0]}`, tag: "Managing", action: () => { setSection("managing"); renderTask(k); } }));
    SYMPTOMS.forEach((s) => items.push({ label: s.label, tag: "Troubleshooting", action: () => { setSection("troubleshooting"); activeSymptom = s.id; renderSymptoms(); } }));
    FAQS.forEach((f) => items.push({ label: f.q, tag: "FAQ", action: () => { setSection("faq"); faqCat = "all"; $("#faqSearch").value = ""; openFaqIndex = FAQS.indexOf(f); renderFaq(); } }));
    return items;
  }

  function wireSearch() {
    const input = $("#helpSearch");
    const drop = $("#searchDropdown");
    const index = buildSearchIndex();

    const close = () => {
      drop.hidden = true;
      input.setAttribute("aria-expanded", "false");
    };

    input.addEventListener("input", () => {
      const q = input.value.trim().toLowerCase();
      if (!q) { close(); return; }
      const hits = index.filter((it) => it.label.toLowerCase().includes(q) || it.tag.toLowerCase().includes(q)).slice(0, 7);
      if (!hits.length) {
        drop.innerHTML = '<div class="search-hit"><strong>No matching topics</strong></div>';
      } else {
        drop.innerHTML = hits.map((h, i) => `<button type="button" class="search-hit" role="option" data-hit="${i}"><strong>${esc(h.label)}</strong><span>${esc(h.tag)}</span></button>`).join("");
        $$(".search-hit", drop).forEach((b) => {
          b.addEventListener("click", () => {
            hits[Number(b.dataset.hit)].action();
            close();
          });
        });
      }
      drop.hidden = false;
      input.setAttribute("aria-expanded", "true");
    });

    document.addEventListener("click", (e) => {
      if (!e.target.closest(".help-search-box")) close();
    });
    input.addEventListener("keydown", (e) => {
      if (e.key === "Escape") close();
    });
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

  function init() {
    wireNav();
    wireSearch();

    $$(".picker-card").forEach((c) => {
      c.addEventListener("click", () => setSection(c.dataset.section));
    });

    $$(".step-pill").forEach((b) => {
      b.addEventListener("click", () => { activeStep = Number(b.dataset.step); renderStep(); });
    });
    $("#stepBack").addEventListener("click", () => { if (activeStep > 0) { activeStep--; renderStep(); } });
    $("#stepNext").addEventListener("click", () => { if (activeStep < STEPS.length - 1) { activeStep++; renderStep(); } });

    $$(".task-tabs .tab").forEach((t) => {
      t.addEventListener("click", () => renderTask(t.dataset.task));
    });

    $$("#faqTabs .tab").forEach((t) => {
      t.addEventListener("click", () => {
        faqCat = t.dataset.cat;
        openFaqIndex = 0;
        $$("#faqTabs .tab").forEach((b) => {
          const on = b === t;
          b.classList.toggle("active", on);
          b.setAttribute("aria-selected", String(on));
        });
        renderFaq();
      });
    });
    $("#faqSearch").addEventListener("input", () => { openFaqIndex = 0; renderFaq(); });

    const hash = location.hash.replace("#", "").toLowerCase();
    setSection(SECTIONS.includes(hash) ? hash : "taking", false);
    renderStep();
    renderTask("pending");
    renderSymptoms();
    renderFaq();
  }

  init();
})();
