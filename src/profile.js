// Tenant details: Account > My details, prefilled from our records; the tenant edits and saves.
// Anything changed from our records is flagged for Tenant Care. Date of birth is staff-only.
// Not collected: Social Security numbers, ID photos, bank details, income.
const fail = (msg, status = 400) => Object.assign(new Error(msg), { public: msg, status });
const s = (v, n = 120) => String(v ?? "").trim().replace(/\s+/g, " ").slice(0, n);
const FIELDS = ["legal_first", "legal_last", "preferred", "dob", "email", "phone", "texts_ok", "em_name", "em_rel", "em_phone", "adults", "pets", "pets_type", "vehicle"];

async function row(env, property, unit, tenant) {
  try { return await env.DB.prepare(`SELECT * FROM tenant_profiles WHERE property = ? AND unit = ? AND tenant = ?`).bind(property, unit, tenant).first(); }
  catch (e) { return { missing_table: true }; }   // before migration 038 runs: the profile step stays off
}
async function records(env, property, unit, tenant) {
  const lz = await env.DB.prepare(`SELECT * FROM leases WHERE property = ? AND unit = ?`).bind(property, unit).first().catch(() => null);
  const em = await env.DB.prepare(`SELECT name, phone, notes FROM household WHERE property = ? AND unit = ? AND role = 'emergency' LIMIT 1`).bind(property, unit).first().catch(() => null);
  const { results: occ } = await env.DB.prepare(`SELECT name, phone FROM household WHERE property = ? AND unit = ? AND role IN ('occupant', 'on_lease') AND name != ?`).bind(property, unit, tenant).all().catch(() => ({ results: [] }));
  const w = String(tenant || "").trim().split(/\s+/);
  return {
    legal_first: w.length > 1 ? w.slice(0, -1).join(" ") : tenant || "", legal_last: w.length > 1 ? w[w.length - 1] : "", preferred: "",
    dob: lz?.dob || "", email: lz?.email || "", phone: lz?.phone || "", texts_ok: null,
    em_name: em?.name || "", em_rel: em?.notes || "", em_phone: em?.phone || "",
    adults: (occ || []).map((o) => ({ name: o.name, phone: o.phone || "" })), pets: null, pets_type: "", vehicle: { make: "", color: "", plate: "" }
  };
}

// For /tapi/me: whether the tenant still has to confirm, and what to prefill.
export async function profileFor(env, t, tenant) {
  const r = await row(env, t.property, t.unit, tenant);
  if (r && r.missing_table) return { needed: false };
  if (r && r.confirmed_at) {
    // Staff can change email, phone, birthday or the emergency contact later; the live records win over the saved copy.
    const d = JSON.parse(r.data || "{}"), live = await records(env, t.property, t.unit, tenant);
    for (const k of ["dob", "email", "phone", "em_name", "em_rel", "em_phone"]) if (live[k]) d[k] = live[k];
    return { needed: false, confirmed_at: r.confirmed_at, data: d };
  }
  const pre = await records(env, t.property, t.unit, tenant);
  if (!pre.email) pre.email = t.email || "";
  return { needed: true, prefill: pre };
}

const phoneOk = (p) => String(p).replace(/\D/g, "").length >= 10;
export async function confirmProfile(env, t, tenant, b) {
  const d = {
    legal_first: s(b.legal_first, 80), legal_last: s(b.legal_last, 80), preferred: s(b.preferred, 80),
    dob: s(b.dob, 10), email: s(b.email, 200).toLowerCase(), phone: s(b.phone, 40), texts_ok: b.texts_ok === true ? true : b.texts_ok === false ? false : null,
    em_name: s(b.em_name), em_rel: s(b.em_rel, 60), em_phone: s(b.em_phone, 40),
    adults: (Array.isArray(b.adults) ? b.adults : []).slice(0, 8).map((a) => ({ name: s(a && a.name), phone: s(a && a.phone, 40) })).filter((a) => a.name),
    pets: b.pets === true ? true : b.pets === false ? false : null, pets_type: s(b.pets_type, 120),
    vehicle: { make: s(b.vehicle && b.vehicle.make, 60), color: s(b.vehicle && b.vehicle.color, 40), plate: s(b.vehicle && b.vehicle.plate, 20) }
  };
  if (!d.legal_first || !d.legal_last) throw fail("Enter your legal first and last name.");
  if (d.dob) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d.dob)) throw fail("Check your date of birth.");
    const age = (Date.now() - new Date(d.dob + "T12:00:00Z")) / (365.25 * 864e5);
    if (!(age >= 16 && age < 120)) throw fail("Check your date of birth.");
  }
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.email)) throw fail("Check your email address.");
  if (!phoneOk(d.phone)) throw fail("Enter your mobile number.");
  if (d.em_name && !phoneOk(d.em_phone)) throw fail("Add a phone number for your emergency contact.");
  const pre = await records(env, t.property, t.unit, tenant);
  const norm = (v) => JSON.stringify(v ?? "").toLowerCase().replace(/[\s()\-.+]/g, "");
  const changed = ["legal_first", "legal_last", "dob", "email", "phone", "em_name", "em_phone"].filter((k) => pre[k] && norm(pre[k]) !== norm(d[k]));
  const by = `tenant:${t.email}`;
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO tenant_profiles (property, unit, tenant, data, changed, confirmed_at, confirmed_by) VALUES (?, ?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%SZ', 'now'), ?)
      ON CONFLICT (property, unit, tenant) DO UPDATE SET data = excluded.data, changed = excluded.changed, confirmed_at = excluded.confirmed_at, confirmed_by = excluded.confirmed_by, reviewed_at = NULL, reviewed_by = NULL`)
      .bind(t.property, t.unit, tenant, JSON.stringify(d), JSON.stringify(changed), by),
    // Contact details flow into the lease record, as "My details" already does.
    env.DB.prepare(`INSERT INTO leases (property, unit, tenant, email, phone, dob, source, updated_by, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'manual', ?, strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
      ON CONFLICT (property, unit) DO UPDATE SET email = excluded.email, phone = excluded.phone, dob = COALESCE(excluded.dob, leases.dob), source = 'manual', updated_by = excluded.updated_by, updated_at = excluded.updated_at`)
      .bind(t.property, t.unit, tenant, d.email, d.phone, d.dob || null, by),
    env.DB.prepare(`DELETE FROM household WHERE property = ? AND unit = ? AND role = 'emergency'`).bind(t.property, t.unit),
    ...(d.em_name ? [env.DB.prepare(`INSERT INTO household (property, unit, name, role, phone, notes, updated_by) VALUES (?, ?, ?, 'emergency', ?, ?, ?)
      ON CONFLICT (property, unit, name) DO UPDATE SET role = 'emergency', phone = excluded.phone, notes = excluded.notes, updated_by = excluded.updated_by, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')`)
      .bind(t.property, t.unit, d.em_name, d.em_phone, d.em_rel, by)] : [])
  ]);
  return { ok: true, changed: changed.length };
}

// Staff: the confirmed profile on the tenant page.
export async function staffProfile(env, property, unit, tenant) {
  const r = await row(env, property, unit, tenant);
  if (!r || r.missing_table || !r.confirmed_at) return { confirmed: false };
  return { confirmed: true, confirmed_at: r.confirmed_at, data: JSON.parse(r.data || "{}"), changed: JSON.parse(r.changed || "[]"), reviewed_at: r.reviewed_at, reviewed_by: r.reviewed_by };
}
export async function reviewProfile(env, property, unit, tenant, by) {
  await env.DB.prepare(`UPDATE tenant_profiles SET reviewed_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now'), reviewed_by = ? WHERE property = ? AND unit = ? AND tenant = ?`).bind(by, property, unit, tenant).run();
  return staffProfile(env, property, unit, tenant);
}
export { FIELDS };
