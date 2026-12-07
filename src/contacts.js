import { portalOrigin } from "./portal.js";
// Keeps House: contacts (a small address book, not a CRM): vendors with their trade, owners, lenders and utilities.
const fail = (msg, status = 400) => Object.assign(new Error(msg), { public: msg, status });
const iso = () => new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
const str = (v, n = 120) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n);
const rid = () => [...crypto.getRandomValues(new Uint8Array(4))].map((b) => b.toString(16).padStart(2, "0")).join("").toUpperCase();
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const KINDS = ["vendor", "owner", "lender", "utility", "other"];
export const SERVICES = ["Electric", "Gas", "Water", "Sewer", "Trash", "Internet"];
const parse = (s) => { try { const a = JSON.parse(s || "[]"); return Array.isArray(a) ? a : []; } catch (e) { return []; } };

export async function listContacts(env) {
  const [{ results: cs }, { results: jobs }, { results: blds }] = await env.DB.batch([
    env.DB.prepare(`SELECT * FROM contacts WHERE archived = 0 ORDER BY kind, name`),
    env.DB.prepare(`SELECT j.contact_id, COUNT(*) AS open FROM vendor_jobs j JOIN work_orders w ON w.id = j.work_order_id
      WHERE j.status IN ('sent', 'seen') AND w.is_open = 1 GROUP BY j.contact_id`),
    env.DB.prepare(`SELECT property, name, owner_id FROM buildings WHERE owner_id IS NOT NULL`)
  ]);
  const open = new Map(jobs.map((j) => [j.contact_id, j.open]));
  // Owners with an email sign in here to see their own buildings, read only.
  const owner_signin = env.PORTAL_HOSTS ? `${portalOrigin(env)}/owner` : null;
  return { owner_signin, contacts: cs.map((c) => ({ ...c, archived: !!c.archived, open_jobs: open.get(c.id) || 0,
    serves: parse(c.serves),
    buildings: c.kind === "utility" ? parse(c.serves) : blds.filter((b) => b.owner_id === c.id).map((b) => b.name || b.property) })) };
}

// POST /api/contacts/save {id?, kind, name, company, trade, email, phone, website, serves, notes}
export async function saveContact(env, b, by) {
  const kind = KINDS.includes(b.kind) ? b.kind : null;
  if (!kind) throw fail("Pick vendor, owner, lender, utility or other.");
  const name = str(b.name), email = str(b.email, 200).toLowerCase();
  if (!name) throw fail("Enter a name.");
  if (email && !EMAIL.test(email)) throw fail("Check the email.");
  let website = str(b.website, 200);
  if (website && !/^https?:\/\//i.test(website)) website = `https://${website}`;
  if (website) { try { const u = new URL(website); if (!/^https?:$/.test(u.protocol) || !u.hostname.includes(".")) throw 0; website = u.href; } catch (e) { throw fail("Check the website."); } }
  let serves = [];
  if (kind === "utility" && Array.isArray(b.serves) && b.serves.length) {
    const { results: bl } = await env.DB.prepare(`SELECT property FROM buildings`).all();
    const known = new Set(bl.map((x) => x.property));
    serves = [...new Set(b.serves.map((x) => str(x)).filter((x) => known.has(x)))].slice(0, 50);
  }
  const trade = kind === "vendor" || kind === "utility" ? str(b.trade, 60) : "";
  const row = [kind, name, str(b.company), trade, email, str(b.phone, 40), website, JSON.stringify(serves), String(b.notes || "").trim().slice(0, 2000)];
  if (b.id) {
    const r = await env.DB.prepare(`UPDATE contacts SET kind = ?, name = ?, company = ?, trade = ?, email = ?, phone = ?, website = ?, serves = ?, notes = ?, updated_at = ? WHERE id = ? AND archived = 0`)
      .bind(...row, iso(), str(b.id, 20)).run();
    if (!r.meta.changes) throw fail("That contact is gone.", 404);
    return { id: str(b.id, 20) };
  }
  const id = `CT-${rid()}`;
  await env.DB.prepare(`INSERT INTO contacts (id, kind, name, company, trade, email, phone, website, serves, notes, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(id, ...row, by).run();
  return { id };
}

export async function archiveContact(env, id) {
  const r = await env.DB.prepare(`UPDATE contacts SET archived = 1, updated_at = ? WHERE id = ? AND archived = 0`).bind(iso(), id).run();
  if (!r.meta.changes) throw fail("That contact is already gone.", 404);
  await env.DB.prepare(`UPDATE buildings SET owner_id = NULL WHERE owner_id = ?`).bind(id).run();
  return { ok: true };
}
