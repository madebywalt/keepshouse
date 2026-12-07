// Tenant portal on the customer's own address (Settings > Hosting > Tenant portal address).
// The customer points one CNAME at PORTAL_CNAME_TARGET; Cloudflare for SaaS (custom hostnames on the keepshouse.com zone)
// checks it and issues the certificate. Needs secret CF_API_TOKEN (SSL and Certificates: Edit, plus Workers Routes: Edit, on that zone) and var CF_ZONE_ID.
const fail = (msg, status = 400) => Object.assign(new Error(msg), { public: msg, status });
const iso = () => new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
const HOST = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const target = (env) => String(env.PORTAL_CNAME_TARGET || "portal.keepshouse.com");
const ready = (env) => !!(env.CF_API_TOKEN && env.CF_ZONE_ID);
const builtIn = (env) => String(env.PORTAL_HOSTS || "pay.example.com").split(",").map((s) => s.trim()).filter(Boolean);

async function cf(env, method, path, body) {
  const r = await fetch(`https://api.cloudflare.com/client/v4/zones/${env.CF_ZONE_ID}/custom_hostnames${path}`, {
    method, headers: { authorization: `Bearer ${env.CF_API_TOKEN}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.success === false) throw fail((j.errors && j.errors[0] && j.errors[0].message) || "Cloudflare didn't accept that.", 502);
  return j.result;
}
// One Worker route per customer address ("<hostname>/*" -> this worker) on the keepshouse.com zone, so the address
// reaches Keeps House without a */* catch-all (that would take over keepshouse.com itself). Needs Workers Routes: Edit
// on CF_API_TOKEN as well; if the token can't, the address is still saved and the route is added on the next check.
async function routes(env, method, path = "", body) {
  const r = await fetch(`https://api.cloudflare.com/client/v4/zones/${env.CF_ZONE_ID}/workers/routes${path}`, {
    method, headers: { authorization: `Bearer ${env.CF_API_TOKEN}`, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.success === false) throw fail("Cloudflare didn't accept the route.", 502);
  return j.result;
}
const SCRIPT = (env) => String(env.WORKER_NAME || "keepshouse");
async function ensureRoute(env, h) {
  const list = await routes(env, "GET");
  if (list.some((x) => x.pattern === `${h}/*`)) return true;
  await routes(env, "POST", "", { pattern: `${h}/*`, script: SCRIPT(env) });
  return true;
}
async function dropRoute(env, h) {
  const list = await routes(env, "GET");
  for (const x of list.filter((x) => x.pattern === `${h}/*`)) await routes(env, "DELETE", `/${x.id}`);
}
// Cloudflare's state, in plain words.
function plain(res) {
  const s = res && res.status, ssl = res && res.ssl && res.ssl.status;
  if (s === "active" && ssl === "active") return ["active", "Connected"];
  if (s === "blocked" || s === "moved" || ssl === "validation_timed_out") return ["failed", "Cloudflare couldn't confirm the record. Check it, then check again."];
  return ["pending", ssl === "pending_validation" || s === "pending" ? "Waiting for the DNS record" : "Setting up the secure certificate"];
}

export async function listDomains(env) {
  const { results } = await env.DB.prepare(`SELECT hostname, status, detail, created_at, checked_at FROM portal_domains ORDER BY created_at`).all();
  return { built_in: builtIn(env), domains: results, target: target(env), ready: ready(env) };
}

export async function addDomain(env, b, by) {
  const h = String(b.hostname || "").trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "").replace(/\.$/, "");
  if (!HOST.test(h)) throw fail("Enter an address like pay.yourcompany.com.");
  if (h.split(".").length < 3) throw fail("Use a sub-address like pay.yourcompany.com, not the bare domain.");
  const reserved = [target(env), env.APP_HOST, ...builtIn(env)].filter(Boolean).map((x) => String(x).toLowerCase());
  if (reserved.includes(h) || /(^|\.)keepshouse\.com$/.test(h)) throw fail("That address is already in use.");
  if (await env.DB.prepare(`SELECT 1 FROM portal_domains WHERE hostname = ?`).bind(h).first()) throw fail("That address is already added.");
  let cfId = null, status = "pending", detail = ready(env) ? "Waiting for the DNS record" : "Saved. Connecting starts once Keeps House hosting is switched on.";
  if (ready(env)) { const res = await cf(env, "POST", "", { hostname: h, ssl: { method: "http", type: "dv", settings: { min_tls_version: "1.2" } } }); cfId = res.id; [status, detail] = plain(res); await ensureRoute(env, h).catch(() => {}); }
  await env.DB.prepare(`INSERT INTO portal_domains (hostname, status, cf_id, detail, created_by, checked_at) VALUES (?, ?, ?, ?, ?, ?)`).bind(h, status, cfId, detail, by, iso()).run();
  return listDomains(env);
}

export async function checkDomain(env, b) {
  const h = String(b.hostname || "").trim().toLowerCase();
  const row = await env.DB.prepare(`SELECT hostname, cf_id FROM portal_domains WHERE hostname = ?`).bind(h).first();
  if (!row) throw fail("That address isn't added.", 404);
  if (!ready(env)) return listDomains(env);
  let res;
  if (row.cf_id) res = await cf(env, "GET", `/${row.cf_id}`);
  else { res = await cf(env, "POST", "", { hostname: h, ssl: { method: "http", type: "dv", settings: { min_tls_version: "1.2" } } }); }
  await ensureRoute(env, h).catch(() => {});
  const [status, detail] = plain(res);
  await env.DB.prepare(`UPDATE portal_domains SET status = ?, detail = ?, cf_id = ?, checked_at = ? WHERE hostname = ?`).bind(status, detail, res.id, iso(), h).run();
  activeCache = null;
  return listDomains(env);
}

export async function removeDomain(env, b) {
  const h = String(b.hostname || "").trim().toLowerCase();
  const row = await env.DB.prepare(`SELECT cf_id FROM portal_domains WHERE hostname = ?`).bind(h).first();
  if (!row) throw fail("That address isn't added.", 404);
  if (row.cf_id && ready(env)) await cf(env, "DELETE", `/${row.cf_id}`).catch(() => {});
  if (ready(env)) await dropRoute(env, h).catch(() => {});
  await env.DB.prepare(`DELETE FROM portal_domains WHERE hostname = ?`).bind(h).run();
  activeCache = null;
  return listDomains(env);
}

// Is this request for a connected customer address? Cached for a minute per isolate so it costs one query a minute, not one per request.
let activeCache = null;
export async function isCustomPortalHost(url, env) {
  const h = url.hostname.toLowerCase();
  if (/(^|\.)(keepshouse\.com|workers\.dev)$/.test(h)) return false;
  if (!activeCache || Date.now() - activeCache.at > 60_000) {
    const { results } = await env.DB.prepare(`SELECT hostname FROM portal_domains WHERE status = 'active'`).all().catch(() => ({ results: [] }));
    activeCache = { at: Date.now(), set: new Set(results.map((r) => r.hostname)) };
  }
  return activeCache.set.has(h);
}
