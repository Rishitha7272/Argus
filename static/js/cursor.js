/* =========================================================
   Argus · Circle cursor + lens effect on the page content
   No background pattern. Instead the page itself responds to the
   cursor: text, fields, buttons and tiles near it swell and drift
   slightly outward, like a lens passing over the page. Pressing
   makes the effect stronger. Mouse devices only.
   ========================================================= */
(function () {
  "use strict";

  const root = document.documentElement;
  const cursorEl = document.getElementById("cursor");
  const finePointer = window.matchMedia("(hover: hover) and (pointer: fine)").matches;
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (!finePointer) return;

  /* ---------------- Circle cursor ---------------- */
  if (cursorEl) {
    root.classList.add("has-circle");
    const SIZE = 34;
    let shown = false;
    const show = (on) => {
      if (on === shown) return;
      shown = on;
      cursorEl.classList.toggle("visible", on);
    };

    window.addEventListener("pointermove", (e) => {
      cursorEl.style.transform = "translate3d(" + (e.clientX - SIZE / 2) + "px," + (e.clientY - SIZE / 2) + "px,0)";
      const t = e.target;
      const native = t.closest && t.closest("input, textarea, select, [contenteditable]");
      show(!native); // text fields keep the normal I-beam
      cursorEl.classList.toggle("is-link", !!(t.closest && t.closest("a, button, .chip, .tab, label")));
    }, { passive: true });

    window.addEventListener("pointerdown", () => cursorEl.classList.add("is-down"));
    window.addEventListener("pointerup", () => cursorEl.classList.remove("is-down"));
    document.addEventListener("pointerleave", () => show(false));
    window.addEventListener("blur", () => show(false));
  }

  /* ---------------- Lens effect ---------------- */
  if (reduceMotion) return;

  // What reacts. The navbar is left out so its sliding highlight stays aligned.
  const SELECTOR = [
    "h1", "h2", "h3", ".sub", "label", ".hint", ".note",
    "input", "select", ".btn", ".tab", ".chip", ".stat",
    ".pill", ".avatar", ".preview", ".empty", ".details > div"
  ].join(",");

  const RADIUS = 230;      // px of influence
  const PUSH = 10;         // max px an element drifts outward
  const state = new Map(); // el -> { s, x, y }
  const pointer = { x: 0, y: 0, active: false, press: 0, pressTarget: 0, last: 0 };
  let running = false;

  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

  function frame() {
    pointer.press += (pointer.pressTarget - pointer.press) * 0.2;
    const R = RADIUS + pointer.press * 40;
    const els = Array.from(document.querySelectorAll(SELECTOR)).filter((el) => !el.closest(".nav, .cursor"));
    const seen = new Set();
    let busy = performance.now() - pointer.last < 250 || Math.abs(pointer.press - pointer.pressTarget) > 0.01;

    for (const el of els) {
      let st = state.get(el);
      if (!st) { st = { s: 1, x: 0, y: 0 }; state.set(el, st); }
      seen.add(el);

      let ts = 1, tx = 0, ty = 0;
      if (pointer.active) {
        const r = el.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) {
          // layout centre = measured centre minus the drift we applied (scale is about the centre)
          const cx = r.left + r.width / 2 - st.x;
          const cy = r.top + r.height / 2 - st.y;
          // distance from cursor to the nearest point of the element, so wide fields react along their whole length
          const nx = clamp(pointer.x, r.left - st.x, r.right - st.x);
          const ny = clamp(pointer.y, r.top - st.y, r.bottom - st.y);
          const dist = Math.hypot(pointer.x - nx, pointer.y - ny);

          if (dist < R) {
            let f = 1 - dist / R;
            f = f * f * (3 - 2 * f); // smoothstep
            const size = Math.max(r.width, r.height);
            const amp = clamp(14 / size, 0.018, 0.09) * (1 + pointer.press * 0.6);
            ts = 1 + amp * f;
            const dx = cx - pointer.x, dy = cy - pointer.y;
            const dc = Math.hypot(dx, dy) || 1;
            const push = PUSH * f * Math.min(1, dc / 80) * (1 + pointer.press * 0.5);
            tx = (dx / dc) * push;
            ty = (dy / dc) * push;
          }
        }
      }

      st.s += (ts - st.s) * 0.2;
      st.x += (tx - st.x) * 0.2;
      st.y += (ty - st.y) * 0.2;

      const neutral = Math.abs(st.s - 1) < 0.0005 && Math.abs(st.x) < 0.03 && Math.abs(st.y) < 0.03;
      if (neutral) {
        if (el.style.scale || el.style.translate) { el.style.scale = ""; el.style.translate = ""; }
        st.s = 1; st.x = 0; st.y = 0;
      } else {
        busy = true;
        el.style.scale = st.s.toFixed(4);
        el.style.translate = st.x.toFixed(2) + "px " + st.y.toFixed(2) + "px";
      }
    }

    // forget elements that were removed from the page (table rows are re-rendered)
    state.forEach((_, el) => { if (!seen.has(el)) state.delete(el); });

    if (busy) requestAnimationFrame(frame); else running = false;
  }

  function kick() { if (!running) { running = true; requestAnimationFrame(frame); } }

  window.addEventListener("pointermove", (e) => {
    pointer.x = e.clientX; pointer.y = e.clientY; pointer.active = true; pointer.last = performance.now(); kick();
  }, { passive: true });
  window.addEventListener("pointerdown", () => { pointer.pressTarget = 1; pointer.last = performance.now(); kick(); });
  const release = () => { pointer.pressTarget = 0; pointer.last = performance.now(); kick(); };
  window.addEventListener("pointerup", release);
  window.addEventListener("pointercancel", release);
  document.addEventListener("pointerleave", () => { pointer.active = false; pointer.pressTarget = 0; kick(); });
  window.addEventListener("blur", () => { pointer.active = false; pointer.pressTarget = 0; kick(); });
  window.addEventListener("scroll", () => { if (pointer.active) { pointer.last = performance.now(); kick(); } }, { passive: true });
})();
