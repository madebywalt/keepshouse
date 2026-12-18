/* Keeps House — Buildings: every building with its units, who owes and open tickets; tap one for its tenants and issues. */
(() => {
  "use strict";
  const $ = (s) => document.querySelector(s);
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const street = (p) => p.replace(/\s+-\s+COM$/i, "");
  const money = (c) => "$" + (c / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const ago = (iso) => { const d = Math.max(0, Math.round((Date.now() - new Date(iso)) / 864e5)); return d === 0 ? "today" : d === 1 ? "1 day" : `${d} days`; };
  let units = [], tickets = [], allUnits = [];
  const m0 = (c) => "$" + Math.round(c / 100).toLocaleString("en-US");
  // A meta line that only breaks between items, never inside one.
  const meta = (cls, parts) => { const sp = el("span", cls); parts.forEach((p, i) => { if (i) sp.append(" "); sp.append(el("span", "nw", i ? `· ${p}` : p)); }); return sp; };

  async function load() {
    const [r, w] = await Promise.all([
      fetch("/api/roster", { credentials: "same-origin", cache: "no-store" }).then((x) => x.json()),
      fetch("/api/work-orders", { credentials: "same-origin", cache: "no-store" }).then((x) => x.json())
    ]).catch(() => [null, null]);
    if (!r || !w) { $("#sub").textContent = "Couldn't load buildings."; return; }
    await (window.BUILDINGS_READY || Promise.resolve());
    allUnits = r.units;
    units = r.units.filter((u) => window.showBuilding(u.property));
    tickets = (w.rows || []).filter((t) => !t.is_sample && window.showBuilding(t.property));
    route();
  }
  // One building per street address (a building's commercial units share its address).
  function groups() {
    const g = new Map();
    for (const u of units) { const b = street(u.property); if (!g.has(b)) g.set(b, { name: b, units: [], tickets: [] }); g.get(b).units.push(u); }
    for (const t of tickets) { const b = street(t.property); if (!g.has(b)) g.set(b, { name: b, units: [], tickets: [] }); g.get(b).tickets.push(t); }
    return [...g.values()].sort((a, b) => window.byPurchase(a.name, b.name));
  }
  const stats = (b) => {
    const occ = b.units.filter((u) => !u.vacant);
    const used = b.units.filter(isOccupied).length;
    const owe = occ.reduce((a, u) => a + Math.max(0, u.owed_cents || 0), 0);
    return { n: b.units.length, vacant: b.units.length - used, owe, owing: occ.filter((u) => (u.owed_cents || 0) > 0).length,
      tix: b.tickets.length, urgent: b.tickets.filter((t) => t.priority === "Urgent").length, out: occ.filter((u) => u.move_out).length,
      next: (occ.filter((u) => u.move_out).map((u) => u.move_out).sort()[0] || "") && new Date(occ.filter((u) => u.move_out).map((u) => u.move_out).sort()[0] + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" }) };
  };

  function route() {
    const want = new URLSearchParams(location.search).get("b");
    const all = groups(), one = want && all.find((b) => b.name === want);
    $("#bl-list").hidden = !!one; $("#bl-one").hidden = !one;
    document.querySelector(".bl-back")?.remove(); document.querySelector(".bl-edit")?.remove();
    if (one) renderOne(one); else renderList(all);
    window.scrollTo(0, 0);
  }

  function renderList(all) {
    $("#bl-title").textContent = "Buildings"; document.title = "Buildings · Keeps House";
    const tot = all.reduce((a, b) => { const s = stats(b); a.n += s.n; a.v += s.vacant; a.t += s.tix; return a; }, { n: 0, v: 0, t: 0 });
    $("#sub").textContent = `${all.length} buildings · ${tot.n} units · ${tot.v} vacant · ${tot.t} open tickets`;
    const box = $("#bl-list"); box.textContent = "";
    // Portfolio at a glance.
    const everyU = all.flatMap((b) => b.units), occU = everyU.filter((u) => !u.vacant), usedN = everyU.filter(isOccupied).length;
    const rollAll = occU.reduce((a, u) => a + (u.rent_cents || 0), 0), oweAll = occU.reduce((a, u) => a + Math.max(0, u.owed_cents || 0), 0);
    const owingN = occU.filter((u) => (u.owed_cents || 0) > 0).length, workAll = everyU.filter((u) => !isOccupied(u) && u.space_status === "needs_work").length;
    const tixAll = all.reduce((a, b) => a + b.tickets.length, 0), urgAll = all.reduce((a, b) => a + b.tickets.filter((t) => t.priority === "Urgent").length, 0);
    const emptyN = everyU.length - usedN;
    box.append(UT.stats([
      { label: "Rent roll", value: m0(rollAll), sub: `a month · ${occU.filter((u) => u.rent_cents > 0).length} paying`, icon: "in", tone: "in" },
      { label: "Vacancy", value: `${everyU.length ? Math.round((emptyN / everyU.length) * 100) : 0}%`, sub: `${emptyN} of ${everyU.length} empty${workAll ? ` · ${workAll} need work` : ""}`, icon: "vac", tone: emptyN ? "due" : "in" },
      { label: "Balance owed", value: m0(oweAll), sub: owingN ? `${owingN} tenant${owingN === 1 ? "" : "s"}` : "All paid", icon: "owe", tone: oweAll ? "bad" : "in", valCls: oweAll ? "bad" : "" },
      { label: "Open tickets", value: String(tixAll), sub: urgAll ? `${urgAll} urgent` : "None urgent", icon: "tool", tone: urgAll ? "bad" : "mute" }
    ]));
    const { card, table } = UT.card("Buildings", `${tot.n - tot.v} of ${tot.n} occupied`, ["Building", "Spaces", "Status", "Rent roll / mo#", "Balance owed#", "Tickets", "Moving out"]);
    for (const b of all) {
      const s = stats(b), href = `/buildings?b=${encodeURIComponent(b.name)}`, nm = window.buildingName(b.name);
      const occ = b.units.filter((u) => !u.vacant), roll = occ.reduce((a, u) => a + (u.rent_cents || 0), 0), paying = occ.filter((u) => u.rent_cents > 0).length;
      const sui = b.units.filter((u) => u.kind === "commercial").length, res = s.n - sui;
      const work = b.units.filter((u) => !isOccupied(u) && u.space_status === "needs_work").length;
      const tr = el("tr", "ut-row"); const go = () => { history.pushState(null, "", href); route(); };
      tr.addEventListener("click", (e) => { e.preventDefault(); go(); });
      tr.append(UT.two(nm, nm !== b.name ? b.name : "", null, href),
        UT.two(`${s.n} space${s.n === 1 ? "" : "s"}`, [res ? `${res} unit${res === 1 ? "" : "s"}` : "", sui ? `${sui} suite${sui === 1 ? "" : "s"}` : ""].filter(Boolean).join(" · ")),
        s.vacant ? (() => { const td = UT.chip(`${s.vacant} vacant`, "due"); if (work) td.append(el("span", "ut-sub", `${work} need work`)); return td; })() : UT.chip("Full", "ok"),
        UT.two(money(roll), `${paying} paying`, "num"),
        UT.two(s.owe ? money(s.owe) : "Paid up", s.owing ? `${s.owing} tenant${s.owing === 1 ? "" : "s"}` : "", `num${s.owe ? " ut-bad" : ""}`),
        UT.two(s.tix ? String(s.tix) : "None", s.urgent ? `${s.urgent} urgent` : ""),
        UT.two(s.out ? `${s.out}` : "–", s.out ? `next ${s.next}` : ""));
      table.append(tr);
    }
    box.append(card);
  }

  async function post(path, body) {
    const res = await fetch(path, { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const out = await res.json().catch(() => ({})); if (!res.ok) throw new Error(out.error || "Couldn't save."); return out;
  }
  async function editBuilding(b) {
    let dlg = document.getElementById("bl-dlg");
    if (!dlg) { dlg = el("dialog", "side-dlg"); dlg.id = "bl-dlg"; document.body.append(dlg); dlg.addEventListener("click", (e) => { if (e.target === dlg) dlg.close(); }); }
    dlg.textContent = "";
    const head = el("div", "sd-head"); head.append(el("h2", "sd-title", "Edit building"));
    const x = el("button", "sd-x", "×"); x.type = "button"; x.setAttribute("aria-label", "Close"); x.addEventListener("click", () => dlg.close()); head.append(x);
    const body = el("div", "sd-body");
    const field = (label, value, help, ph) => { const l = el("label", "lz-f"); l.append(el("span", null, label)); const i = el("input"); i.value = value || ""; if (ph) i.placeholder = ph; i.autocomplete = "off"; l.append(i); if (help) l.append(el("small", "sd-help", help)); body.append(l); return i; };
    const own = await fetch(`/api/building/owner?${new URLSearchParams({ b: b.name })}`, { credentials: "same-origin" }).then((r) => r.json()).catch(() => ({}));
    const fName = field("Building name", window.BUILDING_NAMES[b.name] || "", "Shown instead of the address. Leave blank to show the address.", "e.g. Maple Court");
    const fAddr = field("Street address", b.name, "Changing it updates every tenant, payment, ticket and record for this building.");
    const fOwner = field("Owned by", own.set ? own.owners[0] : "", own.set ? "" : (own.owners && own.owners.length ? `From the parcel records: ${own.owners.join(", ")}. Type to change it.` : "Who owns the building, for reports."), own.owners && own.owners.length ? own.owners.join(", ") : "e.g. 123 Main St LLC");
    // Owners from Contacts are offered as you type; picking one links the building to that owner.
    const owners = await fetch("/api/contacts", { credentials: "same-origin" }).then((r) => r.json()).then((o) => (o.contacts || []).filter((c) => c.kind === "owner")).catch(() => []);
    const odl = el("datalist"); odl.id = "bl-owners"; owners.forEach((o) => odl.append(new Option(o.name))); body.append(odl); fOwner.setAttribute("list", "bl-owners");
    const err = el("p", "t-err"); const save = el("button", "t-btn t-done", "Save building"); save.type = "button";
    save.addEventListener("click", async () => {
      err.textContent = ""; save.disabled = true; save.textContent = "Saving…";
      try {
        const oc = owners.find((o) => o.name.toLowerCase() === fOwner.value.trim().toLowerCase());
        const out = await post("/api/buildings/save", { property: b.name, name: fName.value, owner: fOwner.value, owner_id: oc ? oc.id : null, address: fAddr.value });
        try { localStorage.removeItem("landlord.buildings"); } catch (e) {}
        location.href = `/buildings?b=${encodeURIComponent(out.property)}`;
      } catch (e) { err.textContent = e.message; save.disabled = false; save.textContent = "Save building"; }
    });
    body.append(err, save);
    // Spaces: add a unit or suite; remove an empty one that has never had a tenant.
    body.append(el("h3", "sd-sub", "Spaces"));
    const list = el("ul", "sd-spaces");
    const mine = allUnits.filter((u) => street(u.property) === b.name).sort((p, q) => ((p.kind === "commercial" ? "0" : "1") + p.unit.replace(/\d+/, (n) => n.padStart(3, "0"))).localeCompare((q.kind === "commercial" ? "0" : "1") + q.unit.replace(/\d+/, (n) => n.padStart(3, "0"))));
    for (const u of mine) {
      const li = el("li"); li.append(el("span", null, u.unit), el("small", null, u.vacant ? (u.company ? u.company : "Empty") : u.tenant));
      if (u.vacant && !u.company) { const rm = el("button", "link-btn sd-rm", "Remove"); rm.type = "button";
        rm.addEventListener("click", async () => { if (!confirm(`Remove ${u.unit} from ${b.name}? Only empty spaces with no history can be removed.`)) return;
          try { await post("/api/buildings/space/remove", { property: u.property, unit: u.unit }); li.remove(); await load(); } catch (e) { err2.textContent = e.message; } });
        li.append(rm); }
      list.append(li);
    }
    body.append(list);
    const add = el("div", "sd-add"); const kind = el("select"); kind.append(new Option("Unit", "unit"), new Option("Suite", "suite"));
    const num = el("input"); num.placeholder = "Number"; num.inputMode = "text"; num.maxLength = 6;
    const ab = el("button", "t-btn", "Add space"); ab.type = "button"; const err2 = el("p", "t-err");
    ab.addEventListener("click", async () => { err2.textContent = ""; try { await post("/api/buildings/space", { property: b.name, kind: kind.value, number: num.value }); await load(); editBuilding(groups().find((g) => g.name === b.name) || b); } catch (e) { err2.textContent = e.message; } });
    add.append(kind, num, ab); body.append(add, err2);
    dlg.append(head, body);
    if (!dlg.open) dlg.showModal();
  }

  function renderOne(b) {
    const s = stats(b);
    $("#bl-title").textContent = window.buildingName(b.name); document.title = `${window.buildingName(b.name)} · Keeps House`;
    $("#sub").textContent = [window.buildingName(b.name) !== b.name ? b.name : null, `${s.n} spaces · ${s.vacant} vacant`].filter(Boolean).join(" · ");
    // Who owns it (owner on record from the parcels), for reports and owner statements.
    fetch(`/api/building/owner?${new URLSearchParams({ b: b.name })}`, { credentials: "same-origin" }).then((r) => r.json()).then((o) => {
      const who = (o.owners || []).join(", ") || o.entity;
      if (who && $("#bl-title").textContent === window.buildingName(b.name)) $("#sub").textContent = [window.buildingName(b.name) !== b.name ? b.name : null, `Owned by ${who}`, `${s.n} spaces · ${s.vacant} vacant`].filter(Boolean).join(" · ");
    }).catch(() => {});
    const box = $("#bl-one"); box.textContent = "";
    const back = el("a", "bl-back"); back.href = "/buildings";
    back.innerHTML = '<svg viewBox="0 0 13 22" aria-hidden="true"><path d="M11 2 2 11l9 9"/></svg><span>All buildings</span>';
    back.addEventListener("click", (e) => { e.preventDefault(); history.pushState(null, "", "/buildings"); route(); });
    // Four facts at a glance.
    const occ = b.units.filter((u) => !u.vacant), roll = occ.reduce((a, u) => a + (u.rent_cents || 0), 0), paying = occ.filter((u) => u.rent_cents > 0).length;
    const work = b.units.filter((u) => !isOccupied(u) && u.space_status === "needs_work").length;
    const vpct = s.n ? Math.round((s.vacant / s.n) * 100) : 0;
    // The whole balance owed (not just this month's rent), so it can differ from the Dashboard's month view.
    const tiles = UT.stats([
      { label: "Rent roll", value: m0(roll), sub: `a month · ${paying} paying`, icon: "in", tone: "in" },
      { label: "Vacancy", value: `${vpct}%`, sub: s.vacant ? `${s.vacant} of ${s.n} empty${work ? ` · ${work} need work` : ""}` : "Full", icon: "vac", tone: s.vacant ? "due" : "in" },
      { label: "Balance owed", value: m0(s.owe), sub: s.owing ? `${s.owing} tenant${s.owing === 1 ? "" : "s"}` : "All paid", icon: "owe", tone: s.owe ? "bad" : "in", valCls: s.owe ? "bad" : "" },
      { label: "Open tickets", value: String(s.tix), sub: s.urgent ? `${s.urgent} urgent` : "None urgent", icon: "tool", tone: s.urgent ? "bad" : "mute" }
    ]);
    // Back link sits above the building's title.
    document.querySelector(".head").prepend(back);
    // Edit the building (far right of the title): name, address, owner and its spaces.
    document.querySelector(".bl-edit")?.remove();
    const eb = el("button", "t-btn bl-edit", "Edit building"); eb.type = "button"; eb.addEventListener("click", () => editBuilding(b));
    document.querySelector(".head").append(eb);
    box.append(tiles);
    // Money for this building: the hero on top, costs and the rest further down.
    const route = window.finRoute && window.finRoute(b.name);
    if (route) box.append(window.finFrame("building-top", route));
    // Post an alert to everyone in this building's rent portal.
    const ab = el("div", "bl-acts"); const aa = el("a", "t-btn", "Alert this building"); aa.href = `/alerts?b=${encodeURIComponent(b.name)}`; ab.append(aa); box.append(ab);
    // Suites (commercial) and units (residential): who rents each, what they owe, and their open tickets.
    const tixFor = (u) => b.tickets.filter((t) => t.unit === u.unit && street(t.property) === b.name);
    const daysSince = (d) => Math.max(0, Math.round((Date.now() - new Date(d + "T12:00:00").getTime()) / 864e5));
    const sorted = [...b.units].sort((x, y) => x.unit.localeCompare(y.unit, undefined, { numeric: true }));
    // Units table, layout: suites first, then units; the row opens the space, the name opens the tenant.
    const order = (u) => (u.kind === "commercial" ? "0" : "1") + u.unit.replace(/\d+/, (n) => n.padStart(3, "0"));
    const rowsU = [...b.units].sort((x, y) => (order(x) < order(y) ? -1 : 1));
    const occN = rowsU.filter(isOccupied).length;
    const uc = el("div", "card ut-card");
    const uh = el("div", "rp-head"); uh.append(el("h2", "ut-title", "Units"), el("span", "rp-sum", `${occN} of ${rowsU.length} occupied`)); uc.append(uh);
    const uw = el("div", "rp-wrap"); const ut = el("table", "ut");
    const hr2 = el("tr"); ["Unit", "Tenant", "Status", "Rent / mo", "Market rent", "Vacant since", "Notes"].forEach((h, i) => hr2.append(el("th", i >= 3 && i <= 4 ? "num" : null, h))); ut.append(hr2);
    const dl = (d) => new Date(d + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
    const two = (main, sub, cls) => { const td = el("td", cls); td.append(el("span", "ut-main", main)); if (sub) td.append(el("span", "ut-sub", sub)); return td; };
    for (const u of rowsU) {
      const k = encodeURIComponent(`${u.property}|${u.unit}`), unitHref = `/unit?u=${k}`;
      const tr = el("tr", "ut-row"); tr.addEventListener("click", (e) => { if (!e.target.closest("a")) location.href = unitHref; });
      const kind = u.kind === "commercial" ? "Commercial" : `Residential${u.beds != null ? ` · ${u.beds === 0 ? "Studio" : `${u.beds} bd`}${u.baths != null ? ` / ${u.baths} ba` : ""}` : ""}`;
      const c0 = el("td"); const ua = el("a", "ut-main ut-link", u.unit); ua.href = unitHref; c0.append(ua, el("span", "ut-sub", kind)); tr.append(c0);
      const c1 = el("td");
      if (!u.vacant) { const ta = el("a", "ut-main ut-link", u.tenant); ta.href = `/tenant?u=${k}`; c1.append(ta); if (u.company) c1.append(el("span", "ut-sub", u.company)); }
      else c1.append(el("span", "ut-main", u.company || "–"));
      tr.append(c1);
      const occupied = isOccupied(u);
      const [stTxt, stCls] = !occupied ? (u.space_status === "needs_work" ? ["Needs work", "due"] : ["Ready to rent", "bad"]) : u.vacant && u.company ? ["Own use", "ok"] : u.move_out ? ["Moving out", "due"] : ["Occupied", "ok"];
      const c2 = el("td"); c2.append(el("span", `kc ${stCls}`, stTxt)); tr.append(c2);
      const rent = occupied ? (u.vacant ? 0 : u.rent_cents) : u.asking_rent_cents;
      tr.append(two(rent == null ? "–" : money(rent), occupied && rent === 0 ? "no charge" : !occupied && rent ? "asking" : (u.owed_cents > 0 ? `owes ${money(u.owed_cents)}` : ""), "num"));
      const under = occupied && u.market_rent_cents && rent != null && u.market_rent_cents > rent && rent > 0 ? `${money(u.market_rent_cents - rent)} under` : "";
      tr.append(two(u.market_rent_cents ? money(u.market_rent_cents) : "–", under, "num"));
      tr.append(!occupied && u.vacant_since ? two(dl(u.vacant_since), `${daysSince(u.vacant_since)} days`) : two("–"));
      const tk = tixFor(u);
      tr.append(two(u.unit_notes || "–", tk.length ? `${tk.length} open ticket${tk.length === 1 ? "" : "s"}` : "", "ut-notes"));
      ut.append(tr);
    }
    uw.append(ut); uc.append(uw); box.append(uc); UT.label(ut);
    // Utilities that serve this building (from Contacts): the outage line one tap away.
    const uCard = el("div", "card ut-card"); const uHead = el("div", "rp-head"); uHead.append(el("h2", "ut-title", "Utilities")); uCard.append(uHead); box.append(uCard);
    fetch("/api/contacts", { credentials: "same-origin", cache: "no-store" }).then((r) => r.json()).then((o) => {
      const mine = (o.contacts || []).filter((c) => c.kind === "utility" && (c.serves || []).some((p) => street(p) === b.name));
      const add = el("a", "t-btn", mine.length ? "Edit in Contacts" : "Add utilities"); add.href = "/contacts#utility"; uHead.append(add);
      if (!mine.length) { uCard.append(el("p", "rp-note", "No utilities linked yet. Add them in Contacts and pick this building.")); return; }
      const ul = el("ul", "bu-list");
      for (const c of mine) {
        const li = el("li"); const who = el("div"); who.append(el("span", "ut-main", c.name), el("span", "bu-svc", [c.trade, c.phone && fmtPhone(c.phone)].filter(Boolean).join(" · ")));
        const acts = el("div", "bu-acts");
        if (c.phone) { const call = el("a", "t-btn", "Call"); call.href = `tel:${c.phone.replace(/[^\d+]/g, "")}`; acts.append(call); }
        if (c.website) { const w = el("a", "t-btn", "Website"); w.href = c.website; w.target = "_blank"; w.rel = "noopener"; acts.append(w); }
        li.append(who, acts); ul.append(li);
      }
      uCard.append(ul);
    }).catch(() => uCard.append(el("p", "rp-note", "Couldn't load utilities.")));
    // Rent received by month.
    box.append(el("h2", "sec", "Rent payments"));
    const rp = el("div", "card rp-card"); rp.append(el("p", "rp-note", "Loading…")); box.append(rp);
    fetch(`/api/building/rent?${new URLSearchParams({ b: b.name })}`, { credentials: "same-origin", cache: "no-store" }).then((r) => r.json()).then((g) => {
      rp.textContent = "";
      const short = (ym) => new Date(ym + "-15T12:00:00Z").toLocaleDateString("en-US", { month: "short", timeZone: "UTC" }) + " '" + ym.slice(2, 4);
      const k = (c) => (c == null ? "·" : "$" + Math.round(c / 100).toLocaleString("en-US"));
      const total = g.rows.reduce((a, r) => a + Object.values(r.cells).reduce((x, c) => x + (c || 0), 0), 0);
      const head = el("div", "rp-head"); head.append(el("p", "rp-note", "Rent received by month. A dot means nothing is recorded, not that it was missed."), el("span", "rp-sum", `${money(total)} recorded, last 12 months`));
      const recA = el("a", "t-btn", "Record payment"); recA.href = "/rent"; head.append(recA); rp.append(head);
      const wrap = el("div", "rp-wrap"); const t = el("table", "rp");
      const hr = el("tr"); hr.append(el("th", "rp-u", "Space")); g.months.forEach((m) => hr.append(el("th", null, short(m)))); hr.append(el("th", "rp-t", "12 mo")); t.append(hr);
      const order = (u) => (u.startsWith("Suite") ? "0" : "1") + u.replace(/\d+/, (n) => n.padStart(3, "0"));
      const cols = Object.fromEntries(g.months.map((m) => [m, 0]));
      for (const r of [...g.rows].sort((a, c) => (order(a.unit) < order(c.unit) ? -1 : 1))) {
        const tr = el("tr"); tr.append(el("td", "rp-u", r.unit)); let sum = 0;
        for (const m of g.months) {
          const c = r.cells[m]; sum += c || 0; cols[m] += c || 0;
          const td = el("td", c == null ? "rp-dot" : "rp-v", k(c));
          const its = r.items.filter((p) => p.month === m);
          if (its.length) td.title = its.map((p) => `$${(p.amount_cents / 100).toLocaleString("en-US")}${p.paid_on ? ` paid ${p.paid_on}` : ""}${p.tenant ? ` · ${p.tenant}` : ""}${p.source ? ` · ${p.source}` : ""}${p.notes ? ` · ${p.notes}` : ""}`).join("\n");
          tr.append(td);
        }
        tr.append(el("td", "rp-t", k(sum))); t.append(tr);
      }
      const fr = el("tr", "rp-foot"); fr.append(el("td", "rp-u", "Collected")); g.months.forEach((m) => fr.append(el("td", cols[m] ? "rp-v" : "rp-dot", k(cols[m])))); fr.append(el("td", "rp-t", k(total))); t.append(fr);
      wrap.append(t); rp.append(wrap);
    }).catch(() => { rp.textContent = "Couldn't load rent payments."; });
    if (route) box.append(window.finFrame("building", route));
    // Open tickets for the building, newest first, urgent on top.
    box.append(el("h2", "sec", "Open tickets"));
    const tl = el("ul", "tlist");
    const pr = { Urgent: 0, High: 1, Normal: 2, Low: 3 };
    const list = [...b.tickets].sort((x, y) => (pr[x.priority] ?? 2) - (pr[y.priority] ?? 2) || (x.opened_at < y.opened_at ? 1 : -1));
    if (!list.length) tl.append(el("li", "empty", "No open tickets."));
    for (const t of list) {
      const li = el("li"); const a = el("a", `trow bl-tix ${t.priority === "Urgent" ? "l-now" : ""}`); a.href = `/ticket?id=${encodeURIComponent(t.id)}`;
      const top = el("span", "t-top"); top.append(el("i", "t-dot"), el("span", "t-where", t.summary), el("span", "t-age", ago(t.opened_at)));
      a.append(top, meta("t-what", [t.unit || "Whole building", t.priority, ...(t.scheduled_start ? [`scheduled ${new Date(t.scheduled_start).toLocaleDateString("en-US", { month: "short", day: "numeric" })}`] : [])]));
      li.append(a); tl.append(li);
    }
    box.append(tl);
  }
  addEventListener("popstate", route);
  load();
})();
