// Keeps House: building money (lines, bills, meters, loans, parcels, issues). An API for money screens to read and edit;
// units and rent payments come from Keeps House's own tables.
import { balanceRows } from "./rent.js";

const fail = (msg, status = 400) => Object.assign(new Error(msg), { public: msg, status });
const TABLES = { entities: "fin_entities", properties: "fin_properties", lines: "fin_lines", bills: "fin_bills", meters: "fin_meters",
  loans: "fin_loans", parcels: "fin_parcels", issues: "fin_issues" };
const COLS = {
  fin_entities: ["id", "name", "role", "sort"],
  fin_properties: ["id", "parent", "name", "address", "sort", "acquired"],
  fin_lines: ["id", "owner", "name", "type", "category", "amount", "freq", "due", "autopay", "pay_from", "last_checked", "notes", "status", "account"],
  fin_bills: ["id", "line", "month", "amount", "usage", "unit", "notes", "meter", "kind", "parcel"],
  fin_meters: ["id", "property", "unit", "line", "utility", "provider", "account_last4", "label", "service_address", "started", "ended", "notes", "account_number"],
  fin_loans: ["id", "owner", "lender", "kind", "original", "balance", "balance_as_of", "rate", "payment", "freq", "interest_only", "started", "maturity", "collateral", "position", "guarantor", "line", "status", "notes", "sort"],
  fin_parcels: ["id", "property", "parcel_id", "address", "kind", "owner", "assessed", "assessed_year", "lot", "tax_annual", "tax_note", "status", "notes", "sort", "tax_county", "tax_local", "tax_school", "tax_other"],
  fin_issues: ["id", "owner", "title", "detail", "kind", "impact", "status", "sort"]
};
const BOOL = { fin_lines: ["autopay"], fin_loans: ["interest_only"] };
const norm = (s) => String(s || "").toLowerCase().replace(/,.*$/, "").replace(/\./g, "").replace(/\s+/g, " ").trim();

// Who owns a building (owner on record from its parcels), for the building page and reports.
export async function buildingOwner(env, address) {
  const { results: props } = await env.DB.prepare(`SELECT id, address, parent FROM fin_properties`).all();
  // An owner typed in on the building page wins over the parcels' owner on record.
  const set = await env.DB.prepare(`SELECT owner FROM buildings WHERE property = ?`).bind(address).first().catch(() => null);
  if (set && set.owner) return { owners: [set.owner], entity: null, set: true };
  const p = props.find((x) => norm(x.address) === norm(address));
  if (!p) return { owners: [], entity: null };
  const { results } = await env.DB.prepare(`SELECT DISTINCT owner FROM fin_parcels WHERE property = ? AND owner != '' ORDER BY owner`).bind(p.id).all();
  const e = await env.DB.prepare(`SELECT name FROM fin_entities WHERE id = ?`).bind(p.parent).first();
  return { owners: results.map((r) => r.owner), entity: e ? e.name : null };
}

export async function finAll(env) {
  const names = Object.keys(TABLES);
  const res = await env.DB.batch(names.map((k) => env.DB.prepare(`SELECT * FROM ${TABLES[k]}${k === "lines" ? " ORDER BY created_at" : ""}`)));
  const out = {};
  names.forEach((k, i) => { out[k] = res[i].results.map((r) => { for (const b of BOOL[TABLES[k]] || []) r[b] = !!r[b]; delete r.created_at; return r; }); });
  // Units and payments from Keeps House, matched to buildings by street address.
  const byAddr = new Map(out.properties.map((p) => [norm(p.address), p.id]));
  const pidOf = (property) => byAddr.get(norm(property));
  const [{ results: units }, { results: facts }, { results: leases }, { results: hist }, { results: pays }] = await env.DB.batch([
    env.DB.prepare(`SELECT property, unit, sort FROM units`),
    env.DB.prepare(`SELECT * FROM unit_facts`),
    env.DB.prepare(`SELECT property, unit, lease_start FROM leases`),
    env.DB.prepare(`SELECT * FROM rent_history`),
    env.DB.prepare(`SELECT id, property, unit, tenant, amount_cents, method, reference, received_on FROM payments WHERE amount_cents > 0`)
  ]);
  const { rows } = await balanceRows(env);
  const key = (x) => `${x.property}\u0000${x.unit}`;
  const tmap = new Map(rows.map((r) => [key(r), r])), fmap = new Map(facts.map((f) => [key(f), f])), lmap = new Map(leases.map((l) => [key(l), l]));
  out.units = [];
  for (const u of units) {
    const pid = pidOf(u.property); if (!pid) continue;
    const t = tmap.get(key(u)), f = fmap.get(key(u)) || {}, L = lmap.get(key(u));
    const occupied = !!t || !!f.company;
    out.units.push({ id: `${pid}:${u.unit}`, property: pid, label: u.unit, kind: f.kind || (/^Suite\s/.test(u.unit) ? "commercial" : "residential"),
      status: occupied ? "occupied" : f.status === "needs_work" ? "turnover" : "vacant",
      rent: occupied ? (t ? t.rent_cents / 100 : 0) : (f.asking_rent_cents || 0) / 100, vacant_since: occupied ? null : f.vacant_since || null,
      occupied_since: t ? L?.lease_start || null : null, tenant: t ? t.tenant : null, company: f.company || null,
      market_rent: f.market_rent_cents == null ? null : f.market_rent_cents / 100, beds: f.beds ?? null, baths: f.baths ?? null, notes: f.notes || "", sort: u.sort });
  }
  out.payments = [
    ...hist.map((p) => ({ id: `h${p.id}`, property: pidOf(p.property), unit: `${pidOf(p.property)}:${p.unit}`, month: `${p.month}-01`, amount: p.amount_cents / 100,
      paid_on: p.paid_on, method: p.method, tenant: p.tenant, source: p.source, notes: p.notes })),
    ...pays.map((p) => ({ id: p.id, property: pidOf(p.property), unit: `${pidOf(p.property)}:${p.unit}`, month: `${p.received_on.slice(0, 7)}-01`, amount: p.amount_cents / 100,
      paid_on: p.received_on, method: String(p.method || "").toLowerCase(), tenant: p.tenant, source: "Keeps House", notes: p.reference || "" }))
  ].filter((p) => p.property);
  return out;
}

// Edits from money screens, saved to Keeps House. Units and rent payments are edited on Keeps House's own screens.
export async function finWrite(env, b, by) {
  const t = TABLES[b.table];
  if (!t) throw fail(b.table === "units" || b.table === "payments" ? "Edit units and rent payments on the building page in Keeps House." : "Not allowed.");
  const cols = COLS[t];
  const val = (c, v) => (BOOL[t] || []).includes(c) ? (v ? 1 : 0) : v === undefined ? null : v;
  const where = (filters) => {
    const parts = [], args = [];
    for (const [c, k, v] of filters || []) {
      if (!cols.includes(c)) throw fail("Bad filter.");
      if (k === "eq") { parts.push(`${c} = ?`); args.push(v); }
      else if (k === "in" && Array.isArray(v) && v.length) { parts.push(`${c} IN (${v.map(() => "?").join(", ")})`); args.push(...v); }
      else throw fail("Bad filter.");
    }
    if (!parts.length) throw fail("Pick what to change.");
    return [parts.join(" AND "), args];
  };
  if (b.op === "upsert" || b.op === "insert") {
    const rows = (b.rows || []).slice(0, 500);
    const stmts = rows.map((r) => {
      if (!r.id) r.id = crypto.randomUUID();
      const c = cols.filter((x) => x in r);
      return env.DB.prepare(`INSERT ${b.op === "upsert" ? "OR REPLACE " : ""}INTO ${t} (${c.join(", ")}) VALUES (${c.map(() => "?").join(", ")})`).bind(...c.map((x) => val(x, r[x])));
    });
    if (stmts.length) await env.DB.batch(stmts);
  } else if (b.op === "update") {
    const c = cols.filter((x) => x !== "id" && b.values && x in b.values);
    if (!c.length) throw fail("Nothing to change.");
    const [w, args] = where(b.filters);
    await env.DB.prepare(`UPDATE ${t} SET ${c.map((x) => `${x} = ?`).join(", ")} WHERE ${w}`).bind(...c.map((x) => val(x, b.values[x])), ...args).run();
  } else if (b.op === "delete") {
    const [w, args] = where(b.filters);
    await env.DB.prepare(`DELETE FROM ${t} WHERE ${w}`).bind(...args).run();
  } else throw fail("Not allowed.");
  console.log("fin write", t, b.op, by);
  return { ok: true };
}
