(function () {
  "use strict";

  const $ = (s, r = document) => r.querySelector(s);

  function closeProfileMenu() {
    const pMenu = $("#profileMenu");
    const pBtn = $("#profileBtn");
    if (pMenu) pMenu.classList.remove("open");
    if (pBtn) pBtn.setAttribute("aria-expanded", "false");
  }

  function openModal(el) {
    el.hidden = false;
    requestAnimationFrame(() => el.classList.add("open"));
  }

  function closeModal(el) {
    el.classList.remove("open");
    setTimeout(() => { el.hidden = true; }, 180);
  }

  function ensureModals() {
    if ($("#cpModal")) return;

    const wrap = document.createElement("div");
    wrap.innerHTML = `
      <!-- Change Password Modal -->
      <div class="modal" id="cpModal" hidden role="dialog" aria-modal="true" aria-labelledby="cpTitle">
        <div class="modal-card">
          <div class="modal-head">
            <div>
              <h2 id="cpTitle">Change password</h2>
              <p class="sub">Update your Argus admin sign-in password.</p>
            </div>
            <button type="button" class="icon-btn" id="cpClose" aria-label="Close">✕</button>
          </div>
          <form id="cpForm" novalidate>
            <div class="field">
              <label for="cpCurrent">Current password</label>
              <input id="cpCurrent" type="password" autocomplete="current-password" required>
            </div>
            <div class="field">
              <label for="cpNew">New password</label>
              <input id="cpNew" type="password" autocomplete="new-password" minlength="8" placeholder="Minimum 8 characters" required>
            </div>
            <div class="field">
              <label for="cpRepeat">Repeat password</label>
              <input id="cpRepeat" type="password" autocomplete="new-password" minlength="8" required>
            </div>
            <p class="form-error" id="cpError" role="alert" hidden></p>
            <p class="sub" id="cpSuccess" style="color: var(--present); font-weight: 700;" hidden></p>
            <div class="modal-actions">
              <button type="button" class="btn btn-outline" id="cpCancel">Cancel</button>
              <button type="submit" class="btn btn-primary" id="cpSubmit">Update password</button>
            </div>
          </form>
        </div>
      </div>

      <!-- Settings Modal -->
      <div class="modal" id="settingsModal" hidden role="dialog" aria-modal="true" aria-labelledby="settingsTitle">
        <div class="modal-card">
          <div class="modal-head">
            <div>
              <h2 id="settingsTitle">Settings</h2>
              <p class="sub">Configure face recognition and scanner defaults.</p>
            </div>
            <button type="button" class="icon-btn" id="settingsClose" aria-label="Close">✕</button>
          </div>
          <form id="settingsForm" novalidate>
            <div class="field">
              <label for="setAdminUser">Admin username</label>
              <input id="setAdminUser" type="text" readonly style="background: var(--primary-50); color: var(--muted);">
            </div>
            <div class="field-row">
              <div class="field">
                <label for="setThreshold">Match threshold (0.20–0.75)</label>
                <input id="setThreshold" type="number" step="0.01" min="0.20" max="0.75" required>
              </div>
              <div class="field">
                <label for="setMargin">Ambiguity margin (0.01–0.25)</label>
                <input id="setMargin" type="number" step="0.01" min="0.01" max="0.25" required>
              </div>
            </div>
            <div class="field-row">
              <div class="field">
                <label for="setStreak">Frames to confirm (1–6)</label>
                <input id="setStreak" type="number" min="1" max="6" required>
              </div>
              <div class="field">
                <label for="setCooldown">Cooldown seconds (1–15)</label>
                <input id="setCooldown" type="number" min="1" max="15" required>
              </div>
            </div>
            <div class="field">
              <label for="setDetSize">Detection resolution</label>
              <select id="setDetSize" style="width:100%; height:42px; padding:0 12px; border-radius:12px; border:1px solid var(--line); font:inherit; background:var(--white); color:var(--ink);">
                <option value="640">640 × 640 (Balanced accuracy)</option>
                <option value="320">320 × 320 (Faster live view)</option>
              </select>
            </div>
            <p class="form-error" id="settingsError" role="alert" hidden></p>
            <p class="sub" id="settingsSuccess" style="color: var(--present); font-weight: 700;" hidden></p>
            <div class="modal-actions">
              <button type="button" class="btn btn-outline" id="settingsCancel">Cancel</button>
              <button type="submit" class="btn btn-primary" id="settingsSubmit">Save settings</button>
            </div>
          </form>
        </div>
      </div>
    `;
    document.body.appendChild(wrap);

    const cpModal = $("#cpModal");
    const settingsModal = $("#settingsModal");

    $("#cpClose").addEventListener("click", () => closeModal(cpModal));
    $("#cpCancel").addEventListener("click", () => closeModal(cpModal));
    cpModal.addEventListener("click", (e) => { if (e.target === cpModal) closeModal(cpModal); });

    $("#settingsClose").addEventListener("click", () => closeModal(settingsModal));
    $("#settingsCancel").addEventListener("click", () => closeModal(settingsModal));
    settingsModal.addEventListener("click", (e) => { if (e.target === settingsModal) closeModal(settingsModal); });

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        if (!cpModal.hidden) closeModal(cpModal);
        if (!settingsModal.hidden) closeModal(settingsModal);
      }
    });

    $("#cpForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const err = $("#cpError");
      const okMsg = $("#cpSuccess");
      err.hidden = true;
      okMsg.hidden = true;

      const current_password = $("#cpCurrent").value;
      const new_password = $("#cpNew").value;
      const repeat_password = $("#cpRepeat").value;

      if (!current_password || !new_password || !repeat_password) {
        err.textContent = "All password fields are required.";
        err.hidden = false;
        return;
      }
      if (new_password.length < 8) {
        err.textContent = "New password must be at least 8 characters.";
        err.hidden = false;
        return;
      }
      if (new_password !== repeat_password) {
        err.textContent = "New password and repeat password do not match.";
        err.hidden = false;
        return;
      }

      const btn = $("#cpSubmit");
      btn.disabled = true;
      try {
        const res = await fetch("/api/auth/change-password", {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ current_password, new_password, repeat_password }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(data.detail || "Could not update password.");
        }
        okMsg.textContent = "Password updated successfully.";
        okMsg.hidden = false;
        $("#cpForm").reset();
        setTimeout(() => closeModal(cpModal), 1000);
      } catch (ex) {
        err.textContent = ex.message || "Could not update password.";
        err.hidden = false;
      } finally {
        btn.disabled = false;
      }
    });

    $("#settingsForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const err = $("#settingsError");
      const okMsg = $("#settingsSuccess");
      err.hidden = true;
      okMsg.hidden = true;

      const payload = {
        match_threshold: Number($("#setThreshold").value),
        margin: Number($("#setMargin").value),
        streak_needed: Number($("#setStreak").value),
        cooldown_sec: Number($("#setCooldown").value),
        det_size: Number($("#setDetSize").value),
      };

      const btn = $("#settingsSubmit");
      btn.disabled = true;
      try {
        const res = await fetch("/api/settings", {
          method: "POST",
          credentials: "same-origin",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(data.detail || "Could not save settings.");
        }
        okMsg.textContent = "Settings saved.";
        okMsg.hidden = false;
        setTimeout(() => closeModal(settingsModal), 900);
      } catch (ex) {
        err.textContent = ex.message || "Could not save settings.";
        err.hidden = false;
      } finally {
        btn.disabled = false;
      }
    });
  }

  function openChangePassword() {
    ensureModals();
    closeProfileMenu();
    $("#cpForm").reset();
    $("#cpError").hidden = true;
    $("#cpSuccess").hidden = true;
    openModal($("#cpModal"));
    setTimeout(() => $("#cpCurrent").focus(), 60);
  }

  async function openSettings() {
    ensureModals();
    closeProfileMenu();
    $("#settingsError").hidden = true;
    $("#settingsSuccess").hidden = true;
    openModal($("#settingsModal"));
    try {
      const res = await fetch("/api/settings", { credentials: "same-origin" });
      if (res.status === 401) { location.href = "/"; return; }
      const s = await res.json();
      $("#setAdminUser").value = s.admin_user || "";
      $("#setThreshold").value = s.match_threshold ?? 0.40;
      $("#setMargin").value = s.margin ?? 0.08;
      $("#setStreak").value = s.streak_needed ?? 3;
      $("#setCooldown").value = s.cooldown_sec ?? 3;
      $("#setDetSize").value = String(s.det_size ?? 640);
    } catch (ex) {
      $("#settingsError").textContent = "Could not load settings.";
      $("#settingsError").hidden = false;
    }
  }

  document.addEventListener("click", (e) => {
    const cpLink = e.target.closest('a[href="/change-password"]');
    if (cpLink) {
      e.preventDefault();
      openChangePassword();
      return;
    }
    const setLink = e.target.closest('a[href="/settings"]');
    if (setLink) {
      e.preventDefault();
      openSettings();
    }
  });

  if (location.hash === "#change-password") {
    history.replaceState(null, "", location.pathname);
    openChangePassword();
  } else if (location.hash === "#settings") {
    history.replaceState(null, "", location.pathname);
    openSettings();
  }
})();
