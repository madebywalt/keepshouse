import { validDob } from "./portal.js";
// Keeps House — one apartment: its facts (beds, baths, square feet, notes), who has lived there, and its repair history.
const fail = (msg, status = 400) => Object.assign(new Error(msg), { public: msg, status });

export async function unitOne(env, property, unit) {
  const [{ results: f }, { results: hist }, { results: tix }] = await env.DB.batch([
    env.DB.prepare(`SELECT kind, beds, baths, sqft, market_rent_cents, vacant_since, status, company, asking_rent_cents, notes, updated_by, updated_at FROM unit_facts WHERE property = ? AND unit = ?`).bind(property, unit),
    env.DB.prepare(`SELECT id, tenant, move_in, move_out, rent_cents, status, final_balance_cents FROM tenancies WHERE property = ? AND unit = ? ORDER BY COALESCE(move_in, '') DESC LIMIT 30`).bind(property, unit),
    env.DB.prepare(`SELECT id, summary, priority, opened_at, closed_at, is_open FROM work_orders WHERE property = ? AND unit = ? AND is_sample = 0 ORDER BY opened_at DESC LIMIT 20`).bind(property, unit)
  ]);
  return { facts: f[0] || null, tenancies: hist, tickets: tix };
}

export async function saveFacts(env, b, by) {
  const property = String(b.property || "").trim(), unit = String(b.unit || "").trim();
  if (!property || !unit) throw fail("Which unit or suite?");
  const num = (v, max, int) => {
    if (v === "" || v == null) return null;
    const n = Number(String(v).replace(/[,\s]/g, ""));
    if (!Number.isFinite(n) || n < 0 || n > max) throw fail("Check the numbers.");
    return int ? Math.round(n) : Math.round(n * 2) / 2;
  };
  const beds = num(b.beds, 20), baths = num(b.baths, 20), sqft = num(b.sqft, 100000, true);
  const notes = String(b.notes || "").trim().slice(0, 2000);
  const money = (v) => (v === "" || v == null ? null : Math.round(Number(String(v).replace(/[$,\s]/g, "")) * 100));
  const market = money(b.market_rent), asking = money(b.asking_rent);
  for (const c of [market, asking]) if (c != null && (!Number.isFinite(c) || c < 0 || c > 10_000_000)) throw fail("Check the rent.");
  const status = ["ready", "needs_work"].includes(b.status) ? b.status : null;
  const company = String(b.company || "").trim().slice(0, 120) || null;
  const vacant = String(b.vacant_since || "").trim();
  if (vacant && !/^\d{4}-\d{2}-\d{2}$/.test(vacant)) throw fail("Check the empty-since date.");
  const kind = /^Suite\s/i.test(unit) ? "commercial" : "residential";
  await env.DB.prepare(
    `INSERT INTO unit_facts (property, unit, kind, beds, baths, sqft, market_rent_cents, asking_rent_cents, status, company, vacant_since, notes, updated_by, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
     ON CONFLICT (property, unit) DO UPDATE SET kind = excluded.kind, beds = excluded.beds, baths = excluded.baths, sqft = excluded.sqft,
       market_rent_cents = excluded.market_rent_cents, asking_rent_cents = excluded.asking_rent_cents, status = excluded.status, company = excluded.company,
       vacant_since = excluded.vacant_since, notes = excluded.notes, updated_by = excluded.updated_by, updated_at = excluded.updated_at`
  ).bind(property, unit, kind, kind === "commercial" ? null : beds, kind === "commercial" ? null : baths, sqft, market, asking, status, company, vacant || null, notes, by).run();
  return { ok: true };
}

// The other people on a lease: contact details keyed by name (the names themselves live in leases.household).
export async function householdFor(env, property, unit) {
  const { results } = await env.DB.prepare(`SELECT name, role, email, phone, dob, notes, updated_at FROM household WHERE property = ? AND unit = ?`).bind(property, unit).all();
  return { people: results };
}
export async function saveHousehold(env, b, by) {
  const property = String(b.property || "").trim(), unit = String(b.unit || "").trim(), name = String(b.name || "").trim().slice(0, 120);
  if (!property || !unit || !name) throw fail("Which person?");
  const role = ["on_lease", "occupant", "cosigner"].includes(b.role) ? b.role : "on_lease";
  const email = String(b.email || "").trim().toLowerCase() || null;
  if (email && (email.length > 200 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) throw fail("Check the email address.");
  const phone = String(b.phone || "").trim().slice(0, 40) || null;
  const notes = String(b.notes || "").trim().slice(0, 1000);
  const dob = String(b.dob || "").trim() || null;
  if (dob && !validDob(dob)) throw fail("Check the date of birth.");
  await env.DB.prepare(
    `INSERT INTO household (property, unit, name, role, email, phone, dob, notes, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
     ON CONFLICT (property, unit, name) DO UPDATE SET role = excluded.role, email = excluded.email, phone = excluded.phone, dob = excluded.dob, notes = excluded.notes,
       updated_by = excluded.updated_by, updated_at = excluded.updated_at`
  ).bind(property, unit, name, role, email, phone, dob, notes, by).run();
  return { ok: true };
}

// Rent received by month for one building, last 12 months: the rent history (rent_history, by the month it was for) plus
// payments recorded in Keeps House (by the day received). Display only; balances come from the ledger.
export async function rentGrid(env, building) {
  const now = new Date(), months = [];
  for (let i = 11; i >= 0; i--) { const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1)); months.push(d.toISOString().slice(0, 7)); }
  const from = months[0], like = `${building}%`;
  const [{ results: hist }, { results: pays }, { results: units }] = await env.DB.batch([
    env.DB.prepare(`SELECT unit, month, amount_cents, paid_on, method, tenant, source, notes FROM rent_history WHERE property LIKE ? AND month >= ?`).bind(like, from),
    env.DB.prepare(`SELECT unit, substr(received_on, 1, 7) AS month, amount_cents, received_on AS paid_on, method, tenant, 'Keeps House' AS source, reference AS notes FROM payments WHERE property LIKE ? AND received_on >= ?`).bind(like, `${from}-01`),
    env.DB.prepare(`SELECT unit, sort FROM units WHERE property LIKE ? ORDER BY sort`).bind(like)
  ]);
  const rows = new Map(units.map((u) => [u.unit, { unit: u.unit, cells: Object.fromEntries(months.map((m) => [m, null])), items: [] }]));
  for (const p of [...hist, ...pays]) {
    if (!months.includes(p.month)) continue;
    if (!rows.has(p.unit)) rows.set(p.unit, { unit: p.unit, cells: Object.fromEntries(months.map((m) => [m, null])), items: [] });
    const r = rows.get(p.unit); r.cells[p.month] = (r.cells[p.month] || 0) + p.amount_cents; r.items.push(p);
  }
  return { months, rows: [...rows.values()] };
}

// Just the business name on a unit (tenant page): leaves the other unit facts alone.
export async function saveCompany(env, b, by) {
  const property = String(b.property || "").trim(), unit = String(b.unit || "").trim();
  if (!property || !unit) throw Object.assign(new Error("Which unit?"), { public: "Which unit?", status: 400 });
  const company = String(b.company || "").replace(/\s+/g, " ").trim().slice(0, 120) || null;
  await env.DB.prepare(`INSERT INTO unit_facts (property, unit, company, updated_by, updated_at) VALUES (?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
    ON CONFLICT (property, unit) DO UPDATE SET company = excluded.company, updated_by = excluded.updated_by, updated_at = excluded.updated_at`).bind(property, unit, company, by).run();
  return { ok: true, company };
}
