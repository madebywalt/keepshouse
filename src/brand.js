// Who runs this Keeps House: the company name, mailing address, phone and reply-to email shown to tenants and vendors.
// Edited in Settings > Company (stored in app_settings). COMPANY_NAME, COMPANY_ADDRESS and COMPANY_PHONE in wrangler.jsonc
// are the starting values until Settings has its own. loadBrand(env) runs at the start of every request.
export const BRAND = { name: "Keeps House", address: "", phone: "", email: "" };
const KEYS = { name: "company_name", address: "company_address", phone: "company_phone", email: "company_email" };
export function setBrand(env) {
  if (!env) return;
  BRAND.name = env.COMPANY_NAME || "Keeps House";
  BRAND.address = env.COMPANY_ADDRESS || "";
  BRAND.phone = env.COMPANY_PHONE || "";
  BRAND.email = env.MAIL_REPLY_TO || "";
}
let cache = null, cachedAt = 0;
// Settings > Company overrides the config. Cached for a minute per Worker; saving clears it.
export async function loadBrand(env) {
  setBrand(env);
  if (!env || !env.DB) return;
  if (!cache || Date.now() - cachedAt > 60e3) {
    try {
      const { results } = await env.DB.prepare(`SELECT key, value FROM app_settings WHERE key IN ('company_name', 'company_address', 'company_phone', 'company_email')`).all();
      cache = Object.fromEntries(results.map((r) => [r.key, r.value])); cachedAt = Date.now();
    } catch (e) { cache = {}; cachedAt = Date.now(); }
  }
  for (const [k, key] of Object.entries(KEYS)) if (key in cache && (k !== "name" || cache[key])) BRAND[k] = cache[key];
}
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const clean = (v, n) => String(v || "").replace(/[\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim().slice(0, n);
export async function saveCompany(env, b, by) {
  const v = { name: clean(b.name, 80), address: clean(b.address, 160), phone: clean(b.phone, 30), email: clean(b.email, 200).toLowerCase() };
  if (!v.name) { const e = new Error("Enter your company name."); e.public = e.message; e.status = 400; throw e; }
  if (v.email && !EMAIL.test(v.email)) { const e = new Error("Check the reply-to email."); e.public = e.message; e.status = 400; throw e; }
  const now = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
  await env.DB.batch(Object.entries(KEYS).map(([k, key]) => env.DB.prepare(`INSERT INTO app_settings (key, value, updated_by, updated_at) VALUES (?, ?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at`).bind(key, v[k], by || "", now)));
  cache = null;
  await loadBrand(env);
  return { ...BRAND };
}
// "Name · Address · Phone", for email footers.
export const foot = () => [BRAND.name, BRAND.address, BRAND.phone].filter(Boolean).join(" · ");
// " or call (555) 555-0100" when a phone is set, else nothing.
export const callOr = () => (BRAND.phone ? ` or call ${BRAND.phone}` : "");
