/* =========================================================
   Argus · Sliding nav highlight
   Vanilla port of the AnimatedBackground "enableHover" tabs:
   one highlight glides to the hovered link, then settles back
   on the active page. Spring feel: bounce 0.2, duration 0.3s
   (set in CSS on .nav-pill). The highlight also starts where it
   was left on the previous page, so switching pages feels continuous.
   ========================================================= */
(function () {
  "use strict";

  const wrap = document.getElementById("navLinks");
  const pill = document.getElementById("navPill");
  if (!wrap || !pill) return;

  const links = Array.from(wrap.querySelectorAll(":scope > .nav-link, :scope > .dropdown > .nav-link"));
  const active = wrap.querySelector(".nav-link.active");
  const mobile = window.matchMedia("(max-width: 760px)");
  const STORE_KEY = "argus:navpill";

  let last = null; // { x, y, w, h } last placed box

  function box(el) {
    const a = wrap.getBoundingClientRect();
    const b = el.getBoundingClientRect();
    return { x: b.left - a.left, y: b.top - a.top, w: b.width, h: b.height };
  }

  function apply(b, animate) {
    if (!animate) pill.style.transition = "none";
    pill.style.width = b.w + "px";
    pill.style.height = b.h + "px";
    pill.style.transform = "translate(" + b.x + "px," + b.y + "px)";
    pill.style.opacity = "1";
    last = b;
    if (!animate) {
      void pill.offsetWidth; // flush so the next change animates
      pill.style.transition = "";
    }
  }

  function moveTo(el, animate) {
    if (mobile.matches || !el) { pill.style.opacity = "0"; return; }
    apply(box(el), animate);
  }

  /* start: from where the pill was on the previous page, glide to the active link */
  function init() {
    if (mobile.matches || !active) { pill.style.opacity = "0"; return; }
    let from = null;
    try { from = JSON.parse(sessionStorage.getItem(STORE_KEY) || "null"); } catch (e) { /* storage blocked */ }
    if (from && typeof from.x === "number") {
      apply(from, false);
      requestAnimationFrame(() => requestAnimationFrame(() => moveTo(active, true)));
    } else {
      moveTo(active, false);
    }
  }

  function save() {
    if (!last) return;
    try { sessionStorage.setItem(STORE_KEY, JSON.stringify(last)); } catch (e) { /* storage blocked */ }
  }

  links.forEach((l) => {
    l.addEventListener("pointerenter", (e) => { if (e.pointerType !== "touch") moveTo(l, true); });
    l.addEventListener("focus", () => moveTo(l, true));
    l.addEventListener("click", () => moveTo(l, true));
  });
  wrap.addEventListener("pointerleave", () => moveTo(active, true));
  wrap.addEventListener("focusout", (e) => { if (!wrap.contains(e.relatedTarget)) moveTo(active, true); });

  window.addEventListener("pagehide", save);
  window.addEventListener("resize", () => moveTo(active, false));
  // re-measure once fonts finish loading (link widths can change), unless the pointer is on the nav
  const resync = () => { if (!wrap.matches(":hover")) moveTo(active, false); };
  window.addEventListener("load", resync);
  if (mobile.addEventListener) mobile.addEventListener("change", () => moveTo(active, false));
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(resync);

  init();
})();
