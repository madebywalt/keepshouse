// Keeps House: work orders for the vendor. From a ticket, the manager sends the vendor a link (emailed, or copied to text the crew).
// The link opens a job page on the portal host (pay.example.com/job#token; no account): what's wrong, where, the
// photos. the vendor adds notes and photos and marks it done; each one lands on the ticket like a staff note, and done
// closes the ticket. Emails carry no details: the address and the issue are only behind the link.
import { sendEmail, emailHtml, sha256, randomToken, portalOrigin } from "./portal.js";
import { BRAND, foot, callOr } from "./brand.js";

export const DEFAULT_VENDOR = "Your vendor";
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const LINK_DAYS = 30;
const MAX_PHOTOS = 4, MAX_PHOTO_BYTES = 1_500_000;
const fail = (msg, status = 400) => Object.assign(new Error(msg), { public: msg, status });
const iso = (d = new Date()) => d.toISOString().replace(/\.\d{3}Z$/, "Z");
const rid = () => [...crypto.getRandomValues(new Uint8Array(4))].map((b) => b.toString(16).padStart(2, "0")).join("").toUpperCase();
const uid = () => { const d = new Date(); const y = String(d.getUTCFullYear()).slice(2), m = String(d.getUTCMonth() + 1).padStart(2, "0"), dd = String(d.getUTCDate()).padStart(2, "0");
  return `U-${y}${m}${dd}-${[...crypto.getRandomValues(new Uint8Array(2))].map((b) => b.toString(16).padStart(2, "0")).join("").toUpperCase()}`; };
const street = (p) => String(p).replace(/\s+-\s+COM$/i, "");

// ---------- Settings: The vendor's email ----------
export async function getSetting(env, key) {
  const r = await env.DB.prepare(`SELECT value FROM app_settings WHERE key = ?`).bind(key).first();
  return r ? r.value : "";
}
export async function vendorSettings(env) { return { default_vendor_email: await getSetting(env, "default_vendor_email") }; }
// How this Keeps House is used: "owner" (owns the buildings, sees loans), "manager" (manages for owners; no loans), or "both".
export const ROLES = ["owner", "manager", "both"];
export async function accountRole(env) { const r = await getSetting(env, "account_role"); return ROLES.includes(r) ? r : "both"; }
export async function saveAccountRole(env, b, by) {
  const role = String(b.account_role || "");
  if (!ROLES.includes(role)) throw fail("Pick how you use Keeps House.");
  await env.DB.prepare(`INSERT INTO app_settings (key, value, updated_by, updated_at) VALUES ('account_role', ?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at`).bind(role, by, iso()).run();
  return { account_role: role };
}
export async function saveVendorSettings(env, b, by) {
  const email = String(b.default_vendor_email || "").trim().toLowerCase().slice(0, 200);
  if (email && !EMAIL.test(email)) throw fail("Check the vendor's email.");
  await env.DB.prepare(`INSERT INTO app_settings (key, value, updated_by, updated_at) VALUES ('default_vendor_email', ?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at`).bind(email, by, iso()).run();
  return { default_vendor_email: email };
}

// ---------- Staff side (Keeps House, behind Access) ----------
const MAIL = (link, who, num) => {
  const lines = ["Hi,", `${BRAND.name} has a new work order${num ? ` (#${num})` : ""} for ${who}. Open it to see what's needed, where, and the photos. Add notes and photos there as you go, and mark it done when it's finished.`];
  const after = [`The link works for 30 days. Questions? Reply to this email${callOr()}.`];
  return { subject: num ? `New work order #${num} from ${BRAND.name}` : `New work order from ${BRAND.name}`, text: `${lines.join("\n\n")}\n\nOpen the work order: ${link}\n\n${after.join("\n\n")}\n\n${foot()}`,
    html: emailHtml(lines, "Open the work order", link, after) };
};

// POST /api/tickets/:id/vendor {contact_id, email?, send: true|false}. A new link closes any earlier one for this ticket.
export async function sendToVendor(env, id, b, by) {
  const t = await env.DB.prepare(`SELECT id, num, is_open FROM work_orders WHERE id = ? AND is_sample = 0`).bind(id).first();
  if (!t) throw fail("Ticket not found.", 404);
  if (!t.is_open) throw fail("This ticket is closed. Reopen it first.", 409);
  const c = await env.DB.prepare(`SELECT id, name, email FROM contacts WHERE id = ? AND kind = 'vendor' AND archived = 0`).bind(String(b.contact_id || await getSetting(env, "default_vendor_contact") || "")).first();
  if (!c) throw fail("Pick a vendor.");
  const send = b.send !== false;
  let email = String(b.email || "").trim().toLowerCase().slice(0, 200) || c.email;
  if (send && !EMAIL.test(email)) throw fail(`Enter ${c.name}'s email, or copy the link instead.`);
  const tok = randomToken(), now = iso(), jid = `VJ-${rid()}`;
  const stmts = [
    env.DB.prepare(`UPDATE vendor_jobs SET status = 'cancelled', token_hash = NULL, closed_by = ? WHERE work_order_id = ? AND status IN ('sent', 'seen')`).bind(by, id),
    env.DB.prepare(`INSERT INTO vendor_jobs (id, work_order_id, vendor, contact_id, email, token_hash, sent_by, sent_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(jid, id, c.name, c.id, send ? email : null, await sha256(tok), by, now, iso(new Date(Date.now() + LINK_DAYS * 864e5))),
    env.DB.prepare(`UPDATE work_orders SET vendor = ?, status = 'Assigned' WHERE id = ?`).bind(c.name, id)
  ];
  // Remember a newly typed email on the contact.
  if (send && email !== c.email) stmts.push(env.DB.prepare(`UPDATE contacts SET email = ?, updated_at = ? WHERE id = ?`).bind(email, now, c.id));
  await env.DB.batch(stmts);
  const link = `${portalOrigin(env)}/job#${tok}`;
  let sent = false;
  if (send) { const r = await sendEmail(env, { to: email, ...MAIL(link, c.name, t.num) }); sent = !!r.sent; }
  return { id: jid, link, sent, email: send ? email : null, vendor: c.name };
}
// The first version: the vendor by default.
export const sendToDefaultVendor = async (env, id, b, by) => sendToVendor(env, id, { contact_id: (await getSetting(env, "default_vendor_contact")) || "", ...b }, by);

export async function cancelVendorJob(env, jid, by) {
  const r = await env.DB.prepare(`UPDATE vendor_jobs SET status = 'cancelled', token_hash = NULL, closed_by = ? WHERE id = ? AND status IN ('sent', 'seen')`).bind(by, jid).run();
  if (!r.meta.changes) throw fail("That link is already closed.", 404);
  return { ok: true };
}

// ---------- The vendor's side (pay.example.com/job#token) ----------
async function byToken(env, tok) {
  if (!/^[a-f0-9]{64}$/.test(String(tok || ""))) throw fail(`That link isn't valid. Ask ${BRAND.name} for a new one.`, 401);
  const j = await env.DB.prepare(`SELECT * FROM vendor_jobs WHERE token_hash = ?`).bind(await sha256(tok)).first();
  if (!j || j.status === "cancelled") throw fail(`That link isn't valid anymore. Ask ${BRAND.name} for a new one.`, 401);
  if (j.expires_at < iso()) throw fail(`That link has expired. Ask ${BRAND.name} for a new one.`, 401);
  return j;
}
const b64 = (bytes) => { let s = ""; const u = new Uint8Array(bytes); for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode(...u.subarray(i, i + 0x8000)); return btoa(s); };

async function jobView(env, j) {
  const w = await env.DB.prepare(`SELECT id, num, property, unit, summary, priority, status, opened_at, is_open FROM work_orders WHERE id = ?`).bind(j.work_order_id).first();
  if (!w) throw fail(`This work order is gone. Contact ${BRAND.name}.`, 404);
  const { results: notes } = await env.DB.prepare(
    `SELECT u.id, u.value AS text, u.created_at AS at, u.created_by AS by FROM ticket_updates u WHERE u.work_order_id = ? AND u.kind = 'note' ORDER BY u.created_at`).bind(w.id).all();
  const { results: ph } = await env.DB.prepare(`SELECT mime, data, update_id FROM photos WHERE work_order_id = ? ORDER BY created_at LIMIT 12`).bind(w.id).all();
  const b = street(w.property);
  return {
    num: w.num, summary: w.summary, priority: w.priority, street: b, building: "", unit: w.unit || "Whole building",
    opened_at: w.opened_at, done: j.status === "done" || !w.is_open, done_at: j.done_at,
    vendor: j.vendor || DEFAULT_VENDOR,
    notes: notes.filter((n) => n.text).map((n) => ({ text: n.text, at: n.at, who: n.by === "vendor" ? "Vendor" : String(n.by || "").startsWith("vendor:") ? n.by.slice(7) : BRAND.name })),
    photos: ph.map((p) => `data:${p.mime};base64,${b64(p.data)}`)
  };
}

export async function jobOpen(env, b) {
  const j = await byToken(env, b.token);
  if (j.status === "sent") await env.DB.prepare(`UPDATE vendor_jobs SET status = 'seen', seen_at = ? WHERE id = ?`).bind(iso(), j.id).run();
  return jobView(env, j);
}

function photoStmts(env, woId, updId, photos) {
  return (Array.isArray(photos) ? photos.slice(0, MAX_PHOTOS) : []).map((p) => {
    const m = String(p).match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/);
    if (!m) throw fail("Photos must be JPEG, PNG or WebP.");
    const bytes = Uint8Array.from(atob(m[2]), (c) => c.charCodeAt(0));
    if (bytes.length > MAX_PHOTO_BYTES) throw fail("A photo is too large.", 413);
    return env.DB.prepare(`INSERT INTO photos (id, work_order_id, mime, data, update_id) VALUES (?, ?, ?, ?, ?)`).bind(crypto.randomUUID(), woId, m[1], bytes, updId);
  });
}

// POST /tapi/job/note {token, text, photos[]}  and  POST /tapi/job/done {token, text?, photos[]}
export async function jobUpdate(env, b, done) {
  const j = await byToken(env, b.token);
  if (j.status === "done") throw fail("This work order is already marked done.", 409);
  const w = await env.DB.prepare(`SELECT id, is_open FROM work_orders WHERE id = ?`).bind(j.work_order_id).first();
  if (!w) throw fail(`This work order is gone. Contact ${BRAND.name}.`, 404);
  const text = String(b.text || "").trim().replace(/\s+/g, " ").slice(0, 1000);
  const photos = Array.isArray(b.photos) ? b.photos : [];
  if (!done && !text && !photos.length) throw fail("Write a note or add a photo.");
  const now = iso(), stmts = [];
  if (text || photos.length || done) {
    const id = uid();
    stmts.push(env.DB.prepare(`INSERT INTO ticket_updates (id, work_order_id, kind, value, created_by) VALUES (?, ?, 'note', ?, ?)`)
      .bind(id, w.id, done ? (text ? `Done: ${text}` : "Marked done.") : text, `vendor:${j.vendor || DEFAULT_VENDOR}`));
    stmts.push(...photoStmts(env, w.id, id, photos));
  }
  if (done) {
    stmts.push(env.DB.prepare(`UPDATE vendor_jobs SET status = 'done', done_at = ? WHERE id = ?`).bind(now, j.id));
    if (w.is_open) {
      stmts.push(env.DB.prepare(`UPDATE work_orders SET is_open = 0, status = 'Completed', closed_at = ? WHERE id = ?`).bind(now, w.id));
      stmts.push(env.DB.prepare(`INSERT INTO ticket_updates (id, work_order_id, kind, created_by) VALUES (?, ?, 'done', ?)`).bind(uid(), w.id, `vendor:${j.vendor || DEFAULT_VENDOR}`));
    }
  }
  await env.DB.batch(stmts);
  // Tell the manager when it's done (no details in the email; they're in Keeps House). Notes just show on the ticket.
  const to = String(env.ALERT_EMAIL || env.MAIL_REPLY_TO || "").split(",").map((x) => x.trim()).filter(Boolean);
  if (done && to.length) {
    const msg = `${j.vendor || DEFAULT_VENDOR} marked a work order done. See it on Tickets in Keeps House.`;
    await sendEmail(env, { to, subject: `${j.vendor || DEFAULT_VENDOR} finished a work order`, text: msg,
      html: `<p style="font:15px/1.5 -apple-system,Segoe UI,Helvetica,Arial,sans-serif">${msg}</p>` }).catch((e) => console.log("vendor alert", e.message));
  }
  return jobView(env, { ...j, status: done ? "done" : j.status, done_at: done ? now : j.done_at });
}

// ---------- Hosting and Stripe, for Settings (no secrets: only whether each is set) ----------
export const PLANS = ["self", "hosted"];
export async function hostingInfo(env, url) {
  const plan = await getSetting(env, "hosting_plan");
  const portal = String(env.PORTAL_HOSTS || "").split(",")[0].trim();
  const pk = String(env.STRIPE_PUBLISHABLE_KEY || "");
  return {
    plan: PLANS.includes(plan) ? plan : "self",
    hosting: { provider: "Cloudflare", worker: env.WORKER_NAME || "keepshouse", database: env.DB_NAME || "keepshouse", app_host: url.hostname, portal_host: portal || null,
      sign_in: env.ACCESS_TEAM_DOMAIN ? "Cloudflare Access" : "Not set up", access_team: env.ACCESS_TEAM_DOMAIN || null,
      email: env.RESEND_API_KEY ? "Resend" : "Not set up", mail_from: env.MAIL_FROM || null, ai: !!env.AI },
    stripe: { connected: !!env.STRIPE_SECRET_KEY && !!pk, mode: pk.startsWith("pk_test_") ? "test" : pk.startsWith("pk_live_") ? "live" : null,
      webhook: !!env.STRIPE_WEBHOOK_SECRET, bank: !!env.STRIPE_PMC_BANK, cards: String(env.CARD_PAYMENTS || "off") === "on",
      card_fee_pct: env.CARD_FEE_BPS ? Number(env.CARD_FEE_BPS) / 100 : null, late_fees: String(env.LATE_FEES || "off") === "on",
      webhook_url: portal ? `https://${portal}/stripe/webhook` : null }
  };
}
export async function saveHostingPlan(env, b, by) {
  const plan = String(b.plan || "");
  if (!PLANS.includes(plan)) throw fail("Pick how Keeps House is hosted.");
  await env.DB.prepare(`INSERT INTO app_settings (key, value, updated_by, updated_at) VALUES ('hosting_plan', ?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at`).bind(plan, by, iso()).run();
  return { plan };
}
