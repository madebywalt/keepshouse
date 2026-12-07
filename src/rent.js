// Rent math shared by the staff app (Who owes) and the tenant portal (pay.example.com).

export const easternDate = (d = new Date()) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);

const lastOfMonth = (ymd) => { const d = new Date(Date.UTC(+ymd.slice(0, 4), +ymd.slice(5, 7), 0)); return d.toISOString().slice(0, 10); };

// How many 1sts of the month fall after asOf, up to and including today.
export function rentDaysAfter(asOf, today) {
  let [y, m] = asOf.split("-").map(Number); let n = 0;
  for (;;) { m += 1; if (m > 12) { m = 1; y += 1; }
    const first = `${y}-${String(m).padStart(2, "0")}-01`; if (first > today) break; n += 1; }
  return n;
}

const nextYm = (ym) => { let [y, m] = ym.split("-").map(Number); m += 1; if (m > 12) { m = 1; y += 1; } return `${y}-${String(m).padStart(2, "0")}`; };
// Rent for one month under a tenancy's plan: {base, changes: [{from: "YYYY-MM", cents}]} (changes oldest first).
export function rentIn(plan, ym) {
  let c = plan.base;
  for (const x of plan.changes) if (x.from <= ym) c = x.cents;
  return c;
}
// Rent added for each 1st after asOf (n months).
export function rentSum(plan, asOf, n) {
  let s = 0, ym = asOf.slice(0, 7);
  for (let i = 0; i < n; i++) { ym = nextYm(ym); s += rentIn(plan, ym); }
  return s;
}

// Every tenant with this month's rent and, when a starting balance is set, the running total owed.
// Pass property and unit to get just one unit.
export async function balanceRows(env, property, unit) {
  const today = easternDate();
  const one = property != null;
  const where = one ? " WHERE property = ? AND unit = ?" : "";
  const b = (sql) => (one ? env.DB.prepare(sql + where).bind(property, unit) : env.DB.prepare(sql + where));
  const [{ results: ten }, { results: bal }, { results: pays }, { results: chs }, { results: outs }, { results: rcs }] = await env.DB.batch([
    b(`SELECT property, unit, tenant, rent_cents FROM tenants`),
    b(`SELECT property, unit, tenant, opening_cents, as_of, note FROM balances`),
    one
      ? env.DB.prepare(`SELECT property, unit, amount_cents, method, received_on FROM payments WHERE property = ? AND unit = ? ORDER BY received_on DESC, created_at DESC`).bind(property, unit)
      : env.DB.prepare(`SELECT property, unit, amount_cents, method, received_on FROM payments ORDER BY received_on DESC, created_at DESC`),
    one
      ? env.DB.prepare(`SELECT property, unit, tenant, kind, amount_cents, on_date FROM charges WHERE voided_at IS NULL AND property = ? AND unit = ?`).bind(property, unit)
      : env.DB.prepare(`SELECT property, unit, tenant, kind, amount_cents, on_date FROM charges WHERE voided_at IS NULL`),
    b(`SELECT property, unit, tenant, move_out FROM leases`),
    b(`SELECT property, unit, tenant, effective, old_cents, new_cents FROM rent_changes`)
  ]);
  const key = (r) => `${r.property}\u0000${r.unit}`;
  const bmap = new Map(bal.map((x) => [key(x), x]));
  const monthStart = today.slice(0, 8) + "01";
  const rows = ten.map((t) => {
    const bb = bmap.get(key(t));
    const mine = pays.filter((p) => key(p) === key(t));
    const last = mine.find((p) => p.amount_cents > 0) || null;
    const paidMonth = mine.filter((p) => p.received_on >= monthStart).reduce((a, p) => a + p.amount_cents, 0);
    // Rent changes made in Keeps House: months before the first change keep the rent they had.
    const ch = rcs.filter((c) => key(c) === key(t) && c.tenant === t.tenant).sort((a, b) => (a.effective < b.effective ? -1 : 1));
    const plan = { base: ch.length ? ch[0].old_cents : t.rent_cents, changes: ch.map((c) => ({ from: c.effective, cents: c.new_cents })) };
    const nowYm = today.slice(0, 7), next = ch.find((c) => c.effective > nowYm);
    const out = { property: t.property, unit: t.unit, tenant: t.tenant, rent_cents: rentIn(plan, nowYm), rent_plan: plan,
      next_rent: next ? { from: next.effective, cents: next.new_cents } : null, paid_month_cents: paidMonth,
      last_paid: last ? { on: last.received_on, amount_cents: last.amount_cents, method: last.method } : null };
    if (!bb || bb.tenant !== t.tenant) return { ...out, set: false };
    // No rent posts for any month after the move-out month .
    const mo = outs.find((L) => key(L) === key(t) && L.tenant === t.tenant && L.move_out);
    const lastDay = mo ? lastOfMonth(mo.move_out) : today;
    const months = rentDaysAfter(bb.as_of, lastDay < today ? lastDay : today);
    const since = mine.filter((p) => p.received_on > bb.as_of);
    const paid = since.reduce((a, p) => a + p.amount_cents, 0);
    // Late fees, other charges, credits and last month's rent applied (charges table), for this tenant only.
    const extra = chs.filter((c) => key(c) === key(t) && c.tenant === t.tenant && c.on_date > bb.as_of);
    const charges = extra.reduce((a, c) => a + c.amount_cents, 0);
    const late = extra.filter((c) => c.kind === "late_fee").reduce((a, c) => a + c.amount_cents, 0);
    const added = rentSum(plan, bb.as_of, months);
    const owed = bb.opening_cents + added + charges - paid;
    return { ...out, set: true, as_of: bb.as_of, opening_cents: bb.opening_cents, months_charged: months,
      rent_added_cents: added, charges_cents: charges, late_fee_cents: late,
      paid_since_cents: paid, payments_since: since.length, owed_cents: owed, note: bb.note };
  });
  // This month's payments by day, for the dashboard's collected-by-day line.
  const month_pays = pays.filter((p) => p.received_on >= monthStart && p.amount_cents > 0).map((p) => ({ property: p.property, on: p.received_on, amount_cents: p.amount_cents }));
  return { rows, today, month_pays };
}

// What a tenant should pay now: the running balance when one is set, otherwise what's left of this month's rent.
export const dueCents = (r) => (r.set ? Math.max(0, r.owed_cents) : Math.max(0, r.rent_cents - r.paid_month_cents));
