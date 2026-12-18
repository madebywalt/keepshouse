// Keeps House statements (Phase 2): a tenant's account for a period, or a former tenant's final statement, as a
// printable page (the browser saves it as a PDF). Same lines as the ledger: starting balance, rent, charges,
// credits, late fees, payments. Voided rows are left off what the tenant sees.
import { easternDate, balanceRows, rentDaysAfter } from "./rent.js";
import { buildLines } from "./ledger.js";
import { BRAND, callOr } from "./brand.js";

const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const money = (c) => (c < 0 ? "−" : "") + "$" + (Math.abs(c) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dlong = (d) => new Date(d + "T12:00:00Z").toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric", timeZone: "UTC" });
const dshort = (d) => new Date(d + "T12:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
// Date cell: the year is hidden on phones, where the date sits in front of the description.
const dcell = (d) => `<td class="dt">${esc(dshort(d))}</td>`;
// On phones the date (no year) leads the description on one line: "Sep 30 · Starting balance".
const dpre = (d) => `<span class="md">${esc(dshort(d).split(", ")[0])} · </span>`;
const street = (p) => p.replace(/\s+-\s+COM$/i, "");
const lastOfMonth = (ymd) => new Date(Date.UTC(+ymd.slice(0, 4), +ymd.slice(5, 7), 0)).toISOString().slice(0, 10);
const YM = /^\d{4}-\d{2}$/;
const fail = (msg, status = 400) => Object.assign(new Error(msg), { public: msg, status });

// The period: from the 1st of `from` to the end of `to` (or today). Defaults to the last 12 months.
function period(url, today) {
  const to = YM.test(url.searchParams.get("to") || "") ? url.searchParams.get("to") : today.slice(0, 7);
  let from = url.searchParams.get("from");
  if (!YM.test(from || "")) { const d = new Date(Date.UTC(+to.slice(0, 4), +to.slice(5, 7) - 12, 1)); from = d.toISOString().slice(0, 7); }
  const end = lastOfMonth(`${to}-01`);
  return { start: `${from}-01`, end: end > today ? today : end };
}

// Current tenant of a unit.
export async function currentStatement(env, property, unit, url, staff = false) {
  const { rows, today } = await balanceRows(env, property, unit);
  const r = rows[0];
  if (!r) throw fail("No one lives there.", 404);
  if (!r.set) throw fail("This tenant has no starting balance yet, so there's nothing reliable to put on a statement.", 409);
  const L = await env.DB.prepare(`SELECT email FROM leases WHERE property = ? AND unit = ?`).bind(property, unit).first();
  const lines = await buildLines(env, { property, unit, tenant: r.tenant, rent_cents: r.rent_cents, rent_plan: r.rent_plan, opening_cents: r.opening_cents, as_of: r.as_of, months: r.months_charged });
  const per = period(url, today);
  // Nothing before the starting balance: it's the tenant's opening balance (or a move-in at $0).
  if (per.start < r.as_of) per.start = r.as_of;
  return page({ title: "Statement", tenant: r.tenant, email: L?.email, property, unit, lines, ...per, today, staff, url: staff ? url : null });
}

// Former tenant: everything up to the end of the move-out month, plus anything paid or credited since.
export async function finalStatement(env, id, staff = false, url = null) {
  const t = await env.DB.prepare(`SELECT * FROM tenancies WHERE id = ? AND status = 'past'`).bind(id).first();
  if (!t) throw fail("Unknown former tenant.", 404);
  if (!t.as_of) throw fail("This move-out was recorded before statements existed; its starting balance wasn't kept.", 409);
  const today = easternDate();
  const through = lastOfMonth(t.move_out) < today ? lastOfMonth(t.move_out) : today;
  const lines = await buildLines(env, { property: t.property, unit: t.unit, tenant: t.tenant, rent_cents: t.rent_cents,
    opening_cents: t.opening_cents, as_of: t.as_of, months: rentDaysAfter(t.as_of, through) });
  return page({ title: "Final statement", tenant: t.tenant, email: t.email, property: t.property, unit: t.unit, lines,
    start: t.as_of, end: today, today, moveOut: t.move_out, staff, url });
}

function page({ title, tenant, email, property, unit, lines, start, end, today, moveOut, staff, url }) {
  // Tenants never see voided rows; staff see them marked Void, not counted.
  const shown = staff ? lines : lines.filter((l) => !l.voided);
  let before = 0; const inPeriod = [];
  for (const l of shown) { if (l.voided && l.on < start) continue; if (l.on < start && l.kind !== "opening") before += l.amount_cents; else if (l.kind === "opening") { if (l.on < start) before += l.amount_cents; else if (l.on <= end) inPeriod.push(l); } else if (l.on <= end) inPeriod.push(l); }
  let bal = before;
  const rows = inPeriod.map((l) => { if (!l.voided) bal += l.amount_cents; return `<tr${l.voided ? ' class="void"' : ""}>${dcell(l.on)}<td class="ds">${dpre(l.on)}${esc(l.label)}${l.voided ? ` <em class="vtag">Void</em>${l.void_reason ? ` <span class="vwhy">${esc(l.void_reason)}</span>` : ""}` : ""}</td><td class="n c">${l.amount_cents > 0 ? money(l.amount_cents) : ""}</td><td class="n p">${l.amount_cents < 0 ? money(-l.amount_cents) : ""}</td><td class="n b">${l.voided ? "" : money(bal)}</td></tr>`; }).join("");
  const owed = bal;
  const closing = owed > 0 ? `Balance due ${money(owed)}` : owed < 0 ? `Credit balance ${money(-owed)}` : "Paid in full";
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow"><title>${esc(title)} · ${esc(tenant)} · ${esc(BRAND.name)}</title>
<style>
:root{color-scheme:light}*{box-sizing:border-box}body{margin:0;background:#EFEDE7;color:#111614;font:15px/1.5 -apple-system,"Segoe UI",Helvetica,Arial,sans-serif}
.sheet{max-width:760px;margin:24px auto;background:#FBFAF6;border:1px solid #E3E0D8;border-radius:14px;padding:36px}
.k{font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:#7F8780;margin:0 0 20px}
h1{font-size:26px;letter-spacing:-.02em;margin:0 0 4px}.sub{color:#4C5751;margin:0}
.meta{display:flex;flex-wrap:wrap;justify-content:space-between;gap:16px;margin:24px 0;padding:16px 0;border-top:1px solid #E2DED5;border-bottom:1px solid #E2DED5}
.meta b{display:block;font-size:12px;font-weight:500;color:#7F8780}.total{font-size:22px;font-weight:600;font-variant-numeric:tabular-nums}
table{width:100%;border-collapse:collapse;font-size:14px}th{text-align:left;font-weight:500;font-size:12px;color:#7F8780;padding:0 8px 8px 0;border-bottom:1px solid #D1CCC0}
td{padding:9px 8px 9px 0;border-bottom:1px solid #E2DED5;vertical-align:top}.n{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}th.n{text-align:right}
.open td{color:#4C5751}.void td{color:#9AA19B}.void .c,.void .p{text-decoration:line-through}
.vtag{font-style:normal;font-size:11.5px;font-weight:600;color:#4C5751;border:1px solid #D1CCC0;border-radius:999px;padding:1px 8px;margin-left:4px;white-space:nowrap}.vwhy{font-size:12px}
.staff{margin:0 0 20px;padding:10px 14px;border-radius:12px;background:#F2E8CF;color:#5E4309;font-size:13.5px}.staff a{color:inherit;font-weight:600}
.dep{margin:20px 0 0;padding:12px 14px;border-radius:12px;background:#F2F0EA;font-size:14px;color:#12201A}.foot{margin-top:28px;font-size:12px;color:#7F8780}
.dt{white-space:nowrap}.n{white-space:nowrap}.md{display:none}
@media (max-width:560px){.sheet{margin:0;border-radius:0;padding:24px 16px}
 table,thead,tbody{display:block}
 tr{display:grid;grid-template-columns:1fr 1fr 1fr;column-gap:10px;padding:9px 0;border-bottom:1px solid #E2DED5}
 thead tr{padding:0 0 8px;border-bottom:1px solid #D1CCC0}
 th,td{padding:0;border:0}
 .dt,thead .ds{display:none}
 tbody .ds{grid-column:1/-1;grid-row:1}
 .md{display:inline;color:#7F8780;white-space:nowrap}
 .c,.p,.b{grid-row:2;text-align:right;margin-top:2px}
 thead .c,thead .p,thead .b{grid-row:1;margin-top:0}
 .c{grid-column:1}.p{grid-column:2}.b{grid-column:3}}
@media print{body{background:#fff}.sheet{margin:0;padding:0;max-width:none;border-radius:0}.noprint{display:none}
 thead{display:table-header-group}tr{break-inside:avoid;page-break-inside:avoid}.void,.staff{display:none}}
</style></head><body><main class="sheet">
${staff && url ? (() => { const u = new URL(url); u.searchParams.set("copy", "tenant"); return `<p class="staff noprint">Staff view: voided rows show, marked Void. <a href="${esc(u.pathname + u.search)}">Open the tenant copy</a> to print or send.</p>`; })() : ""}
<p class="k">${esc(BRAND.name)}</p>
<h1>${esc(title)}</h1><p class="sub">${esc(tenant)} · ${esc(street(property))} · ${esc(unit)}</p>
<div class="meta"><div><b>Period</b>${esc(dlong(start))} – ${esc(dlong(end))}</div>${moveOut ? `<div><b>Moved out</b>${esc(dlong(moveOut))}</div>` : ""}<div><b>Prepared</b>${esc(dlong(today))}</div><div><b>${owed > 0 ? "Balance due" : owed < 0 ? "Credit" : "Balance"}</b><span class="total">${money(Math.abs(owed))}</span></div></div>
<table><thead><tr><th class="dt">Date</th><th class="ds">Description</th><th class="n c">Charges</th><th class="n p">Payments &amp; credits</th><th class="n b">Balance</th></tr></thead><tbody>
${inPeriod[0]?.kind === "opening" ? "" : `<tr class="open">${dcell(start)}<td class="ds">${dpre(start)}Balance forward</td><td class="n c"></td><td class="n p"></td><td class="n b">${money(before)}</td></tr>`}${rows}
</tbody></table>
${moveOut ? `<p class="dep">Security deposit not included. Any deposit deductions or refund are sent separately.</p>` : ""}
<p class="foot">${esc(closing)} as of ${esc(dlong(end))}. Questions? Reply to any email from ${esc(BRAND.name)}${esc(callOr())}.<br>${esc([BRAND.name, BRAND.address].filter(Boolean).join(" · "))}</p>
<p class="foot noprint">To save it as a PDF, use Print and choose Save as PDF.</p>
</main></body></html>`;
  return new Response(html, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store",
    "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    "x-robots-tag": "noindex, nofollow" } });
}
