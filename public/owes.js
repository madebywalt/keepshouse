/* Keeps House — Who owes. Opens on this month: who has paid this month's rent, who's part paid, who hasn't.
   Rent collected in Keeps House this month counts toward it. Tap a tenant for their full running balance
   (starting balance + rent each 1st − rent collected), Collect, or to set that balance. */
(() => {
  "use strict";
  const $ = (s) => document.querySelector(s);
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const street = (p) => p.replace(/\s+-\s+COM$/i, "");
  const money = (c) => (c < 0 ? "−" : "") + "$" + (Math.abs(c) / 100).toLocaleString("en-US", { minimumFractionDigits: Math.abs(c) % 100 ? 2 : 0, maximumFractionDigits: 2 });
  const day = (iso) => new Date(iso + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" });
  let rows = [], today = "", filter = "unpaid";
  const openKeys = new Set();
  const keyOf = (r) => `${r.property}|${r.unit}`;
  const left = (r) => Math.max(0, r.rent_cents - r.paid_month_cents);
  const state = (r) => (r.paid_month_cents >= r.rent_cents ? "paid" : r.paid_month_cents > 0 ? "part" : "unpaid");

  async function load() {
    try {
      const res = await fetch("/api/balances", { credentials: "same-origin", cache: "no-store" });
      if (!res.ok || !(res.headers.get("content-type") || "").includes("json")) throw new Error(res.status);
      const body = await res.json(); today = body.today;
      // Only tenants with rent due this month.
      rows = body.rows.filter((r) => window.showBuilding(r.property) && r.rent_cents > 0)
        .sort((a, b) => (left(b) - left(a)) || window.byPurchase(street(a.property), street(b.property)) || a.unit.localeCompare(b.unit, undefined, { numeric: true }));
      render();
    } catch (e) { $("#sub").textContent = "Couldn't load rent. Pull down to try again."; }
  }

  function render() {
    const month = new Date(today + "T12:00:00").toLocaleDateString("en-US", { month: "long" });
    const due = rows.reduce((a, r) => a + r.rent_cents, 0);
    const got = rows.reduce((a, r) => a + Math.min(r.paid_month_cents, r.rent_cents), 0);
    const unpaid = rows.filter((r) => state(r) !== "paid"), paid = rows.filter((r) => state(r) === "paid");
    $("h1").textContent = `${month} rent`;
    document.querySelector(".appbar-title").textContent = `${month} rent`;
    $("#sub").textContent = `${money(got)} of ${money(due)} collected · ${unpaid.length} still owe`;
    // At a glance (stat tiles), like Buildings and Tenants.
    const m0 = (c) => (c < 0 ? "−" : "") + "$" + Math.round(Math.abs(c) / 100).toLocaleString("en-US");
    const leftAll = rows.reduce((a, r) => a + left(r), 0), owedSet = rows.filter((r) => r.set && r.owed_cents > 0), owedAll = owedSet.reduce((a, r) => a + r.owed_cents, 0);
    const pct = due ? Math.round((got / due) * 100) : 0;
    const ks = $("#ow-stats"); ks.textContent = "";
    ks.append(UT.stats([
      { label: `${month} rent`, value: m0(due), sub: `${rows.length} tenant${rows.length === 1 ? "" : "s"} paying`, icon: "due", tone: "mute" },
      { label: "Collected", value: m0(got), sub: `${pct}% · ${paid.length} paid in full`, icon: "in", tone: "in" },
      { label: `Left for ${month}`, value: m0(leftAll), sub: unpaid.length ? `${unpaid.length} still owe` : "Everyone's paid", icon: "owe", tone: leftAll ? "bad" : "in", valCls: leftAll ? "bad" : "" },
      { label: "Total owed", value: m0(owedAll), sub: owedSet.length ? `${owedSet.length} tenant${owedSet.length === 1 ? "" : "s"}, past months too` : "No back rent", icon: "people", tone: owedAll ? "due" : "mute" }
    ]));
    if (filter === "unpaid" && !unpaid.length) filter = "all";
    const pills = $("#pills"); pills.textContent = "";
    for (const [id, label, n] of [["unpaid", "Still owe", unpaid.length], ["paid", "Paid", paid.length], ["all", "All", rows.length]]) {
      const b = el("button", `pill p-${id === "unpaid" ? "now" : id}`); b.type = "button";
      b.append(el("span", null, label), el("b", null, String(n))); b.setAttribute("aria-pressed", String(filter === id));
      b.addEventListener("click", () => { filter = id; render(); }); pills.append(b);
    }
    const list = $("#list"); list.textContent = "";
    const shown = filter === "unpaid" ? unpaid : filter === "paid" ? paid : rows;
    $("#empty").hidden = !!shown.length; $("#empty").textContent = filter === "unpaid" ? `Everyone's paid ${month}.` : "Nobody here.";
    // One table per building, in the Units look.
    const byB = new Map();
    for (const r of shown) { const b = street(r.property); if (!byB.has(b)) byB.set(b, []); byB.get(b).push(r); }
    for (const b of [...byB.keys()].sort((x, y) => window.byPurchase(x, y))) {
      const rs = byB.get(b), nm = window.buildingName(b);
      const bdue = rs.reduce((a, r) => a + r.rent_cents, 0), bgot = rs.reduce((a, r) => a + Math.min(r.paid_month_cents, r.rent_cents), 0);
      const { card, table } = UT.card(nm !== b ? `${nm} · ${b}` : b, `${money(bgot)} of ${money(bdue)} collected`,
        ["Space", "Tenant", "Status", "Rent / mo#", "Paid this month#", "Left#", "Total owed#"], [12, 22, 13, 13, 14, 12, 14]);
      rs.sort((x, y) => x.unit.localeCompare(y.unit, undefined, { numeric: true })).forEach((r) => row(r, month).forEach((tr) => table.append(tr)));
      list.append(card);
    }
  }

  function row(r, month) {
    const st = state(r), k = encodeURIComponent(keyOf(r));
    const tr = el("tr", `ut-row ut-toggle s-${st}`);
    tr.append(UT.two(r.unit, "", null, `/unit?u=${k}`), UT.two(r.tenant, r.last_paid ? `last paid ${day(r.last_paid.on)}` : "", null, `/tenant?u=${k}`),
      UT.chip(st === "paid" ? "Paid" : st === "part" ? "Part paid" : "Not paid", st === "paid" ? "ok" : st === "part" ? "due" : "bad"),
      UT.two(money(r.rent_cents), "", "num"), UT.two(r.paid_month_cents ? money(r.paid_month_cents) : "–", "", "num"),
      UT.two(left(r) ? money(left(r)) : "–", "", `num${left(r) ? " ut-bad" : ""}`),
      UT.two(!r.set ? "Not set" : r.owed_cents < 0 ? `Credit ${money(-r.owed_cents)}` : r.owed_cents ? money(r.owed_cents) : "Paid up", "", `num${r.set && r.owed_cents > 0 ? " ut-bad" : r.set && r.owed_cents < 0 ? " ut-good" : ""}`));
    const more = el("tr", "ut-more"); const mtd = el("td"); mtd.colSpan = 7; more.append(mtd); more.hidden = !openKeys.has(keyOf(r));
    tr.setAttribute("aria-expanded", String(!more.hidden));
    tr.addEventListener("click", (e) => { if (e.target.closest("a")) return; more.hidden = !more.hidden; tr.setAttribute("aria-expanded", String(!more.hidden)); more.hidden ? openKeys.delete(keyOf(r)) : openKeys.add(keyOf(r)); });

    const body = el("div", "t-body");
    const math = el("dl", "o-math");
    const line = (k, v, cls) => { math.append(el("dt", cls || null, k), el("dd", cls || null, v)); };
    line(`${month} rent`, money(r.rent_cents));
    line(`Collected in ${month}`, r.paid_month_cents ? "−" + money(r.paid_month_cents) : "$0");
    line(`Left for ${month}`, money(left(r)), "total");
    body.append(math);
    if (r.set) {
      const all = el("dl", "o-math");
      const l2 = (k, v, cls) => { all.append(el("dt", cls || null, k), el("dd", cls || null, v)); };
      l2(`Owed on ${day(r.as_of)}`, money(r.opening_cents));
      if (r.months_charged) l2(`Rent since (${r.months_charged} × ${money(r.rent_cents)})`, "+" + money(r.rent_added_cents));
      if (r.paid_since_cents) l2(`Collected since (${r.payments_since})`, "−" + money(r.paid_since_cents));
      l2("Total owed", r.owed_cents < 0 ? `${money(-r.owed_cents)} credit` : money(r.owed_cents), "total");
      body.append(el("p", "t-label", "Full balance"), all);
      if (r.note) body.append(el("p", "t-raw", r.note));
    }
    if (r.last_paid) body.append(el("p", "t-meta", `Last paid ${day(r.last_paid.on)} · ${money(r.last_paid.amount_cents)} ${r.last_paid.method}`));

    const btns = el("div", "t-btns");
    const setBtn = el("button", "t-btn", r.set ? "Correct balance" : "Set full balance"); setBtn.type = "button";
    const collect = el("a", "t-btn t-done", "Collect"); collect.href = `/rent?p=${encodeURIComponent(r.property)}&u=${encodeURIComponent(r.unit)}`;
    btns.append(setBtn, collect);
    const form = el("div", "t-comp"); form.hidden = true;
    const lab = el("label", "o-lab", "Owes in total today, including anything from past months");
    const box = el("div", "money o-money"); box.append(el("span", null, "$"));
    const amt = el("input"); amt.inputMode = "decimal"; amt.placeholder = "0.00"; amt.autocomplete = "off"; box.append(amt);
    const note = el("input", "o-note"); note.placeholder = "Note (optional)"; note.maxLength = 200;
    const save = el("button", "submit t-save", "Save balance"); save.type = "button";
    const err = el("p", "t-err");
    form.append(lab, box, note, save, err);
    setBtn.addEventListener("click", () => { form.hidden = !form.hidden; if (!form.hidden) amt.focus(); });
    save.addEventListener("click", async () => {
      err.textContent = ""; save.disabled = true; save.textContent = "Saving…";
      try {
        const res = await fetch("/api/balances", { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" },
          body: JSON.stringify({ property: r.property, unit: r.unit, amount: amt.value, note: note.value }) });
        const out = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(out.error || "Couldn't save.");
        openKeys.add(keyOf(r)); await load();
      } catch (e) { err.textContent = e.message; save.disabled = false; save.textContent = "Save balance"; }
    });
    body.append(btns, form);
    mtd.append(body);
    return [tr, more];
  }

  load();
  document.addEventListener("visibilitychange", () => { if (!document.hidden) load(); });
})();
