// Payments by email: read bank and app payment notices, match the sender to a tenant, and list them
// as "Payments to confirm" on Rent. Nothing posts to a ledger without a staff tap; a transaction number is used once.
const fail = (msg, status = 400) => Object.assign(new Error(msg), { public: msg, status });
const ymd = (d) => { const x = new Date(d); return isNaN(x) ? null : x.toISOString().slice(0, 10); };

// Notices we read: Zelle (Chase and other banks), Venmo, Cash App. Returns null for anything else.
export function parseNotice(subject, text, date) {
  const t = String(text || "").replace(/=\r?\n/g, "").replace(/=([0-9A-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))).replace(/<[^>]+>/g, " ").replace(/&nbsp;|&#160;/g, " ").replace(/\s+/g, " ");
  const s = String(subject || "");
  const all = `${s} ${t}`;
  const source = /zelle/i.test(all) ? "Zelle" : /venmo/i.test(all) ? "Venmo" : /cash ?app/i.test(all) ? "Cash App" : null;
  if (!source) return null;
  const m = all.match(/([A-Z][A-Za-z.'\- ]{2,60}?) (?:sent you|paid you) \$([\d,]+\.\d{2})/) || all.match(/You received \$([\d,]+\.\d{2}) from ([A-Z][A-Za-z.'\- ]{2,60})/i);
  if (!m) return null;
  const [sender, amt] = m[0].startsWith("You received") ? [m[2], m[1]] : [m[1], m[2]];
  const cents = Math.round(Number(amt.replace(/,/g, "")) * 100);
  if (!(cents > 0)) return null;
  const txn = (all.match(/(?:transaction|confirmation|reference)(?: number| ID| #)?:?\s*#?\s*([A-Za-z0-9]{6,30})/i) || [])[1] || null;
  const on = (all.match(/(?:sent on|on|date)\s*:?\s*([A-Z][a-z]{2,8} \d{1,2}, \d{4})/) || [])[1];
  return { source, sender: sender.trim().replace(/\s+/g, " "), amount_cents: cents, txn, sent_on: ymd(on) || ymd(date) || new Date().toISOString().slice(0, 10), subject: s.slice(0, 200) };
}

async function matchTenant(env, sender) {
  const a = await env.DB.prepare(`SELECT property, unit FROM payer_aliases WHERE alias = ?`).bind(sender.toUpperCase()).first();
  if (a) return a;
  const { results } = await env.DB.prepare(`SELECT property, unit, tenant FROM tenants`).all();
  const norm = (x) => String(x).toUpperCase().replace(/[^A-Z ]/g, "").replace(/\s+/g, " ").trim();
  const hits = results.filter((r) => norm(r.tenant) === norm(sender));
  return hits.length === 1 ? hits[0] : null;
}

export async function addNotice(env, n) {
  if (n.txn) { const dup = await env.DB.prepare(`SELECT id, status FROM payment_inbox WHERE source = ? AND txn = ?`).bind(n.source, n.txn).first(); if (dup) return { id: dup.id, duplicate: true }; }
  const hit = await matchTenant(env, n.sender);
  const id = `PI-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
  await env.DB.prepare(`INSERT INTO payment_inbox (id, source, sender, amount_cents, sent_on, txn, subject, property, unit) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(id, n.source, n.sender, n.amount_cents, n.sent_on, n.txn, n.subject || "", hit ? hit.property : null, hit ? hit.unit : null).run();
  return { id, matched: !!hit };
}

// Email arriving at the install's payments address. Only bank and app senders and the install's own addresses count.
const BANK_FROM = /@(?:[a-z0-9-]+\.)*(chase\.com|zellepay\.com|venmo\.com|cash\.app|square\.com|bankofamerica\.com|wellsfargo\.com|pnc\.com|citizensbank\.com|capitalone\.com)$/i;
export async function emailIn(message, env) {
  // Envelope sender: a bank, or the install's own mailbox forwarding bank mail (Gmail routing keeps the
  // envelope as finance@...). Either way the message's own From header must be a bank or payment app.
  const env_from = String(message.from || "").toLowerCase();
  const hdr = String(message.headers.get("from") || "").toLowerCase(), hdrAddr = (hdr.match(/<([^>]+)>/) || [, hdr])[1].trim();
  const own = String(env.PAYMENTS_FROM_OK || "").toLowerCase().split(",").map((x) => x.trim()).filter(Boolean);
  if (!(BANK_FROM.test(env_from) || own.includes(env_from)) || !BANK_FROM.test(hdrAddr)) { console.log("payment email: sender not accepted"); return; }
  const raw = await new Response(message.raw).text();
  const n = parseNotice(message.headers.get("subject"), raw, message.headers.get("date"));
  if (!n) { console.log("payment email: not a payment notice"); return; }
  const r = await addNotice(env, n); console.log("payment email", r.duplicate ? "duplicate" : r.matched ? "matched" : "unmatched");
}

export async function inboxList(env) {
  const { results } = await env.DB.prepare(`SELECT i.*, t.tenant FROM payment_inbox i LEFT JOIN tenants t ON t.property = i.property AND t.unit = i.unit WHERE i.status = 'pending' ORDER BY i.sent_on DESC LIMIT 100`).all();
  return { items: results };
}

export async function decide(env, b, by) {
  const it = await env.DB.prepare(`SELECT * FROM payment_inbox WHERE id = ? AND status = 'pending'`).bind(String(b.id || "")).first();
  if (!it) throw fail("That payment was already handled.", 409);
  if (b.action === "dismiss") {
    await env.DB.prepare(`UPDATE payment_inbox SET status = 'dismissed', decided_by = ?, decided_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ?`).bind(by, it.id).run();
    return { ok: true };
  }
  const property = String(b.property || it.property || ""), unit = String(b.unit || it.unit || "");
  const t = await env.DB.prepare(`SELECT tenant FROM tenants WHERE property = ? AND unit = ?`).bind(property, unit).first();
  if (!t) throw fail("Pick the tenant this payment is from.");
  const key = it.txn ? `${it.source.toLowerCase().replace(/\s+/g, "")}-${it.txn}` : `inbox-${it.id}`;
  const dup = await env.DB.prepare(`SELECT id FROM payments WHERE client_key = ?`).bind(key).first();
  if (dup) throw fail("This payment is already on a ledger.", 409);
  const pid = `R-${it.sent_on.slice(2).replace(/-/g, "")}-${crypto.randomUUID().slice(0, 4).toUpperCase()}`;
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO payments (id, property, unit, tenant, amount_cents, method, reference, received_on, collected_by, client_key) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(pid, property, unit, t.tenant, it.amount_cents, it.source, it.txn ? `${it.source} ${it.txn}`.slice(0, 40) : it.source, it.sent_on, by, key),
    env.DB.prepare(`UPDATE payment_inbox SET status = 'confirmed', property = ?, unit = ?, payment_id = ?, decided_by = ?, decided_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ?`).bind(property, unit, pid, by, it.id),
    // Remember the sender's name for next time.
    env.DB.prepare(`INSERT INTO payer_aliases (alias, property, unit, created_by) VALUES (?, ?, ?, ?) ON CONFLICT(alias) DO UPDATE SET property = excluded.property, unit = excluded.unit`).bind(it.sender.toUpperCase(), property, unit, by)
  ]);
  return { ok: true, payment_id: pid };
}
