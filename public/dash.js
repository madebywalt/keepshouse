/* Keeps House — the dashboard on the home screen: this month's rent by building, who still owes,
   open tickets, tenants paying online and payouts to the escrow account. Reads the same APIs as
   Who owes, Open tickets and Rent portal; nothing new is stored. */
(() => {
  "use strict";
  const $ = (s) => document.querySelector(s);
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const street = (p) => String(p).replace(/\s+-\s+COM$/i, "");
  const money = (c) => "$" + Math.round(c / 100).toLocaleString("en-US");
  const money2 = (c) => "$" + (c / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const get = (u) => fetch(u, { credentials: "same-origin", cache: "no-store" })
    .then((r) => (r.ok && (r.headers.get("content-type") || "").includes("json") ? r.json() : null)).catch(() => null);

  const chip = (id, text, cls) => { const c = $(id); c.hidden = !text; c.textContent = text || ""; c.className = `kc ${cls || ""}`; };
  const short = (d) => new Date(d + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" });

  // Collected by day: a quiet running total for the month, one line, faint grid, no fill.
  function chart(pays, today, due) {
    const box = $("#chart"); box.textContent = "";
    const y = +today.slice(0, 4), m = +today.slice(5, 7), dim = new Date(y, m, 0).getDate(), now = +today.slice(8);
    const byDay = new Array(dim + 1).fill(0);
    for (const p of pays) byDay[+p.on.slice(8)] += p.amount_cents;
    const pts = []; let run = 0;
    for (let d = 1; d <= now; d++) { run += byDay[d]; pts.push([d, run]); }
    const top = Math.max(due, run, 1), W = 600, H = 160;
    const X = (d) => ((d - 1) / Math.max(1, dim - 1)) * W, Y = (v) => H - (v / top) * (H - 6) - 3;
    const ns = "http://www.w3.org/2000/svg", svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", `0 0 ${W} ${H}`); svg.setAttribute("preserveAspectRatio", "none"); svg.setAttribute("aria-hidden", "true");
    for (const f of [0, .25, .5, .75, 1]) { const l = document.createElementNS(ns, "line"); l.setAttribute("x1", 0); l.setAttribute("x2", W); l.setAttribute("y1", Y(top * f)); l.setAttribute("y2", Y(top * f)); l.setAttribute("class", "ch-grid"); svg.append(l); }
    const path = document.createElementNS(ns, "path");
    path.setAttribute("d", pts.map(([d, v], i) => `${i ? "L" : "M"}${X(d).toFixed(1)} ${Y(v).toFixed(1)}`).join(" ") + (pts.length === 1 ? ` L${X(1) + 1} ${Y(pts[0][1])}` : ""));
    path.setAttribute("class", "ch-line"); svg.append(path);
    const plot = el("div", "ch-plot"); plot.append(svg);
    const yl = el("div", "ch-y"); yl.append(el("span", null, money(top)), el("span", null, money(top / 2)), el("span", null, "$0"));
    const xl = el("div", "ch-x"); const mon = new Date(y, m - 1, 1).toLocaleDateString("en-US", { month: "short" });
    xl.append(el("span", null, `${mon} 1`), el("span", null, `${mon} ${Math.round(dim / 2)}`), el("span", null, `${mon} ${dim}`));
    box.append(yl, plot, xl);
    $("#ch-m").textContent = `${money(run)} so far`;
  }

  async function load() {
    const [bal, wo, portal, ros] = await Promise.all([get("/api/balances"), get("/api/work-orders"), get("/api/portal"), get("/api/roster")]);
    const greet = $("#greet"), part = greet.dataset.part || "Hello";
    if (!bal) { greet.textContent = "Couldn't load rent. Pull down to try again."; return; }
    const month = new Date(bal.today + "T12:00:00").toLocaleDateString("en-US", { month: "long" });
    const rows = bal.rows.filter((r) => window.showBuilding(r.property) && r.rent_cents > 0);
    const left = (r) => Math.max(0, r.rent_cents - r.paid_month_cents);
    const due = rows.reduce((a, r) => a + r.rent_cents, 0);
    const got = rows.reduce((a, r) => a + Math.min(r.paid_month_cents, r.rent_cents), 0);
    const owe = rows.filter((r) => left(r) > 0).sort((a, b) => left(b) - left(a));
    const pct = due ? Math.round((got / due) * 100) : 0;
    greet.textContent = owe.length ? `${part}. ${month} rent is ${pct}% collected.` : `${part}. Everyone's paid for ${month}.`;

    // Collected this month
    $("#k-got").textContent = money(got);
    $("#k-got-s").textContent = `of ${money(due)}`;
    chip("#k-got-c", `${pct}%`, "ok");

    // Balance owed: everything owed now, not only this month.
    const bals = rows.map((r) => (r.set ? Math.max(0, r.owed_cents) : left(r)));
    const owedAll = bals.reduce((a, c) => a + c, 0), owers = bals.filter((c) => c > 0).length;
    $("#k-owe").textContent = money(owedAll);
    chip("#k-owe-c", owers ? `${owers} ${owers === 1 ? "tenant" : "tenants"}` : "All paid", owers ? "bad" : "ok");

    // Tickets
    if (wo) {
      const open = wo.rows.filter((t) => !t.is_sample);
      const urgent = open.filter((t) => t.priority === "Urgent").length;
      $("#k-tix").textContent = String(open.length);
      chip("#k-tix-c", urgent ? `${urgent} urgent` : "None urgent", urgent ? "bad" : "mute");
    }

    // Moving out
    if (ros) {
      const outs = ros.units.filter((u) => !u.vacant && u.move_out && u.move_out >= ros.today && window.showBuilding(u.property)).sort((a, b) => a.move_out.localeCompare(b.move_out));
      $("#k-out").textContent = String(outs.length);
      chip("#k-out-c", outs.length ? `Next ${short(outs[0].move_out)}` : "None planned", outs.length ? "due" : "mute");
    }

    const shown = new Set(rows.map((r) => r.property));
    chart((bal.month_pays || []).filter((p) => shown.has(p.property)), bal.today, due);

    // By building
    const groups = new Map();
    for (const r of rows) { const b = street(r.property); const g = groups.get(b) || { due: 0, got: 0, n: 0, owe: 0 };
      g.due += r.rent_cents; g.got += Math.min(r.paid_month_cents, r.rent_cents); g.n += 1; if (left(r) > 0) g.owe += 1; groups.set(b, g); }
    const ul = $("#bldg"); ul.textContent = ""; $("#bldg-empty").hidden = groups.size > 0;
    for (const [b, g] of [...groups.entries()].sort((x, y) => window.byPurchase(x[0], y[0]))) {
      const li = el("li", "db"); const top = el("div", "db-top");
      top.append(el("span", "db-name", b), el("span", "db-amt", `${money(g.got)} of ${money(g.due)}`));
      const bar = el("div", "db-bar"); const fill = el("i"); fill.style.width = `${g.due ? Math.round((g.got / g.due) * 100) : 0}%`; bar.append(fill);
      li.append(top, bar, el("span", "db-sub", g.owe ? `${g.owe} of ${g.n} still owe` : `All ${g.n} paid`));
      ul.append(li);
    }

    // Still owe (top 6)
    const late = $("#late"); late.textContent = "";
    $("#late-empty").hidden = !!owe.length;
    owe.slice(0, 6).forEach((r) => {
      const a = el("a", "dl"); a.href = `/rent?p=${encodeURIComponent(r.property)}&u=${encodeURIComponent(r.unit)}`;
      const who = el("span", "dl-who"); who.append(el("b", null, r.tenant), el("span", null, `${street(r.property)} · ${r.unit}`));
      a.append(who, el("span", r.paid_month_cents ? "dl-amt part" : "dl-amt", r.paid_month_cents ? `${money(left(r))} left` : money(left(r))));
      const li = el("li"); li.append(a); late.append(li);
    });
    if (owe.length > 6) { const li = el("li"); const a = el("a", "dl more", `See all ${owe.length}`); a.href = "/owes"; li.append(a); late.append(li); }

    // Payouts
    const po = $("#po"); po.textContent = "";
    const payouts = (portal && portal.payouts) || [];
    $("#po-empty").hidden = !!payouts.length;
    payouts.slice(0, 4).forEach((x) => {
      const li = el("li", "dp");
      const d = new Date(x.arrival_date + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" });
      const who = el("span", "dl-who"); who.append(el("b", null, d), el("span", null, `${money2(x.gross_cents)} paid in · ${money2(x.fee_cents)} Stripe fees${x.refund_cents ? ` · ${money2(x.refund_cents)} refunds` : ""}`));
      li.append(who, el("span", x.status === "paid" ? "dl-amt ok" : "dl-amt part", money2(x.amount_cents)));
      po.append(li);
    });
  }
  load();
  document.addEventListener("visibilitychange", () => { if (!document.hidden) load(); });
})();
