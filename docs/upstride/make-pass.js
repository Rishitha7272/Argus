// Upstride SERVER code (Node.js): give the signed-in student a 5-minute Argus check-in pass.
// The secret must stay on the server (environment variable), never in the web page.
//
//   UPSTRIDE_SECRET=<same value as in Argus .env>
//
// One phone, one student: each phone gets a permanent random id in Upstride's OWN cookie (browsers keep
// it because Upstride is the site the student is on). The id goes inside the signed pass, and Argus
// refuses a pass whose phone already checked in a different student in the same session.
//
// Example route (Express, with cookie-parser):
//   const cookieParser = require("cookie-parser");
//   app.use(cookieParser());
//   app.post("/api/argus-pass", requireLogin, (req, res) => {
//     const device = phoneId(req, res);
//     res.json({ pass: makeArgusPass(req.user.registerNumber, device) });
//   });
const crypto = require("crypto");

const PHONE_COOKIE = "upstride_phone";
const ONE_YEAR_MS = 365 * 24 * 3600 * 1000;

function b64url(buf) {
  return Buffer.from(buf).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** The phone's permanent id: read from Upstride's cookie, or create and store one. */
function phoneId(req, res) {
  const have = req.cookies && req.cookies[PHONE_COOKIE];
  if (typeof have === "string" && /^[A-Za-z0-9_-]{22,64}$/.test(have)) return have;
  const id = b64url(crypto.randomBytes(24));
  res.cookie(PHONE_COOKIE, id, { httpOnly: true, secure: true, sameSite: "lax", maxAge: ONE_YEAR_MS, path: "/" });
  return id;
}

/**
 * @param {string} reg       register number of the student who is signed in (from your session, NOT from the request body)
 * @param {string} device    phone id from phoneId(req, res)
 * @param {object} [opts]    { event, session } Argus event id and 0-based session, if you know them; otherwise Argus
 *                           picks the session whose attendance window is open
 */
function makeArgusPass(reg, device, opts = {}) {
  const payload = {
    reg: String(reg).trim().toUpperCase(),
    device: String(device),
    exp: Math.floor(Date.now() / 1000) + 5 * 60,
    nonce: b64url(crypto.randomBytes(16)),
  };
  if (opts.event != null) { payload.event = Number(opts.event); payload.session = Number(opts.session || 0); }
  const body = b64url(JSON.stringify(payload));
  const sig = crypto.createHmac("sha256", process.env.UPSTRIDE_SECRET).update(`v1.${body}`).digest();
  return `v1.${body}.${b64url(sig)}`;
}

module.exports = { makeArgusPass, phoneId };
