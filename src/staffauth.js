// Staff sign-in by emailed link: for hosted customers and for self-hosters who don't use Cloudflare Access.
// STAFF_SIGNIN = "email" turns it on ("access" keeps Cloudflare Access). Left unset, it's "access" when ACCESS_AUD is set, else "email".
// On first run, OWNER_EMAIL becomes the first team member; everyone else is added in Settings > Team.
// Links work once, for 20 minutes; sessions last 30 days in an HttpOnly cookie. Only token hashes are stored.
import { sendEmail, emailHtml, sha256, randomToken } from "./portal.js";
import { BRAND } from "./brand.js";
import { bearer, hasBearer, newCode, useCode, sendCode, newBearer, TOKEN_MS, tellOffice } from "./appauth.js";

const LINK_MIN = 20, SESSION_DAYS = 30, LINKS_PER_HOUR = 5, COOKIE = "kh_staff";
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const iso = (ms = Date.now()) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");
const json = (body, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers } });
const cookieValue = (request) => { const m = (request.headers.get("cookie") || "").match(/(?:^|;\s*)kh_staff=([a-f0-9]{64})/); return m ? m[1] : null; };
const setCookie = (value, maxAge) => `${COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
// The app's sign-in calls: JSON, small. They set no cookie and answer only in the response, so any origin may make them.
async function appJson(request) {
  if (!(request.headers.get("content-type") || "").includes("application/json")) return null;
  if (Number(request.headers.get("content-length") || 0) > 400) return null;
  return request.json().catch(() => null);
}
const cleanEmail = (v) => String(v || "").trim().toLowerCase().slice(0, 200);

export const signInMode = (env) => String(env.STAFF_SIGNIN || (env.ACCESS_AUD ? "access" : "email")).toLowerCase() === "email" ? "email" : "access";

// The first time anyone asks for a link, OWNER_EMAIL is added as the owner (only while the team is empty).
async function ensureOwner(env) {
  const owner = cleanEmail(env.OWNER_EMAIL);
  if (!owner || !EMAIL.test(owner)) return;
  const n = await env.DB.prepare(`SELECT COUNT(*) AS n FROM staff_users`).first();
  if (!n.n) await env.DB.prepare(`INSERT INTO staff_users (email, name, role, added_by, added_at) VALUES (?, '', 'owner', 'setup', ?)`).bind(owner, iso()).run();
}

// The signed-in staff member for this request, or null.
// The iPhone app sends "Authorization: Bearer <token>" instead of the cookie; then only the token counts.
export async function staffSession(request, env) {
  const v = hasBearer(request) ? bearer(request) : cookieValue(request);
  if (!v) return null;
  const r = await env.DB.prepare(
    `SELECT u.email, u.role FROM staff_sessions s JOIN staff_users u ON u.email = s.email
      WHERE s.token_hash = ? AND s.expires_at > ? AND u.removed_at IS NULL`).bind(await sha256(v), iso()).first();
  return r ? { email: r.email, role: r.role } : null;
}

// Pages anyone may load without signing in: the sign-in page and the files it needs.
export const openPath = (p) => p === "/signin" || p === "/signin.html" || /\.(css|js|png|svg|ico|woff2|webmanifest|txt)$/.test(p);

const confirmPage = (t) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><title>Sign in · Keeps House</title><link rel="stylesheet" href="/new.css"><link rel="stylesheet" href="/clean.css">
<style>.si{min-height:100dvh;display:grid;place-items:center;padding:24px}.si-card{width:100%;max-width:400px}.si-card .kh-mark{font-size:30px}
.si-card h1{font-size:28px;letter-spacing:-.03em;margin:28px 0 8px}.si-card p{color:var(--mute,#6B716D);margin:0 0 20px}
.si-card button{width:100%;height:48px;border:0;border-radius:99px;background:var(--ink,#111614);color:#fff;font:600 16px/1 inherit;cursor:pointer}</style></head>
<body><main class="si"><div class="si-card"><span class="kh-mark" aria-label="Keeps House">keeps<svg viewBox="0 0 20 20" aria-hidden="true" focusable="false"><path d="M10 1.6 18.4 8.6V17a1.6 1.6 0 0 1-1.6 1.6H3.2A1.6 1.6 0 0 1 1.6 17V8.6Z"/></svg></span>
<h1>Sign in</h1><p>Press the button to finish signing in on this device.</p>
<form method="post" action="/auth/link"><input type="hidden" name="t" value="${t}"><button type="submit">Sign in</button></form></div></main></body></html>`;

// Sign-in, link and sign-out. Returns a Response, or null when the path isn't one of these.
export async function staffAuthRoutes(request, env, url) {
  if (url.pathname === "/api/staff/login" && request.method === "POST") {
    await ensureOwner(env);
    const b = await request.json().catch(() => ({}));
    const email = cleanEmail(b.email);
    if (!EMAIL.test(email)) return json({ error: "Check the email address." }, 400);
    if (!env.RESEND_API_KEY && env.PORTAL_DEV !== "1") return json({ error: "Email isn't set up yet." }, 503);
    const u = await env.DB.prepare(`SELECT email FROM staff_users WHERE email = ? AND removed_at IS NULL`).bind(email).first();
    if (u) {
      const recent = await env.DB.prepare(`SELECT COUNT(*) AS n FROM staff_links WHERE email = ? AND created_at > ?`).bind(email, iso(Date.now() - 3600e3)).first();
      if (recent.n < LINKS_PER_HOUR) {
        const tok = randomToken();
        await env.DB.prepare(`INSERT INTO staff_links (token_hash, email, created_at, expires_at) VALUES (?, ?, ?, ?)`)
          .bind(await sha256(tok), email, iso(), iso(Date.now() + LINK_MIN * 60e3)).run();
        const link = `${url.origin}/auth/link?t=${tok}`;
        const line = `Here's your link to sign in to ${BRAND.name} on Keeps House. It works for ${LINK_MIN} minutes and only once.`;
        const after = ["If you didn't ask for this, you can ignore it. No one can sign in without this email."];
        try {
          await sendEmail(env, { to: email, subject: "Your Keeps House sign-in link",
            text: `${line}\n\nSign in: ${link}\n\n${after[0]}`, html: emailHtml([line], "Sign in", link, after) });
        } catch (e) { console.log("staff link email", e.message); return json({ error: "Couldn't send the email. Try again in a minute." }, 502); }
      }
    }
    // The same answer whether or not the address is on the team, so the form can't be used to find staff emails.
    return json({ ok: true });
  }
  // Opening the link only shows a "Sign in" button; pressing it (a POST) spends the link. Email scanners that
  // open links before the person does (Outlook Safe Links and the like) can't use it up.
  if (url.pathname === "/auth/link" && request.method === "GET") {
    const t = url.searchParams.get("t") || "";
    const bad = () => Response.redirect(`${url.origin}/signin?e=link`, 302);
    if (!/^[a-f0-9]{64}$/.test(t)) return bad();
    const row = await env.DB.prepare(`SELECT expires_at, used_at FROM staff_links WHERE token_hash = ?`).bind(await sha256(t)).first();
    if (!row || row.used_at || row.expires_at < iso()) return bad();
    return new Response(confirmPage(t), { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer", "x-robots-tag": "noindex" } });
  }
  if (url.pathname === "/auth/link" && request.method === "POST") {
    const form = await request.formData().catch(() => null);
    const t = String((form && form.get("t")) || "");
    const bad = () => Response.redirect(`${url.origin}/signin?e=link`, 303);
    if (!/^[a-f0-9]{64}$/.test(t)) return bad();
    const h = await sha256(t);
    const row = await env.DB.prepare(`SELECT email, expires_at, used_at FROM staff_links WHERE token_hash = ?`).bind(h).first();
    if (!row || row.used_at || row.expires_at < iso()) return bad();
    const u = await env.DB.prepare(`SELECT email FROM staff_users WHERE email = ? AND removed_at IS NULL`).bind(row.email).first();
    if (!u) return bad();
    const sess = randomToken();
    await env.DB.batch([
      env.DB.prepare(`UPDATE staff_links SET used_at = ? WHERE token_hash = ?`).bind(iso(), h),
      env.DB.prepare(`INSERT INTO staff_sessions (token_hash, email, created_at, expires_at) VALUES (?, ?, ?, ?)`)
        .bind(await sha256(sess), row.email, iso(), iso(Date.now() + SESSION_DAYS * 864e5)),
    ]);
    return new Response(null, { status: 303, headers: { location: "/", "set-cookie": setCookie(sess, SESSION_DAYS * 86400), "cache-control": "no-store" } });
  }
  // ---------- The iPhone app: an emailed 6-digit code traded for a bearer token ----------
  if (url.pathname === "/api/staff/app/login" && request.method === "POST") {
    await ensureOwner(env);
    const b = await appJson(request); if (!b) return json({ error: "send JSON" }, 415);
    const email = cleanEmail(b.email);
    if (!EMAIL.test(email)) return json({ error: "Check the email address." }, 400);
    // Checked before the lookup, so the answer never depends on whether the email is on the team.
    if (!env.RESEND_API_KEY && env.PORTAL_DEV !== "1") return json({ error: "Email isn't set up yet." }, 503);
    const u = await env.DB.prepare(`SELECT email FROM staff_users WHERE email = ? AND removed_at IS NULL`).bind(email).first();
    let dev = null;
    if (u) {
      const code = await newCode(env, `staff:${email}`, LINKS_PER_HOUR, 60);
      if (code) {
        try { const r = await sendCode(env, email, code); if (r.dev) dev = code; }
        catch (e) { console.log("app code email", e.message); return json({ error: "Couldn't send the email. Try again in a minute." }, 502); }
      }
    }
    return json({ ok: true, ...(dev ? { dev_code: dev } : {}) });
  }
  if (url.pathname === "/api/staff/app/auth" && request.method === "POST") {
    const b = await appJson(request); if (!b) return json({ error: "send JSON" }, 415);
    const email = cleanEmail(b.email), code = String(b.code || "").replace(/\D/g, "");
    const u = EMAIL.test(email) && await env.DB.prepare(`SELECT email, role FROM staff_users WHERE email = ? AND removed_at IS NULL`).bind(email).first();
    if (!u || !(await useCode(env, `staff:${email}`, code))) return json({ error: "That code isn't right or has expired. Ask for a new one." }, 401);
    const tok = newBearer(), expires = iso(Date.now() + TOKEN_MS);
    await env.DB.prepare(`INSERT INTO staff_sessions (token_hash, email, created_at, expires_at) VALUES (?, ?, ?, ?)`).bind(await sha256(tok), email, iso(), expires).run();
    return json({ token: tok, expires_at: expires, role: u.role });
  }
  if (url.pathname === "/api/staff/app/logout" && request.method === "POST") {
    const v = bearer(request);
    if (v) await env.DB.prepare(`DELETE FROM staff_sessions WHERE token_hash = ?`).bind(await sha256(v)).run();
    return json({ ok: true });
  }
  if (url.pathname === "/api/staff/logout" && request.method === "POST") {
    const v = cookieValue(request);
    if (v) await env.DB.prepare(`DELETE FROM staff_sessions WHERE token_hash = ?`).bind(await sha256(v)).run();
    return json({ ok: true }, 200, { "set-cookie": setCookie("", 0) });
  }
  return null;
}

// Settings > Team, for signed-in staff. Returns a Response, or null.
export async function teamRoutes(request, env, url, user) {
  // Close my account (App Store requirement): removes this person from the team and signs them out everywhere.
  // Records they made stay. The last owner can't close theirs, or no one could run this Keeps House.
  if (url.pathname === "/api/staff/app/delete-account" && request.method === "POST") {
    const b = await request.json().catch(() => ({}));
    if (b.confirm !== true) return json({ error: "Please confirm you want to close your account." }, 400);
    const me = cleanEmail(user.email);
    const row = me && await env.DB.prepare(`SELECT role FROM staff_users WHERE email = ? AND removed_at IS NULL`).bind(me).first();
    if (!row) return json({ error: "That account isn't on the team." }, 404);
    if (row.role === "owner") {
      const others = await env.DB.prepare(`SELECT COUNT(*) AS n FROM staff_users WHERE role = 'owner' AND removed_at IS NULL AND email <> ?`).bind(me).first();
      if (!others.n) return json({ error: "You're the only admin, so this account can't be closed here. Add another admin to the team first." }, 409);
    }
    await env.DB.batch([
      env.DB.prepare(`UPDATE staff_users SET removed_at = ? WHERE email = ?`).bind(iso(), me),
      env.DB.prepare(`DELETE FROM staff_sessions WHERE email = ?`).bind(me),
      env.DB.prepare(`DELETE FROM app_codes WHERE who = ?`).bind(`staff:${me}`),
    ]);
    await tellOffice(env, `Team member closed their account: ${me}`, [`${me} closed their Keeps House account from the app and can no longer sign in.`, "", "Add them again in Settings > Team if that was a mistake."]);
    return json({ ok: true });
  }
  if (url.pathname.startsWith("/api/staff") && user.role === "maintenance") return json({ error: "You have access to repairs only. Ask an admin for more." }, 403);
  if (url.pathname === "/api/staff" && request.method === "GET") {
    const { results } = await env.DB.prepare(`SELECT email, name, role, added_at FROM staff_users WHERE removed_at IS NULL ORDER BY added_at`).all();
    return json({ staff: results, me: user.email || "", mode: signInMode(env) });
  }
  if (url.pathname === "/api/staff" && request.method === "POST") {
    const b = await request.json().catch(() => ({}));
    const email = cleanEmail(b.email), name = String(b.name || "").trim().slice(0, 100);
    const role = b.role === "maintenance" ? "maintenance" : "staff";
    if (!EMAIL.test(email)) return json({ error: "Check the email address." }, 400);
    // Re-adding someone sets their access again; an owner stays an owner.
    await env.DB.prepare(`INSERT INTO staff_users (email, name, role, added_by, added_at) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(email) DO UPDATE SET removed_at = NULL, name = excluded.name,
        role = CASE WHEN staff_users.role = 'owner' THEN 'owner' ELSE excluded.role END`).bind(email, name, role, user.email || "", iso()).run();
    return json({ ok: true });
  }
  if (url.pathname === "/api/staff/remove" && request.method === "POST") {
    const b = await request.json().catch(() => ({}));
    const email = cleanEmail(b.email);
    if (email === user.email) return json({ error: "You can't remove yourself." }, 400);
    const target = await env.DB.prepare(`SELECT role FROM staff_users WHERE email = ? AND removed_at IS NULL`).bind(email).first();
    if (!target) return json({ error: "That person isn't on the team." }, 404);
    if (target.role === "owner") {
      const others = await env.DB.prepare(`SELECT COUNT(*) AS n FROM staff_users WHERE role = 'owner' AND removed_at IS NULL AND email <> ?`).bind(email).first();
      if (!others.n) return json({ error: "Keep at least one owner." }, 400);
    }
    await env.DB.batch([
      env.DB.prepare(`UPDATE staff_users SET removed_at = ? WHERE email = ?`).bind(iso(), email),
      env.DB.prepare(`DELETE FROM staff_sessions WHERE email = ?`).bind(email),
    ]);
    return json({ ok: true });
  }
  return null;
}
