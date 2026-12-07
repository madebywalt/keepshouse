// Owner login: a read-only view of the buildings an owner owns, on the rent portal address at /owner.
// An owner is a contact (kind "owner", with an email) set as a building's owner. They sign in with an emailed link
// (single use, 20 minutes, only its sha256 kept) and see, for their buildings only: units and who rents them, what's
// owed now, open repairs, rent received by month for every unit, and a monthly rent file. No tenant emails or phones.
import { sha256, randomToken, sendEmail, emailHtml, portalOrigin } from "./portal.js";
import { BRAND, foot } from "./brand.js";
import { balanceRows, easternDate } from "./rent.js";

const LINK_MIN = 20, SESSION_DAYS = 30, LINKS_PER_HOUR = 5, COOKIE = "kh_owner";
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const iso = (ms = Date.now()) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");
const fail = (msg, status = 400) => Object.assign(new Error(msg), { public: msg, status });
const json = (body, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers } });
const cookieValue = (request) => { const m = (request.headers.get("cookie") || "").match(/(?:^|;\s*)kh_owner=([a-f0-9]{64})/); return m ? m[1] : null; };
const setCookie = (v, age) => `${COOKIE}=${v}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${age}`;
const csvCell = (v) => { const s = String(v ?? ""); return /[",\n\r]/.test(s) || /^[=+\-@]/.test(s) ? `"${s.replace(/^([=+\-@])/, "'$1").replace(/"/g, '""')}"` : s; };
const money = (c) => (c / 100).toFixed(2);

async function readBody(request, url, env, max = 1000) {
  const o = request.headers.get("origin");
  if (o !== url.origin && !(env.PORTAL_DEV === "1" && env.PORTAL_ORIGIN && o === env.PORTAL_ORIGIN)) throw fail("bad origin", 403);
  if (!(request.headers.get("content-type") || "").includes("application/json")) throw fail("send JSON", 415);
  if (Number(request.headers.get("content-length") || 0) > max) throw fail("too large", 413);
  try { return await request.json(); } catch { throw fail("bad JSON"); }
}

// Rent received by month, last 12 months, for one building: the same sources as the staff grid (rent history by the month
// it was for, plus payments recorded here by the day received), matched to this building exactly (or its " - COM" form),
// totals only.
async function ownerGrid(env, building) {
  const now = new Date(), months = [];
  for (let i = 11; i >= 0; i--) { const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1)); months.push(d.toISOString().slice(0, 7)); }
  const from = months[0], like = `${building} - %`, where = `(property = ? OR property LIKE ?)`;
  const [{ results: hist }, { results: pays }, { results: units }] = await env.DB.batch([
    env.DB.prepare(`SELECT unit, month, amount_cents FROM rent_history WHERE ${where} AND month >= ?`).bind(building, like, from),
    env.DB.prepare(`SELECT unit, substr(received_on, 1, 7) AS month, amount_cents FROM payments WHERE ${where} AND received_on >= ?`).bind(building, like, `${from}-01`),
    env.DB.prepare(`SELECT unit FROM units WHERE ${where} ORDER BY sort`).bind(building, like),
  ]);
  const blank = () => Object.fromEntries(months.map((m) => [m, null]));
  const rows = new Map(units.map((u) => [u.unit, { unit: u.unit, cells: blank() }]));
  for (const p of [...hist, ...pays]) {
    if (!months.includes(p.month)) continue;
    if (!rows.has(p.unit)) rows.set(p.unit, { unit: p.unit, cells: blank() });
    const c = rows.get(p.unit).cells; c[p.month] = (c[p.month] || 0) + p.amount_cents;
  }
  return { months, rows: [...rows.values()] };
}

// The buildings this owner contact owns.
async function ownedBy(env, contactId) {
  const { results } = await env.DB.prepare(`SELECT property, name FROM buildings WHERE owner_id = ? ORDER BY sort, property`).bind(contactId).all();
  return results;
}
async function currentOwner(request, env) {
  const v = cookieValue(request); if (!v) return null;
  return env.DB.prepare(
    `SELECT c.id, c.name, c.email FROM owner_sessions s JOIN contacts c ON c.id = s.contact_id
      WHERE s.token_hash = ? AND s.expires_at > ? AND c.kind = 'owner' AND c.archived = 0`).bind(await sha256(v), iso()).first();
}

export async function ownerApi(request, env, url) {
  const route = `${request.method} ${url.pathname}`;
  try {
    if (route === "POST /oapi/login") {
      const b = await readBody(request, url, env);
      const email = String(b.email || "").trim().toLowerCase().slice(0, 200);
      if (!EMAIL.test(email)) throw fail("Enter your email address.");
      // Checked before the lookup, so the answer never depends on whether the email is on file.
      if (!env.RESEND_API_KEY && env.PORTAL_DEV !== "1") throw fail("Email isn't set up yet.", 503);
      const c = await env.DB.prepare(`SELECT id, name, email FROM contacts WHERE kind = 'owner' AND archived = 0 AND lower(email) = ? LIMIT 1`).bind(email).first();
      if (c && (await ownedBy(env, c.id)).length) {
        const recent = await env.DB.prepare(`SELECT COUNT(*) AS n FROM owner_links WHERE contact_id = ? AND created_at > ?`).bind(c.id, iso(Date.now() - 3600e3)).first();
        if (recent.n < LINKS_PER_HOUR) {
          const t = randomToken();
          await env.DB.prepare(`INSERT INTO owner_links (token_hash, contact_id, created_at, expires_at) VALUES (?, ?, ?, ?)`)
            .bind(await sha256(t), c.id, iso(), iso(Date.now() + LINK_MIN * 60e3)).run();
          const link = `${portalOrigin(env)}/owner#t=${t}`;
          const line = `Here's your link to see your buildings with ${BRAND.name}. It works once, for ${LINK_MIN} minutes.`;
          const after = ["If you didn't ask for this, you can ignore it."];
          await sendEmail(env, { to: c.email, subject: `Your ${BRAND.name} owner sign-in link`,
            text: `${line}\n\nSign in: ${link}\n\n${after[0]}\n\n${foot()}`, html: emailHtml([line], "Sign in", link, after) }).catch((e) => console.log("owner link email", e.message));
        }
      }
      // The same answer whether or not the email is on file, so the form can't be used to find owners.
      return json({ ok: true });
    }
    if (route === "POST /oapi/auth") {
      const b = await readBody(request, url, env, 300);
      const t = String(b.token || "");
      if (!/^[a-f0-9]{64}$/.test(t)) throw fail("That link isn't valid. Ask for a new one.", 401);
      const h = await sha256(t);
      const row = await env.DB.prepare(`SELECT contact_id, expires_at, used_at FROM owner_links WHERE token_hash = ?`).bind(h).first();
      if (!row || row.used_at || row.expires_at < iso()) throw fail("That link has expired or was already used. Ask for a new one.", 401);
      const s = randomToken();
      await env.DB.batch([
        env.DB.prepare(`UPDATE owner_links SET used_at = ? WHERE token_hash = ?`).bind(iso(), h),
        env.DB.prepare(`INSERT INTO owner_sessions (token_hash, contact_id, created_at, expires_at) VALUES (?, ?, ?, ?)`).bind(await sha256(s), row.contact_id, iso(), iso(Date.now() + SESSION_DAYS * 864e5)),
      ]);
      return json({ ok: true }, 200, { "set-cookie": setCookie(s, SESSION_DAYS * 86400) });
    }
    if (route === "POST /oapi/logout") {
      const o = request.headers.get("origin");
      if (o !== url.origin && !(env.PORTAL_DEV === "1" && env.PORTAL_ORIGIN && o === env.PORTAL_ORIGIN)) throw fail("bad origin", 403);
      const v = cookieValue(request);
      if (v) await env.DB.prepare(`DELETE FROM owner_sessions WHERE token_hash = ?`).bind(await sha256(v)).run();
      return json({ ok: true }, 200, { "set-cookie": setCookie("", 0) });
    }

    const owner = await currentOwner(request, env);
    if (route === "GET /oapi/me") {
      if (!owner) return json({ owner: null, company: BRAND.name });
      const blds = await ownedBy(env, owner.id);
      const { rows } = await balanceRows(env);
      const { results: units } = await env.DB.prepare(`SELECT property, unit, sort FROM units ORDER BY sort`).all();
      const { results: open } = await env.DB.prepare(`SELECT property, COUNT(*) AS n FROM work_orders WHERE is_open = 1 AND is_sample = 0 GROUP BY property`).all();
      const buildings = [];
      for (const b of blds) {
        const mine = rows.filter((r) => r.property === b.property);
        const names = [...new Set([...units.filter((u) => u.property === b.property).map((u) => u.unit), ...mine.map((r) => r.unit)])];
        const list = names.map((unit) => {
          const r = mine.find((x) => x.unit === unit);
          return r ? { unit, tenant: r.tenant, rent_cents: r.rent_cents, owed_cents: r.set ? r.owed_cents : null } : { unit, tenant: "", rent_cents: 0, owed_cents: null };
        });
        buildings.push({ property: b.property, name: b.name || "", units: list, occupied: list.filter((u) => u.tenant).length,
          owed_cents: list.reduce((a, u) => a + Math.max(0, u.owed_cents || 0), 0), open_repairs: (open.find((o) => o.property === b.property) || {}).n || 0,
          grid: await ownerGrid(env, b.property) });
      }
      return json({ owner: { name: owner.name }, company: BRAND.name, today: easternDate(), buildings });
    }
    if (route === "GET /oapi/rent.csv") {
      if (!owner) throw fail("Sign in first.", 401);
      const b = String(url.searchParams.get("b") || ""), ym = String(url.searchParams.get("month") || "");
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(ym)) throw fail("Pick a month.");
      if (!(await ownedBy(env, owner.id)).some((x) => x.property === b)) throw fail("That isn't one of your buildings.", 403);
      const first = `${ym}-01`, last = `${ym}-31`;
      const [{ results: ten }, { results: pays }, { results: chs }] = await env.DB.batch([
        env.DB.prepare(`SELECT unit, tenant, rent_cents FROM tenants WHERE property = ? ORDER BY unit`).bind(b),
        env.DB.prepare(`SELECT unit, amount_cents FROM payments WHERE property = ? AND received_on BETWEEN ? AND ?`).bind(b, first, last),
        env.DB.prepare(`SELECT unit, kind, amount_cents FROM charges WHERE property = ? AND voided_at IS NULL AND on_date BETWEEN ? AND ?`).bind(b, first, last),
      ]);
      const lines = [["Building", "Unit", "Tenant", "Rent", "Received", "Late fees", "Other charges and credits"]];
      let tr = 0, tp = 0, tl = 0, to = 0;
      for (const t of ten) {
        const rec = pays.filter((p) => p.unit === t.unit).reduce((a, p) => a + p.amount_cents, 0);
        const late = chs.filter((c) => c.unit === t.unit && c.kind === "late_fee").reduce((a, c) => a + c.amount_cents, 0);
        const other = chs.filter((c) => c.unit === t.unit && c.kind !== "late_fee").reduce((a, c) => a + c.amount_cents, 0);
        tr += t.rent_cents; tp += rec; tl += late; to += other;
        lines.push([b, t.unit, t.tenant, money(t.rent_cents), money(rec), money(late), money(other)]);
      }
      lines.push(["Total", "", "", money(tr), money(tp), money(tl), money(to)]);
      const name = `${b.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}-rent-${ym}.csv`;
      return new Response(lines.map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n", {
        headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${name}"`, "cache-control": "no-store" } });
    }
    throw fail("Not found.", 404);
  } catch (e) {
    if (!e.public) console.log("owner error", url.pathname, e.message);
    return json({ error: e.public || "Something went wrong. Try again in a minute." }, e.status || 500);
  }
}
