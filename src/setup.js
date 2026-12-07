// Getting set up: the first-run checklist on the Dashboard. Each step ticks itself off from what's really there, so
// nothing has to be marked by hand. An admin can hide the card (app_settings setup_hidden) and bring it back from Settings.
import { BRAND } from "./brand.js";

const iso = () => new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
const stripeOn = (env) => !!env.STRIPE_SECRET_KEY && !!env.STRIPE_PUBLISHABLE_KEY;
const n = async (env, sql) => ((await env.DB.prepare(sql).first().catch(() => null)) || { n: 0 }).n;

export async function setupState(env, user, emailMode) {
  const [blds, units, tenants, opened, portal, door, team, hidden] = await Promise.all([
    n(env, `SELECT COUNT(*) AS n FROM buildings WHERE hidden = 0`),
    n(env, `SELECT COUNT(*) AS n FROM units`),
    n(env, `SELECT COUNT(*) AS n FROM tenants`),
    n(env, `SELECT COUNT(*) AS n FROM tenants t JOIN balances b ON b.property = t.property AND b.unit = t.unit AND b.tenant = t.tenant`),
    n(env, `SELECT COUNT(*) AS n FROM portal_tenants`),
    n(env, `SELECT COUNT(*) AS n FROM door_codes`),
    emailMode ? n(env, `SELECT COUNT(*) AS n FROM staff_users WHERE removed_at IS NULL`) : Promise.resolve(0),
    env.DB.prepare(`SELECT value FROM app_settings WHERE key = 'setup_hidden'`).first().catch(() => null),
  ]);
  const steps = [
    // Company: done once a name is set (Settings > Company, or the COMPANY_NAME var), not the product's own name.
    { id: "company", done: !!BRAND.name && BRAND.name !== "Keeps House", href: "/settings#general" },
    { id: "buildings", done: blds > 0 && units > 0, href: "/buildings" },
    { id: "tenants", done: tenants > 0, href: "/tenants#import" },
    { id: "balances", done: tenants > 0 && opened >= tenants, href: "/owes", count: tenants ? `${opened} of ${tenants}` : "" },
    { id: "stripe", done: stripeOn(env), href: "/settings#money" },
    { id: "portal", done: portal > 0 || door > 0, href: "/portal" },
  ];
  if (emailMode) steps.push({ id: "team", done: team > 1, href: "/settings#general", optional: true });
  const admin = !user.role || user.role === "owner";
  return { company: BRAND.name, admin, hidden: !!(hidden && hidden.value === "1"), steps, done: steps.filter((s) => s.done).length, total: steps.length };
}

export async function setSetupHidden(env, hide, by) {
  await env.DB.prepare(`INSERT INTO app_settings (key, value, updated_by, updated_at) VALUES ('setup_hidden', ?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at`).bind(hide ? "1" : "0", by || "", iso()).run();
  return { hidden: !!hide };
}
