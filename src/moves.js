// Keeps House: move tenants in and out, and email them from saved templates (welcome, lease renewal, move-out, ...).
// Letters go out only when someone presses Send; nothing here runs on a schedule.
import { easternDate, balanceRows } from "./rent.js";
import { addPortalTenant, sendEmail, formerPaymentAlert, validDob } from "./portal.js";
import { onboardingList, finishOnboarding } from "./onboarding.js";
import { BRAND, foot } from "./brand.js";

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const fail = (msg, status = 400) => Object.assign(new Error(msg), { public: msg, status });
const rid = (n = 4) => [...crypto.getRandomValues(new Uint8Array(n))].map((b) => b.toString(16).padStart(2, "0")).join("").toUpperCase();
const money = (c) => "$" + (c / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const longDate = (d) => (d ? new Date(d + "T12:00:00Z").toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" }) : "");
const street = (p) => p.replace(/\s+-\s+COM$/i, "");
const addDays = (ymd, n) => new Date(Date.parse(ymd + "T12:00:00Z") + n * 864e5).toISOString().slice(0, 10);
const daysIn = (ymd) => new Date(Date.UTC(+ymd.slice(0, 4), +ymd.slice(5, 7), 0)).getUTCDate();
const dollars = (v, label, { required = false } = {}) => {
  if (v === "" || v == null) { if (required) throw fail(`Enter the ${label}.`); return null; }
  const c = Math.round(Number(String(v).replace(/[$,\s]/g, "")) * 100);
  if (!Number.isFinite(c) || c < 0 || c > 10_000_000) throw fail(`Check the ${label}.`);
  return c;
};
const str = (v, n = 120) => String(v ?? "").trim().slice(0, n);

// ---------- The Tenants page ----------
export async function roster(env) {
  const [{ results: units }, { results: leases }, { results: accts }, { results: past }, { results: templates }, { results: sent }, { results: facts }] = await env.DB.batch([
    env.DB.prepare(`SELECT property, unit, sort FROM units`),
    env.DB.prepare(`SELECT * FROM leases`),
    env.DB.prepare(`SELECT id, property, unit, email, active, invited_at, last_login_at FROM portal_tenants`),
    env.DB.prepare(`SELECT id, property, unit, tenant, move_in, move_out, final_balance_cents FROM tenancies WHERE status = 'past' ORDER BY move_out DESC LIMIT 40`),
    env.DB.prepare(`SELECT key, name, subject, body, sort FROM email_templates WHERE archived = 0 ORDER BY sort, name`),
    env.DB.prepare(`SELECT id, property, unit, tenant, to_email, template_key, subject, sent_by, sent_at FROM tenant_emails ORDER BY sent_at DESC LIMIT 40`),
    env.DB.prepare(`SELECT property, unit, kind, beds, baths, sqft, market_rent_cents, vacant_since, status, company, asking_rent_cents, notes FROM unit_facts`)
  ]);
  const { rows } = await balanceRows(env);
  const k = (x) => `${x.property}\u0000${x.unit}`;
  const tmap = new Map(rows.map((r) => [k(r), r])), lmap = new Map(leases.map((l) => [k(l), l])), amap = new Map(accts.map((a) => [k(a), a]));
  // Every unit in the directory, plus any on the rent roll that the directory doesn't list.
  const all = new Map(units.map((u) => [k(u), { property: u.property, unit: u.unit, sort: u.sort }]));
  for (const r of rows) if (!all.has(k(r))) all.set(k(r), { property: r.property, unit: r.unit, sort: 999 });
  const fmap = new Map(facts.map((f) => [k(f), f]));
  const list = [...all.values()].map((x) => {
    const f = fmap.get(k(x));
    // What the space is (the space directory): suite or unit, layout, asking rent, empty since, notes.
    const u = { ...x, kind: f?.kind || (/^Suite\s/i.test(x.unit) ? "commercial" : "residential"), beds: f?.beds ?? null, baths: f?.baths ?? null,
      market_rent_cents: f?.market_rent_cents ?? null, vacant_since: f?.vacant_since || null, unit_notes: f?.notes || "",
      space_status: f?.status || null, company: f?.company || null, asking_rent_cents: f?.asking_rent_cents ?? null };
    const r = tmap.get(k(u)), L = lmap.get(k(u)), a = amap.get(k(u));
    if (!r) return { ...u, vacant: true };
    let household = []; try { household = JSON.parse(L?.household || "[]"); } catch {}
    return { ...u, vacant: false, tenant: r.tenant, rent_cents: r.rent_cents, next_rent: r.next_rent || null, owed_cents: r.set ? r.owed_cents : null,
      email: L?.email || a?.email || null, phone: L?.phone || null, dob: L?.dob || null, household,
      move_in: L?.lease_start || null, lease_end: L?.lease_end || null, move_out: L?.move_out || null, lease_type: L?.lease_type || "",
      deposit_cents: L?.deposit_cents ?? null, last_month_cents: L?.last_month_cents ?? null, lang: L?.lang || "en",
      portal: a ? (a.active ? (a.last_login_at ? "in" : "invited") : "off") : null,
      portal_id: a?.id || null, portal_email: a?.email || null, portal_invited_at: a?.invited_at || null, portal_last_in: a?.last_login_at || null };
  });
  return { today: easternDate(), units: list, past, former: await formerBalances(env, false), templates, sent, onboarding: await onboardingList(env) };
}

// ---------- Move in ----------
export async function moveIn(env, b, by) {
  const property = str(b.property), unit = str(b.unit), tenant = str(b.tenant);
  if (!tenant) throw fail("Enter the tenant's full name.");
  const known = await env.DB.prepare(`SELECT 1 FROM units WHERE property = ? AND unit = ?`).bind(property, unit).first();
  if (!known) throw fail("Pick a unit or suite.");
  const cur = await env.DB.prepare(`SELECT tenant FROM tenants WHERE property = ? AND unit = ?`).bind(property, unit).first();
  if (cur) throw fail(`${cur.tenant} still lives there. Move them out first.`);
  const moveIn = str(b.move_in, 10);
  if (!DATE.test(moveIn)) throw fail("Enter the move-in date.");
  const rent = dollars(b.rent, "monthly rent", { required: true });   // $0 is allowed: a no-charge unit
  const email = str(b.email, 200).toLowerCase();
  if (email && !EMAIL.test(email)) throw fail("Check the email address.");
  const phone = str(b.phone, 40);
  const dob = str(b.dob, 10);
  if (dob && !validDob(dob)) throw fail("Check the date of birth.");
  const type = ["fixed", "month-to-month"].includes(b.lease_type) ? b.lease_type : "month-to-month";
  const leaseEnd = type === "fixed" ? str(b.lease_end, 10) : "";
  if (type === "fixed" && (!DATE.test(leaseEnd) || leaseEnd <= moveIn)) throw fail("Enter a lease end date after the move-in date.");
  const deposit = dollars(b.deposit, "deposit"), lastMonth = dollars(b.last_month, "prepaid last month");
  const household = (Array.isArray(b.household) ? b.household : String(b.household || "").split(/[,\n]/)).map((x) => str(x)).filter(Boolean).slice(0, 12);

  // The balance starts at $0 the day before move-in; rent is added on each 1st after that. A move-in after the 1st
  // gets that month's rent prorated by day as a charge on the move-in date.
  const asOf = addDays(moveIn, -1);
  const day = +moveIn.slice(8, 10), dim = daysIn(moveIn);
  // Proration counts the move-in day as a paid day: rent × days from move-in to month-end (inclusive) ÷ days in month.
  const days = dim - day + 1;
  const prorate = day > 1 && b.prorate !== false ? Math.round(rent * days / dim) : 0;
  // Not prorating gives those days free it needs a reason, and the owner's OK when it waives over $100.
  let skipNote = "";
  if (day > 1 && b.prorate === false) {
    const why = str(b.no_prorate_reason, 200);
    if (!why) throw fail("Say why the first month isn't prorated.");
    const waived = Math.round(rent * days / dim);
    let ok = "";
    if (waived > 10000) {
      const d = str(b.owner_ok_on, 10);
      if (!DATE.test(d) || d > easternDate()) throw fail("Not prorating waives more than $100 of rent, so the owner needs to OK it. Enter the date they OK'd it.");
      ok = ` Owner OK'd ${d}.`;
    }
    skipNote = `First month not prorated (${money(waived)} of rent not charged): ${why}.${ok}`;
  }
  const mon = new Date(moveIn + "T12:00:00Z").toLocaleDateString("en-US", { month: "long", timeZone: "UTC" });
  const tn = `TN-${rid()}`;
  const stmts = [
    env.DB.prepare(`INSERT INTO tenants (property, unit, tenant, rent_cents, status, source) VALUES (?, ?, ?, ?, 'Current', 'landlord')`).bind(property, unit, tenant, rent),
    env.DB.prepare(`INSERT OR IGNORE INTO landlord_units (property, unit) VALUES (?, ?)`).bind(property, unit),
    env.DB.prepare(`INSERT INTO leases (property, unit, tenant, household, lease_start, lease_end, move_out, lease_type, deposit_cents, last_month_cents, email, phone, dob, source, updated_by)
                    VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, ?, 'manual', ?)
                    ON CONFLICT (property, unit) DO UPDATE SET tenant = excluded.tenant, household = excluded.household, lease_start = excluded.lease_start,
                      lease_end = excluded.lease_end, move_out = NULL, lease_type = excluded.lease_type, deposit_cents = excluded.deposit_cents,
                      last_month_cents = excluded.last_month_cents, email = excluded.email, phone = excluded.phone, dob = excluded.dob, source = 'manual',
                      updated_by = excluded.updated_by, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')`)
      .bind(property, unit, tenant, JSON.stringify(household), moveIn, leaseEnd || null, type, deposit, lastMonth, email || null, phone || null, dob || null, by),
    env.DB.prepare(`INSERT INTO balances (property, unit, tenant, opening_cents, as_of, note, set_by) VALUES (?, ?, ?, 0, ?, 'Moved in', ?)
                    ON CONFLICT (property, unit) DO UPDATE SET tenant = excluded.tenant, opening_cents = 0, as_of = excluded.as_of, note = 'Moved in',
                      set_by = excluded.set_by, set_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')`).bind(property, unit, tenant, asOf, by),
    env.DB.prepare(`INSERT INTO tenancies (id, property, unit, tenant, email, phone, household, move_in, rent_cents, lease_type, lease_end, deposit_cents, last_month_cents, moved_in_by, note)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(tn, property, unit, tenant, email || null, phone || null, JSON.stringify(household), moveIn, rent, type, leaseEnd || null, deposit, lastMonth, by, skipNote)
  ];
  if (prorate) stmts.push(env.DB.prepare(`INSERT INTO charges (id, property, unit, tenant, kind, amount_cents, on_date, note, created_by) VALUES (?, ?, ?, ?, 'charge', ?, ?, ?, ?)`)
    .bind(`C-${moveIn.slice(2).replace(/-/g, "")}-${rid(2)}`, property, unit, tenant, prorate, moveIn, `Rent for ${mon} ${day}–${dim}, prorated: ${money(rent)} × ${days} ÷ ${dim} days`, by));
  await env.DB.batch(stmts);
  if (b.onboarding) await finishOnboarding(env, str(b.onboarding, 20), property, unit, by);
  let portal = null;
  if (b.invite && email) {
    const acct = await env.DB.prepare(`SELECT id FROM portal_tenants WHERE email = ?`).bind(email).first();
    if (acct) await env.DB.prepare(`UPDATE portal_tenants SET property = ?, unit = ?, name = ?, active = 1 WHERE id = ?`).bind(property, unit, tenant, acct.id).run();
    portal = acct ? { id: acct.id, moved: true } : await addPortalTenant(env, { email, name: tenant, property, unit }, by, true).catch((e) => ({ error: e.public || e.message }));
  }
  return { id: tn, prorated_cents: prorate, portal };
}

// ---------- Notice: the move-out date is set, they still live there ----------
export async function setMoveOut(env, b, by) {
  const property = str(b.property), unit = str(b.unit);
  const t = await env.DB.prepare(`SELECT tenant FROM tenants WHERE property = ? AND unit = ?`).bind(property, unit).first();
  if (!t) throw fail("No one lives there.");
  const d = str(b.move_out, 10);
  if (d && !DATE.test(d)) throw fail("Check the move-out date.");
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO leases (property, unit, tenant, move_out, updated_by) VALUES (?, ?, ?, ?, ?)
                    ON CONFLICT (property, unit) DO UPDATE SET move_out = excluded.move_out, updated_by = excluded.updated_by, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')`)
      .bind(property, unit, t.tenant, d || null, by),
    env.DB.prepare(`UPDATE tenancies SET move_out = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE property = ? AND unit = ? AND tenant = ? AND status = 'current'`)
      .bind(d || null, property, unit, t.tenant),
    env.DB.prepare(`INSERT OR IGNORE INTO landlord_units (property, unit) VALUES (?, ?)`).bind(property, unit)
  ]);
  return { ok: true };
}

// ---------- Move out: the apartment is empty. Keeps the tenancy, final balance and ledger history. ----------
export async function moveOut(env, b, by) {
  const property = str(b.property), unit = str(b.unit);
  const d = str(b.move_out, 10);
  if (!DATE.test(d)) throw fail("Enter the move-out date.");
  if (d > easternDate()) throw fail("That date hasn't come yet. Set it as the move-out date now, and finish the move-out on the day.");
  const t = await env.DB.prepare(`SELECT * FROM tenants WHERE property = ? AND unit = ?`).bind(property, unit).first();
  if (!t) throw fail("No one lives there.");
  const L = (await env.DB.prepare(`SELECT * FROM leases WHERE property = ? AND unit = ?`).bind(property, unit).first()) || {};
  const { rows } = await balanceRows(env, property, unit);
  const r = rows[0];
  const final = r?.set ? r.owed_cents : null;
  const note = str(b.note, 300);
  const tn = await env.DB.prepare(`SELECT id FROM tenancies WHERE property = ? AND unit = ? AND tenant = ? AND status = 'current'`).bind(property, unit, t.tenant).first();
  const stmts = [];
  if (tn) stmts.push(env.DB.prepare(`UPDATE tenancies SET opening_cents = ?, as_of = ? WHERE id = ?`).bind(r?.set ? r.opening_cents : null, r?.set ? r.as_of : null, tn.id));
  if (tn) stmts.push(env.DB.prepare(`UPDATE tenancies SET status = 'past', move_out = ?, final_balance_cents = ?, note = trim(note || ' ' || ?), moved_out_by = ?,
      email = COALESCE(email, ?), phone = COALESCE(phone, ?), lease_end = COALESCE(lease_end, ?), deposit_cents = COALESCE(deposit_cents, ?),
      last_month_cents = COALESCE(last_month_cents, ?), updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ?`)
    .bind(d, final, note, by, L.email || null, L.phone || null, L.lease_end || null, L.deposit_cents ?? null, L.last_month_cents ?? null, tn.id));
  else stmts.push(env.DB.prepare(`INSERT INTO tenancies (id, property, unit, tenant, email, phone, household, move_in, move_out, rent_cents, lease_type, lease_end,
      deposit_cents, last_month_cents, final_balance_cents, status, note, moved_out_by, opening_cents, as_of) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'past', ?, ?, ?, ?)`)
    .bind(`TN-${rid()}`, property, unit, t.tenant, L.email || null, L.phone || null, L.household || "[]", L.lease_start || null, d, t.rent_cents,
          L.lease_type || "", L.lease_end || null, L.deposit_cents ?? null, L.last_month_cents ?? null, final, note, by,
          r?.set ? r.opening_cents : null, r?.set ? r.as_of : null));
  stmts.push(
    env.DB.prepare(`INSERT OR IGNORE INTO landlord_units (property, unit) VALUES (?, ?)`).bind(property, unit),
    env.DB.prepare(`DELETE FROM tenants WHERE property = ? AND unit = ?`).bind(property, unit),
    env.DB.prepare(`DELETE FROM leases WHERE property = ? AND unit = ?`).bind(property, unit),
    env.DB.prepare(`DELETE FROM balances WHERE property = ? AND unit = ?`).bind(property, unit),
    // Their portal login and autopay stop; payment history stays.
    env.DB.prepare(`DELETE FROM portal_tokens WHERE tenant_id IN (SELECT id FROM portal_tenants WHERE property = ? AND unit = ?)`).bind(property, unit),
    env.DB.prepare(`UPDATE portal_tenants SET active = 0, autopay_pm = NULL WHERE property = ? AND unit = ?`).bind(property, unit)
  );
  await env.DB.batch(stmts);
  return { ok: true, final_balance_cents: final };
}

// ---------- Former tenants with a balance : owed to the manager, or a credit owed back that must be settled
// with the deposit accounting. CSV for the bookkeeper. ----------
export async function formerBalances(env, csv) {
  const { results } = await env.DB.prepare(`SELECT id, property, unit, tenant, email, move_in, move_out, final_balance_cents, deposit_cents, last_month_cents, note
      FROM tenancies WHERE status = 'past' AND final_balance_cents IS NOT NULL AND final_balance_cents != 0 ORDER BY move_out DESC`).all();
  if (!csv) return results;
  const q = (v) => (v == null ? "" : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
  const d = (c) => (c == null ? "" : (c / 100).toFixed(2));
  const lines = [["Building", "Unit", "Tenant", "Email", "Moved in", "Moved out", `Owes ${BRAND.name}`, "Credit owed to tenant", "Deposit on lease", "Prepaid last month on lease", "Note"].join(",")];
  for (const r of results) lines.push([street(r.property), r.unit, r.tenant, r.email, r.move_in, r.move_out,
    r.final_balance_cents > 0 ? d(r.final_balance_cents) : "", r.final_balance_cents < 0 ? d(-r.final_balance_cents) : "",
    d(r.deposit_cents), d(r.last_month_cents), r.note].map(q).join(","));
  return new Response(lines.join("\r\n") + "\r\n", { headers: { "content-type": "text/csv; charset=utf-8",
    "content-disposition": `attachment; filename="keepshouse-former-tenant-balances-${easternDate()}.csv"`, "cache-control": "no-store" } });
}

// Staff record a payment from a former tenant (cash, check, Zelle). It goes in the ledger under their name, comes off
// their final balance, and is emailed to the alert list for the bookkeeper.
export async function formerPayment(env, b, by) {
  const id = str(b.tenancy, 20);
  const tn = await env.DB.prepare(`SELECT * FROM tenancies WHERE id = ? AND status = 'past'`).bind(id).first();
  if (!tn) throw fail("Pick a former tenant.");
  const cents = dollars(b.amount, "amount", { required: true });
  if (!cents) throw fail("Enter the amount.");
  const on = str(b.received_on, 10);
  if (!DATE.test(on) || on > easternDate()) throw fail("Enter the date it was received.");
  const method = ["Cash", "Check", "Money Order", "Zelle", "ACH", "Other"].includes(b.method) ? b.method : "Other";
  const pid = `R-${on.slice(2).replace(/-/g, "")}-${rid(2)}`;
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO payments (id, property, unit, tenant, amount_cents, method, reference, received_on, collected_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .bind(pid, tn.property, tn.unit, tn.tenant, cents, method, str(b.reference, 40), on, by),
    env.DB.prepare(`UPDATE tenancies SET final_balance_cents = COALESCE(final_balance_cents, 0) - ?, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ?`).bind(cents, id)
  ]);
  await formerPaymentAlert(env, { tenant: tn.tenant, property: tn.property, unit: tn.unit, amount_cents: cents, on, method });
  return { id: pid };
}

// ---------- Letters ----------
export const AUTO_FIELDS = ["first_name", "name", "address", "unit", "rent", "move_in", "lease_end", "move_out", "portal_link", "today"];
const fieldsIn = (s) => [...new Set([...String(s).matchAll(/\{([a-z_]{2,30})\}/g)].map((m) => m[1]))];

async function letterFor(env, b) {
  const property = str(b.property), unit = str(b.unit);
  const t = await env.DB.prepare(`SELECT tenant, rent_cents FROM tenants WHERE property = ? AND unit = ?`).bind(property, unit).first();
  if (!t) throw fail("No one lives there.");
  const L = (await env.DB.prepare(`SELECT * FROM leases WHERE property = ? AND unit = ?`).bind(property, unit).first()) || {};
  const acct = await env.DB.prepare(`SELECT email FROM portal_tenants WHERE property = ? AND unit = ? AND active = 1 LIMIT 1`).bind(property, unit).first();
  const auto = { first_name: t.tenant.split(/\s+/)[0], name: t.tenant, address: street(property), unit, rent: t.rent_cents ? money(t.rent_cents) : "",
    move_in: longDate(L.lease_start), lease_end: longDate(L.lease_end), move_out: longDate(L.move_out),
    portal_link: `https://${(env.PORTAL_HOSTS || "pay.example.com").split(",")[0].trim()}`, today: longDate(easternDate()) };
  return { property, unit, tenant: t.tenant, to: L.email || acct?.email || null, auto };
}

function fill(text, vals) { return String(text).replace(/\{([a-z_]{2,30})\}/g, (m, k) => (vals[k] ? vals[k] : m)); }

export async function previewLetter(env, b) {
  const x = await letterFor(env, b);
  const tpl = b.template ? await env.DB.prepare(`SELECT * FROM email_templates WHERE key = ?`).bind(str(b.template, 40)).first() : null;
  const subject = b.subject != null ? String(b.subject) : tpl?.subject || "";
  const bodyText = b.body != null ? String(b.body) : tpl?.body || "";
  const extra = {}; for (const [k, v] of Object.entries(b.fields || {})) if (/^[a-z_]{2,30}$/.test(k)) extra[k] = str(v, 200);
  const vals = { ...x.auto, ...extra };
  const all = fieldsIn(subject + "\n" + bodyText);
  return { to: x.to, tenant: x.tenant, subject: fill(subject, vals), body: fill(bodyText, vals),
    fields: all.filter((k) => !x.auto[k] || k in extra).map((k) => ({ key: k, value: vals[k] || "" })),
    missing: all.filter((k) => !vals[k]) };
}

function letterHtml(body) {
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const paras = String(body).trim().split(/\n{2,}/).map((p) => {
    const lines = p.split("\n");
    if (lines.every((l) => /^\s*-\s+/.test(l))) return `<ul style="margin:0 0 14px;padding-left:20px;font-size:16px;line-height:1.5">${lines.map((l) => `<li>${esc(l.replace(/^\s*-\s+/, ""))}</li>`).join("")}</ul>`;
    return `<p style="margin:0 0 14px;font-size:16px;line-height:1.5">${lines.map(esc).join("<br>")}</p>`;
  }).join("");
  return `<!doctype html><html><body style="margin:0;background:#ECEAE4;font-family:-apple-system,Segoe UI,Helvetica,Arial,sans-serif;color:#12201A">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 16px">
<table role="presentation" width="100%" style="max-width:520px;background:#FBFAF7;border-radius:22px;padding:32px" cellpadding="0" cellspacing="0"><tr><td>
<p style="margin:0 0 20px;font-size:13px;letter-spacing:.08em;text-transform:uppercase;color:#7F8780">${esc(BRAND.name)}</p>
${paras}
<p style="margin:20px 0 0;font-size:12px;line-height:1.5;color:#9AA19B">${esc(foot())}</p>
</td></tr></table></td></tr></table></body></html>`;
}

export async function sendLetter(env, b, by) {
  const p = await previewLetter(env, b);
  if (!p.to) throw fail("There's no email on file for this tenant. Add it on their lease first.");
  if (p.missing.length) throw fail(`Fill in: ${p.missing.map((k) => k.replace(/_/g, " ")).join(", ")}.`);
  if (!p.subject.trim() || !p.body.trim()) throw fail("Add a subject and a message.");
  const text = `${p.body.trim()}\n\n${foot()}`;
  await sendEmail(env, { to: p.to, subject: p.subject.slice(0, 200), text, html: letterHtml(p.body) });
  const id = `E-${easternDate().slice(2).replace(/-/g, "")}-${rid(2)}`;
  await env.DB.prepare(`INSERT INTO tenant_emails (id, property, unit, tenant, to_email, template_key, subject, body, sent_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(id, str(b.property), str(b.unit), p.tenant, p.to, b.template ? str(b.template, 40) : null, p.subject.slice(0, 200), p.body, by).run();
  return { id, to: p.to };
}

export async function saveTemplate(env, b, by) {
  const name = str(b.name, 60), subject = str(b.subject, 200), body = String(b.body || "").trim().slice(0, 8000);
  if (!name) throw fail("Name the email.");
  if (!subject || !body) throw fail("Add a subject and a message.");
  let key = str(b.key, 40);
  if (!key) {
    key = name.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 32) || "letter";
    if (await env.DB.prepare(`SELECT 1 FROM email_templates WHERE key = ?`).bind(key).first()) key = `${key}_${rid(2).toLowerCase()}`;
  }
  await env.DB.prepare(`INSERT INTO email_templates (key, name, subject, body, updated_by) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT (key) DO UPDATE SET name = excluded.name, subject = excluded.subject, body = excluded.body, archived = 0,
        updated_by = excluded.updated_by, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')`).bind(key, name, subject, body, by).run();
  return { key };
}

export async function archiveTemplate(env, key, by) {
  await env.DB.prepare(`UPDATE email_templates SET archived = 1, updated_by = ? WHERE key = ?`).bind(by, key).run();
  return { ok: true };
}

// ---------- Rent change: a new monthly rent from a month on ----------
// Months before `effective` keep the rent they had; the sync no longer changes this tenancy's rent.
export async function changeRent(env, b, by) {
  const property = str(b.property), unit = str(b.unit), effective = str(b.effective, 7);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(effective)) throw fail("Pick the month the new rent starts.");
  const rent = dollars(b.rent, "monthly rent", { required: true });   // $0 is allowed: a no-charge unit
  const t = await env.DB.prepare(`SELECT tenant, rent_cents FROM tenants WHERE property = ? AND unit = ?`).bind(property, unit).first();
  if (!t) throw fail("No one lives there.", 404);
  const { results: ch } = await env.DB.prepare(`SELECT effective, old_cents, new_cents FROM rent_changes WHERE property = ? AND unit = ? AND tenant = ? ORDER BY effective`)
    .bind(property, unit, t.tenant).all();
  const base = ch.length ? ch[0].old_cents : t.rent_cents;
  let before = base; for (const c of ch) if (c.effective < effective) before = c.new_cents;
  const id = `RC-${rid()}`;
  await env.DB.prepare(`INSERT INTO rent_changes (id, property, unit, tenant, effective, old_cents, new_cents, changed_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT (property, unit, tenant, effective) DO UPDATE SET new_cents = excluded.new_cents, changed_by = excluded.changed_by, changed_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')`)
    .bind(id, property, unit, t.tenant, effective, before, rent, by).run();
  // The roster keeps the latest rent; rent.js works out each month's rent from the changes.
  const last = await env.DB.prepare(`SELECT new_cents FROM rent_changes WHERE property = ? AND unit = ? AND tenant = ? ORDER BY effective DESC LIMIT 1`).bind(property, unit, t.tenant).first();
  await env.DB.prepare(`UPDATE tenants SET rent_cents = ? WHERE property = ? AND unit = ?`).bind(last.new_cents, property, unit).run();
  return { ok: true };
}
