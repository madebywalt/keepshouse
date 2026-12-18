// Keeps House hosting billing: Stripe Checkout in subscription mode on the Swamp Kitten Stripe account,
// plus Stripe's customer portal for card changes, monthly/yearly and cancelling. No card details touch this app.
// Needs the secret KH_BILLING_STRIPE_KEY (a restricted key on Swamp Kitten's account; set by the CTO, never typed here).
// Prices: graduated, quantity = the landlord's unit count. Codes are Stripe promotion codes typed on the Checkout page.
const PRICES = { monthly: "price_1UnsegC0TSw4lPXfgnWG61NC", yearly: "price_1UnsegC0TSw4lPXfSKB1if4l" };
const fail = (m, status = 400) => Object.assign(new Error(m), { public: m, status });
async function stripe(env, path, form, method = "POST") {
  const r = await fetch(`https://api.stripe.com/v1/${path}`, { method, headers: { authorization: `Bearer ${env.KH_BILLING_STRIPE_KEY}`, ...(form ? { "content-type": "application/x-www-form-urlencoded" } : {}) }, body: form ? new URLSearchParams(form) : undefined });
  const o = await r.json(); if (!r.ok) { console.log("billing stripe", r.status, o.error && o.error.message); throw fail("Billing isn't available right now. Try again in a minute.", 502); }
  return o;
}
async function getRow(env) { try { return JSON.parse((await env.DB.prepare(`SELECT value FROM app_settings WHERE key = 'billing'`).first())?.value || "{}"); } catch (e) { return {}; } }
async function setRow(env, v, by) {
  await env.DB.prepare(`INSERT INTO app_settings (key, value, updated_by, updated_at) VALUES ('billing', ?, ?, strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at`).bind(JSON.stringify(v), by).run();
}
export async function billingStatus(env) {
  const v = await getRow(env);
  return { available: !!env.KH_BILLING_STRIPE_KEY && String(env.KH_BILLING_LIVE || "") === "on", active: !!v.subscription, since: v.since || null };
}
export async function startCheckout(env, url, user, cycle) {
  if (!env.KH_BILLING_STRIPE_KEY || String(env.KH_BILLING_LIVE || "") !== "on") throw fail("Billing isn't switched on yet.");
  const n = (await env.DB.prepare(`SELECT COUNT(*) AS n FROM units`).first().catch(() => null))?.n || 1;
  const back = `${url.origin}/settings#hosting`;
  const s = await stripe(env, "checkout/sessions", {
    mode: "subscription", "line_items[0][price]": PRICES[cycle === "yearly" ? "yearly" : "monthly"], "line_items[0][quantity]": String(Math.max(1, n)),
    allow_promotion_codes: "true", payment_method_collection: "if_required", customer_email: user.email, client_reference_id: url.hostname,
    "subscription_data[metadata][install]": url.hostname, success_url: `${url.origin}/api/settings/billing/done?session={CHECKOUT_SESSION_ID}`, cancel_url: back
  });
  return { url: s.url };
}
export async function finishCheckout(env, url, user) {
  const id = String(url.searchParams.get("session") || "");
  if (!/^cs_[A-Za-z0-9_]+$/.test(id)) throw fail("That link isn't complete.");
  const s = await stripe(env, `checkout/sessions/${id}`, null, "GET");
  if (s.client_reference_id !== url.hostname || !s.subscription) throw fail("That checkout isn't for this account.");
  await setRow(env, { customer: s.customer, subscription: s.subscription, since: new Date().toISOString().slice(0, 10) }, user.email);
  return Response.redirect(`${url.origin}/settings#hosting`, 303);
}
export async function openPortal(env, url) {
  const v = await getRow(env); if (!v.customer) throw fail("Set up billing first.");
  const s = await stripe(env, "billing_portal/sessions", { customer: v.customer, return_url: `${url.origin}/settings#hosting` });
  return { url: s.url };
}
