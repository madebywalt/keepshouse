// Keeps House API. Cloudflare Access sits in front of app.example.com and asks for an emailed
// code before anything loads. This worker checks Access's signed token again on every API call
// (signature, audience, issuer, expiry, and the email allow-list), so the data stays closed even
// if the Access app were ever misconfigured. Static files are served by the assets binding.

import { staffProfile, reviewProfile } from "./profile.js";
import { emailIn, inboxList, decide as decidePayment, parseNotice, addNotice } from "./payinbox.js";
import { lateFeeRule, saveLateFees, staffMe, saveStaffMe, saveBillingCycle, applyHostingCode } from "./vendor.js";
import { exportZip } from "./export.js";
import { billingStatus, startCheckout, finishCheckout, openPortal } from "./billing.js";
import { ISSUES, TRADES, DEFAULT_ASSIGNEE, ISSUE_TRADE, ISSUE_KEYWORDS } from "./catalog.js";
import { easternDate, balanceRows } from "./rent.js";
import { portalFetch, portalAdmin, isPortalHost, runAutopay, importLeases, tenantPreview, staffAppConfig } from "./portal.js";
import { startOnboarding, resendOnboarding, cancelOnboarding } from "./onboarding.js";
import { syncUnit, loadUnitRenames } from "./names.js";
import { finAll, finWrite, buildingOwner } from "./fin.js";
import { runLateFees } from "./ledger.js";
import { listBuildings, saveBuilding, addSpace, removeSpace } from "./buildings.js";
import { listContacts, saveContact, archiveContact, utilitySuggestions, dismissUtility } from "./contacts.js";
import { listDomains, addDomain, checkDomain, removeDomain, isCustomPortalHost } from "./domains.js";
import { monthClose, monthCloseCsv, monthCloseSummaryCsv } from "./close.js";
import { sendToDefaultVendor, sendToVendor, cancelVendorJob, vendorSettings, saveVendorSettings, accountRole, saveAccountRole, hostingInfo, saveHostingPlan } from "./vendor.js";
import { currentStatement, finalStatement } from "./statements.js";
import { thread, postMessage, inbox, docList, addDoc, docFile, removeDoc, markThread, messagePhoto } from "./talk.js";
import { unitOne, saveFacts, saveCompany as saveUnitCompany, householdFor, saveHousehold, rentGrid } from "./units.js";
import { listAlerts, addAlert, removeAlert } from "./alerts.js";
import { roster, formerBalances, formerPayment, moveIn, moveOut, setMoveOut, previewLetter, sendLetter, saveTemplate, archiveTemplate, changeRent } from "./moves.js";
import { loadBrand, saveCompany, BRAND, getBrand, saveBrand, logoResponse } from "./brand.js";
import { setupState, setSetupHidden } from "./setup.js";
import { importTenants } from "./importer.js";
import { signInMode, staffSession, staffAuthRoutes, teamRoutes, openPath } from "./staffauth.js";

// Tidy-up uses Claude when ANTHROPIC_API_KEY is set (wrangler secret), else Cloudflare Workers AI.
// Either way the issue is checked against the issue list, with a keyword match as the safety net.
const CLAUDE_MODEL = "claude-haiku-5-5";
const CF_MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
const AI_SYSTEM = `You tidy maintenance notes for a small property manager. The note is about one unit; the building and unit are recorded separately.

Rewrite the note as one short, clear line a vendor can act on:
- Lead with the thing and where it is in the room ("Front-right stove burner"), then what's wrong, then what's needed.
- Keep every fact given. Never add facts, guesses, brands, causes, prices or urgency.
- Never mention the building, street, apartment, unit, suite or floor number.
- Fix spelling and grammar. Sentence case. Use an em dash before what's needed. No trailing period. At most 120 characters.

Then choose the one issue that best fits, copied exactly from this list:
${ISSUES.join("; ")}
If nothing fits, choose "Other Maintenance - Not Listed".

Examples:
Note: "stove burner not working, first right one, needs to be replaced"
→ summary: "Front-right stove burner not working — replace burner", issue: "Stove"
Note: "toilet in apt 3 keeps running all nite"
→ summary: "Toilet runs constantly — repair or replace fill valve", issue: "Toilet Is Running Continuously"
Note: "kitchen outlets dead breaker keeps flipping"
→ summary: "Kitchen outlets dead; breaker keeps tripping — diagnose and repair", issue: "Electrical Breaker"
Note: "hall smoke detector chirping"
→ summary: "Hallway smoke detector chirping — replace", issue: "Smoke Detector"`;

// Words that name a place on the property, removed if a model slips them into the summary anyway.
const PLACE_WORDS = /\b(?:apt|apartment|unit|suite|ste|flat|#)\s*[a-z]?\d+[a-z]?\b[,:\-–— ]*/gi;

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-robots-tag": "noindex, nofollow, noarchive" }
  });

// Private app: tell every search engine to stay out, on every page (Access already requires sign-in).
function noIndex(res) {
  const out = new Response(res.body, res);
  out.headers.set("x-robots-tag", "noindex, nofollow, noarchive, nosnippet, noimageindex");
  return out;
}
// The staff app lives at APP_HOST (e.g. app.keepshouse.com). Its old names forward there, so bookmarks and home-screen icons keep working.
// Old staff-app hostnames that should forward to APP_HOST (comma-separated var OLD_HOSTS).
const oldHosts = (env) => String(env.OLD_HOSTS || "").split(",").map((s) => s.trim()).filter(Boolean);
export const appHost = (env) => String(env.APP_HOST || "app.example.com");
const PRIORITIES = new Set(["Urgent", "Normal", "Low"]);
const MAX_PHOTOS = 4;
const MAX_PHOTO_BYTES = 1_500_000;     // per photo, after the page shrinks it; D1 rows cap at 2 MB
const MAX_BODY_BYTES = 7_000_000;

const route0 = (request, url) => `${request.method} ${url.pathname}`;

export default {
  // Autopay: 14:00 UTC on the 1st (9 or 10am Eastern).
  async scheduled(event, env, ctx) {
    await loadBrand(env);
    await loadUnitRenames(env);
    if (event.cron === "0 14 1 * *") ctx.waitUntil(runAutopay(env));
    // Late fees (lease Section 7): daily, 15:00 UTC (10 or 11am Eastern). Off until LATE_FEES = "on".
    if (event.cron === "0 15 * * *") ctx.waitUntil(runLateFees(env));
  },

  // Payment notices emailed to the install's payments address (Email Routing → this worker).
  async email(message, env, ctx) { try { await emailIn(message, env); } catch (e) { console.log("payment email error", e.message); } },

  // Every HTML page gets its own scripts and stylesheets stamped with this deploy's version (?v=<id>), so browsers and
  // Cloudflare's static-assets cache never serve last deploy's JS or CSS with today's page.
  async fetch(request, env, ctx) {
    await loadBrand(env);
    await loadUnitRenames(env);
    const res = await this.inner(request, env, ctx);
    const v = env.CF_VERSION && env.CF_VERSION.id;
    if (!v || !(res.headers.get("content-type") || "").includes("text/html")) return res;
    const stamp = (attr) => ({ element(e) {
      const u = e.getAttribute(attr);
      if (!u || /^(https?:)?\/\//i.test(u) || u.startsWith("data:") || !/\.(js|css)(\?|$)/.test(u)) return;
      e.setAttribute(attr, u + (u.includes("?") ? "&" : "?") + "v=" + v.slice(0, 8));
    } });
    return new HTMLRewriter().on("script[src]", stamp("src")).on('link[rel="stylesheet"][href]', stamp("href")).transform(res);
  },

  async inner(request, env) {
    const url = new URL(request.url);
    // Public: the company name, address and phone for the tenant portal and vendor pages.
    if (url.pathname === "/api/brand") return Response.json(BRAND, { headers: { "cache-control": "public, max-age=300" } });
    // Old staff-app names: send everything to the current one (signed photo links included; path and query are kept).
    if (oldHosts(env).includes(url.hostname) && url.hostname !== appHost(env)) {
      url.hostname = appHost(env);
      return Response.redirect(url.toString(), request.method === "GET" || request.method === "HEAD" ? 301 : 308);
    }
    // pay.example.com (and pay.): the tenant rent portal. Its own sign-in; none of the staff app is reachable there.
    // A customer's own portal address (Settings > Tenant portal address), once Cloudflare has connected it.
    if (isPortalHost(url, env) || await isCustomPortalHost(url, env)) return portalFetch(request, env);
    // Anything else reaching this worker through the keepshouse.com */* route (Cloudflare for SaaS fallback,
    // a customer address not connected yet, a stray subdomain) gets a plain 404, never the staff app.
    if (url.hostname !== appHost(env) && !/(^|\.)(workers\.dev|localhost)$|^127\.0\.0\.1$/.test(url.hostname)) {
      return new Response("Not found", { status: 404, headers: { "content-type": "text/plain", "x-robots-tag": "noindex" } });
    }
    // Payment emails handed over by the shared in.keepshouse.com router (one address per install, e.g.
    // coterie@in.keepshouse.com). Reached only through a service binding or with the install's own secret.
    if (url.pathname === "/brand/logo" && request.method === "GET") return logoResponse(env);
    if (url.pathname === "/hooks/payment-email" && request.method === "POST") {
      const secret = String(env.PAYMENTS_INGEST_SECRET || "");
      if (!secret || request.headers.get("x-ingest-secret") !== secret) return new Response("Not found", { status: 404 });
      try { const b = await request.json(); const n = parseNotice(b.subject || "", b.raw || "", b.date || null);
        if (!n || !/@(?:[a-z0-9-]+\.)*(chase\.com|zellepay\.com|venmo\.com|cash\.app|square\.com|bankofamerica\.com|wellsfargo\.com|pnc\.com|citizensbank\.com|capitalone\.com)>?$/i.test(String(b.from_header || "").trim())) return json({ ok: true, skipped: true });
        return json(await addNotice(env, n)); } catch (e) { return json({ error: "bad request" }, 400); }
    }
    // Short-lived signed photo links for the sync job (Access bypasses /p/; the signature is the lock).
    if (url.pathname.startsWith("/p/")) return signedPhoto(url, env);
    // Staff sign-in by emailed link (no Cloudflare Access): the link routes, and every staff page needs a session.
    const emailMode = signInMode(env) === "email";
    if (emailMode) {
      const r = await staffAuthRoutes(request, env, url);
      if (r) return r;
    }
    if (!url.pathname.startsWith("/api/")) {
      if (emailMode && !openPath(url.pathname)) {
        const who = await staffSession(request, env);
        if (!who) return Response.redirect(`${url.origin}/signin`, 302);
        // Repairs-only people land on the tickets pages; every other page sends them there.
        if (who.role === "maintenance" && !/^\/(tickets|ticket|report)(\.html)?$/.test(url.pathname)) return Response.redirect(`${url.origin}/tickets`, 302);
      }
      return noIndex(await env.ASSETS.fetch(request));
    }

    let user;
    try {
      if (emailMode) { user = await staffSession(request, env); if (!user) throw new AuthError("sign in required"); }
      else user = await authorize(request, env);
    }
    catch (err) { return json({ error: err.message || "unauthorized" }, err.status || 401); }
    // Maintenance (repairs only): tickets, their photos and the lists a ticket needs. Everything else is refused here,
    // before any route runs, so a new route is closed to maintenance until it's added to this list.
    if (user.role === "maintenance" && !maintenanceMay(request.method, url.pathname)) return json({ error: "You have access to repairs only. Ask an admin for more." }, 403);
    const team = await teamRoutes(request, env, url, user);
    if (team) return team;

    const route = `${request.method} ${url.pathname}`;
    const posted = url.pathname.match(/^\/api\/tickets\/(D-[0-9]{6}-[A-F0-9]{4})\/posted$/);
    const paidPosted = url.pathname.match(/^\/api\/payments\/(R-[0-9]{6}-[A-F0-9]{4})\/posted$/);
    const updPosted = url.pathname.match(/^\/api\/updates\/(U-[0-9]{6}-[A-F0-9]{4})\/posted$/);
    const paidOne = url.pathname.match(/^\/api\/payments\/(R-[0-9]{6}-[A-F0-9]{4})$/);

    // The sync token may read what's waiting to sync, mark it done, and import tickets (e.g. from WhatsApp).
    if (user.service) {
      if (route === "GET /api/pending") return pending(env, url.origin);
      if (route === "POST /api/tickets") return createTicket(request, env, user, url);
      if (request.method === "POST" && posted) return markPosted(request, env, posted[1]);
      if (route === "PUT /api/tenants") return replaceTenants(request, env);
      if (route === "PUT /api/leases") return importLeases(request, env);
      if (route === "GET /api/pending-payments") return pendingPayments(env);
      if (route === "GET /api/pending-updates") return pendingUpdates(env, url.origin);
      if (request.method === "POST" && updPosted) return markUpdatePosted(env, updPosted[1]);
      if (request.method === "POST" && paidPosted) return markPaymentPosted(request, env, paidPosted[1]);
      return json({ error: "not allowed for the sync token" }, 403);
    }

    if (route === "GET /api/work-orders") {
      const { results } = await env.DB.prepare(
        `SELECT w.id, w.num, w.property, w.unit, w.category, w.summary, w.priority, w.status, w.vendor, w.opened_at,
                w.scheduled_start, w.is_sample, w.source, w.ext_ref, w.issue, w.trade, w.assignee,
                (SELECT COUNT(*) FROM photos p WHERE p.work_order_id = w.id) AS photo_count,
                (SELECT group_concat(p.id) FROM photos p WHERE p.work_order_id = w.id) AS photo_ids, w.raw_summary,
                (SELECT json_group_array(json_object('text', u.value, 'at', u.created_at, 'by', u.created_by)) FROM ticket_updates u
                  WHERE u.work_order_id = w.id AND u.kind = 'note' AND u.value != '') AS notes,
                (SELECT json_object('id', j.id, 'vendor', j.vendor, 'status', j.status, 'email', j.email, 'sent_at', j.sent_at, 'seen_at', j.seen_at, 'done_at', j.done_at, 'expires_at', j.expires_at)
                   FROM vendor_jobs j WHERE j.work_order_id = w.id AND j.status != 'cancelled' ORDER BY j.sent_at DESC LIMIT 1) AS vendor_job,
                w.area, w.tenant_hidden, w.kind, (SELECT COUNT(*) FROM ticket_metoo m WHERE m.work_order_id = w.id) AS metoo
           FROM work_orders w WHERE w.is_open = 1${url.searchParams.get("all") === "1" ? "" : " AND w.kind != 'improvement'"}`
      ).all();
      return json({ email: user.email, rows: results });
    }

    if (url.pathname.startsWith("/api/preview/tapi/")) {
      const [property, unit] = String(url.searchParams.get("pu") || "").split("|");
      return tenantPreview(request, env, url, property || "", unit || "");
    }
    if (url.pathname === "/api/portal" || url.pathname.startsWith("/api/portal/")) {
      const r = await portalAdmin(request, env, user, url);
      if (r) return r;
    }

    // Tenants page: move in, notice, move out, letters.
    if (route === "GET /api/roster") return json(await roster(env));
    if (route === "GET /api/alerts") return json(await listAlerts(env));
    const alRm = url.pathname.match(/^\/api\/alerts\/(A-[0-9]{6}-[A-F0-9]{4})\/remove$/);
    if (request.method === "POST" && alRm) {
      const [, bad] = await readPost(request, url, 1000);
      if (bad) return bad;
      try { return json(await removeAlert(env, alRm[1], user.email)); } catch (e) { return json({ error: e.public || e.message }, e.status || 500); }
    }
    if (route === "GET /api/household") return json(await householdFor(env, String(url.searchParams.get("property") || ""), String(url.searchParams.get("unit") || "")));
    // A property manager doesn't carry the owners' loans: Keeps House hides them (Settings > How you use Keeps House).
    if (route === "GET /api/fin/all") { const role = await accountRole(env); const all = await finAll(env); if (role === "manager") all.loans = []; all.role = role; return json(all); }
    // Contacts: vendors, owners, lenders.
    if (route === "GET /api/contacts") return json(await listContacts(env));
    if (route === "GET /api/contacts/utility-suggestions") return json(await utilitySuggestions(env));
    if (route === "POST /api/contacts/utility-dismiss") {
      const [b, bad] = await readPost(request, url, 1000);
      if (bad) return bad;
      try { return json(await dismissUtility(env, b, user.email)); } catch (e) { return json({ error: e.public || e.message }, e.status || 500); }
    }
    const ctArc = url.pathname.match(/^\/api\/contacts\/(CT-[A-Z0-9]{8})\/archive$/);
    if (request.method === "POST" && (route === "POST /api/contacts/save" || ctArc)) {
      const [b, bad] = await readPost(request, url, 6000);
      if (bad) return bad;
      try { return json(ctArc ? await archiveContact(env, ctArc[1]) : await saveContact(env, b, user.email)); } catch (e) { return json({ error: e.public || e.message }, e.status || 500); }
    }
    // Buildings: name, owner, address (renames everywhere), and spaces.
    if (route === "GET /api/buildings") return json(await listBuildings(env));
    const BLD = { "POST /api/buildings/save": saveBuilding, "POST /api/buildings/space": addSpace, "POST /api/buildings/space/remove": removeSpace };
    if (BLD[route]) {
      const [b, bad] = await readPost(request, url, 4000);
      if (bad) return bad;
      try { return json(await BLD[route](env, b, user.email)); } catch (e) { return json({ error: e.public || e.message }, e.status || 500); }
    }
    if (route === "GET /api/building/owner") return json(await buildingOwner(env, String(url.searchParams.get("b") || "").trim()));
    if (route === "GET /api/settings/account") return json({ account_role: await accountRole(env) });
    // The iPhone app's start-up call: company, this person's role, which features are on.
    if (route === "GET /api/app/config") return json(staffAppConfig(env, user, await accountRole(env)));
    // Getting set up: the Dashboard checklist (admins only can hide or show it).
    if (route === "GET /api/setup") return json(await setupState(env, user, emailMode));
    if (route === "POST /api/setup/hide") {
      const [b, bad] = await readPost(request, url, 200);
      if (bad) return bad;
      if (user.role && user.role !== "owner") return json({ error: "Only an admin can change this." }, 403);
      return json(await setSetupHidden(env, b.hidden !== false, user.email));
    }
    if (route === "GET /api/settings/company") return json({ ...BRAND });
    if (route === "POST /api/settings/company") {
      const [b, bad] = await readPost(request, url, 2000);
      if (bad) return bad;
      try { return json(await saveCompany(env, b, user.email)); } catch (e) { return json({ error: e.public || e.message }, e.status || 500); }
    }
    if (route === "GET /api/settings/hosting") return json(await hostingInfo(env, url));
    if (route === "GET /api/settings/portal-domains") return json(await listDomains(env));
    const PD = { "POST /api/settings/portal-domains/add": addDomain, "POST /api/settings/portal-domains/check": checkDomain, "POST /api/settings/portal-domains/remove": removeDomain };
    if (PD[route]) {
      const [b, bad] = await readPost(request, url, 1000);
      if (bad) return bad;
      try { return json(await PD[route](env, b, user.email)); } catch (e) { return json({ error: e.public || e.message }, e.status || 500); }
    }
    if (route === "POST /api/settings/hosting") {
      const [b, bad] = await readPost(request, url, 1000);
      if (bad) return bad;
      try { return json(await saveHostingPlan(env, b, user.email)); } catch (e) { return json({ error: e.public || e.message }, e.status || 500); }
    }
    // Payments to confirm (from emailed bank notices, or a notice pasted in).
    if (route === "GET /api/payment-inbox") { try { return json({ ...(await inboxList(env)), address: env.PAYMENTS_ADDRESS || null }); } catch (e) { return json({ items: [], off: true }); } }
    if (route === "POST /api/payment-inbox/decide" || route === "POST /api/payment-inbox/paste") {
      const [b, bad] = await readPost(request, url, 60_000); if (bad) return bad;
      try {
        if (route.endsWith("/decide")) return json(await decidePayment(env, b, user.email));
        const n = parseNotice(b.subject || "", b.text || "", b.date || null);
        if (!n) return json({ error: "That doesn't look like a Zelle, Venmo or Cash App payment notice." }, 400);
        return json(await addNotice(env, n), 201);
      } catch (e) { return json({ error: e.public || e.message }, e.status || 500); }
    }
    if (route === "GET /api/settings/brand") return json(await getBrand(env));
    if (route === "POST /api/settings/brand") {
      const [b, bad] = await readPost(request, url, 800000); if (bad) return bad;
      try { return json(await saveBrand(env, b, user.email)); } catch (e) { return json({ error: e.public || e.message }, e.status || 500); }
    }
    if (route === "GET /api/export") {
      const { blob, name } = await exportZip(env, user.email);
      return new Response(blob, { headers: { "content-type": "application/zip", "content-disposition": `attachment; filename="${name}"`, "cache-control": "no-store" } });
    }
    if (route === "POST /api/settings/code") {
      const [b, bad] = await readPost(request, url, 300); if (bad) return bad;
      try { return json(await applyHostingCode(env, b, user.email)); } catch (e) { return json({ error: e.public || e.message }, e.status || 400); }
    }
    if (route === "GET /api/settings/billing") return json(await billingStatus(env));
    if (route === "GET /api/settings/billing/done") { try { return await finishCheckout(env, url, user); } catch (e) { return json({ error: e.public || e.message }, e.status || 500); } }
    if (route === "POST /api/settings/billing/checkout" || route === "POST /api/settings/billing/portal") {
      const [b, bad] = await readPost(request, url, 300); if (bad) return bad;
      try { return json(route.endsWith("checkout") ? await startCheckout(env, url, user, b.cycle) : await openPortal(env, url)); } catch (e) { return json({ error: e.public || e.message }, e.status || 500); }
    }
    if (route === "POST /api/settings/billing") {
      const [b, bad] = await readPost(request, url, 500); if (bad) return bad;
      try { return json(await saveBillingCycle(env, b, user.email)); } catch (e) { return json({ error: e.public || e.message }, e.status || 500); }
    }
    if (route === "GET /api/me") return json(await staffMe(env, user.email));
    if (route === "POST /api/me") {
      const [b, bad] = await readPost(request, url, 2000); if (bad) return bad;
      try { return json(await saveStaffMe(env, user.email, b)); } catch (e) { return json({ error: e.public || e.message }, e.status || 500); }
    }
    if (route === "GET /api/settings/late-fees") return json(await lateFeeRule(env));
    if (route === "POST /api/settings/late-fees") {
      const [b, bad] = await readPost(request, url, 2000); if (bad) return bad;
      try { return json(await saveLateFees(env, b, user.email)); } catch (e) { return json({ error: e.public || e.message }, e.status || 500); }
    }
    if (route === "POST /api/settings/account") {
      const [b, bad] = await readPost(request, url, 1000);
      if (bad) return bad;
      try { return json(await saveAccountRole(env, b, user.email)); } catch (e) { return json({ error: e.public || e.message }, e.status || 500); }
    }
    if (route === "POST /api/fin/write") {
      const [b, bad] = await readPost(request, url, 300000);
      if (bad) return bad;
      try { return json(await finWrite(env, b, user.email)); } catch (e) { return json({ error: e.public || e.message }, e.status || 500); }
    }
    if (route === "GET /api/building/rent") return json(await rentGrid(env, String(url.searchParams.get("b") || "").trim()));
    if (route === "GET /api/units/one") return json(await unitOne(env, String(url.searchParams.get("property") || ""), String(url.searchParams.get("unit") || "")));
    // The tenant's confirmed first sign-in profile, and marking their changes reviewed (Dec 17).
    if (route === "GET /api/tenant/profile" || route === "POST /api/tenant/profile/review") {
      try {
        const p = url.searchParams.get("property") || "", u = url.searchParams.get("unit") || "";
        const cur = await env.DB.prepare(`SELECT tenant FROM tenants WHERE property = ? AND unit = ?`).bind(p, u).first();
        if (!cur) return json({ confirmed: false });
        if (request.method === "GET") return json(await staffProfile(env, p, u, cur.tenant));
        const [, bad] = await readPost(request, url, 1000); if (bad) return bad;
        return json(await reviewProfile(env, p, u, cur.tenant, user.email));
      } catch (e) { return json({ error: e.public || e.message }, e.status || 500); }
    }
    // Messages with tenants, and documents shared with them.
    if (url.pathname.startsWith("/api/messages") || url.pathname.startsWith("/api/docs")) {
      try {
        const qp = url.searchParams.get("property") || "", qu = url.searchParams.get("unit") || "";
        const cur = async (p, u) => { const r = await env.DB.prepare(`SELECT tenant FROM tenants WHERE property = ? AND unit = ?`).bind(p, u).first(); if (!r) throw Object.assign(new Error("No one lives there."), { public: "No one lives there.", status: 404 }); return r.tenant; };
        if (route === "GET /api/messages") return json({ threads: await inbox(env) });
        if (route === "GET /api/messages/thread") { const tn = url.searchParams.get("tenant") || await cur(qp, qu); return json({ tenant: tn, messages: await thread(env, qp, qu, tn, "staff") }); }
        if (route === "POST /api/messages/read") {
          const [b, bad] = await readPost(request, url, 1000); if (bad) return bad;
          return json(await markThread(env, String(b.property || ""), String(b.unit || ""), await cur(String(b.property || ""), String(b.unit || "")), !!b.read));
        }
        const smp = url.pathname.match(/^\/api\/messages\/photo\/([0-9a-f-]{36})$/);
        if (request.method === "GET" && smp) return messagePhoto(env, smp[1]);
        if (route === "POST /api/messages") {
          const [b, bad] = await readPost(request, url, 6_000_000); if (bad) return bad;
          const tn = await cur(String(b.property || ""), String(b.unit || ""));
          return json(await postMessage(env, { property: b.property, unit: b.unit, tenant: tn, sender: "staff", body: b.body, photos: b.photos, by: user.email,
            origin: `https://${(env.PORTAL_HOSTS || "pay.example.com").split(",")[0].trim()}` }), 201);
        }
        if (route === "GET /api/docs") return json({ docs: await docList(env, qp, qu, await cur(qp, qu)) });
        if (route === "POST /api/docs") { const [b, bad] = await readPost(request, url, 2_600_000); if (bad) return bad; return json(await addDoc(env, b, user.email), 201); }
        const dm = url.pathname.match(/^\/api\/docs\/(DOC-[A-F0-9]{8})(\/remove)?$/);
        if (dm && request.method === "GET" && !dm[2]) return docFile(env, dm[1]);
        if (dm && request.method === "POST" && dm[2]) { const [, bad] = await readPost(request, url, 1000); if (bad) return bad; return json(await removeDoc(env, dm[1], user.email)); }
      } catch (e) { return json({ error: e.public || e.message }, e.status || 500); }
    }
    // Statements (printable pages): a current tenant's, or a former tenant's final statement.
    const fin = url.pathname.match(/^\/api\/statements\/former\/(TN-[A-Z0-9]{8})$/);
    if (request.method === "GET" && (route === "GET /api/statements/unit" || fin)) {
      // Staff see voided rows marked Void; "copy=tenant" is the copy to send, without them.
      const staff = url.searchParams.get("copy") !== "tenant";
      try { return fin ? await finalStatement(env, fin[1], staff, url) : await currentStatement(env, url.searchParams.get("property") || "", url.searchParams.get("unit") || "", url, staff); }
      catch (e) { return new Response(e.public || "Couldn't make the statement.", { status: e.status || 500, headers: { "content-type": "text/plain; charset=utf-8" } }); }
    }
    if (route === "GET /api/former-balances.csv") return formerBalances(env, true);
    // Monthly close for the bookkeeper and CPA: a summary to show, and the file.
    if (route === "GET /api/close" || route === "GET /api/close.csv" || route === "GET /api/close-totals.csv") {
      const ym = url.searchParams.get("month");
      try {
        if (route === "GET /api/close.csv") return await monthCloseCsv(env, ym);
        if (route === "GET /api/close-totals.csv") return await monthCloseSummaryCsv(env, ym);
        return json((({ month, totals, by_category, receipts_complete }) => ({ month, totals, by_category, receipts_complete }))(await monthClose(env, ym)));
      }
      catch (e) { return json({ error: e.public || e.message }, e.status || 500); }
    }
    const MOVES = { "POST /api/moves/in": moveIn, "POST /api/moves/notice": setMoveOut, "POST /api/moves/out": moveOut, "POST /api/moves/former-payment": formerPayment,
      "POST /api/letters/preview": (e, b) => previewLetter(e, b), "POST /api/letters/send": sendLetter, "POST /api/letters/templates": saveTemplate,
      "POST /api/units/facts": saveFacts, "POST /api/units/company": saveUnitCompany, "POST /api/household": saveHousehold, "POST /api/alerts": addAlert, "POST /api/rent/change": changeRent };
    const ob = url.pathname.match(/^\/api\/onboarding(?:\/(OB-[A-F0-9]{8})\/(resend|cancel))?$/);
    if (request.method === "POST" && ob) {
      const [b, bad] = await readPost(request, url, 4000);
      if (bad) return bad;
      try {
        if (!ob[1]) return json(await startOnboarding(env, b, user.email));
        return json(ob[2] === "resend" ? await resendOnboarding(env, ob[1], user.email) : await cancelOnboarding(env, ob[1], user.email));
      } catch (e) { return json({ error: e.public || e.message }, e.status || 500); }
    }
    // Import tenants from a spreadsheet: check first (commit false), then save (commit true).
    if (route === "POST /api/tenants/import") {
      const [b, bad] = await readPost(request, url, 400000);
      if (bad) return bad;
      try { return json(await importTenants(env, b, user.email)); } catch (e) { return json({ error: e.public || e.message }, e.status || 500); }
    }
    if (MOVES[route]) {
      const [b, bad] = await readPost(request, url, 20000);
      if (bad) return bad;
      try { return json(await MOVES[route](env, b, user.email)); } catch (e) { return json({ error: e.public || e.message }, e.status || 500); }
    }
    const arch = url.pathname.match(/^\/api\/letters\/templates\/([a-z0-9_]{1,40})\/archive$/);
    if (request.method === "POST" && arch) {
      const [, bad] = await readPost(request, url, 1000);
      if (bad) return bad;
      return json(await archiveTemplate(env, arch[1], user.email));
    }

    if (route === "GET /api/units") {
      const { results } = await env.DB.prepare(`SELECT property, unit FROM units ORDER BY property, sort, unit`).all();
      return json({ rows: results });
    }

    if (route === "GET /api/catalog") return json({ issues: ISSUES, trades: TRADES, defaultAssignee: DEFAULT_ASSIGNEE });
    if (route === "POST /api/suggest") return suggest(request, env, url);
    if (route === "POST /api/tickets") return createTicket(request, env, user, url);
    // Work orders for vendors: send a link (email or copy), cancel it, and the default vendor's email in Settings.
    const vj = url.pathname.match(/^\/api\/tickets\/([A-Za-z0-9-]{1,40})\/(default-vendor|vendor)$/), vjc = url.pathname.match(/^\/api\/vendor-jobs\/(VJ-[A-F0-9]{8})\/cancel$/);
    if (request.method === "POST" && (vj || vjc || url.pathname === "/api/settings/vendors")) {
      const [b, bad] = await readPost(request, url, 4000);
      if (bad) return bad;
      try {
        if (vj) return json(await (vj[2] === "vendor" ? sendToVendor : sendToDefaultVendor)(env, vj[1], b, user.email));
        if (vjc) return json(await cancelVendorJob(env, vjc[1], user.email));
        return json(await saveVendorSettings(env, b, user.email));
      } catch (e) { return json({ error: e.public || e.message }, e.status || 500); }
    }
    if (route === "GET /api/settings/vendors") return json(await vendorSettings(env));
    const tAct = url.pathname.match(/^\/api\/tickets\/([A-Za-z0-9-]{1,40})\/(done|reopen|priority|notes|edit|meta)$/);
    if (request.method === "POST" && tAct) return ticketAction(request, env, user, url, tAct[1], tAct[2]);
    if (route === "GET /api/tenants") return listTenants(env);
    if (route === "GET /api/balances") return listBalances(env);
    if (route === "POST /api/balances") return setBalance(request, env, user, url);
    if (route === "POST /api/payments") return createPayment(request, env, user, url);
    if (request.method === "DELETE" && paidOne) return undoPayment(request, env, url, paidOne[1]);

    const photo = url.pathname.match(/^\/api\/photos\/([A-Za-z0-9-]{8,64})$/);
    if (request.method === "GET" && photo) {
      const row = await env.DB.prepare(`SELECT mime, data FROM photos WHERE id = ?`).bind(photo[1]).first();
      if (!row) return json({ error: "not found" }, 404);
      return new Response(new Uint8Array(row.data), {
        headers: { "content-type": row.mime, "cache-control": "private, max-age=86400", "x-content-type-options": "nosniff" }
      });
    }

    return json({ error: "not found" }, 404);
  }
};

// ---------- Maintenance role ----------
const MAINT_GET = new Set(["/api/work-orders", "/api/catalog", "/api/units", "/api/app/config", "/api/settings/company"]);
function maintenanceMay(method, p) {
  if (method === "GET") return MAINT_GET.has(p) || /^\/api\/photos\/[A-Za-z0-9-]{8,64}$/.test(p);
  if (method === "POST") return p === "/api/tickets" || p === "/api/suggest" || p === "/api/staff/app/delete-account" || /^\/api\/tickets\/[A-Za-z0-9-]{1,40}\/(done|reopen|priority|notes|edit)$/.test(p);
  return false;
}

// ---------- Shared checks for posts from Keeps House's own pages ----------
async function readPost(request, url, maxBytes) {
  // The iPhone app's bearer-token requests carry no page origin; their token is the check (see appauth.js).
  if (!request.headers.has("authorization") && request.headers.get("origin") !== url.origin) return [null, json({ error: "bad origin" }, 403)];
  if (!(request.headers.get("content-type") || "").includes("application/json")) return [null, json({ error: "send JSON" }, 415)];
  if (Number(request.headers.get("content-length") || 0) > maxBytes) return [null, json({ error: "too large" }, 413)];
  try { return [await request.json(), null]; } catch { return [null, json({ error: "bad JSON" }, 400)]; }
}

// ---------- AI tidy-up: clean wording, pick the issue; the trade follows from the issue ----------
function matchIssue(candidate, text) {
  const OTHER = "Other Maintenance - Not Listed";
  if (ISSUES.includes(candidate) && candidate !== OTHER) return candidate;
  const c = String(candidate || "").toLowerCase().trim();
  const near = c && c !== OTHER.toLowerCase() &&
    ISSUES.find((i) => i.toLowerCase() === c || i.toLowerCase().startsWith(c) || c.startsWith(i.toLowerCase()));
  if (near) return near;
  // Keyword fallback: of the rules whose words all appear, take the one mentioned first in the note
  // (the thing people name first is the thing that's broken); ties go to the more specific rule.
  const stem = (w) => w.replace(/(ing|ed|es|s)$/, "");
  const words = String(text || "").toLowerCase().replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter(Boolean).map(stem);
  const at = (w) => words.indexOf(stem(w));
  let best = null;
  for (const [need, issue] of ISSUE_KEYWORDS) {
    const pos = need.map(at);
    if (pos.some((x) => x < 0)) continue;
    const score = [Math.min(...pos), -need.length];
    if (!best || score[0] < best.score[0] || (score[0] === best.score[0] && score[1] < best.score[1])) best = { issue, score };
  }
  return best ? best.issue : OTHER;
}

async function askClaude(env, text) {
  const res = await fetch("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: { "x-api-key": env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({
      model: CLAUDE_MODEL, max_tokens: 300, temperature: 0, system: AI_SYSTEM,
      tools: [{
        name: "record_ticket", description: "Record the tidied ticket.",
        input_schema: { type: "object", properties: { summary: { type: "string" }, issue: { type: "string", enum: ISSUES } }, required: ["summary", "issue"] }
      }],
      tool_choice: { type: "tool", name: "record_ticket" },
      messages: [{ role: "user", content: `Note: ${JSON.stringify(text)}` }]
    })
  });
  if (!res.ok) throw new Error(`claude ${res.status}: ${(await res.text()).slice(0, 200)}`);
  const body = await res.json();
  return (body.content || []).find((c) => c.type === "tool_use")?.input;
}

async function askCloudflare(env, text) {
  const res = await env.AI.run(CF_MODEL, {
    messages: [{ role: "system", content: AI_SYSTEM }, { role: "user", content: `Note: ${JSON.stringify(text)}\nAnswer only with JSON: {"summary": "...", "issue": "..."}` }],
    response_format: { type: "json_schema", json_schema: { type: "object", properties: { summary: { type: "string" }, issue: { type: "string" } }, required: ["summary", "issue"] } },
    max_tokens: 200, temperature: 0.1
  });
  return typeof res.response === "string" ? JSON.parse(res.response) : res.response;
}

async function suggest(request, env, url) {
  const [body, bad] = await readPost(request, url, 4000);
  if (bad) return bad;
  const text = String(body.text || "").trim().slice(0, 600);
  if (text.length < 4) return json({ error: "too short" }, 400);

  let out = null, by = "keywords";
  try {
    if (env.ANTHROPIC_API_KEY) { out = await askClaude(env, text); by = "claude"; }
    else if (env.AI) { out = await askCloudflare(env, text); by = "cloudflare"; }
  } catch (err) {
    console.error("ai", err);
    // Claude failed: try Cloudflare before giving up on a rewrite.
    if (by !== "cloudflare" && env.AI) { try { out = await askCloudflare(env, text); by = "cloudflare"; } catch (e) { console.error("ai2", e); } }
  }

  let summary = String(out?.summary || "").replace(PLACE_WORDS, "").replace(/\s+/g, " ").replace(/^[,:\-–— ]+|[.\s]+$/g, "").trim().slice(0, 200);
  if (summary) summary = summary[0].toUpperCase() + summary.slice(1);
  // The issue is matched against both the model's pick and the person's own words.
  const issue = matchIssue(out?.issue, `${text} ${summary}`);
  return json({ summary: summary || text, issue, trade: ISSUE_TRADE[issue] || "Other", by, rewritten: !!summary });
}

// ---------- Sync job ----------
// ---------- Signed photo links ----------
const LINK_TTL_S = 15 * 60;
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
async function hmac(env, msg) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(env.PHOTO_LINK_SECRET), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(msg)));
}
async function photoLink(env, origin, id) {
  const exp = Math.floor(Date.now() / 1000) + LINK_TTL_S;
  return `${origin}/p/${id}?e=${exp}&s=${await hmac(env, `${id}.${exp}`)}`;
}
async function signedPhoto(url, env) {
  // The sync job reads photos from the property-management site named in the SYNC_ORIGIN secret.
  const cors = env.SYNC_ORIGIN ? { "access-control-allow-origin": env.SYNC_ORIGIN, "vary": "origin" } : {};
  const m = url.pathname.match(/^\/p\/([A-Za-z0-9-]{8,64})$/);
  const exp = Number(url.searchParams.get("e") || 0), sig = url.searchParams.get("s") || "";
  const now = Date.now() / 1000;
  if (!env.PHOTO_LINK_SECRET || !m || !exp || exp < now || exp > now + LINK_TTL_S + 60) {
    return new Response("expired", { status: 403, headers: cors });
  }
  const want = await hmac(env, `${m[1]}.${exp}`);
  let diff = want.length ^ sig.length;                      // constant-time compare
  for (let i = 0; i < want.length; i++) diff |= want.charCodeAt(i) ^ (sig.charCodeAt(i) || 0);
  if (diff) return new Response("bad link", { status: 403, headers: cors });
  const row = await env.DB.prepare(`SELECT mime, data FROM photos WHERE id = ?`).bind(m[1]).first();
  if (!row) return new Response("not found", { status: 404, headers: cors });
  return new Response(new Uint8Array(row.data), {
    headers: { ...cors, "content-type": row.mime, "cache-control": "no-store", "x-content-type-options": "nosniff", "x-robots-tag": "noindex, nofollow, noarchive" }
  });
}

// Tickets reported in Keeps House (source 'dispatch') that haven't synced yet, oldest first, with short-lived photo links.
async function pending(env, origin) {
  const { results } = await env.DB.prepare(
    `SELECT id, property, unit, summary, raw_summary, priority, issue, trade, assignee, vendor, opened_at, reported_by
       FROM work_orders WHERE source = 'dispatch' AND ext_ref IS NULL
      ORDER BY opened_at LIMIT 20`
  ).all();
  for (const t of results) {
    const { results: ph } = await env.DB.prepare(`SELECT id, mime FROM photos WHERE work_order_id = ? ORDER BY created_at`).bind(t.id).all();
    t.photos = [];
    for (const [i, p] of ph.entries()) {
      t.photos.push({ name: `${t.id}-${i + 1}.${p.mime.split("/")[1].replace("jpeg", "jpg")}`, mime: p.mime,
                      url: env.PHOTO_LINK_SECRET ? await photoLink(env, origin, p.id) : null });
    }
  }
  return json({ rows: results });
}

// Record the outside work order number once the sync job has entered it there.
async function markPosted(request, env, id) {
  let body;
  try { body = await request.json(); } catch { return json({ error: "bad JSON" }, 400); }
  const ref = String(body.ext_ref || "").trim();
  if (!/^[0-9]{1,8}(-[0-9]{1,4})?$/.test(ref)) return json({ error: "ext_ref looks wrong" }, 400);
  const r = await env.DB.prepare(`UPDATE work_orders SET ext_ref = ? WHERE id = ? AND source = 'dispatch' AND ext_ref IS NULL`)
    .bind(ref, id).run();
  return r.meta.changes ? json({ id, ext_ref: ref }) : json({ error: "not found or already posted" }, 409);
}

// ---------- Report an issue ----------
async function createTicket(request, env, user, url) {
  const [body, bad] = await readPost(request, url, MAX_BODY_BYTES);
  if (bad) return bad;
  // Tickets imported by the sync token come with the old unit names; the app's own screens send Keeps House's.
  const { property, unit } = user.service ? syncUnit(body.property, body.unit) : { property: String(body.property || "").trim(), unit: String(body.unit || "").trim() };
  const summary = String(body.summary || "").trim().replace(/\s+/g, " ");
  const priority = PRIORITIES.has(body.priority) ? body.priority : "Normal";
  const photos = Array.isArray(body.photos) ? body.photos.slice(0, MAX_PHOTOS) : [];
  const raw = String(body.rawSummary || "").trim().replace(/\s+/g, " ").slice(0, 600);
  const issue = ISSUES.includes(body.issue) ? body.issue : "";
  const trade = TRADES.includes(body.trade) ? body.trade : "";
  const mine = body.handler !== "vendor";             // every ticket goes to the office for now
  const assignee = mine ? DEFAULT_ASSIGNEE.assignee : "";
  const vendor = mine ? DEFAULT_ASSIGNEE.vendor : "";

  if (summary.length < 3 || summary.length > 500) return json({ error: "Describe the problem in a few words." }, 400);
  const known = unit
    ? await env.DB.prepare(`SELECT 1 FROM units WHERE property = ? AND unit = ?`).bind(property, unit).first()
    : await env.DB.prepare(`SELECT 1 FROM units WHERE property = ? LIMIT 1`).bind(property).first();
  if (!known) return json({ error: "Pick a building and unit from the list." }, 400);

  const decoded = [];
  for (const p of photos) {
    const m = String(p).match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/);
    if (!m) return json({ error: "Photos must be JPEG, PNG or WebP." }, 400);
    const bytes = Uint8Array.from(atob(m[2]), (c) => c.charCodeAt(0));
    if (bytes.length > MAX_PHOTO_BYTES) return json({ error: "A photo is too large." }, 413);
    decoded.push({ mime: m[1], bytes });
  }

  // Imports keep the date the problem was first reported, so old issues land in Follow up.
  let now = new Date();
  if (user.service && body.openedAt) {
    const t = new Date(String(body.openedAt));
    if (isNaN(t) || t > now || now - t > 400 * 864e5) return json({ error: "bad openedAt" }, 400);
    now = t;
  }
  const stamp = now.toISOString().slice(2, 10).replace(/-/g, "");
  const id = `D-${stamp}-${crypto.randomUUID().slice(0, 4).toUpperCase()}`;
  const iso = now.toISOString().replace(/\.\d{3}Z$/, "Z");

  const stmts = [
    env.DB.prepare(
      `INSERT INTO work_orders (id, property, unit, category, summary, priority, status, vendor, opened_at, is_open, is_sample,
                                source, reported_by, issue, trade, raw_summary, assignee)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, 'dispatch', ?, ?, ?, ?, ?)`
    ).bind(id, property, unit, trade, summary, priority, mine ? "Assigned" : "New", vendor, iso,
           user.service ? String(body.reportedBy || "import").slice(0, 40) : user.email,
           issue, trade, raw && raw !== summary ? raw : "", assignee)
  ];
  for (const ph of decoded) {
    stmts.push(env.DB.prepare(`INSERT INTO photos (id, work_order_id, mime, data) VALUES (?, ?, ?, ?)`)
      .bind(crypto.randomUUID(), id, ph.mime, ph.bytes));
  }
  await env.DB.batch(stmts);
  const n = await env.DB.prepare(`SELECT num FROM work_orders WHERE id = ?`).bind(id).first();
  return json({ id, num: n ? n.num : null, photos: decoded.length }, 201);
}

// ---------- Cloudflare Access token check ----------
class AuthError extends Error { constructor(msg, status = 401) { super(msg); this.status = status; } }

let certCache = { keys: null, at: 0 };
async function accessKeys(team) {
  if (certCache.keys && Date.now() - certCache.at < 60 * 60 * 1000) return certCache.keys;
  const res = await fetch(`https://${team}/cdn-cgi/access/certs`);
  if (!res.ok) throw new AuthError("couldn't load Access keys", 503);
  const { keys } = await res.json();
  certCache = { keys, at: Date.now() };
  return keys;
}

const b64url = (s) => {
  s = s.replace(/-/g, "+").replace(/_/g, "/");
  while (s.length % 4) s += "=";
  return Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
};
const decodeJson = (part) => JSON.parse(new TextDecoder().decode(b64url(part)));

function tokenFrom(request) {
  const header = request.headers.get("cf-access-jwt-assertion");
  if (header) return header;
  const cookie = request.headers.get("cookie") || "";
  const m = cookie.match(/(?:^|;\s*)CF_Authorization=([^;]+)/);
  return m ? m[1] : null;
}

async function authorize(request, env) {
  if (!env.ACCESS_TEAM_DOMAIN || !env.ACCESS_AUD) throw new AuthError("access not configured", 503);
  const token = tokenFrom(request);
  if (!token) throw new AuthError("sign in required");
  const [h, p, s] = token.split(".");
  if (!h || !p || !s) throw new AuthError("bad token");

  let header, payload;
  try { header = decodeJson(h); payload = decodeJson(p); } catch { throw new AuthError("bad token"); }
  if (header.alg !== "RS256") throw new AuthError("bad token");

  let keys = await accessKeys(env.ACCESS_TEAM_DOMAIN);
  let jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) { certCache.at = 0; keys = await accessKeys(env.ACCESS_TEAM_DOMAIN); jwk = keys.find((k) => k.kid === header.kid); }
  if (!jwk) throw new AuthError("unknown signing key");

  const key = await crypto.subtle.importKey("jwk", { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: "RS256", ext: true },
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  const ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", key, b64url(s), new TextEncoder().encode(`${h}.${p}`));
  if (!ok) throw new AuthError("bad signature");

  const now = Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== "number" || payload.exp < now) throw new AuthError("expired");
  if (payload.nbf && payload.nbf > now + 60) throw new AuthError("not yet valid");
  const aud = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (!aud.includes(env.ACCESS_AUD)) throw new AuthError("wrong audience");
  if (payload.iss !== `https://${env.ACCESS_TEAM_DOMAIN}`) throw new AuthError("wrong issuer");

  // A Cloudflare Access service token (the sync job) carries its client ID as common_name, no email.
  const tokenIds = String(env.SERVICE_TOKEN_IDS || "").split(",").map((e) => e.trim()).filter(Boolean);
  if (!payload.email && payload.common_name && tokenIds.includes(payload.common_name)) {
    return { email: "", service: payload.common_name };
  }
  const email = String(payload.email || "").toLowerCase();
  const allowed = String(env.ALLOWED_EMAILS || "").toLowerCase().split(",").map((e) => e.trim()).filter(Boolean);
  if (!email || !allowed.includes(email)) throw new AuthError("not on the staff list", 403);
  return { email };
}

// ---------- Collect rent ----------
// What Keeps House offers, and the outside "Payment Type" each one is entered as (Zelle/Venmo have no type of their own).
const SYNC_TYPE = { Cash: "Cash", Check: "Check", "Money Order": "Money Order", Zelle: "Other", Venmo: "Other", "Cash App": "Other", ACH: "Direct Deposit / ACH", Card: "Other" };
const METHODS = Object.keys(SYNC_TYPE);
const MAX_RENT_CENTS = 2_000_000;   // $20,000: anything bigger is a typo

// Every unit with whoever lives there now, plus what's been collected in the last ~2 months.
async function listTenants(env) {
  const [{ results: units }, { results: recent }] = await env.DB.batch([
    env.DB.prepare(
      `SELECT u.property, u.unit, t.tenant, t.rent_cents, t.status
         FROM units u LEFT JOIN tenants t ON t.property = u.property AND t.unit = u.unit
        ORDER BY u.property, u.sort, u.unit`),
    env.DB.prepare(
      `SELECT id, property, unit, tenant, amount_cents, method, received_on, ext_ref
         FROM payments WHERE received_on >= date('now', '-62 days') ORDER BY received_on DESC, created_at DESC`)
  ]);
  const synced = await env.DB.prepare(`SELECT MAX(synced_at) AS at FROM tenants`).first();
  return json({ rows: units, recent, syncedAt: synced?.at || null, today: easternDate() });
}

async function createPayment(request, env, user, url) {
  const [body, bad] = await readPost(request, url, 4000);
  if (bad) return bad;
  const property = String(body.property || "").trim();
  const unit = String(body.unit || "").trim();
  const cents = Math.round(Number(body.amount) * 100);
  const method = METHODS.includes(body.method) ? body.method : null;
  const reference = String(body.reference || "").trim().replace(/\s+/g, " ").slice(0, 40);
  const key = String(body.key || "").slice(0, 64);
  const today = easternDate();
  const receivedOn = /^\d{4}-\d{2}-\d{2}$/.test(body.receivedOn || "") ? body.receivedOn : today;

  if (!Number.isFinite(cents) || cents <= 0 || cents > MAX_RENT_CENTS) return json({ error: "Enter an amount between $0.01 and $20,000." }, 400);
  if (!method) return json({ error: "Pick how they paid." }, 400);
  if (receivedOn > today || receivedOn < easternDate(new Date(Date.now() - 90 * 864e5))) return json({ error: "The date must be within the last 90 days." }, 400);
  const t = await env.DB.prepare(`SELECT tenant FROM tenants WHERE property = ? AND unit = ?`).bind(property, unit).first();
  if (!t) return json({ error: "No tenant on file for that unit." }, 400);

  if (key) {
    const dup = await env.DB.prepare(`SELECT id, tenant, amount_cents FROM payments WHERE client_key = ?`).bind(key).first();
    if (dup) return json({ id: dup.id, tenant: dup.tenant, amount_cents: dup.amount_cents, repeat: true });
  }
  const id = `R-${today.slice(2).replace(/-/g, "")}-${crypto.randomUUID().slice(0, 4).toUpperCase()}`;
  await env.DB.prepare(
    `INSERT INTO payments (id, property, unit, tenant, amount_cents, method, reference, received_on, collected_by, client_key)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(id, property, unit, t.tenant, cents, method, reference, receivedOn, user.email, key || null).run();
  return json({ id, tenant: t.tenant, amount_cents: cents }, 201);
}

// Undo is allowed until the sync job has entered the receipt.
async function undoPayment(request, env, url, id) {
  if (!request.headers.has("authorization") && request.headers.get("origin") !== url.origin) return json({ error: "bad origin" }, 403);
  const r = await env.DB.prepare(`DELETE FROM payments WHERE id = ? AND ext_ref IS NULL`).bind(id).run();
  return r.meta.changes ? json({ id, undone: true }) : json({ error: "Already synced. Void it in the books instead." }, 409);
}

// The sync job replaces the tenant list with the synced rent roll (occupied units only).
async function replaceTenants(request, env) {
  let body;
  try { body = await request.json(); } catch { return json({ error: "bad JSON" }, 400); }
  const rows = Array.isArray(body.rows) ? body.rows : null;
  if (!rows || !rows.length || rows.length > 500) return json({ error: "send rows: [{property, unit, tenant, rent, status}]" }, 400);
  // Units moved in or out in Keeps House belong to Keeps House now; the synced roster no longer touches them.
  const { results: own } = await env.DB.prepare(`SELECT property, unit FROM landlord_units`).all();
  const mine = new Set(own.map((x) => `${x.property}\u0000${x.unit}`));
  // Names corrected in Keeps House (source 'renamed') keep the corrected name; rent and status still come from the sync.
  const { results: ren } = await env.DB.prepare(`SELECT property, unit, tenant FROM tenants WHERE source = 'renamed'`).all();
  const renamed = new Map(ren.map((x) => [`${x.property}\u0000${x.unit}`, x.tenant]));
  // Rent changed in Keeps House: keep Keeps House's rent for that tenancy.
  const { results: rc } = await env.DB.prepare(`SELECT DISTINCT t.property, t.unit, t.tenant, t.rent_cents FROM tenants t JOIN rent_changes c
      ON c.property = t.property AND c.unit = t.unit AND c.tenant = t.tenant`).all();
  const keptRent = new Map(rc.map((x) => [`${x.property}\u0000${x.unit}`, x]));
  const stmts = [env.DB.prepare(`DELETE FROM tenants WHERE source IN ('sync', 'renamed') AND NOT EXISTS (SELECT 1 FROM landlord_units l WHERE l.property = tenants.property AND l.unit = tenants.unit)`)];
  for (const r of rows) {
    const { property, unit } = syncUnit(r.property, r.unit), tenant = String(r.tenant || "").trim().slice(0, 120);
    if (mine.has(`${property}\u0000${unit}`)) continue;
    const cents = Math.round(Number(String(r.rent ?? 0).replace(/[$,]/g, "")) * 100);
    if (!property || !unit || !tenant || !Number.isFinite(cents) || cents < 0) return json({ error: `bad row: ${JSON.stringify(r).slice(0, 120)}` }, 400);
    const keep = renamed.get(`${property}\u0000${unit}`);
    stmts.push(env.DB.prepare(`INSERT OR REPLACE INTO tenants (property, unit, tenant, rent_cents, status, source) VALUES (?, ?, ?, ?, ?, ?)`)
      .bind(property, unit, keep || tenant, (keptRent.get(`${property}\u0000${unit}`)?.tenant === (keep || tenant) ? keptRent.get(`${property}\u0000${unit}`).rent_cents : cents), String(r.status || "").slice(0, 40), keep ? "renamed" : "sync"));
  }
  await env.DB.batch(stmts);
  return json({ tenants: rows.length });
}

async function pendingPayments(env) {
  const { results } = await env.DB.prepare(
    `SELECT id, property, unit, tenant, amount_cents, method, reference, received_on
       FROM payments WHERE ext_ref IS NULL AND amount_cents > 0
        AND NOT EXISTS (SELECT 1 FROM payments r WHERE r.reverses = payments.id GROUP BY r.reverses HAVING -SUM(r.amount_cents) >= payments.amount_cents)
      ORDER BY created_at LIMIT 50`
  ).all();
  return json({ rows: results.map((p) => ({ ...p, amount: (p.amount_cents / 100).toFixed(2),
    ext_type: SYNC_TYPE[p.method] || "Other",
    memo: `Rent · ${p.method}${p.reference ? " " + p.reference : ""} · collected in Keeps House (${p.id})` })) });
}

async function markPaymentPosted(request, env, id) {
  let body;
  try { body = await request.json(); } catch { return json({ error: "bad JSON" }, 400); }
  const ref = String(body.ext_ref || "").trim().slice(0, 40);
  if (!ref) return json({ error: "ext_ref required" }, 400);
  const r = await env.DB.prepare(`UPDATE payments SET ext_ref = ? WHERE id = ? AND ext_ref IS NULL`).bind(ref, id).run();
  return r.meta.changes ? json({ id, ext_ref: ref }) : json({ error: "not found or already posted" }, 409);
}

// ---------- Ticket actions from the Tickets screen ----------
// Each change is applied in Keeps House right away and queued for the morning sync.
const newUpdateId = () => `U-${easternDate().slice(2).replace(/-/g, "")}-${crypto.randomUUID().slice(0, 4).toUpperCase()}`;

async function ticketAction(request, env, user, url, id, action) {
  const [body, bad] = await readPost(request, url, MAX_BODY_BYTES);
  if (bad) return bad;
  const t = await env.DB.prepare(`SELECT id, is_open, priority, ext_ref FROM work_orders WHERE id = ? AND is_sample = 0`).bind(id).first();
  if (!t) return json({ error: "Ticket not found." }, 404);
  const now = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");

  if (action === "done") {
    if (!t.is_open) return json({ id, done: true });
    const uid = newUpdateId();
    await env.DB.batch([
      env.DB.prepare(`UPDATE work_orders SET is_open = 0, status = 'Completed', closed_at = ? WHERE id = ?`).bind(now, id),
      env.DB.prepare(`INSERT INTO ticket_updates (id, work_order_id, kind, created_by) VALUES (?, ?, 'done', ?)`).bind(uid, id, user.email)
    ]);
    return json({ id, done: true, update: uid });
  }

  if (action === "reopen") {
    // Undo a Mark done, as long as the sync hasn't completed it yet.
    const u = await env.DB.prepare(`SELECT id FROM ticket_updates WHERE work_order_id = ? AND kind = 'done' AND posted_at IS NULL ORDER BY created_at DESC LIMIT 1`).bind(id).first();
    if (!u) return json({ error: "Already completed by the sync. Reopen it in the books." }, 409);
    await env.DB.batch([
      env.DB.prepare(`DELETE FROM ticket_updates WHERE id = ?`).bind(u.id),
      env.DB.prepare(`UPDATE work_orders SET is_open = 1, status = 'Assigned', closed_at = NULL WHERE id = ?`).bind(id)
    ]);
    return json({ id, done: false });
  }

  if (action === "priority") {
    const p = PRIORITIES.has(body.priority) ? body.priority : null;
    if (!p) return json({ error: "Pick Urgent, Normal or Low." }, 400);
    if (p === t.priority) return json({ id, priority: p });
    // Only the latest unsent priority change matters.
    await env.DB.batch([
      env.DB.prepare(`DELETE FROM ticket_updates WHERE work_order_id = ? AND kind = 'priority' AND posted_at IS NULL`).bind(id),
      env.DB.prepare(`UPDATE work_orders SET priority = ? WHERE id = ?`).bind(p, id),
      env.DB.prepare(`INSERT INTO ticket_updates (id, work_order_id, kind, value, created_by) VALUES (?, ?, 'priority', ?, ?)`).bind(newUpdateId(), id, p, user.email)
    ]);
    return json({ id, priority: p });
  }

  // Type (repair or improvement), and for a common-area ticket where it is and whether tenants see it (Dec 17).
  if (action === "meta") {
    const w = await env.DB.prepare(`SELECT id, unit, area, tenant_hidden, kind FROM work_orders WHERE id = ?`).bind(id).first();
    if (!w) return json({ error: "not found" }, 404);
    const AREAS = ["", "Hallway", "Stairs", "Entry", "Laundry", "Basement", "Outside", "Roof", "Other"];
    const kind = ["repair", "improvement"].includes(body.kind) ? body.kind : w.kind;
    const area = body.area === undefined ? w.area : AREAS.includes(body.area) ? body.area : w.area;
    const hidden = body.tenant_hidden === undefined ? w.tenant_hidden : body.tenant_hidden ? 1 : 0;
    const changed = [];
    if (kind !== w.kind) changed.push(`type: ${kind === "improvement" ? "Improvement" : "Repair"}`);
    if (area !== w.area) changed.push(`area: ${area || "none"}`);
    if (hidden !== w.tenant_hidden) changed.push(hidden ? "hidden from tenants" : "shown to the building's tenants");
    if (!changed.length) return json({ id, changed });
    await env.DB.batch([env.DB.prepare(`UPDATE work_orders SET kind = ?, area = ?, tenant_hidden = ? WHERE id = ?`).bind(kind, area, hidden, id),
      env.DB.prepare(`INSERT INTO ticket_updates (id, work_order_id, kind, value, created_by) VALUES (?, ?, 'note', ?, ?)`).bind(newUpdateId(), id, `Edited: ${changed.join("; ")}`, user.email)]);
    return json({ id, changed });
  }
  if (action === "edit") {
    // Edit the work order: title, details, space, priority, status, vendor. A note records what changed (it goes to
    // the next sync, like any note).
    const w = await env.DB.prepare(`SELECT id, property, unit, summary, raw_summary, priority, status, vendor FROM work_orders WHERE id = ?`).bind(id).first();
    const s = (v, n) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n);
    const next = { summary: s(body.summary, 200) || w.summary, raw_summary: String(body.details ?? w.raw_summary ?? "").trim().slice(0, 2000),
      unit: body.unit === undefined ? w.unit : s(body.unit, 40), priority: PRIORITIES.has(body.priority) ? body.priority : w.priority,
      status: s(body.status, 60) || w.status, vendor: body.vendor === undefined ? w.vendor : s(body.vendor, 120) };
    if (next.unit && !(await env.DB.prepare(`SELECT 1 FROM units WHERE property = ? AND unit = ?`).bind(w.property, next.unit).first())) return json({ error: "Pick a space in this building, or Whole building." }, 400);
    const changed = [];
    const say = { summary: "title", raw_summary: "details", unit: "space", priority: "priority", status: "status", vendor: "vendor" };
    for (const k of Object.keys(next)) if (String(next[k] || "") !== String(w[k] || "")) changed.push(k === "raw_summary" ? "details updated" : `${say[k]}: ${next[k] || (k === "unit" ? "Whole building" : "none")}`);
    if (!changed.length) return json({ id, changed: [] });
    const stmts = [env.DB.prepare(`UPDATE work_orders SET summary = ?, raw_summary = ?, unit = ?, priority = ?, status = ?, vendor = ? WHERE id = ?`)
      .bind(next.summary, next.raw_summary, next.unit, next.priority, next.status, next.vendor, id),
      env.DB.prepare(`INSERT INTO ticket_updates (id, work_order_id, kind, value, created_by) VALUES (?, ?, 'note', ?, ?)`).bind(newUpdateId(), id, `Edited: ${changed.join("; ")}`.slice(0, 1000), user.email)];
    if (next.priority !== w.priority) stmts.push(env.DB.prepare(`DELETE FROM ticket_updates WHERE work_order_id = ? AND kind = 'priority' AND posted_at IS NULL`).bind(id),
      env.DB.prepare(`INSERT INTO ticket_updates (id, work_order_id, kind, value, created_by) VALUES (?, ?, 'priority', ?, ?)`).bind(newUpdateId(), id, next.priority, user.email));
    await env.DB.batch(stmts);
    return json({ id, changed });
  }

  // notes: text and/or photos
  const text = String(body.text || "").trim().replace(/\s+/g, " ").slice(0, 1000);
  const photos = Array.isArray(body.photos) ? body.photos.slice(0, MAX_PHOTOS) : [];
  if (!text && !photos.length) return json({ error: "Write a note or add a photo." }, 400);
  const uid = newUpdateId();
  const stmts = [env.DB.prepare(`INSERT INTO ticket_updates (id, work_order_id, kind, value, created_by) VALUES (?, ?, 'note', ?, ?)`).bind(uid, id, text, user.email)];
  for (const p of photos) {
    const m = String(p).match(/^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/);
    if (!m) return json({ error: "Photos must be JPEG, PNG or WebP." }, 400);
    const bytes = Uint8Array.from(atob(m[2]), (c) => c.charCodeAt(0));
    if (bytes.length > MAX_PHOTO_BYTES) return json({ error: "A photo is too large." }, 413);
    stmts.push(env.DB.prepare(`INSERT INTO photos (id, work_order_id, mime, data, update_id) VALUES (?, ?, ?, ?, ?)`).bind(crypto.randomUUID(), id, m[1], bytes, uid));
  }
  await env.DB.batch(stmts);
  return json({ id, note: uid, photos: photos.length }, 201);
}

// Changes waiting to sync, oldest first, only for tickets that already have an outside work order.
async function pendingUpdates(env, origin) {
  const { results } = await env.DB.prepare(
    `SELECT u.id, u.kind, u.value, u.created_at, w.id AS ticket_id, w.ext_ref, w.property, w.unit, w.summary
       FROM ticket_updates u JOIN work_orders w ON w.id = u.work_order_id
      WHERE u.posted_at IS NULL AND w.ext_ref IS NOT NULL
      ORDER BY u.created_at LIMIT 50`
  ).all();
  for (const u of results) {
    u.photos = [];
    if (u.kind !== "note") continue;
    const { results: ph } = await env.DB.prepare(`SELECT id, mime FROM photos WHERE update_id = ? ORDER BY created_at`).bind(u.id).all();
    for (const [i, p] of ph.entries()) {
      u.photos.push({ name: `${u.id}-${i + 1}.${p.mime.split("/")[1].replace("jpeg", "jpg")}`, mime: p.mime,
                      url: env.PHOTO_LINK_SECRET ? await photoLink(env, origin, p.id) : null });
    }
  }
  return json({ rows: results });
}

async function markUpdatePosted(env, id) {
  const r = await env.DB.prepare(`UPDATE ticket_updates SET posted_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ? AND posted_at IS NULL`).bind(id).run();
  return r.meta.changes ? json({ id, posted: true }) : json({ error: "not found or already posted" }, 409);
}

// ---------- Who owes rent ----------
// Balance = starting balance + rent for every 1st of the month after the start date - rent collected since.
async function listBalances(env) {
  return json(await balanceRows(env));
}

async function setBalance(request, env, user, url) {
  const [body, bad] = await readPost(request, url, 4000);
  if (bad) return bad;
  const property = String(body.property || "").trim(), unit = String(body.unit || "").trim();
  const cents = Math.round(Number(String(body.amount ?? "").replace(/[$,\s]/g, "")) * 100);
  const today = easternDate();
  const asOf = /^\d{4}-\d{2}-\d{2}$/.test(body.asOf || "") ? body.asOf : today;
  if (!Number.isFinite(cents) || Math.abs(cents) > 10_000_000) return json({ error: "Enter what they owe today (use a minus sign for a credit)." }, 400);
  if (asOf > today) return json({ error: "The date can't be in the future." }, 400);
  const t = await env.DB.prepare(`SELECT tenant FROM tenants WHERE property = ? AND unit = ?`).bind(property, unit).first();
  if (!t) return json({ error: "No tenant on file for that unit." }, 400);
  await env.DB.prepare(
    `INSERT INTO balances (property, unit, tenant, opening_cents, as_of, note, set_by) VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (property, unit) DO UPDATE SET tenant = excluded.tenant, opening_cents = excluded.opening_cents, as_of = excluded.as_of,
       note = excluded.note, set_by = excluded.set_by, set_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')`
  ).bind(property, unit, t.tenant, cents, asOf, String(body.note || "").slice(0, 200), user.email).run();
  return json({ ok: true });
}
