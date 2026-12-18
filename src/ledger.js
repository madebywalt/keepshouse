// Keeps House ledger, Phase 1: late fees (lease Section 7), charges, credits and prepaid last month's rent.
// Rent is added on each 1st by rent.js; everything else lives in the charges table (d1/011_charges.sql).
// Late fees only ever run on units that have an opening balance set.
import { lateFeeRule } from "./vendor.js";
import { easternDate, balanceRows, rentDaysAfter, rentIn } from "./rent.js";

const KINDS = new Set(["charge", "credit", "last_month"]);
const MAX_CENTS = 5_000_000;
export const APPROVAL_OVER_CENTS = 10000;   // credits over $100, and every waived late fee, need the owner's OK
const newId = (on) => `C-${on.slice(2).replace(/-/g, "")}-${[...crypto.getRandomValues(new Uint8Array(2))].map((b) => b.toString(16).padStart(2, "0")).join("").toUpperCase()}`;
const fail = (msg, status = 400) => Object.assign(new Error(msg), { public: msg, status });
const isDate = (x) => /^\d{4}-\d{2}-\d{2}$/.test(x || "");

// Section 7: late fees are on rent only, never on fees or other charges. If a month's rent isn't fully
// paid by the end of the 5th: 10% of that month's rent on the 6th, then $10 for each later day it starts unpaid,
// all of that month's late fees together never more than 20% of the rent. Accrual stops the day the rent is paid,
// and a bank payment counts from the day the tenant started it, not the day it cleared.
export function lateFeeFor(rentCents, extraDays, rule = SECTION7) {
  if (!(rentCents > 0) || extraDays < 0) return 0;
  const first = rule.first.type === "flat" ? Math.round(rule.first.value * 100) : Math.round(rentCents * rule.first.value / 100);
  const cap = rule.cap.type === "none" ? Infinity : rule.cap.type === "flat" ? Math.round(rule.cap.value * 100) : Math.round(rentCents * rule.cap.value / 100);
  return Math.min(cap, first + (rule.daily_cents || 0) * extraDays);
}
const SECTION7 = { grace_days: 5, first: { type: "pct", value: 10 }, daily_cents: 1000, cap: { type: "pct", value: 20 } };

const DAY = 864e5;
const addDays = (ymd, n) => new Date(Date.parse(ymd + "T12:00:00Z") + n * DAY).toISOString().slice(0, 10);
const daysBetween = (a, b) => Math.round((Date.parse(b + "T12:00:00Z") - Date.parse(a + "T12:00:00Z")) / DAY);
const nextMonth = (ym) => { let [y, m] = ym.split("-").map(Number); m += 1; if (m > 12) { m = 1; y += 1; } return `${y}-${String(m).padStart(2, "0")}`; };

// Money in for one tenant since the starting balance, each on the day it counts from: payments (a portal payment
// from the day it was started), reversals (negative, the day they happened), bank payments still clearing, and
// credits. Used to apply money to the oldest unpaid rent first .
async function moneyIn(env, r) {
  const [{ results: pays }, { results: proc }, { results: creds }] = await env.DB.batch([
    env.DB.prepare(`SELECT p.amount_cents, p.received_on, pp.created_at AS started FROM payments p
                      LEFT JOIN portal_payments pp ON pp.id = p.client_key
                     WHERE p.property = ? AND p.unit = ? AND p.tenant = ?`).bind(r.property, r.unit, r.tenant),
    env.DB.prepare(`SELECT rent_cents, created_at FROM portal_payments WHERE property = ? AND unit = ? AND tenant = ? AND status = 'processing' AND ledger_id IS NULL`).bind(r.property, r.unit, r.tenant),
    env.DB.prepare(`SELECT amount_cents, on_date FROM charges WHERE property = ? AND unit = ? AND tenant = ? AND voided_at IS NULL AND amount_cents < 0`).bind(r.property, r.unit, r.tenant)
  ]);
  const ev = [];
  for (const p of pays) {
    const on = p.amount_cents > 0 && p.started ? easternDate(new Date(p.started)) : p.received_on;
    if (p.received_on > r.as_of) ev.push({ on, c: p.amount_cents });
  }
  for (const p of proc) ev.push({ on: easternDate(new Date(p.created_at)), c: p.rent_cents });
  for (const c of creds) if (c.on_date > r.as_of) ev.push({ on: c.on_date, c: -c.amount_cents });
  if (r.opening_cents < 0) ev.push({ on: r.as_of, c: -r.opening_cents });
  return ev.sort((a, b) => (a.on < b.on ? -1 : a.on > b.on ? 1 : 0));
}

// The day a month's rent was fully paid, applying money to the starting balance and then rent oldest first
// (fees and other charges come after all rent). null = still unpaid.
function rentPaidOn(ev, r, ym) {
  const firstRent = nextMonth(r.as_of.slice(0, 7));
  let rent = 0; for (let m = firstRent; m <= ym; m = nextMonth(m)) rent += r.rent_plan ? rentIn(r.rent_plan, m) : r.rent_cents;
  const target = Math.max(0, r.opening_cents) + rent;
  let got = 0;
  for (const e of ev) { got += e.c; if (got >= target) return e.on; }
  return null;
}

// The late fee one month's rent has earned as of today (0 = none).
export function lateFeeForMonth(ev, r, ym, today, rule = SECTION7) {
  const g = Math.max(0, Math.min(27, rule.grace_days ?? 5));
  const lastOk = `${ym}-${String(Math.max(1, g)).padStart(2, "0")}`, feeDay = `${ym}-${String(g + 1).padStart(2, "0")}`;
  if (today < feeDay) return 0;
  const paid = rentPaidOn(ev, r, ym);
  if (paid && paid <= (g ? lastOk : `${ym}-00`)) return 0;
  // Days after the fee day that started with the rent unpaid: up to today, or the day before it was paid.
  const last = paid && paid <= today ? addDays(paid, -1) : today;
  return lateFeeFor(r.rent_plan ? rentIn(r.rent_plan, ym) : r.rent_cents, Math.max(0, daysBetween(feeDay, last)), rule);
}

// Daily at 10am Eastern. Off until LATE_FEES = "on"
// LATE_FEES_FROM = "YYYY-MM": the first rent month that can carry a fee.
export async function runLateFees(env, today = easternDate()) {
  const rule = await lateFeeRule(env);   // Settings > Money > Late fees (or the install's config until saved)
  if (!rule.on) return { skipped: "late fees off" };
  const from = rule.from || today.slice(0, 7);
  const { rows } = await balanceRows(env);
  const { results: leases } = await env.DB.prepare(`SELECT property, unit, tenant, move_out FROM leases`).all();
  const k = (x) => `${x.property}\u0000${x.unit}`;
  const lmap = new Map(leases.map((x) => [k(x), x]));
  const done = [];
  for (const r of rows) {
    if (!r.set || !(r.rent_cents > 0)) continue;           // no opening balance yet: never charge a fee
    const L = lmap.get(k(r));
    const ev = await moneyIn(env, r);
    for (let ym = nextMonth(r.as_of.slice(0, 7)); ym <= today.slice(0, 7); ym = nextMonth(ym)) {
      if (ym < from) continue;
      if (L?.move_out && L.tenant === r.tenant && L.move_out < `${ym}-01`) continue;  // moved out before this month
      const fee = lateFeeForMonth(ev, r, ym, today, rule);
      const cur = await env.DB.prepare(`SELECT id, amount_cents, voided_at FROM charges WHERE property = ? AND unit = ? AND period = ? AND kind = 'late_fee'`).bind(r.property, r.unit, ym).first();
      if (cur?.voided_at) continue;                         // a waived fee stays waived
      if (!fee) {
        if (cur) { await env.DB.prepare(`UPDATE charges SET voided_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now'), voided_by = 'late-fee job', void_reason = 'Rent counted as paid on time' WHERE id = ?`).bind(cur.id).run(); done.push({ property: r.property, unit: r.unit, ym, fee: 0 }); }
        continue;
      }
      if (cur?.amount_cents === fee) continue;
      if (cur) await env.DB.prepare(`UPDATE charges SET amount_cents = ?, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ?`).bind(fee, cur.id).run();
      else await env.DB.prepare(`INSERT INTO charges (id, property, unit, tenant, kind, amount_cents, on_date, period, note, created_by)
                                 VALUES (?, ?, ?, ?, 'late_fee', ?, ?, ?, ?, 'late-fee job')`)
        .bind(newId(today), r.property, r.unit, r.tenant, fee, `${ym}-${String((rule.grace_days ?? 5) + 1).padStart(2, "0")}`, ym, `Late fee for ${monthName(ym)} rent`).run();
      done.push({ property: r.property, unit: r.unit, ym, fee });
    }
  }
  console.log("late-fees", JSON.stringify(done));
  return { done };
}

export const monthName = (ym) => new Date(`${ym}-15T12:00:00Z`).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });

// Every line on one unit's ledger, oldest first, with the running balance. Only for units with an opening
// opening balance; before that there is nothing reliable to run a balance from.
export async function ledgerFor(env, property, unit) {
  const { rows, today } = await balanceRows(env, property, unit);
  const r = rows[0];
  if (!r) return { set: false, lines: [] };
  if (!r.set) {
    const { results: chs } = await env.DB.prepare(`SELECT * FROM charges WHERE property = ? AND unit = ? AND tenant = ? ORDER BY on_date, created_at`).bind(property, unit, r.tenant).all();
    return { set: false, tenant: r.tenant, rent_cents: r.rent_cents, lines: [], charges: chs };
  }
  const lines = await buildLines(env, { property, unit, tenant: r.tenant, rent_cents: r.rent_cents, rent_plan: r.rent_plan, opening_cents: r.opening_cents, as_of: r.as_of, months: r.months_charged });
  return { set: true, tenant: r.tenant, rent_cents: r.rent_cents, owed_cents: r.owed_cents, today, lines };
}

// Every line for one tenancy, oldest first, with the running balance: starting balance, rent on each 1st
// (months of it), charges, credits, late fees, payments and reversals. Shared by the ledger and statements.
export async function buildLines(env, t) {
  const [{ results: pays }, { results: chs }] = await env.DB.batch([
    env.DB.prepare(`SELECT id, amount_cents, method, reference, received_on, reason FROM payments WHERE property = ? AND unit = ? AND tenant = ? ORDER BY received_on, created_at`).bind(t.property, t.unit, t.tenant),
    env.DB.prepare(`SELECT * FROM charges WHERE property = ? AND unit = ? AND tenant = ? ORDER BY on_date, created_at`).bind(t.property, t.unit, t.tenant)
  ]);
  const lines = [{ on: t.as_of, kind: "opening", label: "Starting balance", amount_cents: t.opening_cents }];
  let [y, m] = t.as_of.split("-").map(Number);
  for (let i = 0; i < t.months; i++) {
    m += 1; if (m > 12) { m = 1; y += 1; }
    const ym = `${y}-${String(m).padStart(2, "0")}`;
    lines.push({ on: `${ym}-01`, kind: "rent", label: `Rent for ${monthName(ym)}`, amount_cents: t.rent_plan ? rentIn(t.rent_plan, ym) : t.rent_cents });
  }
  for (const c of chs) {
    if (c.on_date <= t.as_of) continue;
    lines.push({ on: c.on_date, kind: c.kind, id: c.id, label: c.note || KIND_LABEL[c.kind], amount_cents: c.amount_cents,
      voided: !!c.voided_at, void_reason: c.void_reason, by: c.created_by, approved_on: c.approved_on });
  }
  for (const p of pays) {
    if (p.received_on <= t.as_of) continue;
    lines.push({ on: p.received_on, kind: p.amount_cents < 0 ? "reversal" : "payment", id: p.id,
      label: p.amount_cents < 0 ? `Payment reversed${p.reason ? ` (${p.reason})` : ""}` : `Payment · ${p.method}${p.reference ? ` ${p.reference}` : ""}`,
      amount_cents: -p.amount_cents });
  }
  const order = { opening: 0, rent: 1, last_month: 2, charge: 3, late_fee: 4, credit: 5, payment: 6, reversal: 7 };
  lines.sort((a, b) => (a.on < b.on ? -1 : a.on > b.on ? 1 : order[a.kind] - order[b.kind]));
  let bal = 0;
  for (const l of lines) { if (!l.voided) bal += l.amount_cents; l.balance_cents = bal; }
  return lines;
}

const KIND_LABEL = { late_fee: "Late fee", charge: "Charge", credit: "Credit", last_month: "Last month's rent applied" };

// Staff: add a charge, a credit, or apply the prepaid last month's rent on file (as a credit, once).
export async function addCharge(env, b, by) {
  const property = String(b.property || "").trim(), unit = String(b.unit || "").trim();
  const kind = String(b.kind || "");
  if (!KINDS.has(kind)) throw fail("Pick charge, credit or last month's rent.");
  const ten = await env.DB.prepare(`SELECT tenant FROM tenants WHERE property = ? AND unit = ?`).bind(property, unit).first();
  if (!ten) throw fail("Pick a unit or suite that has a tenant on the rent roll.");
  const on = /^\d{4}-\d{2}-\d{2}$/.test(b.on_date || "") ? b.on_date : easternDate();
  let cents, note = String(b.note || "").trim().slice(0, 140);
  let approvedOn = null;
  if (kind === "last_month") {
    const L = await env.DB.prepare(`SELECT last_month_cents, lease_start, lease_end, move_out FROM leases WHERE property = ? AND unit = ? AND tenant = ?`).bind(property, unit, ten.tenant).first();
    if (!(L?.last_month_cents > 0)) throw fail("No prepaid last month's rent is on file for this lease.");
    // Only in the lease's final month, or once a move-out date is set and its month has come .
    const today = easternDate(), month1 = (d) => `${d.slice(0, 7)}-01`;
    const ending = (L.lease_end && today >= month1(L.lease_end)) || (L.move_out && today >= month1(L.move_out));
    if (!ending) throw fail("Last month's rent can only be applied in the lease's final month or the month of move-out.");
    const used = await env.DB.prepare(`SELECT 1 FROM charges WHERE property = ? AND unit = ? AND tenant = ? AND kind = 'last_month' AND voided_at IS NULL`).bind(property, unit, ten.tenant).first();
    if (used) throw fail("Last month's rent is already applied for this tenant.");
    cents = -L.last_month_cents;
    const started = L.lease_start ? new Date(L.lease_start + "T12:00:00Z").toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" }) : null;
    note = started ? `Prepaid last month's rent, lease starting ${started}` : "Prepaid last month's rent";
  } else {
    const amt = Math.round(Number(b.amount_cents));
    if (!(amt > 0) || amt > MAX_CENTS) throw fail("Enter an amount.");
    if (!note) throw fail("Add a short note saying what it's for.");
    cents = kind === "credit" ? -amt : amt;
    if (kind === "credit" && amt > APPROVAL_OVER_CENTS) approvedOn = ownerOk(b);
  }
  const id = newId(on);
  await env.DB.prepare(`INSERT INTO charges (id, property, unit, tenant, kind, amount_cents, on_date, note, created_by, approved_by, approved_on) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(id, property, unit, ten.tenant, kind, cents, on, note, by, approvedOn ? "Owner" : "", approvedOn).run();
  return { id };
}

// Credits over $100 and waived late fees need the owner's OK, recorded with its date; whoever enters it is kept
// separately (created_by / voided_by), so no one approves their own .
function ownerOk(b) {
  const d = String(b.owner_ok_on || "");
  if (!isDate(d) || d > easternDate()) throw fail("The owner needs to OK this first. Enter the date they OK'd it.");
  return d;
}

// Staff: void a charge (a mistake, or a late fee waived). Kept on the ledger, struck through.
export async function voidCharge(env, id, b, by) {
  if (!/^C-\d{6}-[A-F0-9]{4}$/.test(id)) throw fail("Unknown charge.", 404);
  const why = String(b.reason || "").trim().slice(0, 140);
  if (!why) throw fail("Say why it's being voided.");
  const c = await env.DB.prepare(`SELECT kind, amount_cents FROM charges WHERE id = ?`).bind(id).first();
  if (!c) throw fail("Unknown charge.", 404);
  // A waived late fee needs the owner's OK.
  const ok = c.kind === "late_fee" ? ownerOk(b) : null;
  const r = await env.DB.prepare(`UPDATE charges SET voided_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now'), voided_by = ?, void_reason = ?,
      approved_by = CASE WHEN ? IS NULL THEN approved_by ELSE 'Owner' END, approved_on = COALESCE(?, approved_on),
      updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now') WHERE id = ? AND voided_at IS NULL`)
    .bind(by, why, ok, ok, id).run();
  if (!r.meta.changes) throw fail("That charge is already voided or doesn't exist.", 404);
  return { ok: true };
}
