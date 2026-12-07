// One name per space : residential spaces are "Unit <n>", commercial spaces are
// "Suite <n>", under the building's plain address. The old rent roll still says "Apt <n>" and "<address> - COM" /
// "C<n>"; whatever comes in from the sync passes through syncUnit so the old names never come back.
// Keeps House's own screens already use the new names and must not go through this (Suite 4 means different things).
// Exact renames for spaces the rule above gets wrong, kept as data: app_settings key "unit_renames", a JSON object of
// "<property>|<old unit>": "<new unit>". Loaded once a minute by loadUnitRenames (called at the start of each request).
let SPECIAL = {}, loadedAt = 0;
export async function loadUnitRenames(env) {
  if (Date.now() - loadedAt < 60e3) return;
  loadedAt = Date.now();
  try {
    const row = await env.DB.prepare(`SELECT value FROM app_settings WHERE key = 'unit_renames'`).first();
    const o = row ? JSON.parse(row.value) : {};
    SPECIAL = o && typeof o === "object" && !Array.isArray(o) ? o : {};
  } catch (e) { SPECIAL = {}; }
}
export function syncUnit(property, unit) {
  let p = String(property || "").trim(), u = String(unit || "").trim();
  const special = SPECIAL[`${p}|${u}`];
  const com = / - COM$/i.test(p);
  p = p.replace(/\s+-\s+COM$/i, "");
  if (special) return { property: p, unit: special };
  let m;
  if (com && (m = u.match(/^C\s*(\d+)$/i))) u = `Suite ${+m[1]}`;
  else if ((m = u.match(/^(?:Apt\.?|Apartment)\s*(\d+)$/i))) u = `Unit ${+m[1]}`;
  return { property: p, unit: u };
}
// Commercial or residential, from the name.
export const isSuite = (unit) => /^Suite\s/i.test(String(unit || ""));
