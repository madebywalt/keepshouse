// Sign-in for the Keeps House iPhone app. A native app can't use the emailed links (they set a browser cookie on a web
// page), so the app asks for a 6-digit code by email and trades email + code for a bearer token.
// Codes: 10 minutes, one use, 5 wrong tries per code and 20 a day per person; only a hash is kept.
// Tokens: 30 days, stored hashed in the same session tables as the web, so signing out or removing someone ends them too.
// Requests carrying "Authorization: Bearer" are checked against the token only, never a cookie, so they skip the
// page-origin check safely (a bearer token isn't sent by a browser on its own).
import { sendEmail, sha256, randomToken } from "./portal.js";
import { BRAND, foot } from "./brand.js";

export const CODE_MIN = 10;
const CODE_TRIES = 5, DAY_TRIES = 20, TOKEN_DAYS = 30;
const iso = (ms = Date.now()) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");
export const TOKEN_MS = TOKEN_DAYS * 864e5;

// The bearer token on this request (64 hex characters), "" when the header is there but malformed, or null when absent.
export function bearer(request) {
  const h = request.headers.get("authorization");
  if (h == null) return null;
  const m = /^Bearer ([a-f0-9]{64})$/.exec(h.trim());
  return m ? m[1] : "";
}
export const hasBearer = (request) => request.headers.has("authorization");

function sixDigits() {
  const a = new Uint32Array(1);
  // Rejection sampling keeps every code equally likely.
  do crypto.getRandomValues(a); while (a[0] >= 4294000000);
  return String(a[0] % 1e6).padStart(6, "0");
}
const codeHash = (who, code) => sha256(`app-code:${who}:${code}`);

// Make a code for `who` ("tenant:<id>" or "staff:<email>") unless they've asked too often. Returns the code or null.
export async function newCode(env, who, perWindow = 3, windowMin = 15) {
  const recent = await env.DB.prepare(`SELECT COUNT(*) AS n FROM app_codes WHERE who = ? AND created_at > ?`).bind(who, iso(Date.now() - windowMin * 60e3)).first();
  if (recent.n >= perWindow) return null;
  const code = sixDigits();
  await env.DB.prepare(`INSERT INTO app_codes (who, code_hash, created_at, expires_at) VALUES (?, ?, ?, ?)`)
    .bind(who, await codeHash(who, code), iso(), iso(Date.now() + CODE_MIN * 60e3)).run();
  return code;
}

// Check a code for `who`. Spends it when right; counts a try when wrong. Returns true or false.
export async function useCode(env, who, code) {
  if (!/^\d{6}$/.test(code)) return false;
  const day = await env.DB.prepare(`SELECT COALESCE(SUM(tries), 0) AS n FROM app_codes WHERE who = ? AND created_at > ?`).bind(who, iso(Date.now() - 864e5)).first();
  if (day.n >= DAY_TRIES) return false;
  const row = await env.DB.prepare(`SELECT id, code_hash FROM app_codes WHERE who = ? AND used_at IS NULL AND expires_at > ? AND tries < ? ORDER BY created_at DESC LIMIT 1`)
    .bind(who, iso(), CODE_TRIES).first();
  if (!row) return false;
  if (row.code_hash !== await codeHash(who, code)) {
    await env.DB.prepare(`UPDATE app_codes SET tries = tries + 1 WHERE id = ?`).bind(row.id).run();
    return false;
  }
  const r = await env.DB.prepare(`UPDATE app_codes SET used_at = ? WHERE id = ? AND used_at IS NULL`).bind(iso(), row.id).run();
  return !!r.meta.changes;
}

export const newBearer = () => randomToken();

// The sign-in code email. Words: CMO.
export async function sendCode(env, to, code) {
  const line = `Enter this code in the Keeps House app to sign in to ${BRAND.name}. It works for ${CODE_MIN} minutes.`;
  const after = "Don't share this code with anyone. If you didn't ask for it, you can ignore this email.";
  const html = `<!doctype html><html><body style="margin:0;background:#ECEAE4;font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;color:#12201A">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" style="max-width:480px;background:#FBFAF7;border-radius:22px;padding:32px" cellpadding="0" cellspacing="0"><tr><td>
<p style="margin:0 0 20px;font-size:13px;letter-spacing:.08em;text-transform:uppercase;color:#7F8780">${esc(BRAND.name)}</p>
<p style="margin:0 0 14px;font-size:16px;line-height:1.5">${esc(line)}</p>
<p style="margin:20px 0 24px;font-size:34px;line-height:1;font-weight:600;letter-spacing:.18em;font-variant-numeric:tabular-nums">${code}</p>
<p style="margin:0 0 10px;font-size:14px;line-height:1.5;color:#4C5751">${esc(after)}</p>
<p style="margin:20px 0 0;font-size:12px;line-height:1.5;color:#9AA19B">${esc(foot())}</p>
</td></tr></table></td></tr></table></body></html>`;
  return sendEmail(env, { to, subject: `${code} is your ${BRAND.name} sign-in code`, text: `${line}\n\n${code}\n\n${after}\n\n${foot()}`, html });
}
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

// Tell the office (ALERT_EMAIL, else MAIL_REPLY_TO) that someone closed their own account from the app.
export async function tellOffice(env, subject, lines) {
  const to = String(env.ALERT_EMAIL || env.MAIL_REPLY_TO || "").split(",").map((x) => x.trim()).filter(Boolean);
  if (!to.length) return;
  const text = lines.join("\n");
  await sendEmail(env, { to, subject, text,
    html: `<pre style="font:15px/1.5 -apple-system,Segoe UI,Helvetica,Arial,sans-serif;white-space:pre-wrap">${esc(text)}</pre>` }).catch((e) => console.log("office notice", e.message));
}
