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

// GET /api/contacts/utility-suggestions: the utility companies already in the books (meters and utility bill lines),
// with the buildings each one serves, minus the ones already in Contacts. Contacts adds them in one tap.
export async function utilitySuggestions(env) {
  const norm = (s) => String(s || "").toLowerCase().replace(/,.*$/, "").replace(/\./g, "").replace(/\s+/g, " ").trim();
  const key = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const service = (s) => { const t = String(s || "").toLowerCase();
    return /electric|power|light/.test(t) ? "Electric" : /gas/.test(t) ? "Gas" : /sewer/.test(t) ? "Sewer" : /water/.test(t) ? "Water"
      : /trash|refuse|waste|garbage|recycl|republic services/.test(t) ? "Trash" : /internet|cable|fiber|comcast|verizon/.test(t) ? "Internet" : ""; };
  const q = (sql) => env.DB.prepare(sql).all().then((r) => r.results).catch(() => []);
  const [meters, lines, props, blds, have, hid] = await Promise.all([
    q(`SELECT property, utility, provider FROM fin_meters WHERE provider IS NOT NULL AND provider != '' AND (ended IS NULL OR ended = '')`),
    q(`SELECT owner, name, category, type FROM fin_lines WHERE (status IS NULL OR status != 'closed')`),
    q(`SELECT id, address FROM fin_properties`),
    q(`SELECT property FROM buildings`),
    q(`SELECT name, company FROM contacts WHERE kind = 'utility' AND archived = 0`),
    q(`SELECT value FROM app_settings WHERE key = 'utility_dismissed'`)
  ]);
  const bByNorm = new Map(blds.map((b) => [norm(b.property), b.property]));
  const bldOf = (pid) => { const p = props.find((x) => x.id === pid); return p ? bByNorm.get(norm(p.address)) || null : null; };
  const known = new Set(have.flatMap((c) => [key(c.name), key(c.company)]).filter(Boolean));
  // Suggestions staff dismissed (X) never come back from the same bills.
  for (const k of dismissedKeys(hid[0] && hid[0].value)) known.add(k);
  const out = new Map();
  const add = (name, svc, pid) => {
    name = str(name); if (!name || known.has(key(name))) return;
    const k = key(name); const s = out.get(k) || { name, trade: svc || "", serves: new Set() };
    if (!s.trade && svc) s.trade = svc;
    const b = bldOf(pid); if (b) s.serves.add(b);
    out.set(k, s);
  };
  for (const m of meters) add(m.provider, service(m.utility) || service(m.provider), m.property);
  for (const l of lines) if (/utilit/i.test(`${l.category} ${l.type}`)) add(l.name, service(l.name) || service(l.category), l.owner);
  return { suggestions: [...out.values()].map((s) => ({ ...s, serves: [...s.serves].sort() })).sort((a, b) => b.serves.length - a.serves.length || a.name.localeCompare(b.name)) };
}

const dismissedKeys = (v) => { try { const a = JSON.parse(v || "[]"); return Array.isArray(a) ? a.map(String) : []; } catch (e) { return []; } };
// POST /api/contacts/utility-dismiss {name}: hide that suggestion for good (Contacts, the X on a suggestion).
export async function dismissUtility(env, b, by) {
  const k = String(b.name || "").toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 120);
  if (!k) throw fail("Pick a suggestion.");
  const r = await env.DB.prepare(`SELECT value FROM app_settings WHERE key = 'utility_dismissed'`).first();
  const list = [...new Set([...dismissedKeys(r && r.value), k])].slice(-500);
  await env.DB.prepare(`INSERT INTO app_settings (key, value, updated_by, updated_at) VALUES ('utility_dismissed', ?, ?, ?)
    ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at`).bind(JSON.stringify(list), by || "", iso()).run();
  return { ok: true };
}
