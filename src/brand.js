// Who runs this Keeps House: the company name, mailing address, phone and reply-to email shown to tenants and vendors.
// Edited in Settings > Company (stored in app_settings). COMPANY_NAME, COMPANY_ADDRESS and COMPANY_PHONE in wrangler.jsonc
// are the starting values until Settings has its own. loadBrand(env) runs at the start of every request.
export const BRAND = { name: "Keeps House", short: "Keeps House", address: "", phone: "", email: "", logo: null };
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
  await brandExtras(env);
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
  if ("short" in b) await put(env, "company_short", clean(b.short, 30), by);
  cache = null;
  await loadBrand(env);
  return { ...BRAND };
}
// "Name · Address · Phone", for email footers.
export const foot = () => [BRAND.name, BRAND.address, BRAND.phone].filter(Boolean).join(" · ");
// " or call (555) 555-0100" when a phone is set, else nothing.
export const callOr = () => (BRAND.phone ? ` or call ${BRAND.phone}` : "");

// Short name and logo (Settings > General > Company). The short name is used in phrases like "Message Acme";
// the logo shows on the rent portal and work orders. Saved in app_settings ('company_short', 'brand_logo').
const LOGO_TYPES = /^data:(image\/(?:png|jpeg|webp|svg\+xml));base64,([A-Za-z0-9+/=]+)$/;
const row = async (env, key) => { try { return (await env.DB.prepare(`SELECT value FROM app_settings WHERE key = ?`).bind(key).first())?.value || ""; } catch (e) { return ""; } };
const put = (env, key, value, by) => env.DB.prepare(`INSERT INTO app_settings (key, value, updated_by, updated_at) VALUES (?, ?, ?, strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
  ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at`).bind(key, value, by || "").run();
export async function brandExtras(env) {
  const short = await row(env, "company_short"), v = await row(env, "brand_logo_v");
  BRAND.short = short || String(BRAND.name || "").split(/\s+/)[0];
  BRAND.logo = v ? `/brand/logo?v=${v}` : null;
  return { short: BRAND.short, logo: BRAND.logo };
}
export async function getBrand(env) { await brandExtras(env); return { ...BRAND }; }
export async function saveBrand(env, b, by) {
  const bad = (m) => Object.assign(new Error(m), { public: m, status: 400 });
  if ("short" in b) await put(env, "company_short", clean(b.short, 30), by);
  if ("logo" in b) {
    if (!b.logo) { await put(env, "brand_logo", "", by); await put(env, "brand_logo_v", "", by); }
    else {
      const m = LOGO_TYPES.exec(String(b.logo)); if (!m) throw bad("Use a PNG, JPG, WebP or SVG logo.");
      if (m[2].length > 700000) throw bad("That logo is too big. Use one under 500 KB.");
      await put(env, "brand_logo", String(b.logo), by); await put(env, "brand_logo_v", Date.now().toString(36), by);
    }
  }
  return getBrand(env);
}
export async function logoResponse(env) {
  const m = LOGO_TYPES.exec(await row(env, "brand_logo"));
  if (!m) return new Response("Not found", { status: 404 });
  const bytes = Uint8Array.from(atob(m[2]), (c) => c.charCodeAt(0));
  return new Response(bytes, { headers: { "content-type": m[1], "cache-control": "public, max-age=86400",
    "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox", "x-content-type-options": "nosniff" } });
}
