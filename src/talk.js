// Keeps House, Phase 2: messages between a tenant and the manager, and documents the manager shares with them.
// Staff side (Keeps House, behind Access) and tenant side (rent portal) share these helpers.
import { sendEmail } from "./portal.js";
import { BRAND, foot } from "./brand.js";

const fail = (msg, status = 400) => Object.assign(new Error(msg), { public: msg, status });
const rid = (n) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(16).padStart(2, "0")).join("").toUpperCase();
const day = () => new Date().toISOString().slice(2, 10).replace(/-/g, "");
const street = (p) => String(p).replace(/\s+-\s+COM$/i, "");
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
export const MAX_DOC = 1_800_000;
const DOC_MIME = new Set(["application/pdf", "image/jpeg", "image/png"]);

async function tenantOf(env, property, unit) {
  const t = await env.DB.prepare(`SELECT tenant FROM tenants WHERE property = ? AND unit = ?`).bind(property, unit).first();
  if (!t) throw fail("No one lives there.", 404);
  return t.tenant;
}

// ---------- Messages ----------
export async function thread(env, property, unit, tenant, reader) {
  const { results } = await env.DB.prepare(`SELECT id, sender, body, created_at, read_at FROM messages WHERE property = ? AND unit = ? AND tenant = ? ORDER BY created_at LIMIT 300`)
    .bind(property, unit, tenant).all();
  // Photos sent with messages (040); before that table exists, messages have none.
  try {
    const { results: ph } = await env.DB.prepare(`SELECT p.id, p.message_id FROM message_photos p JOIN messages m ON m.id = p.message_id WHERE m.property = ? AND m.unit = ? AND m.tenant = ?`).bind(property, unit, tenant).all();
    const by = new Map(); for (const x of ph) { if (!by.has(x.message_id)) by.set(x.message_id, []); by.get(x.message_id).push(x.id); }
    for (const r of results) r.photos = by.get(r.id) || [];
  } catch (e) {}
  // Opening the thread marks the other side's messages read.
  const other = reader === "staff" ? "tenant" : "staff";
  if (reader !== "preview") await env.DB.prepare(`UPDATE messages SET read_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE property = ? AND unit = ? AND tenant = ? AND sender = ? AND read_at IS NULL`)
    .bind(property, unit, tenant, other).run();
  return results;
}

// Photos with a message: up to 3 JPEG, PNG or WebP data URLs, 1.5 MB each.
function photosFrom(list) {
  const out = [];
  for (const ph of (Array.isArray(list) ? list : []).slice(0, 3)) {
    const m = String(ph).match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/);
    if (!m) throw fail("Photos must be JPEG, PNG or WebP.");
    const bytes = Uint8Array.from(atob(m[2]), (c) => c.charCodeAt(0));
    if (bytes.length > 1_500_000) throw fail("A photo is too large.", 413);
    out.push({ mime: m[1], bytes });
  }
  return out;
}
export async function messagePhoto(env, id, scope) {
  const r = await env.DB.prepare(`SELECT p.mime, p.data, m.property, m.unit, m.tenant FROM message_photos p JOIN messages m ON m.id = p.message_id WHERE p.id = ?`).bind(id).first();
  if (!r || (scope && (r.property !== scope.property || r.unit !== scope.unit || r.tenant !== scope.tenant))) return new Response("Not found", { status: 404 });
  return new Response(new Uint8Array(r.data), { headers: { "content-type": r.mime, "cache-control": "private, max-age=86400", "x-content-type-options": "nosniff" } });
}
// Staff: mark a conversation read or unread (Dec 17). Unread = the tenant's latest message back to unread.
export async function markThread(env, property, unit, tenant, read) {
  if (read) await env.DB.prepare(`UPDATE messages SET read_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE property = ? AND unit = ? AND tenant = ? AND sender = 'tenant' AND read_at IS NULL`).bind(property, unit, tenant).run();
  else await env.DB.prepare(`UPDATE messages SET read_at = NULL WHERE id = (SELECT id FROM messages WHERE property = ? AND unit = ? AND tenant = ? AND sender = 'tenant' ORDER BY created_at DESC LIMIT 1)`).bind(property, unit, tenant).run();
  return { ok: true };
}

export async function postMessage(env, { property, unit, tenant, sender, body, by, origin, photos }) {
  const pics = photosFrom(photos);
  const text = String(body || "").trim().slice(0, 4000) || (pics.length ? "Photo" : "");
  if (text.length < 1) throw fail("Write a message first.");
  if (sender === "tenant") {
    const n = await env.DB.prepare(`SELECT COUNT(*) AS n FROM messages WHERE property = ? AND unit = ? AND tenant = ? AND sender = 'tenant' AND created_at > ?`)
      .bind(property, unit, tenant, new Date(Date.now() - 864e5).toISOString()).first();
    if (n.n >= 30) throw fail(`You've sent a lot of messages today. Contact ${BRAND.name} directly if it's urgent.`, 429);
  }
  const id = `M-${day()}-${rid(3)}`;
  await env.DB.batch([env.DB.prepare(`INSERT INTO messages (id, property, unit, tenant, sender, body, sent_by) VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .bind(id, property, unit, tenant, sender, text, by || ""),
    ...pics.map((p) => env.DB.prepare(`INSERT INTO message_photos (id, message_id, mime, data) VALUES (?, ?, ?, ?)`).bind(crypto.randomUUID(), id, p.mime, p.bytes))]);
  if (sender === "tenant") {
    // Tell the manager (tenant care reads the alert inbox).
    const to = String(env.MAIL_REPLY_TO || "").split(",").map((x) => x.trim()).filter(Boolean);
    const msg = `New message from ${tenant} · ${street(property)} · ${unit}\n\n${text}\n\nReply in Keeps House: https://${env.APP_HOST || "app.example.com"}/messages`;
    if (to.length) await sendEmail(env, { to, subject: `Message from ${tenant} · ${street(property)} · ${unit}`, text: msg,
      html: `<pre style="font:15px/1.5 -apple-system,Segoe UI,Helvetica,Arial,sans-serif;white-space:pre-wrap">${esc(msg)}</pre>` }).catch((e) => console.log("msg alert", e.message));
  } else {
    // Tell the tenant there's a reply, with the words, and where to answer.
    const acct = await env.DB.prepare(`SELECT email, name FROM portal_tenants WHERE property = ? AND unit = ? AND active = 1 LIMIT 1`).bind(property, unit).first();
    const lz = await env.DB.prepare(`SELECT email FROM leases WHERE property = ? AND unit = ? AND tenant = ?`).bind(property, unit, tenant).first();
    const to = acct?.email || lz?.email;
    if (to) {
      const first = tenant.split(/\s+/)[0];
      const link = origin || "https://pay.example.com";
      const msg = `Hi ${first},\n\nYou have a new message from ${BRAND.name}:\n\n${text}\n\nReply in your rent portal: ${link}\n\n${foot()}`;
      await sendEmail(env, { to, subject: `New message from ${BRAND.name}`, text: msg,
        html: `<div style="font:16px/1.5 -apple-system,Segoe UI,Helvetica,Arial,sans-serif;color:#12201A;max-width:520px">${esc(msg).replace(/\n/g, "<br>")}</div>` }).catch((e) => console.log("msg email", e.message));
    }
  }
  return { id };
}

// Staff inbox: one row per thread, newest first, with unread tenant messages counted.
export async function inbox(env) {
  const { results } = await env.DB.prepare(
    `SELECT property, unit, tenant, MAX(created_at) AS last_at,
            SUM(CASE WHEN sender = 'tenant' AND read_at IS NULL THEN 1 ELSE 0 END) AS unread,
            (SELECT body FROM messages m2 WHERE m2.property = m.property AND m2.unit = m.unit AND m2.tenant = m.tenant ORDER BY created_at DESC LIMIT 1) AS last_body,
            (SELECT sender FROM messages m3 WHERE m3.property = m.property AND m3.unit = m.unit AND m3.tenant = m.tenant ORDER BY created_at DESC LIMIT 1) AS last_sender
       FROM messages m GROUP BY property, unit, tenant ORDER BY last_at DESC LIMIT 200`).all();
  return results;
}

// ---------- Documents ----------
export async function docList(env, property, unit, tenant) {
  const { results } = await env.DB.prepare(`SELECT id, title, kind, mime, size, created_at FROM documents WHERE property = ? AND unit = ? AND tenant = ? AND removed_at IS NULL ORDER BY created_at DESC`)
    .bind(property, unit, tenant).all();
  return results;
}

export async function addDoc(env, b, by) {
  const property = String(b.property || "").trim(), unit = String(b.unit || "").trim();
  const tenant = await tenantOf(env, property, unit);
  const title = String(b.title || "").trim().slice(0, 120);
  if (!title) throw fail("Name the document (the tenant sees this).");
  const kind = ["lease", "notice", "other"].includes(b.kind) ? b.kind : "other";
  const m = String(b.data || "").match(/^data:([\w/+.-]+);base64,([A-Za-z0-9+/=]+)$/);
  if (!m || !DOC_MIME.has(m[1])) throw fail("Upload a PDF, JPEG or PNG.");
  const bytes = Uint8Array.from(atob(m[2]), (c) => c.charCodeAt(0));
  if (bytes.length > MAX_DOC) throw fail("That file is over 1.8 MB. Save a smaller PDF and try again.", 413);
  const id = `DOC-${rid(4)}`;
  await env.DB.prepare(`INSERT INTO documents (id, property, unit, tenant, title, kind, mime, size, data, uploaded_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(id, property, unit, tenant, title, kind, m[1], bytes.length, bytes, by).run();
  return { id };
}

export async function docFile(env, id, scope) {
  const d = await env.DB.prepare(`SELECT * FROM documents WHERE id = ? AND removed_at IS NULL`).bind(id).first();
  if (!d || (scope && (d.property !== scope.property || d.unit !== scope.unit || d.tenant !== scope.tenant))) throw fail("Not found.", 404);
  const ext = d.mime === "application/pdf" ? "pdf" : d.mime === "image/png" ? "png" : "jpg";
  const name = `${d.title.replace(/[^\w .-]+/g, "").trim() || "document"}.${ext}`;
  return new Response(new Uint8Array(d.data), { headers: { "content-type": d.mime, "content-disposition": `inline; filename="${name}"`,
    "cache-control": "private, no-store", "x-content-type-options": "nosniff" } });
}

export async function removeDoc(env, id, by) {
  const r = await env.DB.prepare(`UPDATE documents SET removed_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now'), uploaded_by = uploaded_by || ' · removed by ' || ? WHERE id = ? AND removed_at IS NULL`).bind(by, id).run();
  if (!r.meta.changes) throw fail("Not found.", 404);
  return { ok: true };
}
