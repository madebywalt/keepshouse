// Keeps House: the monthly close. One file per month for the bookkeeper to hand the CPA (QuickBooks import): rent due on the
// 1st, late fees, charges and credits, every payment received (and any reversal), Stripe's fees on the payouts that
// reached the bank, and the buildings' bills. Rent, fees and credits are billed (owed), not cash; Money in and Money out are cash. Each row says its building
// (a QuickBooks class) and its category (a QuickBooks account). Read only: nothing here changes the books.
import { rentIn } from "./rent.js";

const fail = (msg, status = 400) => Object.assign(new Error(msg), { public: msg, status });
const street = (p) => String(p).replace(/\s+-\s+COM$/i, "");
const lastOfMonth = (ym) => new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5, 7), 0)).toISOString().slice(0, 10);
// Billed to tenants (rent due, fees, credits) is what they owe, not cash; Money in and Money out are cash.
const BILLED = new Set(["Rent due", "Late fee", "Charge", "Credit", "Last month's rent applied"]);
// RECEIPTS_FROM (optional, "YYYY-MM"): the first month you collected rent in Keeps House. Months before it may be incomplete, so the close flags them.
export const receiptsFrom = (env) => /^\d{4}-\d{2}$/.test(String(env.RECEIPTS_FROM || "")) ? env.RECEIPTS_FROM : "";
const KIND = { late_fee: ["Late fee", "Late fees"], charge: ["Charge", "Other tenant charges"], credit: ["Credit", "Tenant credits"], last_month: ["Last month's rent applied", "Prepaid rent applied"] };

export async function monthClose(env, ym) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(String(ym || ""))) throw fail("Pick a month.");
  const first = `${ym}-01`, last = lastOfMonth(ym);
  const [{ results: ten }, { results: past }, { results: rcs }, { results: chs }, { results: pays }, { results: pos }, { results: bills }] = await env.DB.batch([
    env.DB.prepare(`SELECT t.property, t.unit, t.tenant, t.rent_cents, l.lease_start, l.move_out FROM tenants t
      LEFT JOIN leases l ON l.property = t.property AND l.unit = t.unit AND l.tenant = t.tenant`),
    env.DB.prepare(`SELECT property, unit, tenant, rent_cents, move_in, move_out FROM tenancies WHERE status = 'past' AND move_out >= ? AND (move_in IS NULL OR move_in <= ?)`).bind(first, last),
    env.DB.prepare(`SELECT property, unit, tenant, effective, old_cents, new_cents FROM rent_changes ORDER BY effective`),
    env.DB.prepare(`SELECT id, property, unit, tenant, kind, amount_cents, on_date, note FROM charges WHERE voided_at IS NULL AND on_date BETWEEN ? AND ? ORDER BY on_date`).bind(first, last),
    env.DB.prepare(`SELECT id, property, unit, tenant, amount_cents, method, reference, received_on, reverses, reason FROM payments WHERE received_on BETWEEN ? AND ? ORDER BY received_on, created_at`).bind(first, last),
    env.DB.prepare(`SELECT id, arrival_date, amount_cents, gross_cents, fee_cents, refund_cents FROM portal_payouts WHERE arrival_date BETWEEN ? AND ? AND status = 'paid' ORDER BY arrival_date`).bind(first, last),
    env.DB.prepare(`SELECT b.id, b.month, b.amount, b.notes, b.unit AS usage_unit, b.usage, l.name, l.category, p.name AS building, p.address
      FROM fin_bills b JOIN fin_lines l ON l.id = b.line JOIN fin_properties p ON p.id = l.owner WHERE b.month = ? ORDER BY p.sort, l.name`).bind(first)
  ]);
  const rows = [];
  const add = (r) => rows.push({ date: r.date, type: r.type, building: r.building || "", unit: r.unit || "", name: r.name || "", category: r.category, memo: r.memo || "",
    cents: r.cents, method: r.method || "", ref: r.ref || "", id: r.id || "" });
  // Rent due on the 1st, for everyone renting that month (rent changes made in Keeps House apply by month).
  const seen = new Set();
  for (const t of ten) {
    if (t.lease_start && t.lease_start > last) continue;
    if (t.move_out && t.move_out < first) continue;
    const ch = rcs.filter((c) => c.property === t.property && c.unit === t.unit && c.tenant === t.tenant);
    const cents = rentIn({ base: ch.length ? ch[0].old_cents : t.rent_cents, changes: ch.map((c) => ({ from: c.effective, cents: c.new_cents })) }, ym);
    seen.add(`${t.property}|${t.unit}|${t.tenant}`);
    if (cents > 0) add({ date: first, type: "Rent due", building: street(t.property), unit: t.unit, name: t.tenant, category: "Rental income", memo: `Rent for ${ym}`, cents });
  }
  for (const t of past) {
    if (seen.has(`${t.property}|${t.unit}|${t.tenant}`) || !(t.rent_cents > 0)) continue;
    add({ date: first, type: "Rent due", building: street(t.property), unit: t.unit, name: t.tenant, category: "Rental income", memo: `Rent for ${ym} (moved out ${t.move_out})`, cents: t.rent_cents });
  }
  for (const c of chs) {
    const [type, category] = KIND[c.kind] || ["Charge", "Other tenant charges"];
    add({ date: c.on_date, type, building: street(c.property), unit: c.unit, name: c.tenant, category, memo: c.note, cents: c.amount_cents, id: c.id });
  }
  for (const p of pays) {
    add({ date: p.received_on, type: p.amount_cents < 0 ? "Payment reversed" : "Payment received", building: street(p.property), unit: p.unit, name: p.tenant,
      category: "Rent received", memo: p.reverses ? `Reverses ${p.reverses}${p.reason ? ` (${p.reason})` : ""}` : "", cents: p.amount_cents, method: p.method, ref: p.reference, id: p.id });
  }
  for (const o of pos) {
    if (o.fee_cents) add({ date: o.arrival_date, type: "Card and bank fees", building: "", name: "Stripe", category: "Merchant fees", memo: `Taken from payout ${o.id} (${(o.amount_cents / 100).toFixed(2)} reached the bank)`, cents: -o.fee_cents, ref: o.id, id: o.id });
  }
  for (const b of bills) {
    add({ date: b.month, type: "Bill", building: b.address, name: b.name, category: b.category || "Expenses", memo: [b.usage != null ? `${b.usage} ${b.usage_unit}`.trim() : "", b.notes].filter(Boolean).join(" · "),
      cents: -Math.round(b.amount * 100), id: b.id });
  }
  // Hidden buildings (Buildings > hide, e.g. a test building) stay out of the books.
  const { results: hid } = await env.DB.prepare(`SELECT property FROM buildings WHERE hidden = 1`).all();
  const hidden = new Set(hid.map((h) => street(h.property)));
  for (let i = rows.length - 1; i >= 0; i--) if (rows[i].building && hidden.has(street(rows[i].building))) rows.splice(i, 1);
  rows.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const sum = (f) => rows.filter(f).reduce((a, r) => a + r.cents, 0);
  const totals = {
    rent_due: sum((r) => r.type === "Rent due"), fees_charges: sum((r) => ["Late fee", "Charge"].includes(r.type)), credits: sum((r) => ["Credit", "Last month's rent applied"].includes(r.type)),
    received: sum((r) => r.type === "Payment received" || r.type === "Payment reversed"), stripe_fees: sum((r) => r.type === "Card and bank fees"), bills: sum((r) => r.type === "Bill"), rows: rows.length
  };
  // Totals by category, for tying out : on the screen and in a separate summary file, never in the import file.
  const cats = new Map();
  for (const r of rows) {
    const billed = BILLED.has(r.type), k = `${r.category}\u0000${billed}`;
    const c = cats.get(k) || { category: r.category, kind: billed ? "billed" : "cash", cents: 0, rows: 0 }; c.cents += r.cents; c.rows += 1; cats.set(k, c);
  }
  const by_category = [...cats.values()].sort((a, b) => (a.kind < b.kind ? -1 : a.kind > b.kind ? 1 : a.category < b.category ? -1 : 1));
  return { month: ym, rows, totals, by_category, receipts_complete: ym >= receiptsFrom(env) };
}

export async function monthCloseSummaryCsv(env, ym) {
  const { by_category } = await monthClose(env, ym);
  const q = (v) => (v == null ? "" : /[",\n\r]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
  const d = (c) => (c / 100).toFixed(2);
  const out = [["Month", "Category", "Kind", "Rows", "Billed to tenant", "Money in", "Money out"].join(",")];
  for (const c of by_category) out.push([ym, c.category, c.kind === "billed" ? "Billed" : "Cash", c.rows, c.kind === "billed" ? d(c.cents) : "",
    c.kind === "cash" && c.cents > 0 ? d(c.cents) : "", c.kind === "cash" && c.cents < 0 ? d(-c.cents) : ""].map(q).join(","));
  return new Response(out.join("\r\n") + "\r\n", { headers: { "content-type": "text/csv; charset=utf-8",
    "content-disposition": `attachment; filename="keepshouse-close-${ym}-totals.csv"`, "cache-control": "no-store" } });
}

export async function monthCloseCsv(env, ym) {
  const { rows } = await monthClose(env, ym);
  const q = (v) => (v == null ? "" : /[",\n\r]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
  const d = (c) => (c / 100).toFixed(2);
  const out = [["Date", "Type", "Building", "Unit", "Name", "Category", "Memo", "Billed to tenant", "Money in", "Money out", "Method", "Reference", "Keeps House ID"].join(",")];
  for (const r of rows) {
    const billed = BILLED.has(r.type);
    out.push([r.date, r.type, r.building, r.unit, r.name, r.category, r.memo, billed ? d(r.cents) : "", !billed && r.cents > 0 ? d(r.cents) : "", !billed && r.cents < 0 ? d(-r.cents) : "",
      r.method, r.ref, r.id].map(q).join(","));
  }
  return new Response(out.join("\r\n") + "\r\n", { headers: { "content-type": "text/csv; charset=utf-8",
    "content-disposition": `attachment; filename="keepshouse-close-${ym}.csv"`, "cache-control": "no-store" } });
}
