/* Keeps House — one unit or suite: what it is (beds, baths, square feet, notes), who lives there now,
   who lived there before, and its repairs. */
(() => {
  "use strict";
  // Move-in form in a sheet over the unit page, building and unit filled in; saving closes it and the page updates.
  function moveInSheet(u) {
    if (!window.TNMoveIn) { location.href = `/tenants#${encodeURIComponent(`${u.property}|${u.unit}`)}`; return; }
    let dlg = document.getElementById("mv-dlg");
    if (!dlg) { dlg = document.createElement("dialog"); dlg.className = "side-dlg"; dlg.id = "mv-dlg"; document.body.append(dlg); dlg.addEventListener("click", (e) => { if (e.target === dlg) dlg.close(); }); }
    dlg.textContent = "";
    const head = document.createElement("div"); head.className = "sd-head";
    const h = document.createElement("h2"); h.className = "sd-title"; h.textContent = "Move in"; head.append(h);
    const x = document.createElement("button"); x.type = "button"; x.className = "sd-x"; x.textContent = "×"; x.setAttribute("aria-label", "Close"); x.addEventListener("click", () => dlg.close()); head.append(x);
    const body = document.createElement("div"); body.className = "sd-body";
    body.append(window.TNMoveIn(u, () => { dlg.close(); location.reload(); }));
    dlg.append(head, body); dlg.showModal();
  }
  const $ = (s) => document.querySelector(s);
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const street = (p) => p.replace(/\s+-\s+COM$/i, "");
  const money = (c) => "$" + (c / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const dlong = (d) => (d ? new Date(d.slice(0, 10) + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "");
  const key = new URLSearchParams(location.search).get("u") || "";
  const [property, unit] = key.split("|");
  const get = (u) => fetch(u, { credentials: "same-origin", cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  async function post(path, body) {
    const res = await fetch(path, { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify(body || {}) });
    const out = await res.json().catch(() => ({})); if (!res.ok) throw new Error(out.error || "Couldn't save."); return out;
  }
  const card = (title, extra) => { const c = el("section", "card tp-card"); const h = el("div", "tp-h"); h.append(el("h2", "tp-t", title)); if (extra) h.append(extra); c.append(h); return c; };
  const kpi = (k, n, chip, cls, sub, small) => {
    const a = el("div", "kpi"); a.append(el("span", "kpi-k", k), el("b", `kpi-n${small ? " sm" : ""}`, n));
    const s = el("span", "kpi-s"); if (sub) s.append(el("span", null, sub)); if (chip) s.append(el("i", `kc ${cls}`, chip)); a.append(s); return a;
  };
  // Meta line: each item stays on one line; the dots travel with their item.
  const meta = (items) => { const sm = el("small"); items.filter(Boolean).forEach((t, i) => sm.append(el("span", "nw", (i ? "· " : "") + t), document.createTextNode(" "))); return sm; };
  const beds = (n) => (n == null ? "–" : n === 0 ? "Studio" : `${n} bed${n === 1 ? "" : "s"}`);
  const baths = (n) => (n == null ? "" : `${n} bath${n === 1 ? "" : "s"}`);

  // Commercial suites have no bedrooms or bathrooms; residential spaces are units.
  let SUITE = /^(suite|ste\.?|c)\s*\d+/i.test(unit || "");
  let ALL = [];   // every space in the roster, for the rent suggestion
  // HUD Fair Market Rents by bedrooms 0-4. Example: FY2027, Pittsburgh, PA HUD Metro FMR Area. Replace with your
  // area's numbers from huduser.gov (Fair Market Rents), and update every October.
  // Where HUD publishes ZIP-level (Small Area) FMRs, add them as zip: { "<zip>": [0br, 1br, 2br] } and map buildings
  // to their ZIP in ZIP: { "<street address>": "<zip>" }.
  const HUD = { year: "FY2027", metro: [1075, 1146, 1389, 1773, 1925], zip: {} };
  const ZIP = {};
  let KIND = SUITE ? "suite" : "unit";
  async function load() {
    const b = street(property || "");
    const bHref = `/buildings?b=${encodeURIComponent(b)}`;
    $("#bar-back").href = bHref;
    $("#u-name").textContent = unit || "Unit"; $("#bar-title").textContent = unit || "Unit";
    const sub = $("#sub"); sub.textContent = "";
    const bl = el("a", "sub-link", b); bl.href = bHref; sub.append(bl);
    document.title = `${unit} · ${b} · Keeps House`;
    const [ros, one] = await Promise.all([get("/api/roster"), get(`/api/units/one?${new URLSearchParams({ property, unit })}`)]);
    const root = $("#u-root"); root.textContent = "";
    if (!ros || !one) { root.append(el("p", "empty", `Couldn't load this ${KIND}.`)); return; }
    ALL = ros.units || [];
    const u = ros.units.find((x) => x.property === property && x.unit === unit);
    if (!u) { root.append(el("p", "empty", `This ${KIND} isn't in the directory.`)); return; }
    const f = one.facts || {};
    if (f.kind) { SUITE = f.kind === "commercial"; KIND = SUITE ? "suite" : "unit"; }
    // Own use: no lease, a company uses the space (its own office, say), no rent; never counted as vacant.
    const own = u.vacant && !!f.company;
    const kp = el("div", "kpis");
    kp.append(
      own ? kpi("Status", "Own use", f.company, "mute", null, true) : kpi("Status", u.vacant ? "Vacant" : u.move_out ? "Moving out" : "Occupied", u.vacant ? (f.status === "needs_work" ? "Needs work" : "Ready to rent") : u.move_out ? `Out ${dlong(u.move_out)}` : null, u.vacant ? (f.status === "needs_work" ? "due" : "mute") : "due", null, true),
      kpi("Rent", u.vacant ? "–" : money(u.rent_cents), null, null, own ? "No rent" : u.vacant ? "No current lease" : SUITE ? (window.KHRent && KHRent.perYear(u.rent_cents, f.sqft) ? `a month · ${KHRent.perYear(u.rent_cents, f.sqft)}` : "a month") : (window.KHRent && KHRent.foot(u.rent_cents, f.sqft) ? `a month · ${KHRent.foot(u.rent_cents, f.sqft)}` : "a month")),
      ...(SUITE ? [] : [kpi("Layout", beds(f.beds), null, null, baths(f.baths), true)]),
      kpi("Size", f.sqft ? `${f.sqft.toLocaleString("en-US")} sq ft` : "–", null, null, null, true)
    );
    root.append(kp);
    const grid = el("div", "tp-grid"); const left = el("div", "tp-col"), right = el("div", "tp-col"); grid.append(left, right); root.append(grid);

    // Who lives here
    const now = card(SUITE ? "Who rents here" : "Who lives here"); const nl = el("ul", "tp-list"); const li = el("li", "tp-li");
    if (own) li.append(el("span", "tp-main", `Own use: ${f.company}`));
    else if (u.vacant) {
      li.append(el("span", "tp-main", "No one lives here now."));
      const mv = el("button", "t-btn t-done tp-movein", SUITE ? "Move a tenant in" : "Move someone in"); mv.type = "button";
      mv.addEventListener("click", () => moveInSheet(u)); li.append(mv);
    }
    else { const a = el("a", "tp-main tp-link"); a.href = `/tenant?u=${encodeURIComponent(key)}`; a.append(el("span", null, u.tenant), [u.move_in, u.phone].some(Boolean) ? meta([u.move_in && `Since ${dlong(u.move_in)}`, u.phone && fmtPhone(u.phone)]) : el("small", null, "Open their page"));
      li.append(a); if (u.owed_cents > 0) li.append(el("span", "tp-side num bad", `Owes ${money(u.owed_cents)}`)); }
    nl.append(li); now.append(nl); left.append(now);

    // About the apartment (editable)
    const edit = el("button", "tp-edit", "Edit"); edit.type = "button";
    const about = card(`About the ${KIND}`, edit); left.append(about);
    const showAbout = () => {
      about.querySelectorAll(".tp-dl, .tp-form").forEach((x) => x.remove()); edit.hidden = false;
      const dl = el("dl", "tp-dl");
      for (const [k, v] of [...(SUITE ? [] : [["Bedrooms", f.beds == null ? "–" : f.beds === 0 ? "Studio" : String(f.beds)], ["Bathrooms", f.baths == null ? "–" : String(f.baths)]]),
        ["Square feet", f.sqft ? f.sqft.toLocaleString("en-US") : "–"], ["Market rent", f.market_rent_cents ? (window.KHRent ? KHRent.line(f.market_rent_cents, f.sqft, SUITE) : `${money(f.market_rent_cents)} a month`) : "–"],
        ...(u.vacant && !own ? [["Condition", f.status === "needs_work" ? "Needs work" : "Ready to rent"], ["Asking rent", f.asking_rent_cents ? (window.KHRent ? KHRent.line(f.asking_rent_cents, f.sqft, SUITE) : `${money(f.asking_rent_cents)} a month`) : "–"], ["Empty since", f.vacant_since ? dlong(f.vacant_since) : "–"]] : []),
        ...(f.company ? [["Business", f.company]] : []), ["Notes", f.notes || "–"]]) {
        const r = el("div", "tp-r"); r.append(el("dt", null, k), el("dd", null, v)); dl.append(r);
      }
      if (f.updated_at) { const r = el("div", "tp-r tp-r-mute"); r.append(el("dt", null, "Last edited"), el("dd", null, dlong(f.updated_at))); dl.append(r); }
      about.append(dl);
    };
    const editAbout = () => {
      about.querySelectorAll(".tp-dl, .tp-form").forEach((x) => x.remove()); edit.hidden = true;
      const fm = el("form", "tp-form lz"); fm.noValidate = true;
      const inp = (label, value, opts = {}) => { const lab = el("label", "lz-f"); lab.append(el("span", null, label));
        const i = opts.area ? el("textarea") : el("input"); if (!opts.area) { i.type = opts.date ? "date" : "text"; if (!opts.date) i.inputMode = opts.mode || "decimal"; i.autocomplete = "off"; } else i.rows = 3;
        i.value = value == null ? "" : value; lab.append(i); if (opts.help) lab.append(el("small", "lz-help", opts.help)); if (opts.wide) lab.classList.add("wide"); fm.append(lab); return i; };
      const x = { ...(SUITE ? {} : { beds: inp("Bedrooms", f.beds, { help: "0 for a studio" }), baths: inp("Bathrooms", f.baths, { help: "1.5 for a half bath" }) }),
        sqft: inp("Square feet", f.sqft, { mode: "numeric" }), market: inp("Market rent ($ a month)", f.market_rent_cents == null ? "" : (f.market_rent_cents / 100).toFixed(0)),
        company: inp("Business name (optional)", f.company, { mode: "text", help: "The business that rents or uses this space" }),
        ...(u.vacant ? { asking: inp("Asking rent ($ a month)", f.asking_rent_cents == null ? "" : (f.asking_rent_cents / 100).toFixed(0)), vacant: inp("Empty since", f.vacant_since, { date: true }) } : {}), notes: inp("Notes", f.notes, { area: true, wide: true, help: SUITE ? "Use, utilities, signage, keys, anything worth knowing" : "Appliances, parking, keys, anything worth knowing" }) };
      // Commercial: market and asking rent can be typed as $ / sq ft / yr too.
      if (SUITE && window.KHRent) { const s = () => x.sqft.value; const a = KHRent.attach(x.market, s); if (a && x.company) { const cl = x.company.closest("label"); if (cl) requestAnimationFrame(() => cl.after(a.wrap)); } const b = x.asking ? KHRent.attach(x.asking, s) : null; x.sqft.addEventListener("input", () => { a && a.refresh(); b && b.refresh(); }); }
      // Suggested rent under the Market rent box: HUD's fair market rent for this many bedrooms, and what similar spaces rent for here.
      const hint = el("div", "rs-hint wide"); x.company.closest("label").after(hint);
      const usd = (d) => "$" + Math.round(d).toLocaleString("en-US");
      const med = (a) => { const s2 = [...a].sort((p, q) => p - q), m = s2.length >> 1; return s2.length % 2 ? s2[m] : (s2[m - 1] + s2[m]) / 2; };
      const use = (d) => { const b = el("button", "rs-use", `Use ${usd(d)}`); b.type = "button"; b.addEventListener("click", () => { x.market.value = String(Math.round(d)); x.market.dispatchEvent(new Event("input")); }); return b; };
      const line = (label, value, d) => { const r = el("p", "rs-line"); r.append(el("span", "rs-k", label), el("b", null, value)); r.append(d ? use(d) : el("span")); hint.append(r); };
      const drawHint = () => {
        hint.textContent = ""; hint.append(el("p", "rs-title", "Suggested rent"));
        const others = ALL.filter((o) => !(o.property === property && o.unit === unit) && o.rent_cents > 0 && !o.vacant);
        if (!SUITE) {
          const nb = x.beds && x.beds.value !== "" ? Math.round(Number(x.beds.value)) : null;
          if (nb == null || !(nb >= 0)) { hint.append(el("p", "rs-note", "Add the bedrooms to see a suggested rent.")); return; }
          const bi = Math.min(nb, 4), z = ZIP[property], zr = z && HUD.zip[z] && HUD.zip[z][bi];
          const label = nb === 0 ? "studio" : `${nb} bedroom${nb === 1 ? "" : "s"}`, kindOf = nb === 0 ? "studios" : `${nb}-bedroom units`;
          line(`HUD fair market rent, Pittsburgh area, ${label} (${HUD.year})`, usd(HUD.metro[bi]), HUD.metro[bi]);
          if (zr) line(`HUD fair market rent, ZIP ${z} (${HUD.year})`, usd(zr), zr);
          const same = others.filter((o) => o.kind !== "commercial" && o.beds === nb).map((o) => o.rent_cents / 100);
          if (same.length) line(`Your ${kindOf} (${same.length})`, same.length > 1 ? `${usd(Math.min(...same))}–${usd(Math.max(...same))}, typical ${usd(med(same))}` : usd(same[0]), med(same));
        } else {
          const sq = Number(x.sqft.value) || 0;
          const suites = others.filter((o) => o.kind === "commercial");
          const per = suites.filter((o) => o.sqft > 0).map((o) => o.rent_cents / 100 / o.sqft);
          if (sq && per.length) line(`Your suites, about ${usd(med(per) * 12).replace("$", "$")}/sq ft a year (${per.length})`, usd(med(per) * sq), med(per) * sq);
          else if (suites.length) { const r = suites.map((o) => o.rent_cents / 100); line(`Your suites (${r.length})`, r.length > 1 ? `${usd(Math.min(...r))}–${usd(Math.max(...r))}` : usd(r[0]), med(r)); }
          else hint.append(el("p", "rs-note", "No other rented suites to compare yet. HUD's fair market rents cover homes, not commercial space."));
        }
      };
      if (x.beds) x.beds.addEventListener("input", drawHint); x.sqft.addEventListener("input", drawHint); drawHint();
      // Empty space: ready to rent, or needs work first.
      const stl = el("label", "lz-f"); stl.append(el("span", null, "Condition")); const st = el("select");
      [["ready", "Ready to rent"], ["needs_work", "Needs work"]].forEach(([v, t]) => st.append(new Option(t, v))); st.value = f.status || "ready"; stl.append(st);
      if (u.vacant && !own) fm.insertBefore(stl, fm.firstChild);
      const err = el("p", "t-err"); const row = el("div", "tp-form-btns");
      const cancel = el("button", "t-btn", "Cancel"); cancel.type = "button"; cancel.addEventListener("click", showAbout);
      const save = el("button", "t-btn t-done", "Save"); save.type = "submit"; row.append(cancel, save); fm.append(err, row);
      fm.addEventListener("submit", async (e) => {
        e.preventDefault(); err.textContent = ""; save.disabled = true; save.textContent = "Saving…";
        try { await post("/api/units/facts", { property, unit, beds: SUITE ? f.beds : x.beds.value, baths: SUITE ? f.baths : x.baths.value, sqft: x.sqft.value, market_rent: x.market.value, company: x.company.value,
          status: u.vacant ? st.value : null, asking_rent: x.asking ? x.asking.value : (f.asking_rent_cents == null ? "" : f.asking_rent_cents / 100), vacant_since: x.vacant ? x.vacant.value : (f.vacant_since || ""), notes: x.notes.value }); await load(); }
        catch (ex) { err.textContent = ex.message; save.disabled = false; save.textContent = "Save"; }
      });
      about.append(fm); (x.beds || x.sqft).focus();
    };
    edit.addEventListener("click", editAbout); showAbout();

    // Tenant history
    const hist = card("Tenant history"); const hl = el("ul", "tp-list");
    const past = one.tenancies.filter((t) => t.status === "past" || !(u.tenant && t.tenant === u.tenant && t.status === "current"));
    if (!past.length) hl.append(el("li", "tp-none", "No past tenants recorded yet. History starts with move-outs done in Keeps House."));
    for (const t of past) {
      const r = el("li", "tp-li"); const m = el("span", "tp-main");
      m.append(el("span", null, t.tenant), meta([`${t.move_in ? dlong(t.move_in) : "?"} – ${t.move_out ? dlong(t.move_out) : "now"}`, t.rent_cents && `${money(t.rent_cents)} a month`]));
      r.append(m);
      if (t.final_balance_cents > 0) r.append(el("span", "tp-side num bad", `Owes ${money(t.final_balance_cents)}`));
      else if (t.final_balance_cents < 0) r.append(el("span", "tp-side num pos", `Credit ${money(-t.final_balance_cents)}`));
      hl.append(r);
    }
    hist.append(hl); right.append(hist);

    // Repairs
    const rep = card("Repairs"); const rl = el("ul", "tp-list");
    if (!one.tickets.length) rl.append(el("li", "tp-none", "No repairs on record."));
    for (const t of one.tickets) {
      const r = el("li", "tp-li");
      const m = t.is_open ? el("a", "tp-main tp-link") : el("span", "tp-main");
      if (t.is_open) m.href = `/ticket?id=${encodeURIComponent(t.id)}`;
      m.append(el("span", null, t.summary), meta([`Opened ${dlong(t.opened_at)}`, t.closed_at && `done ${dlong(t.closed_at)}`]));
      r.append(m);
      if (t.is_open) r.append(el("i", `kc ${t.priority === "Urgent" ? "bad" : "mute"}`, t.priority === "Urgent" ? "Urgent" : "Open"));
      rl.append(r);
    }
    rep.append(rl); right.append(rep);
  }
  load();
})();
