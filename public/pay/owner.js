/* Owner view: sign in with an emailed link, then a read-only look at each building the owner owns. */
(() => {
  "use strict";
  const $ = (s) => document.querySelector(s);
  const VIEWS = ["v-login", "v-sent", "v-home"];
  const show = (id) => { VIEWS.forEach((v) => ($("#" + v).hidden = v !== id)); $("#loading").hidden = true; $("#out").hidden = id !== "v-home"; };
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  const money = (c) => "$" + (c / 100).toLocaleString("en-US", { minimumFractionDigits: c % 100 ? 2 : 0, maximumFractionDigits: 2 });
  const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const mon = (ym) => MON[Number(ym.slice(5, 7)) - 1];
  const monYear = (ym) => `${MON[Number(ym.slice(5, 7)) - 1]} ${ym.slice(0, 4)}`;
  async function api(path, body) {
    const res = await fetch(path, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {});
    const out = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(out.error || "Something went wrong. Try again in a minute.");
    return out;
  }
  let company = "your property manager";

  function stat(label, value, warn) {
    const d = el("div", "ow-stat" + (warn ? " warn" : ""));
    d.append(el("span", "ow-k", label), el("b", "ow-v", value));
    return d;
  }
  function building(b) {
    const t = el("section", "tile ow-b");
    const name = b.name && b.name !== b.property ? b.name : b.property;
    t.append(el("h2", null, name));
    if (name !== b.property) t.append(el("p", "muted", b.property));
    const stats = el("div", "ow-stats");
    stats.append(stat("Rented", `${b.occupied} of ${b.units.length}`), stat("Owed now", money(b.owed_cents), b.owed_cents > 0),
      stat("Open repairs", String(b.open_repairs)));
    t.append(stats);

    // Rent received by month, from the first month with any rent (the last 12 at most)
    const first = b.grid.months.findIndex((m) => b.grid.rows.some((r) => r.cells[m]));
    const g = { months: b.grid.months.slice(first < 0 ? b.grid.months.length - 1 : Math.min(first, b.grid.months.length - 1)), rows: b.grid.rows };
    t.append(el("h3", "ow-h", "Rent received by month"));
    const wrap = el("div", "ow-scroll"); wrap.tabIndex = 0; wrap.setAttribute("role", "region"); wrap.setAttribute("aria-label", `Rent received by month, ${name}`);
    const tbl = el("table", "ow-grid"), thead = el("thead"), hr = el("tr");
    hr.append(el("th", "u", "Unit"));
    // Two-digit year on the first month of each year, only when the months shown cross a year.
    const years = new Set(g.months.map((m) => m.slice(0, 4))).size > 1;
    g.months.forEach((m, i) => { const th = el("th", null, years && (i === 0 || m.endsWith("-01")) ? `${mon(m)} ${m.slice(2, 4)}` : mon(m)); th.title = monYear(m); hr.append(th); });
    thead.append(hr); tbl.append(thead);
    const tb = el("tbody"), tot = Object.fromEntries(g.months.map((m) => [m, 0]));
    g.rows.forEach((r) => {
      const tr = el("tr"); tr.append(el("th", "u", r.unit));
      g.months.forEach((m) => { const v = r.cells[m]; if (v) tot[m] += v; const td = el("td", v ? null : "none", v ? money(v) : "–"); tr.append(td); });
      tb.append(tr);
    });
    const tr = el("tr", "tot"); tr.append(el("th", "u", "Total"));
    g.months.forEach((m) => tr.append(el("td", null, tot[m] ? money(tot[m]) : "–")));
    tb.append(tr); tbl.append(tb); wrap.append(tbl); t.append(wrap);
    requestAnimationFrame(() => { wrap.scrollLeft = wrap.scrollWidth; });   // newest months in view on a phone

    // Units
    t.append(el("h3", "ow-h", "Units"));
    const ul = el("ul", "list ow-units");
    b.units.forEach((u) => {
      const li = el("li"), main = el("div", "ow-u");
      main.append(el("b", null, u.unit), el("span", "muted", u.tenant || "Empty"));
      const right = el("div", "ow-r");
      if (u.tenant) right.append(el("span", null, `${money(u.rent_cents)}/mo`));
      if (u.owed_cents > 0) right.append(el("span", "ow-owed", `Owes ${money(u.owed_cents)}`));
      li.append(main, right); ul.append(li);
    });
    t.append(ul);

    // Monthly rent file
    const f = el("form", "ow-file"); f.noValidate = true;
    const lab = el("label", "field"); lab.append(el("span", null, "Monthly rent file for this building"));
    const sel = el("select"); sel.setAttribute("aria-label", "Month");
    [...b.grid.months].reverse().forEach((m) => { const o = el("option", null, monYear(m)); o.value = m; sel.append(o); });
    if (sel.options.length > 1) sel.selectedIndex = 1;   // last full month
    lab.append(sel);
    const btn = el("button", "btn btn-line", "Download"); btn.type = "submit";
    const err = el("p", "err"); err.setAttribute("role", "alert");
    f.append(lab, btn, err);
    f.addEventListener("submit", async (e) => {
      e.preventDefault(); err.textContent = ""; btn.disabled = true;
      try {
        const res = await fetch(`/oapi/rent.csv?b=${encodeURIComponent(b.property)}&month=${sel.value}`);
        if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || "Couldn't make the file. Try again in a minute.");
        const blob = await res.blob(), a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = (/filename="([^"]+)"/.exec(res.headers.get("content-disposition") || "") || [])[1] || `rent-${sel.value}.csv`;
        document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
      } catch (x) { err.textContent = x.message; }
      finally { btn.disabled = false; }
    });
    t.append(f);
    return t;
  }

  function home(me) {
    const first = String(me.owner.name || "").trim().split(/\s+/)[0];
    $("#hello").textContent = first ? `Hi, ${first}.` : "Your buildings";
    const n = me.buildings.length;
    $("#where").textContent = n ? `${n} building${n === 1 ? "" : "s"} with ${company}` : `No buildings are linked to you yet. Ask ${company} to link them.`;
    $("#ask").textContent = company.replace(/\.$/, "");
    const box = $("#blds"); box.replaceChildren(...me.buildings.map(building));
    show("v-home");
  }

  $("#login-form").addEventListener("submit", async (e) => {
    e.preventDefault(); const err = $("#login-err"); err.textContent = "";
    const email = $("#email").value.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { err.textContent = "Enter your email address."; $("#email").focus(); return; }
    const btn = $("#login-btn"); btn.disabled = true; btn.textContent = "Sending…";
    try {
      await api("/oapi/login", { email });
      $("#sent-msg").textContent = `If ${email} is on file with ${company} as a building owner, a sign-in link is on its way. It works once, for 20 minutes.`;
      show("v-sent");
    } catch (x) { err.textContent = x.message; }
    finally { btn.disabled = false; btn.textContent = "Email me a link"; }
  });
  $("#again").addEventListener("click", () => { show("v-login"); $("#email").focus(); });
  $("#out").addEventListener("click", async () => { try { await api("/oapi/logout", {}); } catch {} location.replace("/owner"); });

  async function start() {
    const m = /^#t=([a-f0-9]{64})$/.exec(location.hash);
    if (location.hash) history.replaceState(null, "", location.pathname);
    let authErr = "";
    if (m) { try { await api("/oapi/auth", { token: m[1] }); } catch (x) { authErr = x.message; } }
    try {
      const me = await api("/oapi/me");
      if (me.company) company = me.company;
      $("#login-lede").textContent = `Type the email ${company} has for you. We'll send you a link to sign in.`;
      if (me.owner) return home(me);
    } catch (x) { authErr = authErr || x.message; }
    show("v-login"); $("#login-err").textContent = authErr;
  }
  start();
})();
