// the manager tenant rent portal: pay.example.com (pay2.example.com forwards to it).
// Tenants sign in with an emailed link, see what they owe, pay by bank (ACH, no fee) or card (fee shown),
// save payment methods and turn on autopay. Stripe holds every bank and card detail; this worker only
// keeps Stripe IDs. A payment that succeeds is written to the Keeps House rent ledger (payments), so the
// late list updates and the morning sync picks it up.
//
// Secrets (wrangler secret put): STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET, RESEND_API_KEY.
// Vars: STRIPE_PUBLISHABLE_KEY, PORTAL_HOSTS, MAIL_FROM, MAIL_REPLY_TO, CARD_PAYMENTS ("on"/"off"), CARD_FEE_BPS.

import { ownerApi } from "./owner.js";
import { bearer, hasBearer, newCode, useCode, sendCode, newBearer, TOKEN_MS, tellOffice } from "./appauth.js";
import { alertsFor } from "./alerts.js";
import { welcomeOpen, welcomeSubmit } from "./onboarding.js";
import { jobOpen, jobUpdate } from "./vendor.js";
import { syncUnit } from "./names.js";
import { easternDate, balanceRows, dueCents } from "./rent.js";
import { ledgerFor, addCharge, voidCharge, monthName } from "./ledger.js";
import { currentStatement } from "./statements.js";
import { thread, postMessage, docList, docFile, messagePhoto } from "./talk.js";
import { BRAND, foot, callOr, getBrand, logoResponse } from "./brand.js";
import { profileFor, confirmProfile } from "./profile.js";
import { lateFeeRule } from "./vendor.js";
import { doorNotices, joinRequests, decideJoin, joinOpen, joinSubmit } from "./door.js";

const SESSION_DAYS = 30;
const LOGIN_MIN = 20;              // a sign-in link from the sign-in page
const INVITE_DAYS = 7;             // a sign-in link in an invite
const MIN_PAY_CENTS = 100;
const MAX_PAY_CENTS = 1_000_000;   // $10,000
const COOKIE = "cpay";

const json = (body, status = 200, extra = {}) =>
  new Response(JSON.stringify(body), { status, headers: {
    "content-type": "application/json; charset=utf-8", "cache-control": "no-store",
    "x-robots-tag": "noindex, nofollow, noarchive", ...extra } });

const iso = (d = new Date()) => d.toISOString().replace(/\.\d{3}Z$/, "Z");
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
export const sha256 = async (s) => hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
export const randomToken = () => hex(crypto.getRandomValues(new Uint8Array(32)));
const street = (p) => String(p).replace(/\s+-\s+COM$/i, "");
const firstName = (n) => String(n || "").trim().split(/\s+/)[0] || "there";
const money = (c) => "$" + (c / 100).toLocaleString("en-US", { minimumFractionDigits: c % 100 ? 2 : 0, maximumFractionDigits: 2 });

export function isPortalHost(url, env) {
  const h = url.hostname;
  const hosts = String(env.PORTAL_HOSTS || "pay.example.com").split(",").map((s) => s.trim()).filter(Boolean);
  if (hosts.includes(h)) return true;
  return h.endsWith(".workers.dev");                                 // version previews: tenant side only
}

// ---------- Pages ----------
const STATIC_OK = /^\/(?:pay\/[\w.-]+|icons\/[\w.-]+|theme\.js|bubbles\.js|robots\.txt)$/;
const CSP = [
  "default-src 'self'", "script-src 'self' https://js.stripe.com",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com", "font-src https://fonts.gstatic.com",
  "img-src 'self' data: https://*.stripe.com", "connect-src 'self' https://api.stripe.com https://*.stripe.com",
  "frame-src https://js.stripe.com https://hooks.stripe.com https://*.stripe.com", "frame-ancestors 'none'",
  "base-uri 'self'", "form-action 'self'"
].join("; ");

function secure(res) {
  const out = new Response(res.body, res);
  out.headers.set("x-robots-tag", "noindex, nofollow, noarchive, nosnippet, noimageindex");
  out.headers.set("content-security-policy", CSP);
  out.headers.set("x-frame-options", "DENY");
  out.headers.set("x-content-type-options", "nosniff");
  out.headers.set("referrer-policy", "no-referrer");
  out.headers.set("permissions-policy", "camera=(), microphone=(), geolocation=(), payment=(self \"https://js.stripe.com\")");
  return out;
}

export async function portalFetch(request, env) {
  const url = new URL(request.url);
  const p = url.pathname;
  if (p === "/stripe/webhook" && request.method === "POST") return webhook(request, env);
  // Any older portal names listed after the first in PORTAL_HOSTS forward pages to the portal's address.
  // Only the listed old names forward; a customer's own connected address serves the portal as it is.
  const listed = String(env.PORTAL_HOSTS || "").split(",").map((x) => x.trim()).filter(Boolean), main = listed[0];
  if (main && listed.includes(url.hostname) && url.hostname !== main && (request.method === "GET" || request.method === "HEAD")) {
    return Response.redirect(`https://${main}${p}${url.search}`, 301);
  }
  if (p.startsWith("/oapi/")) return ownerApi(request, env, url);
  if (p.startsWith("/tapi/")) {
    if (p === "/tapi/brand" && request.method === "GET") return json(await getBrand(env));
    try { return await tenantApi(request, env, url); }
    catch (e) {
      if (!e.public) console.log("portal error", url.pathname, e.message);
      return json({ error: e.public || "Something went wrong. Try again in a minute." }, e.status || 500);
    }
  }
  if (request.method !== "GET" && request.method !== "HEAD") return json({ error: "not found" }, 404);
  if (p === "/brand/logo") return logoResponse(env);
  if (STATIC_OK.test(p)) return secure(await env.ASSETS.fetch(request));
  if (p === "/welcome") return secure(await env.ASSETS.fetch(new Request(new URL("/pay/welcome", url), request)));
  if (p === "/job") return secure(await env.ASSETS.fetch(new Request(new URL("/pay/job", url), request)));
  if (p === "/owner") return secure(await env.ASSETS.fetch(new Request(new URL("/pay/owner", url), request)));
  if (p === "/join") return secure(await env.ASSETS.fetch(new Request(new URL("/pay/join", url), request)));
  if (p === "/" || p === "/auth" || p === "/invite" || p === "/index.html") {
    return secure(await env.ASSETS.fetch(new Request(new URL("/pay/", url), request)));
  }
  return secure(new Response("Not found", { status: 404, headers: { "content-type": "text/plain" } }));
}

// ---------- Errors with a message safe to show tenants ----------
const fail = (msg, status = 400) => Object.assign(new Error(msg), { public: msg, status });

// Local dev (wrangler dev --local-upstream pay2.example.com) sees the page's origin as PORTAL_ORIGIN.
const sameOrigin = (request, url, env) => {
  const o = request.headers.get("origin");
  return o === url.origin || (env.PORTAL_DEV === "1" && !!env.PORTAL_ORIGIN && o === env.PORTAL_ORIGIN);
};
async function body(request, url, env, max = 4000, native = false) {
  // The iPhone app signs its requests with a bearer token instead of a cookie; those are checked against the token only.
  // `native`: the app's sign-in calls, which set no cookie and answer only in the response, so any origin may make them.
  if (!native && !hasBearer(request) && !sameOrigin(request, url, env)) throw fail("bad origin", 403);
  if (!(request.headers.get("content-type") || "").includes("application/json")) throw fail("send JSON", 415);
  if (Number(request.headers.get("content-length") || 0) > max) throw fail("too large", 413);
  try { return await request.json(); } catch { throw fail("bad JSON"); }
}

// ---------- Sessions ----------
function cookieToken(request) {
  const m = (request.headers.get("cookie") || "").match(new RegExp(`(?:^|;\\s*)${COOKIE}=([a-f0-9]{64})`));
  return m ? m[1] : null;
}
async function currentTenant(request, env) {
  if (hasBearer(request)) {
    const b = bearer(request);
    if (!b) return null;
    return env.DB.prepare(
      `SELECT t.* FROM portal_tokens k JOIN portal_tenants t ON t.id = k.tenant_id
        WHERE k.hash = ? AND k.kind = 'app' AND k.expires_at > ? AND t.active = 1`
    ).bind(await sha256(b), iso()).first();
  }
  const tok = cookieToken(request);
  if (!tok) return null;
  return env.DB.prepare(
    `SELECT t.* FROM portal_tokens k JOIN portal_tenants t ON t.id = k.tenant_id
      WHERE k.hash = ? AND k.kind = 'session' AND k.expires_at > ? AND t.active = 1`
  ).bind(await sha256(tok), iso()).first();
}
async function newToken(env, tenantId, kind, ms) {
  const tok = randomToken();
  await env.DB.prepare(`INSERT INTO portal_tokens (hash, tenant_id, kind, expires_at) VALUES (?, ?, ?, ?)`)
    .bind(await sha256(tok), tenantId, kind, iso(new Date(Date.now() + ms))).run();
  return tok;
}
const sessionCookie = (tok, maxAge) =>
  `${COOKIE}=${tok}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;

// ---------- Email (Resend) ----------
export function portalOrigin(env) {
  return env.PORTAL_ORIGIN || `https://${String(env.PORTAL_HOSTS || "pay.example.com").split(",")[0].trim()}`;
}
export async function sendEmail(env, { to, subject, text, html }) {
  if (!env.RESEND_API_KEY) {
    if (env.PORTAL_DEV === "1") { console.log(`[dev email] to ${to}: ${subject}\n${text}`); return { sent: false, dev: true }; }
    throw fail("Email isn't set up yet.", 503);
  }
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, "content-type": "application/json" },
    body: JSON.stringify({ from: env.MAIL_FROM || `${BRAND.name} <rent@example.com>`, to: Array.isArray(to) ? to : [to], subject, text, html,
      ...((BRAND.email || env.MAIL_REPLY_TO) ? { reply_to: BRAND.email || env.MAIL_REPLY_TO } : {}) })
  });
  if (!res.ok) { console.log("resend", res.status, await res.text()); throw fail("Couldn't send the email. Try again in a minute.", 502); }
  return { sent: true };
}
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
export function emailHtml(lines, button, link, after) {
  return `<!doctype html><html><body style="margin:0;background:#ECEAE4;font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;color:#12201A">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" style="max-width:480px;background:#FBFAF7;border-radius:22px;padding:32px" cellpadding="0" cellspacing="0"><tr><td>
<p style="margin:0 0 20px;font-size:13px;letter-spacing:.08em;text-transform:uppercase;color:#7F8780">${esc(BRAND.name)}</p>
${lines.map((l) => `<p style="margin:0 0 14px;font-size:16px;line-height:1.5">${esc(l)}</p>`).join("")}
<p style="margin:24px 0"><a href="${esc(link)}" style="display:inline-block;background:#0F251C;color:#F1F5F1;text-decoration:none;font-weight:600;padding:14px 26px;border-radius:999px">${esc(button)}</a></p>
${after.map((l) => `<p style="margin:0 0 10px;font-size:14px;line-height:1.5;color:#4C5751">${esc(l)}</p>`).join("")}
<p style="margin:20px 0 0;font-size:12px;line-height:1.5;color:#9AA19B">${esc(foot())}</p>
</td></tr></table></td></tr></table></body></html>`;
}
// Tenant-facing words. No card or fee wording while cards are off.
const host = (link) => new URL(link).host;
export const COPY = {
  invite: (t, link) => ({
    subject: `Your ${BRAND.name} rent account is ready`,
    text: `Hi ${firstName(t.name)},\n\nYou can now pay rent for ${t.unit} online. Use the link below to sign in for the first time. The link works for ${INVITE_DAYS} days.\n\nOpen my account: ${link}\n\nAfter that, go to ${host(link)} any time and enter this email address to get a new sign-in link. Paying from your bank account is free.\n\nQuestions? Reply to this email${callOr()}.\n\n${foot()}`,
    html: emailHtml([`Hi ${firstName(t.name)},`, `You can now pay rent for ${t.unit} online. Use the button below to sign in for the first time. The link works for ${INVITE_DAYS} days.`],
      "Open my account", link,
      [`After that, go to ${host(link)} any time and enter this email address to get a new sign-in link. Paying from your bank account is free.`,
       `Questions? Reply to this email${callOr()}.`])
  }),
  login: (t, link) => ({
    subject: `Your sign-in link for ${BRAND.name} rent`,
    text: `Here's your link to sign in to ${host(link)}. It works for ${LOGIN_MIN} minutes and only once.\n\nSign in: ${link}\n\nIf you didn't ask for this, you can ignore it; no one can sign in without this email.\n\n${foot()}`,
    html: emailHtml([`Here's your link to sign in to ${host(link)}. It works for ${LOGIN_MIN} minutes and only once.`], "Sign in", link,
      ["If you didn't ask for this, you can ignore it; no one can sign in without this email."])
  }),
  failed: (t, amount, reason, link, on) => {
    const when = new Date(on || Date.now()).toLocaleDateString("en-US", { month: "long", day: "numeric", timeZone: "America/New_York" });
    const lines = [`Hi ${firstName(t.name)},`, `Your payment of ${money(amount)} for ${t.unit}, made on ${when}, didn't go through.`];
    if (reason) lines.push(`The bank said: ${reason}`);
    lines.push(`Please try again at ${host(link)}, or reply to this email or ${callOr().replace(" or ", " or ")} and we'll help.`);
    return { subject: "Your rent payment didn't go through",
      text: `${lines.join("\n\n")}\n\nPay rent: ${link}\n\n${foot()}`,
      html: emailHtml(lines, "Pay rent", link, []) };
  }
};
// Plain-words reason for a failed payment: Stripe's own message, never a raw code.
const plainReason = (err) => {
  const m = String(err?.message || "").trim();
  return m && !/^[a-z_]+$/.test(m) ? m.replace(/\.$/, "") + "." : "";
};

// ---------- Stripe ----------
function form(obj, prefix = "", out = []) {
  for (const [k, v] of Object.entries(obj)) {
    if (v == null) continue;
    const key = prefix ? `${prefix}[${k}]` : k;
    if (Array.isArray(v)) v.forEach((x, i) => (typeof x === "object" ? form(x, `${key}[${i}]`, out) : out.push([`${key}[${i}]`, String(x)])));
    else if (typeof v === "object") form(v, key, out);
    else out.push([key, String(v)]);
  }
  return out;
}
const stripeReady = (env) => !!env.STRIPE_SECRET_KEY && !!env.STRIPE_PUBLISHABLE_KEY;
async function stripe(env, method, path, params, idem) {
  if (!env.STRIPE_SECRET_KEY) throw fail("Online payments aren't switched on yet.", 503);
  const qs = params ? new URLSearchParams(form(params)).toString() : "";
  const res = await fetch((env.STRIPE_API_BASE || "https://api.stripe.com") + path + (method === "GET" && qs ? `?${qs}` : ""), {
    method,
    headers: { authorization: `Bearer ${env.STRIPE_SECRET_KEY}`, "content-type": "application/x-www-form-urlencoded",
      ...(idem ? { "idempotency-key": idem } : {}),
      // Local tests only: the Stripe CLI's sandbox login needs the sandbox account named on each call.
      ...(env.PORTAL_DEV === "1" && env.STRIPE_CONTEXT ? { "stripe-context": env.STRIPE_CONTEXT } : {}) },
    body: method === "GET" ? undefined : qs
  });
  const j = await res.json().catch(() => ({}));
  if (!res.ok) { const e = new Error(j.error?.message || `Stripe ${res.status}`); e.stripe = j.error || {}; e.status = res.status; throw e; }
  return j;
}
const cardsOn = (env) => String(env.CARD_PAYMENTS || "off") === "on";
const feeBps = (env) => Number(env.CARD_FEE_BPS || 290);
// Card fee: credit cards only (card rules don't allow a surcharge on debit or prepaid), passed to the tenant.
const feeFor = (env, pm, rent) => (pm.type === "card" && pm.card?.funding === "credit" ? Math.round((rent * feeBps(env)) / 10000) : 0);
function label(pm) {
  if (pm.type === "us_bank_account") return `${pm.us_bank_account?.bank_name || "Bank"} ••${pm.us_bank_account?.last4 || ""}`;
  if (pm.type === "card") return `${cap(pm.card?.brand || "Card")} ••${pm.card?.last4 || ""}`;
  return pm.type;
}
const cap = (s) => (s === "amex" ? "Amex" : s.charAt(0).toUpperCase() + s.slice(1));

// A customer id saved in one Stripe mode (sandbox) doesn't exist in the other (live). Treat it as missing.
const gone = (e) => e?.stripe?.code === "resource_missing" || e?.status === 404;
async function dropCustomer(env, t) {
  await env.DB.prepare(`UPDATE portal_tenants SET stripe_customer = NULL, autopay_pm = NULL WHERE id = ?`).bind(t.id).run();
  t.stripe_customer = null; t.autopay_pm = null;
}
// Date of birth: a real YYYY-MM-DD date, in the past, within the last 120 years.
export function validDob(v) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(v + "T12:00:00Z");
  if (isNaN(d) || d.toISOString().slice(0, 10) !== v) return false;
  const now = new Date(); return d < now && now.getUTCFullYear() - d.getUTCFullYear() <= 120;
}
async function ensureCustomer(env, t) {
  if (t.stripe_customer) {
    try {
      const have = await stripe(env, "GET", `/v1/customers/${t.stripe_customer}`);
      if (!have.deleted) return t.stripe_customer;
    } catch (e) { if (!gone(e)) throw e; }
    await dropCustomer(env, t);
  }
  const mode = String(env.STRIPE_PUBLISHABLE_KEY || "").startsWith("pk_live_") ? "live" : "test";
  const c = await stripe(env, "POST", "/v1/customers",
    { email: t.email, name: t.name, metadata: { tenant_id: t.id, property: t.property, unit: t.unit } }, `cus-${t.id}-${mode}`);
  await env.DB.prepare(`UPDATE portal_tenants SET stripe_customer = ? WHERE id = ?`).bind(c.id, t.id).run();
  t.stripe_customer = c.id;
  return c.id;
}
async function methodsOf(env, t) {
  if (!t.stripe_customer || !env.STRIPE_SECRET_KEY) return [];
  const types = cardsOn(env) ? ["us_bank_account", "card"] : ["us_bank_account"];
  const out = [];
  for (const type of types) {
    let r;
    try { r = await stripe(env, "GET", `/v1/customers/${t.stripe_customer}/payment_methods`, { type, limit: 10 }); }
    catch (e) { if (gone(e)) { await dropCustomer(env, t); return []; } throw e; }
    out.push(...r.data);
  }
  return out;
}
async function ownMethod(env, t, pmId) {
  if (!/^pm_[A-Za-z0-9]+$/.test(String(pmId || ""))) throw fail("Pick how you want to pay.");
  const pm = await stripe(env, "GET", `/v1/payment_methods/${pmId}`);
  if (!t.stripe_customer || pm.customer !== t.stripe_customer) throw fail("Pick how you want to pay.");
  if (pm.type === "card" && !cardsOn(env)) throw fail("Cards aren't accepted right now. Use a bank account.");
  return pm;
}

// ---------- What a tenant owes now ----------
async function account(env, t) {
  const { rows, today } = await balanceRows(env, t.property, t.unit);
  const r = rows[0] || { rent_cents: 0, paid_month_cents: 0, set: false, tenant: t.name };
  const { results: pp } = await env.DB.prepare(
    `SELECT id, rent_cents, fee_cents, method_type, method_label, status, failure, autopay, created_at, updated_at, ledger_id
       FROM portal_payments WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 36`).bind(t.id).all();
  const processing = pp.filter((x) => x.status === "processing" && !x.ledger_id).reduce((a, x) => a + x.rent_cents, 0);
  const due = Math.max(0, dueCents(r) - processing);
  return { r, today, pp, processing, due };
}

// ---------- Tenant API ----------
// Staff preview of a tenant's portal (Keeps House only, behind Access): read-only, nothing is marked read, no actions.
export async function tenantPreview(request, env, url, property, unit) {
  if (request.method !== "GET") return json({ error: "This is a preview. Actions are off." }, 405);
  const cur = await env.DB.prepare(`SELECT tenant FROM tenants WHERE property = ? AND unit = ?`).bind(property, unit).first();
  if (!cur) return json({ error: "No current tenant in that unit." }, 404);
  const acct = await env.DB.prepare(`SELECT * FROM portal_tenants WHERE property = ? AND unit = ? AND active = 1 ORDER BY last_login_at DESC LIMIT 1`).bind(property, unit).first();
  const t = acct || { id: null, email: "", name: cur.tenant, property, unit, stripe_customer: null, autopay_pm: null, active: 1 };
  const inner = new URL(url); inner.pathname = url.pathname.replace(/^\/api\/preview/, "");
  try { return await tenantApi(request, env, inner, t); }
  catch (e) { return json({ error: e.public || "Couldn't load the preview." }, e.status || 500); }
}

async function tenantApi(request, env, url, preview = null) {
  const route = `${request.method} ${url.pathname}`;
  if (preview && request.method !== "GET") throw fail("This is a preview. Actions are off.", 405);

  // New-tenant welcome form: the link's token is the only key (no account yet).
  if (!preview && route === "POST /tapi/welcome/open") return json(await welcomeOpen(env, await body(request, url, env, 200)));
  if (!preview && route === "POST /tapi/welcome/submit") return json(await welcomeSubmit(env, await body(request, url, env, 8000)));
  // The vendor's work order page: the link's token is the only key.
  // Door notice: the code from the paper under the door is the only key (no account yet).
  if (!preview && route === "POST /tapi/join/open") return json(await joinOpen(env, await body(request, url, env, 200)));
  if (!preview && route === "POST /tapi/join") return json(await joinSubmit(env, await body(request, url, env, 600)));
  if (!preview && route === "POST /tapi/job/open") return json(await jobOpen(env, await body(request, url, env, 200)));
  if (!preview && route === "POST /tapi/job/note") return json(await jobUpdate(env, await body(request, url, env, 7_000_000), false));
  if (!preview && route === "POST /tapi/job/done") return json(await jobUpdate(env, await body(request, url, env, 7_000_000), true));

  // ---------- Personal invite link: one link per tenant, works once, 14 days; making a new one cancels
  // the old. The link alone never signs anyone in: a 6-digit code goes to the email on file (or one they enter when we
  // have none), then the first sign-in details screen. Before a code is checked, the page shows only the building and unit.
  if (!preview && route.startsWith("POST /tapi/invite/")) {
    const b = await body(request, url, env, 600);
    const tok = String(b.token || "");
    const gone = () => fail(`This link has expired. Ask ${BRAND.short} for a new one.`, 410);
    if (!/^[a-f0-9]{64}$/.test(tok)) throw gone();
    const hash = await sha256(tok);
    const row = await env.DB.prepare(`SELECT tenant_id FROM portal_tokens WHERE hash = ? AND kind = 'invite' AND used_at IS NULL AND expires_at > ?`).bind(hash, iso()).first();
    if (!row || !row.tenant_id.startsWith("unit:")) throw gone();
    const [property, unit] = decodeURIComponent(row.tenant_id.slice(5)).split("|");
    const cur = await env.DB.prepare(`SELECT tenant FROM tenants WHERE property = ? AND unit = ?`).bind(property, unit).first();
    if (!cur) throw gone();
    const lz = await env.DB.prepare(`SELECT email FROM leases WHERE property = ? AND unit = ?`).bind(property, unit).first().catch(() => null);
    const acct = await env.DB.prepare(`SELECT * FROM portal_tenants WHERE property = ? AND unit = ? AND active = 1 ORDER BY created_at LIMIT 1`).bind(property, unit).first().catch(() => null);
    const onFile = String((acct && acct.email) || (lz && lz.email) || "").toLowerCase();
    const hint = (e) => { const [u, d] = e.split("@"); return `${u.slice(0, 1)}•••@${d}`; };
    if (route === "POST /tapi/invite/open") return json({ street: street(property), unit, email_hint: onFile ? hint(onFile) : null });
    const typed = String(b.email || "").trim().toLowerCase();
    const email = onFile || typed;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200) throw fail("Enter your email address.");
    if (!onFile) { const other = await env.DB.prepare(`SELECT property, unit FROM portal_tenants WHERE email = ?`).bind(email).first(); if (other && (other.property !== property || other.unit !== unit)) throw fail(`That email is already used for another home. Contact ${BRAND.name}.`); }
    const who = `invite:${hash.slice(0, 32)}:${email}`;
    if (route === "POST /tapi/invite/code") {
      const code = await newCode(env, who);
      if (!code) throw fail("We just sent a code. Check your email, or wait 15 minutes and try again.", 429);
      const r = await sendEmail(env, { to: email, subject: `Your ${BRAND.short} code: ${code}`,
        text: `Your code to finish setting up your ${BRAND.short} rent account is ${code}. It works for 15 minutes.\n\nDon't share this code with anyone. If you didn't ask for it, you can ignore this email.\n\n${foot()}`,
        html: emailHtml([`Your code to finish setting up your ${BRAND.short} rent account is:`, code, "It works for 15 minutes."], "Open the rent portal", portalOrigin(env), ["Don't share this code with anyone. If you didn't ask for it, you can ignore this email."]) });
      return json({ ok: true, ...(r.dev ? { dev_code: code } : {}) });
    }
    if (route === "POST /tapi/invite/verify") {
      if (!(await useCode(env, who, String(b.code || "").replace(/\D/g, "")))) throw fail("That code isn't right or has expired. Ask for a new one.", 401);
      const used = await env.DB.prepare(`UPDATE portal_tokens SET used_at = ? WHERE hash = ? AND used_at IS NULL`).bind(iso(), hash).run();
      if (!used.meta.changes) throw gone();
      let id = acct && acct.email === email ? acct.id : null;
      if (!id) {
        const ex = await env.DB.prepare(`SELECT id FROM portal_tenants WHERE email = ?`).bind(email).first();
        id = ex ? ex.id : `T-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
        if (!ex) await env.DB.prepare(`INSERT INTO portal_tenants (id, email, name, property, unit, created_by, invited_at) VALUES (?, ?, ?, ?, ?, 'invite-link', ?)`).bind(id, email, cur.tenant, property, unit, iso()).run();
        else await env.DB.prepare(`UPDATE portal_tenants SET active = 1 WHERE id = ?`).bind(id).run();
        if (!onFile) await env.DB.prepare(`UPDATE leases SET email = ? WHERE property = ? AND unit = ? AND (email IS NULL OR email = '')`).bind(email, property, unit).run().catch(() => {});
      }
      const session = await newToken(env, id, "session", SESSION_DAYS * 864e5);
      await env.DB.prepare(`UPDATE portal_tenants SET last_login_at = ? WHERE id = ?`).bind(iso(), id).run();
      return json({ ok: true }, 200, { "set-cookie": sessionCookie(session, SESSION_DAYS * 86400) });
    }
    throw fail("not found", 404);
  }

  if (route === "POST /tapi/login") {
    const b = await body(request, url, env);
    const email = String(b.email || "").trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200) throw fail("Enter your email address.");
    const t = await env.DB.prepare(`SELECT * FROM portal_tenants WHERE email = ? AND active = 1`).bind(email).first();
    // Trace for support, no email address in the log: whether an account matched, and its id.
    console.log("portal login", t ? `match ${t.id}` : "no match", url.hostname);
    let dev = null;
    if (t) {
      const recent = await env.DB.prepare(
        `SELECT COUNT(*) AS n FROM portal_tokens WHERE tenant_id = ? AND kind = 'login' AND created_at > ?`
      ).bind(t.id, iso(new Date(Date.now() - 15 * 60e3))).first();
      if (recent.n < 3) {
        const tok = await newToken(env, t.id, "login", LOGIN_MIN * 60e3);
        const link = `${env.PORTAL_DEV === "1" && env.PORTAL_ORIGIN ? env.PORTAL_ORIGIN : url.origin}/auth#${tok}`;
        const r = await sendEmail(env, { to: t.email, ...COPY.login(t, link) });
        if (r.dev) dev = link;
      }
    }
    // Same answer whether or not the email is on file, so the page can't be used to look up tenants.
    return json({ ok: true, ...(dev ? { dev_link: dev } : {}) });
  }

  if (route === "POST /tapi/auth") {
    const b = await body(request, url, env);
    const tok = String(b.token || "");
    if (!/^[a-f0-9]{64}$/.test(tok)) throw fail("That link isn't valid. Request a new one.", 401);
    const hash = await sha256(tok);
    const row = await env.DB.prepare(
      `SELECT k.tenant_id FROM portal_tokens k JOIN portal_tenants t ON t.id = k.tenant_id
        WHERE k.hash = ? AND k.kind = 'login' AND k.used_at IS NULL AND k.expires_at > ? AND t.active = 1`
    ).bind(hash, iso()).first();
    if (!row) throw fail("That link has expired or was already used. Request a new one.", 401);
    const used = await env.DB.prepare(`UPDATE portal_tokens SET used_at = ? WHERE hash = ? AND used_at IS NULL`).bind(iso(), hash).run();
    if (!used.meta.changes) throw fail("That link has expired or was already used. Request a new one.", 401);
    const session = await newToken(env, row.tenant_id, "session", SESSION_DAYS * 864e5);
    await env.DB.prepare(`UPDATE portal_tenants SET last_login_at = ? WHERE id = ?`).bind(iso(), row.tenant_id).run();
    return json({ ok: true }, 200, { "set-cookie": sessionCookie(session, SESSION_DAYS * 86400) });
  }

  // ---------- The iPhone app: sign in with an emailed 6-digit code, then a bearer token ----------
  if (route === "POST /tapi/app/login") {
    const b = await body(request, url, env, 400, true);
    const email = String(b.email || "").trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200) throw fail("Enter your email address.");
    // Checked before the lookup, so the answer never depends on whether the email is on file.
    if (!env.RESEND_API_KEY && env.PORTAL_DEV !== "1") throw fail("Email isn't set up yet.", 503);
    const t = await env.DB.prepare(`SELECT id, email FROM portal_tenants WHERE email = ? AND active = 1`).bind(email).first();
    console.log("app login", t ? `match ${t.id}` : "no match", url.hostname);
    let dev = null;
    if (t) {
      const code = await newCode(env, `tenant:${t.id}`);
      if (code) { const r = await sendCode(env, t.email, code); if (r.dev) dev = code; }
    }
    // Same answer whether or not the email is on file.
    return json({ ok: true, ...(dev ? { dev_code: dev } : {}) });
  }
  if (route === "POST /tapi/app/auth") {
    const b = await body(request, url, env, 400, true);
    const email = String(b.email || "").trim().toLowerCase(), code = String(b.code || "").replace(/\D/g, "");
    const t = email && await env.DB.prepare(`SELECT id FROM portal_tenants WHERE email = ? AND active = 1`).bind(email).first();
    if (!t || !(await useCode(env, `tenant:${t.id}`, code))) throw fail("That code isn't right or has expired. Ask for a new one.", 401);
    const tok = newBearer(), expires = iso(new Date(Date.now() + TOKEN_MS));
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO portal_tokens (hash, tenant_id, kind, expires_at) VALUES (?, ?, 'app', ?)`).bind(await sha256(tok), t.id, expires),
      env.DB.prepare(`UPDATE portal_tenants SET last_login_at = ? WHERE id = ?`).bind(iso(), t.id),
    ]);
    return json({ token: tok, expires_at: expires });
  }
  if (route === "POST /tapi/app/logout") {
    const b = bearer(request);
    if (b) await env.DB.prepare(`DELETE FROM portal_tokens WHERE hash = ? AND kind = 'app'`).bind(await sha256(b)).run();
    return json({ ok: true });
  }

  if (route === "POST /tapi/logout") {
    await body(request, url, env);
    const tok = cookieToken(request);
    if (tok) await env.DB.prepare(`DELETE FROM portal_tokens WHERE hash = ?`).bind(await sha256(tok)).run();
    return json({ ok: true }, 200, { "set-cookie": sessionCookie("", 0) });
  }

  // The app's start-up call: who runs this portal and what it offers. Answers signed in or not (the sign-in screen
  // shows the company name); signed_in tells the app whether its token still works.
  if (route === "GET /tapi/app/config") {
    const who = await currentTenant(request, env);
    return json({ ...appCommon(env), role: "tenant", signed_in: !!who,
      me: who ? { name: who.name, email: who.email, building: street(who.property), unit: who.unit } : null,
      features: { pay: stripeReady(env), cards: stripeReady(env) && cardsOn(env), autopay: stripeReady(env), repairs: true, messages: true, documents: true, alerts: true } });
  }

  const t = preview || await currentTenant(request, env);
  if (!t) return json({ error: "signed out" }, 401);

  // Close my account (required for the App Store): signs out everywhere and removes the login. The lease, ledger and
  // payments stay with the landlord, who is told. The email is released, so the landlord can invite them again later.
  if (route === "POST /tapi/app/delete-account") {
    const b = await body(request, url, env, 200);
    if (b.confirm !== true) throw fail("Please confirm you want to close your account.");
    await env.DB.batch([
      env.DB.prepare(`UPDATE portal_tenants SET active = 0, autopay_pm = NULL, email = ? WHERE id = ?`).bind(`closed+${t.id.toLowerCase()}@account.invalid`, t.id),
      env.DB.prepare(`DELETE FROM portal_tokens WHERE tenant_id = ?`).bind(t.id),
      env.DB.prepare(`DELETE FROM app_codes WHERE who = ?`).bind(`tenant:${t.id}`),
    ]);
    console.log("tenant closed account", t.id);
    await tellOffice(env, `Tenant closed their rent account: ${t.name}`, [`${t.name} closed their rent portal account from the Keeps House app.`, "",
      `Unit: ${street(t.property)} · ${t.unit}`, "", "Their lease, ledger and payment records are unchanged. Autopay is off, and they're signed out everywhere.",
      "To give them access again, invite them from the Rent portal page."]);
    return json({ ok: true });
  }

  // Messages with the manager, and documents the manager shared. Both belong to the current tenancy of the unit.
  if (url.pathname.startsWith("/tapi/messages") || url.pathname.startsWith("/tapi/docs")) {
    const cur = await env.DB.prepare(`SELECT tenant FROM tenants WHERE property = ? AND unit = ?`).bind(t.property, t.unit).first();
    if (!cur) throw fail(`Your account isn't linked to a current lease. Contact ${BRAND.name}.`, 409);
    if (route === "GET /tapi/messages") return json({ messages: await thread(env, t.property, t.unit, cur.tenant, preview || url.searchParams.has("peek") ? "preview" : "tenant") });
    if (route === "POST /tapi/messages") {
      const b = await body(request, url, env, 6_000_000);
      return json(await postMessage(env, { property: t.property, unit: t.unit, tenant: cur.tenant, sender: "tenant", body: b.body, photos: b.photos, by: t.email }), 201);
    }
    const mp = url.pathname.match(/^\/tapi\/messages\/photo\/([0-9a-f-]{36})$/);
    if (request.method === "GET" && mp) return messagePhoto(env, mp[1], { property: t.property, unit: t.unit, tenant: cur.tenant });
    if (route === "GET /tapi/docs") return json({ docs: await docList(env, t.property, t.unit, cur.tenant) });
    const dm = url.pathname.match(/^\/tapi\/docs\/(DOC-[A-F0-9]{8})$/);
    if (request.method === "GET" && dm) return docFile(env, dm[1], { property: t.property, unit: t.unit, tenant: cur.tenant });
  }

  // Alerts from the manager for everyone, this building or this apartment.
  if (route === "GET /tapi/alerts") return json(await alertsFor(env, t.property, t.unit));

  // Repairs: the tenant's requests for their unit (and any ticket staff opened for it), and a way to send one.
  if (route === "GET /tapi/tickets") {
    const since = new Date(Date.now() - 120 * 864e5).toISOString();
    const { results } = await env.DB.prepare(
      `SELECT id, summary, opened_at, scheduled_start, is_open, closed_at FROM work_orders
        WHERE property = ? AND unit = ? AND is_sample = 0 AND kind != 'improvement' AND (is_open = 1 OR opened_at > ?) ORDER BY opened_at DESC LIMIT 20`
    ).bind(t.property, t.unit, since).all();
    // Your building (Dec 17): common-area repairs for this building only, open or fixed in the last 14 days. Tenants see
    // the title, where, and status; never who reported it, notes, vendor, cost or photos.
    const fixedSince = new Date(Date.now() - 14 * 864e5).toISOString();
    const { results: bt } = await env.DB.prepare(
      `SELECT w.id, w.summary, w.area, w.opened_at, w.scheduled_start, w.is_open, w.closed_at,
              EXISTS (SELECT 1 FROM ticket_metoo m WHERE m.work_order_id = w.id AND m.property = ? AND m.unit = ?) AS mine
         FROM work_orders w WHERE w.property = ? AND w.unit = '' AND w.is_sample = 0 AND w.kind != 'improvement' AND w.tenant_hidden = 0
          AND (w.is_open = 1 OR w.closed_at > ?) ORDER BY w.is_open DESC, w.opened_at DESC LIMIT 20`
    ).bind(t.property, t.unit, t.property, fixedSince).all();
    const clean = (x) => String(x).replace(/ — Entry OK if not home$/, "");
    return json({ tickets: results.map((w) => ({ id: w.id, summary: clean(w.summary), opened: w.opened_at,
      status: !w.is_open ? "done" : w.scheduled_start ? "scheduled" : "received", scheduled: w.scheduled_start || null, closed: w.closed_at || null })),
      building: bt.map((w) => ({ id: w.id, title: clean(w.summary), area: w.area || "",
        status: !w.is_open ? "fixed" : w.scheduled_start ? "scheduled" : "reported", scheduled: w.scheduled_start || null, closed: w.closed_at || null, metoo: !!w.mine })) });
  }
  if (route === "POST /tapi/tickets/metoo") {
    const b = await body(request, url, env, 200);
    const w = await env.DB.prepare(`SELECT id FROM work_orders WHERE id = ? AND property = ? AND unit = '' AND is_open = 1 AND tenant_hidden = 0 AND kind != 'improvement'`).bind(String(b.id || ""), t.property).first();
    if (!w) throw fail("That repair is already fixed or isn't for your building.", 404);
    await env.DB.prepare(`INSERT OR IGNORE INTO ticket_metoo (work_order_id, property, unit) VALUES (?, ?, ?)`).bind(w.id, t.property, t.unit).run();
    return json({ ok: true });
  }
  if (route === "POST /tapi/tickets") {
    const b = await body(request, url, env, 6_000_000);
    const summary = String(b.summary || "").trim().replace(/\s+/g, " ");
    if (summary.length < 3 || summary.length > 500) throw fail("Tell us what needs fixing in a sentence or two.");
    const today = await env.DB.prepare(`SELECT COUNT(*) AS n FROM work_orders WHERE reported_by = ? AND opened_at > ?`)
      .bind(`tenant:${t.email}`, new Date(Date.now() - 864e5).toISOString()).first();
    if (today.n >= 5) throw fail(`You've sent several requests today. Contact ${BRAND.name} directly if it's urgent.`, 429);
    const photos = [];
    for (const ph of (Array.isArray(b.photos) ? b.photos : []).slice(0, 3)) {
      const m = String(ph).match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/);
      if (!m) throw fail("Photos must be JPEG, PNG or WebP.");
      const bytes = Uint8Array.from(atob(m[2]), (c) => c.charCodeAt(0));
      if (bytes.length > 1_500_000) throw fail("A photo is too large.", 413);
      photos.push({ mime: m[1], bytes });
    }
    const now = new Date();
    const id = `D-${now.toISOString().slice(2, 10).replace(/-/g, "")}-${crypto.randomUUID().slice(0, 4).toUpperCase()}`;
    const stmts = [env.DB.prepare(
      `INSERT INTO work_orders (id, property, unit, category, summary, priority, status, vendor, opened_at, is_open, is_sample, source, reported_by, assignee)
       VALUES (?, ?, ?, '', ?, 'Normal', 'Assigned', ?, ?, 1, 0, 'portal', ?, 'Office')`
    ).bind(id, t.property, t.unit, summary + (b.entry_ok ? " — Entry OK if not home" : ""), BRAND.name, now.toISOString().replace(/\.\d{3}Z$/, "Z"), `tenant:${t.email}`)];
    for (const ph of photos) stmts.push(env.DB.prepare(`INSERT INTO photos (id, work_order_id, mime, data) VALUES (?, ?, ?, ?)`).bind(crypto.randomUUID(), id, ph.mime, ph.bytes));
    await env.DB.batch(stmts);
    const tn = await env.DB.prepare(`SELECT num FROM work_orders WHERE id = ?`).bind(id).first();
    // Tell the manager right away (the ticket is already on the board and the TV).
    const to = String(env.MAIL_REPLY_TO || "").split(",").map((x) => x.trim()).filter(Boolean);
    if (to.length) {
      const text = `Repair request from the rent portal\n\n${t.name} · ${street(t.property)} · ${t.unit}\n\n${summary}\n\nEntry OK if not home: ${b.entry_ok ? "yes" : "no"}\nPhotos: ${photos.length}\nTicket ${tn && tn.num ? `#${tn.num}` : id} is on the Keeps House board.`;
      await sendEmail(env, { to, subject: `Repair request: ${street(t.property)} · ${t.unit}`, text,
        html: `<pre style="font:15px/1.5 -apple-system,Segoe UI,Helvetica,Arial,sans-serif;white-space:pre-wrap">${esc(text)}</pre>` }).catch((e) => console.log("ticket alert", e.message));
    }
    return json({ id }, 201);
  }

  // The tenant updates their own contact details: phone, email for letters, emergency contact.
  // Lease terms stay the manager's to change. the manager gets a short alert (no details in the email).
  if (route === "POST /tapi/profile") {
    const b = await body(request, url, env, 4000);
    const cur = await env.DB.prepare(`SELECT tenant FROM tenants WHERE property = ? AND unit = ?`).bind(t.property, t.unit).first();
    if (!cur) throw fail(`Your account isn't linked to a current lease. Contact ${BRAND.name}.`, 409);
    const phone = String(b.phone || "").trim().slice(0, 40);
    const email = String(b.email || "").trim().toLowerCase();
    if (email && (email.length > 200 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) throw fail("Check the email address.");
    const ename = String(b.emergency_name || "").trim().slice(0, 120), ephone = String(b.emergency_phone || "").trim().slice(0, 40);
    if (ename && !ephone) throw fail("Add a phone number for your emergency contact.");
    const by = `tenant:${t.email}`;
    await env.DB.batch([
      env.DB.prepare(`INSERT INTO leases (property, unit, tenant, email, phone, source, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, 'manual', ?, strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
        ON CONFLICT (property, unit) DO UPDATE SET email = excluded.email, phone = excluded.phone, source = 'manual', updated_by = excluded.updated_by, updated_at = excluded.updated_at`)
        .bind(t.property, t.unit, cur.tenant, email || null, phone || null, by),
      env.DB.prepare(`DELETE FROM household WHERE property = ? AND unit = ? AND role = 'emergency'`).bind(t.property, t.unit),
      ...(ename ? [env.DB.prepare(`INSERT INTO household (property, unit, name, role, phone, updated_by) VALUES (?, ?, ?, 'emergency', ?, ?)
        ON CONFLICT (property, unit, name) DO UPDATE SET role = 'emergency', phone = excluded.phone, updated_by = excluded.updated_by, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')`).bind(t.property, t.unit, ename, ephone, by)] : [])
    ]);
    const to = String(env.MAIL_REPLY_TO || "").split(",").map((x) => x.trim()).filter(Boolean);
    if (to.length) {
      const text = `${street(t.property)} · ${t.unit} updated their contact details in the rent portal. See the tenant's page in Keeps House.`;
      await sendEmail(env, { to, subject: `Contact details updated: ${street(t.property)} · ${t.unit}`, text, html: `<p style="font:15px/1.5 -apple-system,Segoe UI,Helvetica,Arial,sans-serif">${esc(text)}</p>` }).catch((e) => console.log("profile alert", e.message));
    }
    return json({ ok: true });
  }

  if (route === "POST /tapi/profile/confirm") {
    const b = await body(request, url, env, 8000);
    const cur = await env.DB.prepare(`SELECT tenant FROM tenants WHERE property = ? AND unit = ?`).bind(t.property, t.unit).first();
    if (!cur) throw fail(`Your account isn't linked to a current lease. Contact ${BRAND.name}.`, 409);
    const out = await confirmProfile(env, t, cur.tenant, b);
    const to = String(env.MAIL_REPLY_TO || "").split(",").map((x) => x.trim()).filter(Boolean);
    if (to.length && out.changed) {
      const text = `${street(t.property)} · ${t.unit} confirmed their details in the rent portal and changed ${out.changed} from our records. Review them on the tenant's page in Keeps House.`;
      await sendEmail(env, { to, subject: `Details to review: ${street(t.property)} · ${t.unit}`, text, html: `<p style="font:15px/1.5 -apple-system,Segoe UI,Helvetica,Arial,sans-serif">${esc(text)}</p>` }).catch((e) => console.log("profile alert", e.message));
    }
    return json({ ok: true });
  }

  // A name change is a request, not an edit: it goes to the manager as a message (and email) and the manager updates the lease.
  if (route === "POST /tapi/name-request") {
    const b = await body(request, url, env, 2000);
    const cur = await env.DB.prepare(`SELECT tenant FROM tenants WHERE property = ? AND unit = ?`).bind(t.property, t.unit).first();
    if (!cur) throw fail(`Your account isn't linked to a current lease. Contact ${BRAND.name}.`, 409);
    const name = String(b.name || "").trim().replace(/\s+/g, " ").slice(0, 120);
    if (name.length < 2) throw fail("Enter your full name as you want it on your lease.");
    const why = String(b.reason || "").trim().slice(0, 300);
    const text = `Name change request: please change the name on my lease from "${cur.tenant}" to "${name}".${why ? `\nReason: ${why}` : ""}`;
    await postMessage(env, { property: t.property, unit: t.unit, tenant: cur.tenant, sender: "tenant", body: text, by: t.email });
    return json({ ok: true }, 201);
  }

  // The tenant's own statement (last 12 months by default), as a printable page.
  if (route === "GET /tapi/statement") return currentStatement(env, t.property, t.unit, url);

  if (route === "GET /tapi/me") {
    const { r, today, pp, processing, due } = await account(env, t);
    const methods = await methodsOf(env, t).catch(() => []);
    const { results: cash } = await env.DB.prepare(
      `SELECT id, amount_cents, method, received_on FROM payments
        WHERE property = ? AND unit = ? AND (client_key IS NULL OR (client_key NOT LIKE 'pi_%' AND client_key NOT LIKE 'rev-%')) AND amount_cents > 0 AND received_on >= ?
        ORDER BY received_on DESC LIMIT 24`).bind(t.property, t.unit, easternDate(new Date(Date.now() - 365 * 864e5))).all();
    // Late fees, charges and credits on the ledger (not voided), last 12 months, once a balance is set.
    const { results: chs } = r.set ? await env.DB.prepare(
      `SELECT id, kind, amount_cents, on_date, period, note FROM charges
        WHERE property = ? AND unit = ? AND tenant = ? AND voided_at IS NULL AND on_date > ? AND on_date >= ? ORDER BY on_date DESC LIMIT 24`
    ).bind(t.property, t.unit, r.tenant, r.as_of, easternDate(new Date(Date.now() - 365 * 864e5))).all() : { results: [] };
    const history = [
      ...chs.map((c) => ({ id: c.id, on: c.on_date, amount_cents: Math.abs(c.amount_cents), charge: c.kind,
        label: c.kind === "late_fee" ? `Late fee · ${monthName(c.period).split(" ")[0]} rent` : c.kind === "last_month" ? "Last month's rent applied" : c.note,
        status: c.amount_cents < 0 ? "credit" : "added" })),
      ...pp.map((x) => ({ id: x.id, on: x.created_at, amount_cents: x.rent_cents + x.fee_cents, rent_cents: x.rent_cents, fee_cents: x.fee_cents,
        method: x.method_label || (x.method_type === "card" ? "Card" : "Bank"), status: x.status, failure: x.failure, autopay: !!x.autopay })),
      ...cash.map((x) => ({ id: x.id, on: x.received_on, amount_cents: x.amount_cents, rent_cents: x.amount_cents, fee_cents: 0,
        method: x.method, status: "succeeded", offline: true }))
    ].sort((a, b) => (a.on < b.on ? 1 : -1)).slice(0, 24);
    const ap = t.autopay_pm ? methods.find((m) => m.id === t.autopay_pm) : null;
    const lz = await env.DB.prepare(`SELECT * FROM leases WHERE property = ? AND unit = ?`).bind(t.property, t.unit).first();
    let household = [];
    try { household = JSON.parse(lz?.household || "[]").filter((x) => typeof x === "string" && x.trim()); } catch {}
    const lease = {
      name: lz?.tenant || t.name, household, street: street(t.property), unit: t.unit,
      start: lz?.lease_start || null, end: lz?.lease_end || null, move_out: lz?.move_out || null,
      type: lz?.lease_type || null, rent_cents: r.rent_cents || null, deposit_cents: lz?.deposit_cents ?? null,
      last_month_cents: lz?.last_month_cents ?? null,
      business: (await env.DB.prepare(`SELECT company FROM unit_facts WHERE property = ? AND unit = ?`).bind(t.property, t.unit).first().catch(() => null))?.company || null
    };
    // Contact details the tenant can update themselves (phone, email for letters, emergency contact).
    const em = await env.DB.prepare(`SELECT name, phone FROM household WHERE property = ? AND unit = ? AND role = 'emergency' LIMIT 1`).bind(t.property, t.unit).first().catch(() => null);
    const contact = { phone: lz?.phone || "", email: lz?.email || t.email, emergency_name: em?.name || "", emergency_phone: em?.phone || "" };
    // First sign-in profile: required once, never in a staff preview (Dec 17).
    const profile = t.id ? await profileFor(env, t, lz?.tenant || r.tenant || t.name).catch(() => ({ needed: false })) : { needed: false };
    return json({
      profile, tenant: { name: t.name, first: firstName(t.name), email: t.email, street: street(t.property), unit: t.unit },
      today, rent_cents: r.rent_cents, due_cents: due, processing_cents: processing,
      paid_month_cents: r.paid_month_cents, balance_set: !!r.set,
      methods: methods.map((m) => ({ id: m.id, type: m.type, label: label(m), fee_bps: feeFor(env, m, 10000),
        funding: m.card?.funding || null })),
      autopay: ap ? { pm: ap.id, label: label(ap) } : null,
      history, lease, contact,
      payments_on: stripeReady(env), cards_on: cardsOn(env), card_fee_bps: feeBps(env),
      publishable_key: env.STRIPE_PUBLISHABLE_KEY || null
    });
  }

  if (route === "POST /tapi/setup") {
    await body(request, url, env);
    const customer = await ensureCustomer(env, t);
    const si = await stripe(env, "POST", "/v1/setup_intents", {
      customer, usage: "off_session",
      // Stripe now picks methods from the account's settings ("dynamic payment methods"). Bank only, or bank and
      // card, comes from a Payment Method Configuration (STRIPE_PMC_BANK / STRIPE_PMC_BANK_CARD); the server also
      // refuses cards when CARD_PAYMENTS is off.
      automatic_payment_methods: { enabled: true, allow_redirects: "never" },
      payment_method_configuration: (cardsOn(env) ? env.STRIPE_PMC_BANK_CARD : env.STRIPE_PMC_BANK) || undefined,
      payment_method_options: { us_bank_account: { verification_method: "automatic",
        financial_connections: { permissions: ["payment_method"] } } },
      metadata: { tenant_id: t.id }
    });
    return json({ client_secret: si.client_secret, publishable_key: env.STRIPE_PUBLISHABLE_KEY });
  }

  const del = url.pathname.match(/^\/tapi\/methods\/(pm_[A-Za-z0-9]+)$/);
  if (request.method === "DELETE" && del) {
    if (!hasBearer(request) && !sameOrigin(request, url, env)) throw fail("bad origin", 403);
    await ownMethod(env, t, del[1]);
    await stripe(env, "POST", `/v1/payment_methods/${del[1]}/detach`);
    if (t.autopay_pm === del[1]) await env.DB.prepare(`UPDATE portal_tenants SET autopay_pm = NULL WHERE id = ?`).bind(t.id).run();
    return json({ ok: true });
  }

  if (route === "POST /tapi/autopay") {
    const b = await body(request, url, env);
    if (!b.pm) {
      await env.DB.prepare(`UPDATE portal_tenants SET autopay_pm = NULL WHERE id = ?`).bind(t.id).run();
      return json({ ok: true, autopay: null });
    }
    const pm = await ownMethod(env, t, b.pm);
    await env.DB.prepare(`UPDATE portal_tenants SET autopay_pm = ? WHERE id = ?`).bind(pm.id, t.id).run();
    return json({ ok: true, autopay: { pm: pm.id, label: label(pm) } });
  }

  if (route === "POST /tapi/pay") {
    const b = await body(request, url, env);
    const rent = Math.round(Number(b.amount_cents));
    const key = String(b.key || "");
    if (!/^[A-Za-z0-9-]{8,64}$/.test(key)) throw fail("Refresh the page and try again.");
    const { r, due } = await account(env, t);
    const cap = Math.min(MAX_PAY_CENTS, Math.max(due, 0) + Math.max(r.rent_cents, MIN_PAY_CENTS));
    if (!Number.isFinite(rent) || rent < MIN_PAY_CENTS) throw fail("The smallest payment is $1.");
    if (rent > cap) throw fail(`The most you can pay right now is ${money(cap)}.`);
    const pm = await ownMethod(env, t, b.pm);
    const out = await charge(env, t, pm, rent, { autopay: false, idem: `pay-${t.id}-${key}` });
    return json(out, out.status === "failed" ? 402 : 200);
  }

  return json({ error: "not found" }, 404);
}

// Create and confirm a PaymentIntent with a saved method, record it, and (if it already succeeded) write the ledger.
async function charge(env, t, pm, rent, { autopay, idem }) {
  const fee = feeFor(env, pm, rent);
  const params = {
    amount: rent + fee, currency: "usd", customer: t.stripe_customer, payment_method: pm.id,
    confirm: true, receipt_email: t.email,
    automatic_payment_methods: { enabled: true, allow_redirects: "never" },
    payment_method_configuration: (cardsOn(env) ? env.STRIPE_PMC_BANK_CARD : env.STRIPE_PMC_BANK) || undefined,
    description: `Rent · ${street(t.property)} ${t.unit}`,
    metadata: { tenant_id: t.id, property: t.property, unit: t.unit, rent_cents: rent, fee_cents: fee, source: autopay ? "autopay" : "portal", pay_key: idem }
  };
  if (pm.type === "us_bank_account" || autopay) params.off_session = true;
  let pi;
  try { pi = await stripe(env, "POST", "/v1/payment_intents", params, idem); }
  catch (e) {
    pi = e.stripe?.payment_intent;
    // A Stripe-side error (api_error, timeout) can come back even though the charge went through. Look before
    // telling the tenant it failed, so nobody pays twice.
    if (!pi && (e.stripe?.type === "api_error" || !e.status || e.status >= 500)) {
      const recent = await stripe(env, "GET", "/v1/payment_intents", { customer: t.stripe_customer, limit: 10 }).catch(() => null);
      pi = recent?.data?.find((x) => x.metadata?.pay_key === idem) || null;
    }
    if (!pi) throw fail(e.stripe?.message && e.stripe?.type !== "api_error" ? e.stripe.message : "Your payment didn't go through. No money was taken. Try again in a minute.", 402);
  }
  const status = mapStatus(pi.status);
  const failure = status === "failed" ? (pi.last_payment_error?.message || "Payment failed") : "";
  await env.DB.prepare(
    `INSERT INTO portal_payments (id, tenant_id, property, unit, tenant, rent_cents, fee_cents, method_type, method_label, status, failure, autopay)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (id) DO UPDATE SET status = excluded.status, failure = excluded.failure, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')`
  ).bind(pi.id, t.id, t.property, t.unit, t.name, rent, fee, pm.type, label(pm), status, failure, autopay ? 1 : 0).run();
  if (status === "succeeded") await afterSuccess(env, pi.id);
  return { id: pi.id, status, failure, rent_cents: rent, fee_cents: fee, method: label(pm),
    client_secret: status === "requires_action" ? pi.client_secret : undefined };
}
function mapStatus(s) {
  if (s === "succeeded") return "succeeded";
  if (s === "processing") return "processing";
  if (s === "requires_action" || s === "requires_confirmation") return "requires_action";
  if (s === "canceled") return "canceled";
  return "failed";   // requires_payment_method
}

// A succeeded payment: write the ledger row, note the day, and record Stripe's fee (best effort; payouts fill it too).
async function afterSuccess(env, piId) {
  await recordLedger(env, piId);
  await env.DB.prepare(`UPDATE portal_payments SET paid_on = COALESCE(paid_on, ?) WHERE id = ?`).bind(easternDate(), piId).run();
  try {
    const pi = await stripe(env, "GET", `/v1/payment_intents/${piId}`, { expand: ["latest_charge.balance_transaction"] });
    const fee = pi.latest_charge?.balance_transaction?.fee;
    if (Number.isFinite(fee)) await env.DB.prepare(`UPDATE portal_payments SET stripe_fee_cents = ? WHERE id = ?`).bind(fee, piId).run();
  } catch (e) { console.log("fee lookup", piId, e.message); }
}

// A payout reached (or failed to reach) the bank: record what it carried, its fees and refunds, and tag each payment.
export async function payoutEvent(env, po) {
  let gross = 0, fee = 0, refunds = 0, after;
  for (let page = 0; page < 20; page++) {
    const r = await stripe(env, "GET", "/v1/balance_transactions", { payout: po.id, limit: 100, expand: ["data.source"], starting_after: after });
    for (const bt of r.data) {
      if (bt.type === "payout") continue;
      const piId = bt.source?.payment_intent || (typeof bt.source?.charge === "object" ? bt.source.charge.payment_intent : null);
      if (bt.amount >= 0) {
        gross += bt.amount; fee += bt.fee;
        if (piId) await env.DB.prepare(`UPDATE portal_payments SET payout_id = ?, stripe_fee_cents = ? WHERE id = ?`).bind(po.id, bt.fee, piId).run();
      } else { refunds += -bt.amount; fee += bt.fee; }
    }
    if (!r.has_more || !r.data.length) break;
    after = r.data[r.data.length - 1].id;
  }
  const arrival = new Date(po.arrival_date * 1000).toISOString().slice(0, 10);
  await env.DB.prepare(
    `INSERT INTO portal_payouts (id, arrival_date, amount_cents, gross_cents, fee_cents, refund_cents, status) VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (id) DO UPDATE SET arrival_date = excluded.arrival_date, amount_cents = excluded.amount_cents, gross_cents = excluded.gross_cents,
       fee_cents = excluded.fee_cents, refund_cents = excluded.refund_cents, status = excluded.status, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')`
  ).bind(po.id, arrival, po.amount, gross, fee, refunds, po.status).run();
}

// Add the rent part of a succeeded payment to the Keeps House ledger, once.
async function recordLedger(env, piId) {
  const row = await env.DB.prepare(`SELECT * FROM portal_payments WHERE id = ?`).bind(piId).first();
  if (!row || row.ledger_id) return;
  const day = easternDate();
  const id = `R-${day.slice(2).replace(/-/g, "")}-${crypto.randomUUID().slice(0, 4).toUpperCase()}`;
  const tenantNow = await env.DB.prepare(`SELECT tenant FROM tenants WHERE property = ? AND unit = ?`).bind(row.property, row.unit).first();
  // A bank payment that clears after the tenant moved out stays under their name and goes to their final balance .
  const formerNow = await env.DB.prepare(`SELECT id FROM tenancies WHERE property = ? AND unit = ? AND tenant = ? AND status = 'past' ORDER BY move_out DESC LIMIT 1`)
    .bind(row.property, row.unit, row.tenant).first().catch(() => null);
  await env.DB.prepare(
    `INSERT INTO payments (id, property, unit, tenant, amount_cents, method, reference, received_on, collected_by, client_key)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'tenant portal', ?) ON CONFLICT (client_key) DO NOTHING`
  ).bind(id, row.property, row.unit, formerNow ? row.tenant : (tenantNow?.tenant || row.tenant), row.rent_cents,
         row.method_type === "card" ? "Card" : "ACH", `Stripe ${row.id}`.slice(0, 40), day, row.id).run();
  const led = await env.DB.prepare(`SELECT id FROM payments WHERE client_key = ?`).bind(row.id).first();
  await env.DB.prepare(`UPDATE portal_payments SET ledger_id = ? WHERE id = ?`).bind(led.id, row.id).run();
  if (formerNow) {
    await env.DB.prepare(`UPDATE tenancies SET final_balance_cents = COALESCE(final_balance_cents, 0) - ?, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ?`)
      .bind(row.rent_cents, formerNow.id).run();
    await formerPaymentAlert(env, { tenant: row.tenant, property: row.property, unit: row.unit, amount_cents: row.rent_cents, on: day, method: "ACH (rent portal)" });
  }
}

// every payment from a former tenant is emailed to the alert list so the bookkeeper can track it.
export async function formerPaymentAlert(env, p) {
  const to = String(env.ALERT_EMAIL || env.MAIL_REPLY_TO || "").split(",").map((x) => x.trim()).filter(Boolean);
  if (!to.length) return;
  const amt = "$" + (p.amount_cents / 100).toFixed(2);
  const text = `Payment from a former tenant\n\nTenant: ${p.tenant}\nUnit: ${p.property.replace(/\s+-\s+COM$/i, "")} · ${p.unit}\nAmount: ${amt}\nDate: ${p.on}\nMethod: ${p.method}\n\nIt's taken off their final balance on the Tenants page (Former tenants with a balance).`;
  await sendEmail(env, { to, subject: `Former tenant payment: ${p.tenant}, ${amt}`, text,
    html: `<pre style="font:15px/1.5 -apple-system,Segoe UI,Helvetica,Arial,sans-serif;white-space:pre-wrap">${esc(text)}</pre>` }).catch((e) => console.log("former alert", e.message));
}

// ---------- Stripe webhook ----------
async function webhook(request, env) {
  const secret = env.STRIPE_WEBHOOK_SECRET;
  if (!secret) return json({ error: "not configured" }, 503);
  const payload = await request.text();
  const sig = request.headers.get("stripe-signature") || "";
  const parts = Object.fromEntries(sig.split(",").map((kv) => kv.split("=")).filter((x) => x.length === 2).map(([k, v]) => [k, v]));
  const v1s = sig.split(",").filter((kv) => kv.startsWith("v1=")).map((kv) => kv.slice(3));
  const ts = Number(parts.t);
  if (!ts || Math.abs(Date.now() / 1000 - ts) > 300 || !v1s.length) return json({ error: "bad signature" }, 400);
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const expected = hex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${ts}.${payload}`)));
  const same = (a, b) => a.length === b.length && [...a].reduce((x, c, i) => x | (c.charCodeAt(0) ^ b.charCodeAt(i)), 0) === 0;
  if (!v1s.some((v) => same(v, expected))) return json({ error: "bad signature" }, 400);

  const event = JSON.parse(payload);
  // Money that comes back after a payment succeeded: refunds, late ACH returns, disputes.
  if ((event.type === "payout.paid" || event.type === "payout.failed") && event.data?.object?.object === "payout") {
    await payoutEvent(env, event.data.object);
    return json({ received: true });
  }
  if (event.type === "charge.refunded" || event.type === "charge.dispute.created" || event.type === "charge.failed") {
    await reversal(env, event);
    return json({ received: true });
  }
  const pi = event.data?.object;
  if (!event.type?.startsWith("payment_intent.") || pi?.object !== "payment_intent") return json({ received: true });
  const md = pi.metadata || {};
  const status = event.type === "payment_intent.succeeded" ? "succeeded"
    : event.type === "payment_intent.processing" ? "processing"
    : event.type === "payment_intent.payment_failed" ? "failed"
    : event.type === "payment_intent.canceled" ? "canceled"
    : event.type === "payment_intent.requires_action" ? "requires_action" : null;
  if (!status) return json({ received: true });

  let row = await env.DB.prepare(`SELECT * FROM portal_payments WHERE id = ?`).bind(pi.id).first();
  if (!row) {
    if (!md.tenant_id) return json({ received: true });           // not a portal payment
    const t = await env.DB.prepare(`SELECT * FROM portal_tenants WHERE id = ?`).bind(md.tenant_id).first();
    if (!t) return json({ received: true });
    await env.DB.prepare(
      `INSERT OR IGNORE INTO portal_payments (id, tenant_id, property, unit, tenant, rent_cents, fee_cents, method_type, status, autopay)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(pi.id, t.id, t.property, t.unit, t.name, Number(md.rent_cents) || pi.amount, Number(md.fee_cents) || 0,
           (pi.payment_method_types || ["us_bank_account"])[0], status, md.source === "autopay" ? 1 : 0).run();
    row = await env.DB.prepare(`SELECT * FROM portal_payments WHERE id = ?`).bind(pi.id).first();
  }
  // A late "processing" never overwrites a final state.
  if (row.status === "succeeded" || (row.status === "failed" && status === "processing")) {
    if (status === "succeeded") await afterSuccess(env, pi.id);
    return json({ received: true });
  }
  const failure = status === "failed" ? (pi.last_payment_error?.message || "Payment failed") : "";
  await env.DB.prepare(`UPDATE portal_payments SET status = ?, failure = ?, updated_at = ? WHERE id = ?`).bind(status, failure, iso(), pi.id).run();
  if (status === "succeeded") await afterSuccess(env, pi.id);
  if (status === "failed" && row.status !== "failed") {
    const t = await env.DB.prepare(`SELECT * FROM portal_tenants WHERE id = ?`).bind(row.tenant_id).first();
    if (t) await sendEmail(env, { to: t.email, ...COPY.failed(t, row.rent_cents + row.fee_cents, plainReason(pi.last_payment_error), portalOrigin(env), row.created_at) }).catch(() => {});
  }
  return json({ received: true });
}

// A reversing row in the rent ledger for money that came back, so the tenant no longer shows paid.
// Refunds: the refunded part of the rent (card fees come off last). Disputes and failed charges: the whole rent part.
async function reversal(env, event) {
  const o = event.data?.object || {};
  const piId = event.type === "charge.dispute.created" ? (o.payment_intent || null) : o.payment_intent;
  if (!piId) return;
  const row = await env.DB.prepare(`SELECT * FROM portal_payments WHERE id = ?`).bind(piId).first();
  if (!row || !row.ledger_id) return;                                     // never reached the ledger: nothing to undo
  let target, kind, why;
  if (event.type === "charge.refunded") {
    target = Math.min(row.rent_cents, Number(o.amount_refunded) || 0); kind = "refund"; why = "Refunded in Stripe";
  } else if (event.type === "charge.dispute.created") {
    target = row.rent_cents; kind = "dispute"; why = `Disputed by the tenant's bank${o.reason ? ` (${String(o.reason).replace(/_/g, " ")})` : ""}`;
  } else {
    target = row.rent_cents; kind = "ach_return"; why = `Bank returned the payment${o.failure_message ? `: ${o.failure_message}` : ""}`;
  }
  const delta = target - row.reversed_cents;
  if (delta <= 0) return;
  const day = easternDate();
  const id = `R-${day.slice(2).replace(/-/g, "")}-${crypto.randomUUID().slice(0, 4).toUpperCase()}`;
  const orig = await env.DB.prepare(`SELECT * FROM payments WHERE id = ?`).bind(row.ledger_id).first();
  if (!orig) return;
  const ins = await env.DB.prepare(
    `INSERT INTO payments (id, property, unit, tenant, amount_cents, method, reference, received_on, collected_by, client_key, reverses, reason)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'tenant portal', ?, ?, ?) ON CONFLICT (client_key) DO NOTHING`
  ).bind(id, orig.property, orig.unit, orig.tenant, -delta, orig.method, `Reverses ${orig.id}`.slice(0, 40), day,
         `rev-${event.id}`, orig.id, `${kind}: ${why}`.slice(0, 200)).run();
  if (!ins.meta.changes) return;                                           // this event was already handled
  const full = row.reversed_cents + delta >= row.rent_cents;
  await env.DB.prepare(`UPDATE portal_payments SET reversed_cents = reversed_cents + ?, status = CASE WHEN ? THEN 'reversed' ELSE status END,
                          failure = ?, updated_at = ? WHERE id = ?`).bind(delta, full ? 1 : 0, why, iso(), row.id).run();
  // Tell the manager (the bookkeeper follows these on the admin page too).
  const to = String(env.ALERT_EMAIL || env.MAIL_REPLY_TO || "").split(",").map((x) => x.trim()).filter(Boolean);
  if (to.length) {
    const subject = `Rent payment reversed: ${row.tenant}, ${street(row.property)} ${row.unit}, ${money(delta)}`;
    const text = `${why}.\n\nTenant: ${row.tenant} (${street(row.property)} ${row.unit})\nAmount taken back off the ledger: ${money(delta)}\nOriginal ledger entry: ${orig.id} on ${orig.received_on}\nReversing entry: ${id}\nStripe payment: ${row.id}\n\n${orig.ext_ref ? `The original was already synced (receipt ${orig.ext_ref}); reverse it in the books too.` : (full ? "The original hasn't synced yet, so the morning sync will skip it." : "The original hasn't synced yet and was only partly refunded; enter the net amount in the books by hand.")}`;
    await sendEmail(env, { to, subject, text, html: `<pre style="font:14px/1.5 -apple-system,sans-serif;white-space:pre-wrap">${esc(text)}</pre>` }).catch(() => {});
  }
}

// ---------- Autopay (cron on the 1st) ----------
export async function runAutopay(env) {
  if (!env.STRIPE_SECRET_KEY) return { skipped: "stripe not set" };
  const month = easternDate().slice(0, 7);
  const { results } = await env.DB.prepare(`SELECT * FROM portal_tenants WHERE active = 1 AND autopay_pm IS NOT NULL AND stripe_customer IS NOT NULL`).all();
  const done = [];
  for (const t of results) {
    try {
      const already = await env.DB.prepare(
        `SELECT 1 FROM portal_payments WHERE tenant_id = ? AND autopay = 1 AND status IN ('processing','succeeded') AND substr(created_at, 1, 7) = ?`
      ).bind(t.id, month).first();
      if (already) continue;
      // Moving out: autopay never charges a month after the move-out month .
      const lz = await env.DB.prepare(`SELECT move_out FROM leases WHERE property = ? AND unit = ?`).bind(t.property, t.unit).first();
      if (lz?.move_out && lz.move_out < `${month}-01`) continue;
      // This month's rent only, never a carried balance.
      const { r, processing } = await account(env, t);
      const due = Math.max(0, r.rent_cents - r.paid_month_cents - processing);
      if (due < MIN_PAY_CENTS) continue;
      const pm = await stripe(env, "GET", `/v1/payment_methods/${t.autopay_pm}`);
      if (pm.customer !== t.stripe_customer) continue;
      const out = await charge(env, t, pm, due, { autopay: true, idem: `autopay-${t.id}-${month}` });
      done.push({ tenant: t.id, status: out.status });
      if (out.status === "failed") {
        await sendEmail(env, { to: t.email, ...COPY.failed(t, out.rent_cents + out.fee_cents, plainReason({ message: out.failure }), portalOrigin(env)) }).catch(() => {});
      }
    } catch (e) { done.push({ tenant: t.id, error: e.message }); }
  }
  console.log("autopay", JSON.stringify(done));
  return { done };
}

// ---------- Admin (the staff app, behind Access) ----------
// ---------- The iPhone app's start-up config ----------
// api: bump when the app API changes in a way an older app must know about. logo: none yet (company logos aren't a setting).
const appCommon = (env) => ({ api: 1, company: { name: BRAND.name, address: BRAND.address, phone: BRAND.phone, email: BRAND.email, logo: null },
  portal: portalOrigin(env), code_minutes: 10 });
// GET /api/app/config, for signed-in staff.
export function staffAppConfig(env, user, accountRole) {
  const portal = !!String(env.PORTAL_HOSTS || "").trim();
  return { ...appCommon(env), role: user.role || "owner", signed_in: true, me: { email: user.email || "" },
    account_role: accountRole,
    features: user.role === "maintenance"
      ? { rent_portal: false, pay: false, cards: false, late_fees: false, email: !!env.RESEND_API_KEY, tickets: true, payments: false, tenants: false }
      : { rent_portal: portal, pay: portal && stripeReady(env), cards: portal && stripeReady(env) && cardsOn(env),
          late_fees: String(env.LATE_FEES || "off") === "on", email: !!env.RESEND_API_KEY, tickets: true, payments: true, tenants: true } };
}

export async function portalAdmin(request, env, user, url) {
  const route = `${request.method} ${url.pathname}`;
  try {
    if (route === "GET /api/portal") {
      const [{ results: tenants }, { results: pays }, { results: units }, { results: leases }, { results: payouts }] = await env.DB.batch([
        env.DB.prepare(`SELECT id, email, name, property, unit, active, invited_at, last_login_at, autopay_pm IS NOT NULL AS autopay,
                               stripe_customer IS NOT NULL AS has_customer FROM portal_tenants ORDER BY property, unit`),
        env.DB.prepare(`SELECT id, property, unit, tenant, rent_cents, fee_cents, method_type, method_label, status, failure, autopay, ledger_id, reversed_cents, created_at
                          FROM portal_payments ORDER BY created_at DESC LIMIT 60`),
        env.DB.prepare(`SELECT property, unit, tenant, rent_cents FROM tenants WHERE rent_cents > 0 ORDER BY property, unit`),
        env.DB.prepare(`SELECT * FROM leases`),
        env.DB.prepare(`SELECT * FROM portal_payouts ORDER BY arrival_date DESC LIMIT 6`)
      ]);
      return json({ tenants, payments: pays, units, leases, payouts, portal: portalOrigin(env),
        settings: { stripe: stripeReady(env), webhook: !!env.STRIPE_WEBHOOK_SECRET, email: !!env.RESEND_API_KEY, cards: cardsOn(env), late_fees: (await lateFeeRule(env)).on,
          test_mode: String(env.STRIPE_PUBLISHABLE_KEY || "").startsWith("pk_test_") } });
    }
    if (route === "POST /api/portal/tenants") {
      const b = await body(request, url, env);
      return json(await addPortalTenant(env, b, user.email, b.send !== false), 201);
    }
    if (route === "POST /api/portal/invite-link") {
      const b = await body(request, url, env);
      const property = String(b.property || ""), unit = String(b.unit || "");
      if (!(await env.DB.prepare(`SELECT 1 FROM tenants WHERE property = ? AND unit = ?`).bind(property, unit).first())) throw fail("No one lives there.", 404);
      const key = `unit:${encodeURIComponent(`${property}|${unit}`)}`;
      await env.DB.prepare(`DELETE FROM portal_tokens WHERE tenant_id = ? AND kind = 'invite' AND used_at IS NULL`).bind(key).run();
      const tok = await newToken(env, key, "invite", 14 * 864e5);
      return json({ link: `${portalOrigin(env)}/invite#${tok}`, expires_at: iso(new Date(Date.now() + 14 * 864e5)) });
    }
    if (route === "GET /api/portal/invite-link") {
      const key = `unit:${encodeURIComponent(`${url.searchParams.get("property") || ""}|${url.searchParams.get("unit") || ""}`)}`;
      const r = await env.DB.prepare(`SELECT created_at, expires_at, used_at FROM portal_tokens WHERE tenant_id = ? AND kind = 'invite' ORDER BY created_at DESC LIMIT 1`).bind(key).first();
      return json({ last: r || null });
    }
    if (route === "GET /api/portal/statement") return statement(env, url);
    if (route === "GET /api/portal/door-notices") return await doorNotices(env, url, user.email);
    if (route === "GET /api/portal/join-requests") return json(await joinRequests(env));
    const jr = url.pathname.match(/^\/api\/portal\/join-requests\/(J-[A-F0-9]{8})$/);
    if (request.method === "POST" && jr) return json(await decideJoin(env, jr[1], await body(request, url, env), user.email));
    if (route === "GET /api/portal/ledger") {
      return json(await ledgerFor(env, String(url.searchParams.get("property") || ""), String(url.searchParams.get("unit") || "")));
    }
    if (route === "POST /api/portal/charges") {
      const b = await body(request, url, env);
      return json(await addCharge(env, b, user.email), 201);
    }
    const vc = url.pathname.match(/^\/api\/portal\/charges\/(C-\d{6}-[A-F0-9]{4})\/void$/);
    if (request.method === "POST" && vc) {
      const b = await body(request, url, env);
      return json(await voidCharge(env, vc[1], b, user.email));
    }
    if (route === "POST /api/portal/lease") {
      const b = await body(request, url, env, 8000);
      if ("tenant" in b) await renameTenant(env, b, user.email);
      await saveLease(env, b, "manual", user.email);
      if (["en", "ht"].includes(b.lang)) await env.DB.prepare(`UPDATE leases SET lang = ? WHERE property = ? AND unit = ?`).bind(b.lang, String(b.property || ""), String(b.unit || "")).run();
      return json({ ok: true });
    }
    const one = url.pathname.match(/^\/api\/portal\/tenants\/(T-[A-F0-9]{8})(\/invite)?$/);
    if (request.method === "POST" && one) {
      const b = await body(request, url, env);
      if (one[2]) { const r = await invite(env, one[1]); return json({ ok: true, dev_link: r.dev_link }); }
      if ("active" in b) await env.DB.prepare(`UPDATE portal_tenants SET active = ? WHERE id = ?`).bind(b.active ? 1 : 0, one[1]).run();
      if ("active" in b && !b.active) await env.DB.prepare(`DELETE FROM portal_tokens WHERE tenant_id = ?`).bind(one[1]).run();
      return json({ ok: true });
    }
  } catch (e) { return json({ error: e.public || e.message }, e.status || 500); }
  return null;
}
// Give a tenant a portal login (and email the invite unless send is false). Used by the admin page and move-in.
export async function addPortalTenant(env, b, by, send = true) {
  const email = String(b.email || "").trim().toLowerCase();
  const property = String(b.property || "").trim(), unit = String(b.unit || "").trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw fail("Enter the tenant's email.");
  const ten = await env.DB.prepare(`SELECT tenant FROM tenants WHERE property = ? AND unit = ?`).bind(property, unit).first();
  if (!ten) throw fail("Pick a unit or suite that has a tenant on the rent roll.");
  const name = String(b.name || "").trim().slice(0, 120) || ten.tenant;
  const dup = await env.DB.prepare(`SELECT id FROM portal_tenants WHERE email = ?`).bind(email).first();
  if (dup) throw fail("That email already has an account. Use Resend invite.");
  const id = `T-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
  await env.DB.prepare(`INSERT INTO portal_tenants (id, email, name, property, unit, created_by) VALUES (?, ?, ?, ?, ?, ?)`)
    .bind(id, email, name, property, unit, by).run();
  const sent = send ? await invite(env, id) : null;
  return { id, invited: !!sent, dev_link: sent?.dev_link };
}

// Monthly statement per building : every online payment, refund and reversal with its building and unit,
// Stripe's fee, the net and the payout that carried it, then totals per building. Use it to move money
// from the escrow account to each building's LLC; the app never moves money.
export async function statement(env, url) {
  const month = /^\d{4}-\d{2}$/.test(url.searchParams.get("month") || "") ? url.searchParams.get("month") : easternDate().slice(0, 7);
  const like = `${month}-%`;
  const [{ results: pays }, { results: revs }, { results: pos }] = await env.DB.batch([
    env.DB.prepare(`SELECT p.*, l.received_on FROM portal_payments p LEFT JOIN payments l ON l.id = p.ledger_id
                     WHERE p.ledger_id IS NOT NULL AND COALESCE(p.paid_on, l.received_on) LIKE ? ORDER BY p.property, p.unit, p.created_at`).bind(like),
    env.DB.prepare(`SELECT r.*, p.id AS pi FROM payments r JOIN portal_payments p ON p.ledger_id = r.reverses
                     WHERE r.reverses IS NOT NULL AND r.received_on LIKE ? ORDER BY r.property, r.unit, r.received_on`).bind(like),
    env.DB.prepare(`SELECT * FROM portal_payouts`)
  ]);
  const po = new Map(pos.map((x) => [x.id, x]));
  const d = (c) => (c == null ? "" : (c / 100).toFixed(2));
  const q = (v) => { const t = String(v ?? ""); return /[",\n]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t; };
  const lines = [["Building", "Unit", "Tenant", "Date", "Type", "Rent", "Card fee paid by tenant", "Stripe fee", "Net to escrow", "Method", "Payout", "Payout arrived", "Stripe payment"]];
  const tot = new Map();
  const add = (b, k, v) => { const t = tot.get(b) || { gross: 0, tenant_fee: 0, stripe_fee: 0, refunds: 0, n: 0 }; t[k] += v || 0; tot.set(b, t); };
  for (const p of pays) {
    const b = street(p.property), fee = p.stripe_fee_cents, net = fee == null ? null : p.rent_cents + p.fee_cents - fee;
    const out = p.payout_id ? po.get(p.payout_id) : null;
    lines.push([b, p.unit, p.tenant, p.paid_on || p.received_on, p.autopay ? "Payment (autopay)" : "Payment", d(p.rent_cents), d(p.fee_cents), fee == null ? "pending" : d(fee),
      net == null ? "pending" : d(net), p.method_label || p.method_type, p.payout_id || "not paid out yet", out?.arrival_date || "", p.id]);
    add(b, "gross", p.rent_cents); add(b, "tenant_fee", p.fee_cents); add(b, "stripe_fee", fee); add(b, "n", 1);
  }
  for (const r of revs) {
    const b = street(r.property);
    lines.push([b, r.unit, r.tenant, r.received_on, `Reversal (${(r.reason || "").split(":")[0] || "refund"})`, d(r.amount_cents), "", "", d(r.amount_cents), r.method, "", "", r.pi]);
    add(b, "refunds", -r.amount_cents);
  }
  lines.push([]); lines.push(["TOTALS BY BUILDING", "", "", month, "Payments", "Rent collected", "Card fees paid by tenants", "Stripe fees", "Refunds and reversals", "Net"]);
  for (const [b, t] of [...tot.entries()].sort()) {
    lines.push([b, "", "", "", String(t.n), d(t.gross), d(t.tenant_fee), d(t.stripe_fee), d(t.refunds), d(t.gross + t.tenant_fee - t.stripe_fee - t.refunds)]);
  }
  const monthPos = pos.filter((x) => x.arrival_date.startsWith(month));
  if (monthPos.length) {
    lines.push([]); lines.push(["PAYOUTS TO ESCROW", "", "", "Arrived", "Status", "Payments", "", "Stripe fees", "Refunds", "Amount received"]);
    for (const x of monthPos) lines.push([x.id, "", "", x.arrival_date, x.status, d(x.gross_cents), "", d(x.fee_cents), d(x.refund_cents), d(x.amount_cents)]);
  }
  const csv = lines.map((l) => l.map(q).join(",")).join("\r\n") + "\r\n";
  return new Response(csv, { headers: { "content-type": "text/csv; charset=utf-8", "cache-control": "no-store",
    "content-disposition": `attachment; filename="keepshouse-rent-${month}.csv"` } });
}

// Save one unit's lease details. Only fields that are sent are changed; "" clears a field.
// Money fields (deposit_cents, last_month_cents) are sent in dollars and stored in cents.
const DATE = /^\d{4}-\d{2}-\d{2}$/;
// Correct the current tenant's name. Every record for this apartment under the old name moves to the new one, so the
// ledger, payments, messages and documents stay together. The roster sync keeps the corrected name.
const NAME_TABLES = ["payments", "balances", "portal_payments", "charges", "tenant_emails", "messages", "documents", "rent_changes"];
export async function renameTenant(env, b, by) {
  const property = String(b.property || "").trim(), unit = String(b.unit || "").trim();
  const name = String(b.tenant || "").replace(/\s+/g, " ").trim().slice(0, 120);
  if (!name) throw fail("Enter the tenant's name.");
  const ten = await env.DB.prepare(`SELECT tenant FROM tenants WHERE property = ? AND unit = ?`).bind(property, unit).first();
  if (!ten) throw fail("No tenant on the rent roll for that unit or suite.");
  const old = ten.tenant;
  if (name === old) return false;
  const q = (sql, ...a) => env.DB.prepare(sql).bind(...a);
  const stmts = [
    q(`UPDATE tenants SET tenant = ?, source = CASE WHEN source = 'sync' THEN 'renamed' ELSE source END WHERE property = ? AND unit = ?`, name, property, unit),
    q(`UPDATE leases SET tenant = ?, updated_by = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE property = ? AND unit = ?`, name, by, property, unit),
    q(`UPDATE tenancies SET tenant = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE property = ? AND unit = ? AND tenant = ? AND status = 'current'`, name, property, unit, old),
    q(`UPDATE portal_tenants SET name = ? WHERE property = ? AND unit = ? AND name = ?`, name, property, unit, old),
    ...NAME_TABLES.map((t) => q(`UPDATE ${t} SET tenant = ? WHERE property = ? AND unit = ? AND tenant = ?`, name, property, unit, old))
  ];
  await env.DB.batch(stmts);
  console.log("tenant renamed", property, unit, by);
  return true;
}

export async function saveLease(env, b, source, by) {
  const property = String(b.property || "").trim(), unit = String(b.unit || "").trim();
  const ten = await env.DB.prepare(`SELECT tenant FROM tenants WHERE property = ? AND unit = ?`).bind(property, unit).first();
  if (!ten) throw fail("No tenant on the rent roll for that unit or suite.");
  const cur = (await env.DB.prepare(`SELECT * FROM leases WHERE property = ? AND unit = ?`).bind(property, unit).first()) || {};
  const pick = (k, check) => {
    if (!(k in b)) return cur[k] ?? null;
    const v = b[k] == null ? "" : String(b[k]).trim();
    if (v === "") return null;
    if (!check(v)) throw fail(`Check ${k.replace(/_/g, " ")}.`);
    return v;
  };
  const cents = (k) => {
    if (!(k in b)) return cur[k] ?? null;
    if (b[k] === "" || b[k] == null) return null;
    const c = Math.round(Number(String(b[k]).replace(/[$,\s]/g, "")) * 100);
    if (!Number.isFinite(c) || c < 0 || c > 10_000_000) throw fail(`Check ${k.replace(/_cents$/, "").replace(/_/g, " ")}.`);
    return c;
  };
  let household = cur.household || "[]";
  if ("household" in b) {
    const list = (Array.isArray(b.household) ? b.household : String(b.household || "").split(/[,\n]/)).map((x) => String(x).trim()).filter(Boolean).slice(0, 12);
    household = JSON.stringify(list.map((x) => x.slice(0, 120)));
  }
  const type = "lease_type" in b ? (["fixed", "month-to-month", ""].includes(b.lease_type) ? b.lease_type : null) : (cur.lease_type || "");
  if (type === null) throw fail("Lease type must be fixed or month-to-month.");
  const email = "email" in b ? (String(b.email || "").trim().toLowerCase() || null) : (cur.email ?? null);
  if (email && (email.length > 200 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) throw fail("Check the email address.");
  const phone = "phone" in b ? (String(b.phone || "").trim().slice(0, 40) || null) : (cur.phone ?? null);
  const dob = "dob" in b ? (String(b.dob || "").trim() || null) : (cur.dob ?? null);
  if (dob && !validDob(dob)) throw fail("Check the date of birth.");
  const row = {
    tenant: String(b.tenant || cur.tenant || ten.tenant).trim().slice(0, 120),
    lease_start: pick("lease_start", (v) => DATE.test(v)), lease_end: pick("lease_end", (v) => DATE.test(v)),
    move_out: pick("move_out", (v) => DATE.test(v)), deposit_cents: cents("deposit_cents"), last_month_cents: cents("last_month_cents")
  };
  await env.DB.prepare(
    `INSERT INTO leases (property, unit, tenant, household, lease_start, lease_end, move_out, lease_type, deposit_cents, last_month_cents, email, phone, dob, source, updated_by, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
     ON CONFLICT (property, unit) DO UPDATE SET tenant = excluded.tenant, household = excluded.household, lease_start = excluded.lease_start,
       lease_end = excluded.lease_end, move_out = excluded.move_out, lease_type = excluded.lease_type, deposit_cents = excluded.deposit_cents,
       last_month_cents = excluded.last_month_cents, email = excluded.email, phone = excluded.phone, dob = excluded.dob, source = excluded.source, updated_by = excluded.updated_by, updated_at = excluded.updated_at`
  ).bind(property, unit, row.tenant, household, row.lease_start, row.lease_end, row.move_out, type, row.deposit_cents, row.last_month_cents, email, phone, dob, source, by).run();
}

// The sync job's lease import: [{property, unit, tenant, household, lease_start, lease_end, move_out, lease_type, deposit}].
export async function importLeases(request, env) {
  let b; try { b = await request.json(); } catch { return json({ error: "bad JSON" }, 400); }
  const rows = Array.isArray(b.rows) ? b.rows.slice(0, 500) : [];
  const out = { saved: 0, skipped: [] };
  const { results: own } = await env.DB.prepare(`SELECT property, unit FROM landlord_units`).all();
  const mine = new Set(own.map((x) => `${x.property}\u0000${x.unit}`));
  // A lease someone edited in Keeps House stays as they set it; the sync no longer overwrites it.
  const { results: edited } = await env.DB.prepare(`SELECT property, unit FROM leases WHERE source = 'manual' AND updated_by != ''`).all();
  const kept = new Set(edited.map((x) => `${x.property}\u0000${x.unit}`));
  for (const r of rows) {
    Object.assign(r, syncUnit(r.property, r.unit));
    if (mine.has(`${String(r.property || "").trim()}\u0000${String(r.unit || "").trim()}`)) { out.skipped.push(`${r.property} ${r.unit}: managed in Keeps House`); continue; }
    if (kept.has(`${String(r.property || "").trim()}\u0000${String(r.unit || "").trim()}`)) { out.skipped.push(`${r.property} ${r.unit}: edited in Keeps House`); continue; }
    if ("deposit" in r) r.deposit_cents = r.deposit;           // dollars, like every money field here
    try { await saveLease(env, r, "sync", "sync"); out.saved += 1; }
    catch (e) { out.skipped.push(`${r.property} ${r.unit}: ${e.public || e.message}`); }
  }
  return json(out);
}

export async function inviteTenant(env, id) { return invite(env, id); }
async function invite(env, id) {
  const t = await env.DB.prepare(`SELECT * FROM portal_tenants WHERE id = ?`).bind(id).first();
  if (!t) throw fail("No such tenant.", 404);
  const tok = await newToken(env, t.id, "login", INVITE_DAYS * 864e5);
  const link = `${portalOrigin(env)}/auth#${tok}`;
  const r = await sendEmail(env, { to: t.email, ...COPY.invite(t, link) });
  await env.DB.prepare(`UPDATE portal_tenants SET invited_at = ? WHERE id = ?`).bind(iso(), t.id).run();
  return { dev_link: r.dev ? link : undefined };
}
