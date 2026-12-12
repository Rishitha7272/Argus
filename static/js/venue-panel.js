/* Venue checks for Upstride check-ins, shown under the attendance window box.
   Location: "Set venue here" averages this device's location readings for a few seconds (more accurate readings
   count more) and saves that centre and the chosen radius. Check-ins from outside are refused.
   Wi-Fi: "Add this network" saves the public internet address of the network this device is on (connect it to
   the venue Wi-Fi first). Check-ins from any other network are refused. Each check applies when it is set. */
(() => {
  "use strict";
  const $ = (s) => document.querySelector(s);
  const anchor = $("#winBox") || $("#livForm");
  if (!anchor) return;

  const SAMPLE_MS = 15000;
  const RADII = [20, 30, 50, 75, 100, 150, 200];

  const box = document.createElement("section");
  box.className = "venue";
  box.id = "venueBox";
  box.setAttribute("aria-label", "Venue location");
  box.innerHTML = `
    <div class="venue-head">
      <span class="venue-dot" aria-hidden="true"></span>
      <strong id="venueState">Venue location</strong>
    </div>
    <p class="venue-info" id="venueInfo" aria-live="polite"></p>
    <div class="venue-row">
      <button type="button" class="btn btn-primary btn-sm" id="venueSet">Set venue here</button>
      <label class="venue-radius">Radius
        <select id="venueRadius">${RADII.map((r) => `<option value="${r}">${r} m</option>`).join("")}</select>
      </label>
      <a class="venue-map" id="venueMap" target="_blank" rel="noopener noreferrer" hidden>View on map</a>
      <button type="button" class="btn btn-danger btn-sm" id="venueClear">Turn off</button>
    </div>
    <div class="venue-sep" aria-hidden="true"></div>
    <div class="venue-head">
      <span class="venue-dot" id="wifiDot" aria-hidden="true"></span>
      <strong id="wifiState">Venue Wi-Fi</strong>
    </div>
    <p class="venue-info" id="wifiInfo" aria-live="polite"></p>
    <ul class="venue-nets" id="wifiList"></ul>
    <div class="venue-row">
      <button type="button" class="btn btn-primary btn-sm" id="wifiAdd">Add this network</button>
      <span class="venue-you" id="wifiYou"></span>
      <button type="button" class="btn btn-danger btn-sm" id="wifiClear">Clear</button>
    </div>`;
  anchor.after(box);

  let v = null, sampling = false;
  const ev = () => {
    const e = window.Argus && window.Argus.event ? window.Argus.event() : null;
    if (e) return e;
    const val = $("#eventSelect") && $("#eventSelect").value;
    return val ? { id: val } : null;
  };

  function toast(msg) {
    const t = $("#toast"); if (!t) return;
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
  const send = (method, path, data) => api(path, {
    method, headers: { "Content-Type": "application/json" }, body: data ? JSON.stringify(data) : undefined,
  });

  function render(note) {
    const state = $("#venueState"), info = $("#venueInfo"), map = $("#venueMap");
    const e = ev();
    $("#venueSet").disabled = !e || sampling;
    $("#venueClear").disabled = !e || !v || !v.set || sampling;
    if (!e) { box.dataset.state = "off"; state.textContent = "Venue location"; info.textContent = "Choose an event to set its venue."; map.hidden = true; return; }
    if (note) { info.textContent = note; return; }
    if (!v) return;
    if (v.set) {
      box.dataset.state = "on";
      state.textContent = `Location check on · ${v.radius_m} m`;
      info.textContent = `Students must be within ${v.radius_m} m of the venue to check in from Upstride. ` +
        `Centre ${v.lat.toFixed(6)}, ${v.lng.toFixed(6)} (±${Math.round(v.accuracy_m)} m, ${v.samples} readings).`;
      $("#venueRadius").value = String(v.radius_m);
      map.href = `https://www.google.com/maps?q=${v.lat},${v.lng}`;
      map.hidden = false;
    } else {
      box.dataset.state = "off";
      state.textContent = "Location check off";
      info.textContent = "Students can check in from anywhere. Stand in the venue and tap “Set venue here”.";
      $("#venueRadius").value = String(v.default_radius || 50);
      map.hidden = true;
    }
  }

  function renderWifi() {
    const state = $("#wifiState"), info = $("#wifiInfo"), list = $("#wifiList"), you = $("#wifiYou"), dot = $("#wifiDot");
    const e = ev();
    $("#wifiAdd").disabled = !e;
    $("#wifiClear").disabled = !e || !v || !v.networks || !v.networks.length;
    list.innerHTML = "";
    if (!e || !v) { state.textContent = "Venue Wi-Fi"; info.textContent = ""; you.textContent = ""; dot.dataset.on = "0"; return; }
    const nets = v.networks || [];
    dot.dataset.on = nets.length ? "1" : "0";
    if (nets.length) {
      state.textContent = `Wi-Fi check on · ${nets.length} network${nets.length > 1 ? "s" : ""}`;
      info.textContent = "Students must be connected to the venue Wi-Fi. Mobile data, VPNs and iCloud Private Relay are refused.";
      for (const n of nets) {
        const li = document.createElement("li");
        li.textContent = n + (n.includes(":") ? "  (IPv6)" : "  (IPv4)");
        list.appendChild(li);
      }
    } else {
      state.textContent = "Wi-Fi check off";
      info.textContent = "Connect this device to the venue Wi-Fi, open Argus through its https address, and tap \u201cAdd this network\u201d. " +
        "Use a router with its own internet connection: on campus-wide Wi-Fi everyone shares the same address.";
    }
    you.textContent = !v.your_network ? "This device: no public address (open Argus through its https address)"
      : v.on_venue_wifi ? "This device is on the venue Wi-Fi \u2713"
      : `This device: ${v.your_network}`;
  }

  async function load() {
    const e = ev();
    if (!e) { v = null; render(); renderWifi(); return; }
    try { v = await api(`/events/${e.id}/venue`); render(); renderWifi(); }
    catch (err) { if (err.message !== "Signed out") toast(err.message); }
  }

  /* Read this device's position for SAMPLE_MS and average it, weighting each reading by 1/accuracy². */
  function sample(maxAccuracy) {
    return new Promise((resolve, reject) => {
      if (!navigator.geolocation) return reject(new Error("This browser cannot read location."));
      if (!window.isSecureContext) return reject(new Error("Location needs https. Open Argus through its https address."));
      const got = [];
      const started = Date.now();
      const tick = setInterval(() => {
        const left = Math.ceil((SAMPLE_MS - (Date.now() - started)) / 1000);
        const best = got.length ? Math.round(Math.min(...got.map((g) => g.acc))) : null;
        render(`Reading location… ${left}s · ${got.length} readings${best ? ` · best ±${best} m` : ""}. Stay in the venue.`);
      }, 500);
      const id = navigator.geolocation.watchPosition(
        (p) => got.push({ lat: p.coords.latitude, lng: p.coords.longitude, acc: Math.max(1, p.coords.accuracy) }),
        (err) => {
          if (err.code === err.PERMISSION_DENIED) { finish(); reject(new Error("Location permission was blocked. Allow it for this site and try again.")); }
        },
        { enableHighAccuracy: true, maximumAge: 0, timeout: SAMPLE_MS },
      );
      const timer = setTimeout(() => {
        finish();
        const good = got.filter((g) => g.acc <= maxAccuracy);
        if (!good.length) {
          return reject(new Error(got.length
            ? `Location is too imprecise here (best ±${Math.round(Math.min(...got.map((g) => g.acc)))} m). Turn on precise location / GPS and try again near a window.`
            : "No location readings. Check that location is on and try again."));
        }
        let w = 0, lat = 0, lng = 0;
        for (const g of good) { const k = 1 / (g.acc * g.acc); w += k; lat += g.lat * k; lng += g.lng * k; }
        const accs = good.map((g) => g.acc).sort((a, b) => a - b);
        resolve({ lat: lat / w, lng: lng / w, accuracy: accs[Math.floor(accs.length / 2)], samples: good.length });
      }, SAMPLE_MS);
      function finish() { clearInterval(tick); clearTimeout(timer); navigator.geolocation.clearWatch(id); }
    });
  }

  $("#venueSet").addEventListener("click", async () => {
    const e = ev();
    if (!e) return toast("Choose an event first.");
    sampling = true; render();
    try {
      const c = await sample((v && v.max_accuracy) || 100);
      v = await send("PUT", `/events/${e.id}/venue`, {
        lat: c.lat, lng: c.lng, accuracy: c.accuracy, samples: c.samples,
        radius: parseInt($("#venueRadius").value, 10),
      });
      toast("Venue saved.");
    } catch (err) { if (err.message !== "Signed out") toast(err.message); }
    finally { sampling = false; render(); }
  });

  $("#venueRadius").addEventListener("change", async () => {
    const e = ev();
    if (!e || !v || !v.set) return;   // used when the venue is set next
    try { v = await send("PATCH", `/events/${e.id}/venue`, { radius: parseInt($("#venueRadius").value, 10) }); render(); toast("Radius saved."); }
    catch (err) { if (err.message !== "Signed out") toast(err.message); }
  });

  $("#wifiAdd").addEventListener("click", async () => {
    const e = ev();
    if (!e) return toast("Choose an event first.");
    try { v = await send("POST", `/events/${e.id}/venue/networks`); render(); renderWifi(); toast("Venue Wi-Fi network added."); }
    catch (err) { if (err.message !== "Signed out") toast(err.message); }
  });

  $("#wifiClear").addEventListener("click", async () => {
    const e = ev();
    if (!e) return;
    if (!window.confirm("Clear the venue Wi-Fi networks? Students will be able to check in from any network.")) return;
    try { v = await send("DELETE", `/events/${e.id}/venue/networks`); render(); renderWifi(); toast("Wi-Fi check turned off."); }
    catch (err) { if (err.message !== "Signed out") toast(err.message); }
  });

  $("#venueClear").addEventListener("click", async () => {
    const e = ev();
    if (!e) return;
    if (!window.confirm("Turn off the location check? Students will be able to check in from anywhere.")) return;
    try { v = await send("DELETE", `/events/${e.id}/venue`); render(); toast("Location check turned off."); }
    catch (err) { if (err.message !== "Signed out") toast(err.message); }
  });

  ["#eventSelect", "#sessionSelect"].forEach((id) => {
    const el = $(id); if (el) el.addEventListener("change", () => { v = null; setTimeout(load, 150); });
  });
  $("#eventsTable") && $("#eventsTable").addEventListener("click", () => setTimeout(load, 600));
  setTimeout(load, 500);
})();
