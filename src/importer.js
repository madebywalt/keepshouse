// Import tenants from a spreadsheet (Tenants > Import). For a landlord starting on Keeps House with people already living
// in their units: each row adds the building and unit if they're new, the tenant, their lease, and what they owe today as
// the opening balance (rent is added on each 1st after today). Rows for units that already have a tenant are skipped.
// The page sends the rows twice: first to check (commit false, nothing saved), then to save (commit true).
import { easternDate } from "./rent.js";

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MAX_ROWS = 500;
const fail = (msg, status = 400) => Object.assign(new Error(msg), { public: msg, status });
const rid = (n = 4) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(16).padStart(2, "0")).join("").toUpperCase();
const str = (v, n = 120) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n);
// Money: "$1,250.00", "1250", "(75.00)" or "-75" (a credit). Returns cents, null for blank, NaN for nonsense.
function cents(v) {
  const s = String(v ?? "").trim();
  if (!s) return null;
  const neg = /^\(.*\)$/.test(s) || /^-/.test(s);
  const n = Number(s.replace(/[()$,\s-]/g, ""));
  if (!Number.isFinite(n) || n > 100000) return NaN;
  return Math.round(n * 100) * (neg ? -1 : 1);
}
// Dates: 2026-03-01, 3/1/2026 or 3/1/26.
function day(v) {
  const s = String(v ?? "").trim();
  if (!s) return "";
  if (DATE.test(s)) return s;
  const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/);
  if (!m) return null;
  const y = m[3].length === 2 ? 2000 + +m[3] : +m[3];
  const d = `${y}-${String(+m[1]).padStart(2, "0")}-${String(+m[2]).padStart(2, "0")}`;
  return Number.isNaN(Date.parse(d + "T12:00:00Z")) ? null : d;
}

function check(r, i) {
  const out = { row: i + 2, building: str(r.building), unit: str(r.unit, 60), tenant: str(r.tenant), email: str(r.email, 200).toLowerCase(), phone: str(r.phone, 40), errors: [] };
  const rent = cents(r.rent), bal = cents(r.balance), dep = cents(r.deposit);
  out.rent_cents = rent; out.balance_cents = bal ?? 0; out.deposit_cents = dep && dep > 0 ? dep : null;
  out.lease_start = day(r.lease_start); out.lease_end = day(r.lease_end);
  if (!out.building || !/^\d+[A-Za-z]?\s+\S/.test(out.building)) out.errors.push("Building needs a street address, like 123 Main St.");
  if (!out.unit) out.errors.push("Unit is missing.");
  if (!out.tenant) out.errors.push("Tenant name is missing.");
  if (rent == null || Number.isNaN(rent) || rent <= 0) out.errors.push("Rent needs an amount, like 1250.");
  if (Number.isNaN(bal)) out.errors.push("Owes today isn't an amount.");
  if (Number.isNaN(dep)) out.errors.push("Deposit isn't an amount.");
  if (out.email && !EMAIL.test(out.email)) out.errors.push("Email doesn't look right.");
  if (out.lease_start === null) out.errors.push("Lease start isn't a date, like 1/31/2026.");
  if (out.lease_end === null) out.errors.push("Lease end isn't a date, like 1/31/2026.");
  if (out.lease_start && out.lease_end && out.lease_end <= out.lease_start) out.errors.push("Lease end is before lease start.");
  return out;
}

export async function importTenants(env, b, by) {
  const rows = Array.isArray(b.rows) ? b.rows : [];
  if (!rows.length) throw fail("The file has no rows.");
  if (rows.length > MAX_ROWS) throw fail(`That file is too big. Split it into smaller files and import them one at a time (up to ${MAX_ROWS} rows each).`);
  const checked = rows.map(check);
  const [{ results: blds }, { results: units }, { results: ten }] = await env.DB.batch([
    env.DB.prepare(`SELECT property FROM buildings`), env.DB.prepare(`SELECT property, unit FROM units`), env.DB.prepare(`SELECT property, unit, tenant FROM tenants`),
  ]);
  const bset = new Set(blds.map((x) => x.property.toLowerCase()));
  const bname = new Map(blds.map((x) => [x.property.toLowerCase(), x.property]));
  const uset = new Set(units.map((x) => `${x.property.toLowerCase()}|${x.unit.toLowerCase()}`));
  const taken = new Map(ten.map((x) => [`${x.property.toLowerCase()}|${x.unit.toLowerCase()}`, x.tenant]));
  const seen = new Set();
  for (const r of checked) {
    if (r.errors.length) continue;
    r.building = bname.get(r.building.toLowerCase()) || r.building;   // match an existing building's spelling
    const k = `${r.building.toLowerCase()}|${r.unit.toLowerCase()}`;
    if (seen.has(k)) r.errors.push("This unit is in the file twice.");
    else if (taken.has(k)) r.skip = `${taken.get(k)} already lives here.`;
    seen.add(k);
    r.new_building = !bset.has(r.building.toLowerCase());
    r.new_unit = !uset.has(k);
  }
  const ok = checked.filter((r) => !r.errors.length && !r.skip);
  const summary = { rows: checked.length, ready: ok.length, skipped: checked.filter((r) => r.skip).length, problems: checked.filter((r) => r.errors.length).length,
    new_buildings: [...new Set(ok.filter((r) => r.new_building).map((r) => r.building))].length, new_units: ok.filter((r) => r.new_unit).length };
  const report = checked.map((r) => ({ row: r.row, building: r.building, unit: r.unit, tenant: r.tenant, errors: r.errors, skip: r.skip || "" }));
  if (!b.commit) return { summary, rows: report };
  if (summary.problems) throw fail("Fix the rows with problems first, then import again.");

  const today = easternDate(), stmts = [];
  const nextSort = new Map();
  for (const u of units) nextSort.set(u.property.toLowerCase(), (nextSort.get(u.property.toLowerCase()) || 0) + 1);
  for (const bld of new Set(ok.filter((r) => r.new_building).map((r) => r.building)))
    stmts.push(env.DB.prepare(`INSERT OR IGNORE INTO buildings (property, updated_by) VALUES (?, ?)`).bind(bld, by));
  for (const r of ok) {
    const type = r.lease_end ? "fixed" : "month-to-month";
    if (r.new_unit) {
      const s = (nextSort.get(r.building.toLowerCase()) || 0) + 1; nextSort.set(r.building.toLowerCase(), s);
      stmts.push(env.DB.prepare(`INSERT OR IGNORE INTO units (property, unit, sort) VALUES (?, ?, ?)`).bind(r.building, r.unit, s));
    }
    stmts.push(
      env.DB.prepare(`INSERT INTO tenants (property, unit, tenant, rent_cents, status, source) VALUES (?, ?, ?, ?, 'Current', 'landlord')`).bind(r.building, r.unit, r.tenant, r.rent_cents),
      env.DB.prepare(`INSERT OR IGNORE INTO landlord_units (property, unit) VALUES (?, ?)`).bind(r.building, r.unit),
      env.DB.prepare(`INSERT INTO leases (property, unit, tenant, household, lease_start, lease_end, move_out, lease_type, deposit_cents, last_month_cents, email, phone, source, updated_by)
                      VALUES (?, ?, ?, '[]', ?, ?, NULL, ?, ?, NULL, ?, ?, 'import', ?)
                      ON CONFLICT (property, unit) DO UPDATE SET tenant = excluded.tenant, lease_start = excluded.lease_start, lease_end = excluded.lease_end, move_out = NULL,
                        lease_type = excluded.lease_type, deposit_cents = excluded.deposit_cents, email = excluded.email, phone = excluded.phone, source = 'import',
                        updated_by = excluded.updated_by, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')`)
        .bind(r.building, r.unit, r.tenant, r.lease_start || null, r.lease_end || null, type, r.deposit_cents, r.email || null, r.phone || null, by),
      env.DB.prepare(`INSERT INTO balances (property, unit, tenant, opening_cents, as_of, note, set_by) VALUES (?, ?, ?, ?, ?, 'Imported', ?)
                      ON CONFLICT (property, unit) DO UPDATE SET tenant = excluded.tenant, opening_cents = excluded.opening_cents, as_of = excluded.as_of, note = 'Imported',
                        set_by = excluded.set_by, set_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')`).bind(r.building, r.unit, r.tenant, r.balance_cents, today, by),
      env.DB.prepare(`INSERT INTO tenancies (id, property, unit, tenant, email, phone, household, move_in, rent_cents, lease_type, lease_end, deposit_cents, last_month_cents, moved_in_by, note)
                      VALUES (?, ?, ?, ?, ?, ?, '[]', ?, ?, ?, ?, ?, NULL, ?, 'Imported from a spreadsheet')`)
        .bind(`TN-${rid()}`, r.building, r.unit, r.tenant, r.email || null, r.phone || null, r.lease_start || today, r.rent_cents, type, r.lease_end || null, r.deposit_cents, by),
    );
  }
  // Each D1 batch is one transaction. A file of up to ~80 rows goes in one batch (all or nothing); bigger files go in parts.
  for (let i = 0; i < stmts.length; i += 500) await env.DB.batch(stmts.slice(i, i + 500));
  return { summary, imported: ok.length };
}
