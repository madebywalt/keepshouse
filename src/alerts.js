// Keeps House — alerts for tenants: a short message shown at the top of the rent portal for everyone,
// one building or one apartment, from now until a set time.
const fail = (msg, status = 400) => Object.assign(new Error(msg), { public: msg, status });
const street = (p) => String(p || "").replace(/\s+-\s+COM$/i, "").trim();
const iso = (d = new Date()) => d.toISOString().replace(/\.\d{3}Z$/, "Z");

export async function listAlerts(env) {
  const since = iso(new Date(Date.now() - 30 * 864e5));
  const { results } = await env.DB.prepare(`SELECT * FROM alerts WHERE ends_at > ? OR removed_at > ? ORDER BY created_at DESC LIMIT 100`).bind(since, since).all();
  return { now: iso(), alerts: results };
}

export async function addAlert(env, b, by) {
  const scope = ["all", "building", "unit"].includes(b.scope) ? b.scope : null;
  if (!scope) throw fail("Choose who sees it.");
  const message = String(b.message || "").trim().replace(/\s+\n/g, "\n");
  if (message.length < 3) throw fail("Write the message.");
  if (message.length > 400) throw fail("Keep it under 400 characters.");
  const level = b.level === "urgent" ? "urgent" : "info";
  const ends = new Date(String(b.ends_at || ""));
  if (!Number.isFinite(ends.getTime())) throw fail("Choose how long it shows.");
  if (ends.getTime() <= Date.now() + 60e3) throw fail("The end time has to be in the future.");
  if (ends.getTime() > Date.now() + 180 * 864e5) throw fail("Alerts can show for up to 6 months.");
  let building = null, property = null, unit = null;
  if (scope === "building") { building = street(b.building); if (!building) throw fail("Choose a building."); }
  if (scope === "unit") {
    property = String(b.property || "").trim(); unit = String(b.unit || "").trim();
    const t = await env.DB.prepare(`SELECT 1 FROM tenants WHERE property = ? AND unit = ?`).bind(property, unit).first();
    if (!t) throw fail("Choose a tenant.");
  }
  const now = new Date();
  const id = `A-${now.toISOString().slice(2, 10).replace(/-/g, "")}-${crypto.randomUUID().slice(0, 4).toUpperCase()}`;
  await env.DB.prepare(`INSERT INTO alerts (id, scope, building, property, unit, level, message, starts_at, ends_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(id, scope, building, property, unit, level, message, iso(now), iso(ends), by).run();
  return { id };
}

export async function removeAlert(env, id, by) {
  const r = await env.DB.prepare(`UPDATE alerts SET removed_at = ?, removed_by = ? WHERE id = ? AND removed_at IS NULL`).bind(iso(), by, id).run();
  if (!r.meta || !r.meta.changes) throw fail("That alert is already gone.", 404);
  return { ok: true };
}

// What a tenant sees right now: everyone's alerts, their building's, and their apartment's.
export async function alertsFor(env, property, unit) {
  const now = iso();
  const { results } = await env.DB.prepare(
    `SELECT id, level, message, ends_at FROM alerts WHERE removed_at IS NULL AND starts_at <= ? AND ends_at > ?
       AND (scope = 'all' OR (scope = 'building' AND building = ?) OR (scope = 'unit' AND property = ? AND unit = ?))
     ORDER BY CASE level WHEN 'urgent' THEN 0 ELSE 1 END, created_at DESC LIMIT 5`
  ).bind(now, now, street(property), property, unit).all();
  return { alerts: results };
}
