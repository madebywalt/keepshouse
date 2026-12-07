// Keeps House: buildings. Name, owner and order are kept here (not in the app's code), and the address can be changed:
// it's the key every Keeps House table uses, so a rename updates them all at once. Spaces (units and suites) can be
// added, and an empty one with no history can be removed.
const fail = (msg, status = 400) => Object.assign(new Error(msg), { public: msg, status });
const iso = () => new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
const str = (v, n = 120) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n);
const norm = (s) => String(s || "").toLowerCase().replace(/,.*$/, "").replace(/\./g, "").replace(/\bstreet\b/, "st").replace(/\s+/g, " ").trim();
// Every table that keys rows by the building's address (fin_parcels and fin_meters use their own ids).
export const PROPERTY_TABLES = ["units", "landlord_units", "unit_facts", "tenants", "leases", "tenancies", "household", "balances", "payments", "charges",
  "rent_changes", "rent_history", "portal_tenants", "portal_payments", "tenant_emails", "messages", "documents", "alerts", "onboarding", "work_orders"];

export async function listBuildings(env) {
  const { results } = await env.DB.prepare(`SELECT property, name, owner, owner_id, fin_id, sort, hidden FROM buildings ORDER BY sort, property`).all();
  return { buildings: results.map((b) => ({ ...b, hidden: !!b.hidden })) };
}

// POST /api/buildings/save {property, name, owner, address?}
export async function saveBuilding(env, b, by) {
  const property = str(b.property);
  const cur = await env.DB.prepare(`SELECT * FROM buildings WHERE property = ?`).bind(property).first();
  const known = cur || (await env.DB.prepare(`SELECT 1 FROM units WHERE property = ? LIMIT 1`).bind(property).first());
  if (!known) throw fail("Which building?", 404);
  const name = str(b.name, 80);
  // Owner: a contact (owner_id) or a typed name.
  let owner = str(b.owner, 120), ownerId = b.owner_id ? str(b.owner_id, 20) : null;
  if (ownerId) { const c = await env.DB.prepare(`SELECT name FROM contacts WHERE id = ? AND kind = 'owner' AND archived = 0`).bind(ownerId).first(); if (!c) throw fail("Pick an owner from Contacts."); owner = c.name; }
  let address = str(b.address, 120) || property;
  if (!/^\d+[A-Za-z]?\s+\S/.test(address)) throw fail("Enter the street address, like 123 Main St.");
  const stmts = [];
  if (address !== property) {
    const clash = await env.DB.prepare(`SELECT 1 FROM units WHERE property = ? LIMIT 1`).bind(address).first();
    if (clash || (await env.DB.prepare(`SELECT 1 FROM buildings WHERE property = ?`).bind(address).first())) throw fail(`${address} is already a building in Keeps House.`, 409);
    for (const t of PROPERTY_TABLES) stmts.push(env.DB.prepare(`UPDATE ${t} SET property = ? WHERE property = ?`).bind(address, property));
    // The money section finds the building by its street address.
    const { results: props } = await env.DB.prepare(`SELECT id, address FROM fin_properties`).all();
    for (const p of props.filter((x) => norm(x.address) === norm(property))) stmts.push(env.DB.prepare(`UPDATE fin_properties SET address = ? WHERE id = ?`).bind(address, p.id));
  }
  if (cur) stmts.push(env.DB.prepare(`UPDATE buildings SET property = ?, name = ?, owner = ?, owner_id = ?, updated_by = ?, updated_at = ? WHERE property = ?`).bind(address, name, owner, ownerId, by, iso(), property));
  else stmts.push(env.DB.prepare(`INSERT INTO buildings (property, name, owner, owner_id, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?)`).bind(address, name, owner, ownerId, by, iso()));
  await env.DB.batch(stmts);
  return { property: address, name, owner, renamed: address !== property };
}

// POST /api/buildings/space {property, kind: unit|suite, number}  — add a space
export async function addSpace(env, b, by) {
  const property = str(b.property);
  if (!(await env.DB.prepare(`SELECT 1 FROM buildings WHERE property = ?`).bind(property).first())) throw fail("Which building?", 404);
  const kind = b.kind === "suite" ? "commercial" : "residential";
  const num = str(b.number, 10);
  if (!/^[0-9]{1,4}[A-Za-z]?$/.test(num)) throw fail("Enter a number, like 11 or 2B.");
  const unit = `${kind === "commercial" ? "Suite" : "Unit"} ${num}`;
  if (await env.DB.prepare(`SELECT 1 FROM units WHERE property = ? AND unit = ?`).bind(property, unit).first()) throw fail(`${unit} already exists.`, 409);
  const sort = (kind === "commercial" ? 0 : 1000) + (parseInt(num, 10) || 0);
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO units (property, unit, sort) VALUES (?, ?, ?)`).bind(property, unit, sort),
    env.DB.prepare(`INSERT INTO unit_facts (property, unit, kind, status, updated_by, updated_at) VALUES (?, ?, ?, 'ready', ?, ?)
      ON CONFLICT (property, unit) DO UPDATE SET kind = excluded.kind`).bind(property, unit, kind, by, iso())
  ]);
  return { property, unit };
}

// POST /api/buildings/space/remove {property, unit} — only an empty space with no tenants, payments or tickets ever
export async function removeSpace(env, b, by) {
  const property = str(b.property), unit = str(b.unit, 40);
  if (!(await env.DB.prepare(`SELECT 1 FROM units WHERE property = ? AND unit = ?`).bind(property, unit).first())) throw fail("That space isn't there.", 404);
  for (const t of ["tenants", "tenancies", "payments", "charges", "rent_history", "work_orders", "leases", "onboarding"]) {
    if (await env.DB.prepare(`SELECT 1 FROM ${t} WHERE property = ? AND unit = ? LIMIT 1`).bind(property, unit).first())
      throw fail(`${unit} has history (tenants, rent or tickets), so it can't be removed.`, 409);
  }
  await env.DB.batch([
    env.DB.prepare(`DELETE FROM units WHERE property = ? AND unit = ?`).bind(property, unit),
    env.DB.prepare(`DELETE FROM unit_facts WHERE property = ? AND unit = ?`).bind(property, unit),
    env.DB.prepare(`DELETE FROM landlord_units WHERE property = ? AND unit = ?`).bind(property, unit)
  ]);
  return { ok: true, by };
}
