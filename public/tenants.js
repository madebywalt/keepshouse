/* Keeps House — Tenants: who lives where, move in, move-out date, move out, and letters (welcome, renewal, move-out). */
(() => {
  "use strict";
  const $ = (s) => document.querySelector(s);
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const street = (p) => p.replace(/\s+-\s+COM$/i, "");
  const money = (c) => "$" + (c / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const dlong = (d) => (d ? new Date(d + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }) : "");
  const dshort = (iso) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });
  // The Tenants tab opens on everyone by name; a link to one unit opens the building view.
  let data = null, filter = location.hash.length > 1 ? "all" : "people";
  const ONE = document.body.classList.contains("tn-one");   // tenant.html: one tenant's page
  const SET = !!document.getElementById("st-emails");          // settings.html: email templates only
  const EMBED = !ONE && !SET && !document.getElementById("list"); // unit.html: only the move-in form, in a sheet
  let afterMove = null;
  const open = new Set();

  // Opened from a building's unit row: open that unit and scroll to it (once).
  let jump = ONE ? "" : decodeURIComponent(location.hash.slice(1) || "");
  if (jump) open.add(jump);
  async function load() {
    const res = await fetch("/api/roster", { credentials: "same-origin", cache: "no-store" });
    if (!res.ok) { $("#sub").textContent = "Couldn't load tenants."; return; }
    data = await res.json();
    if (ONE) { window.TN.render(data); return; }
    if (SET) { renderTemplates(); return; }
    // Old links to a tenant (#property|unit) open the tenant's own page.
    if (jump) { const u = data.units.find((x) => `${x.property}|${x.unit}` === jump); if (u && !u.vacant) { location.replace(`/tenant?u=${encodeURIComponent(jump)}`); return; } }
    render();
  }
  async function post(path, body) {
    const res = await fetch(path, { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify(body || {}) });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(out.error || "Couldn't save.");
    return out;
  }
  const field = (box, label, opts = {}) => {
    const lab = el("label", "lz-f"); lab.append(el("span", null, label));
    let inp;
    if (opts.options) { inp = el("select"); opts.options.forEach(([v, t]) => inp.append(new Option(t, v))); }
    else if (opts.area) { inp = el("textarea"); inp.rows = opts.rows || 8; }
    else { inp = el("input"); inp.type = opts.type || "text"; if (opts.decimal) inp.inputMode = "decimal"; inp.autocomplete = "off"; }
    if (opts.value != null) inp.value = opts.value;
    if (opts.placeholder) inp.placeholder = opts.placeholder;
    lab.append(inp); box.append(lab); return inp;
  };
  const state = (u) => (!isOccupied(u) ? "vacant" : u.move_out ? "notice" : "in");

  function render() {
    const units = data.units.filter((u) => window.showBuilding(u.property))
      .sort((a, b) => window.byPurchase(street(a.property), street(b.property)) || a.unit.localeCompare(b.unit, undefined, { numeric: true }));
    const n = { all: units.length, in: units.filter(isOccupied).length, vacant: units.filter((u) => !isOccupied(u)).length, notice: units.filter((u) => state(u) === "notice").length };
    $("#sub").textContent = `${n.in} occupied · ${n.vacant} vacant · ${n.notice} moving out`;
    // At a glance (stat tiles), above the filters.
    const m0 = (c) => "$" + Math.round(c / 100).toLocaleString("en-US");
    const leased = units.filter((u) => !u.vacant), owe = leased.reduce((a, u) => a + Math.max(0, u.owed_cents || 0), 0), owing = leased.filter((u) => (u.owed_cents || 0) > 0).length;
    const outs = leased.filter((u) => u.move_out).map((u) => u.move_out).sort(), links = (data.onboarding || []).filter((o) => o.status === "sent" && !o.expired).length;
    const ksBox = $("#tn-stats"); ksBox.textContent = "";
    ksBox.append(UT.stats([
      { label: "Occupied", value: `${n.in} of ${n.all}`, sub: `${n.all ? Math.round((n.in / n.all) * 100) : 0}% · ${leased.length} on a lease`, icon: "people", tone: "in" },
      { label: "Empty spaces", value: String(n.vacant), sub: links ? `${links} welcome link${links === 1 ? "" : "s"} out` : "No welcome links out", icon: "vac", tone: n.vacant ? "due" : "in" },
      { label: "Balance owed", value: m0(owe), sub: owing ? `${owing} tenant${owing === 1 ? "" : "s"}` : "All paid", icon: "owe", tone: owe ? "bad" : "in", valCls: owe ? "bad" : "" },
      { label: "Moving out", value: String(n.notice), sub: outs.length ? `next ${dlong(outs[0])}` : "None planned", icon: "due", tone: n.notice ? "due" : "mute" }
    ]));
    const pills = $("#pills"); pills.textContent = "";
    for (const [id, label, c] of [["people", "All tenants", leased.length], ["all", "By building", n.all], ["vacant", "Vacant", n.vacant], ["notice", "Moving out", n.notice]]) {
      const b = el("button", "pill"); b.type = "button"; b.append(el("span", null, label), el("b", null, String(c)));
      b.setAttribute("aria-pressed", String(filter === id)); b.addEventListener("click", () => { filter = id; render(); }); pills.append(b);
    }
    const list = $("#list"); list.textContent = "";
    // Every tenant by name, with where they live, what they owe and whether they're on the rent portal.
    if (filter === "people") {
      // Sort: tap a column header, tap again to reverse; remembered on this device. Default Building · Unit.
      let srt = { k: "unit", d: 1 }; try { srt = Object.assign(srt, JSON.parse(localStorage.getItem("landlord.tenantSort") || "{}")); } catch (e) {}
      const company = /\b(inc|llc|ltd|corp|co|society|association|church|company)\b\.?/i;
      const lastFirst = (t) => { const w = String(t || "").trim().split(/\s+/); return company.test(t) || w.length < 2 ? t : `${w[w.length - 1]} ${w.slice(0, -1).join(" ")}`; };
      const unitKey = (u) => [window.buildingName(street(u.property)), u.kind === "commercial" || /^suite/i.test(u.unit) ? 1 : 0, u.unit];
      const cmp = {
        tenant: (a, b) => (a.company || lastFirst(a.tenant)).localeCompare(b.company || lastFirst(b.tenant), undefined, { sensitivity: "base" }),
        unit: (a, b) => { const x = unitKey(a), y = unitKey(b); return x[0].localeCompare(y[0]) || x[1] - y[1] || x[2].localeCompare(y[2], undefined, { numeric: true }); },
        balance: (a, b) => (a.owed_cents || 0) - (b.owed_cents || 0)
      };
      const ppl = leased.slice().sort((a, b) => (cmp[srt.k] || cmp.unit)(a, b) * srt.d || cmp.unit(a, b));
      const { card, table } = UT.card("Tenants", `${ppl.length}`, ["Tenant", "Building", "Unit", "Balance#", "Rent portal"], [30, 22, 14, 16, 18]);
      const setSort = (k) => { srt = { k, d: srt.k === k ? -srt.d : 1 }; try { localStorage.setItem("landlord.tenantSort", JSON.stringify(srt)); } catch (e) {} render(); };
      [["tenant", 0], ["unit", 1], ["balance", 3]].forEach(([k, i]) => {
        const th = table.querySelector("tr:first-child").children[i]; const label = th.textContent; th.textContent = "";
        const b = el("button", "ut-sort", label); b.type = "button"; b.addEventListener("click", () => setSort(k)); th.append(b);
        th.setAttribute("aria-sort", srt.k === k ? (srt.d > 0 ? "ascending" : "descending") : "none");
      });
      // Phone: the header row is hidden, so the card head gets a sort menu.
      const sel = el("select", "ut-sort-menu"); sel.setAttribute("aria-label", "Sort tenants");
      for (const [v, t] of [["unit|1", "Building · Unit"], ["tenant|1", "Tenant, A to Z"], ["tenant|-1", "Tenant, Z to A"], ["balance|-1", "Balance, highest first"]]) sel.append(new Option(t, v));
      sel.value = `${srt.k}|${srt.d}`; if (!sel.value) sel.value = "unit|1";
      sel.addEventListener("change", () => { const [k, d] = sel.value.split("|"); srt = { k, d: Number(d) }; try { localStorage.setItem("landlord.tenantSort", JSON.stringify(srt)); } catch (e) {} render(); });
      card.querySelector(".rp-head").append(sel);
      for (const u of ppl) {
        const href = `/tenant?u=${encodeURIComponent(`${u.property}|${u.unit}`)}`, b = street(u.property), nm = window.buildingName(b);
        const tr = el("tr", "ut-row"); tr.addEventListener("click", (e) => { if (!e.target.closest("a")) location.href = href; });
        const o = u.owed_cents;
        tr.append(UT.two(u.company || u.tenant, u.company ? u.tenant : "", null, href), UT.two(nm, ""), UT.two(u.unit, ""),
          UT.two(o == null ? "–" : o > 0 ? money(o) : o < 0 ? `Credit ${money(-o)}` : "Paid up", "", `num${o > 0 ? " ut-bad" : o < 0 ? " ut-good" : ""}`),
          u.portal === "in" ? UT.chip("Signed in", "ok") : u.portal === "invited" ? UT.chip("Invited", "due") : u.portal === "off" ? UT.chip("Turned off", "mute") : UT.chip("Not invited", "mute"));
        table.append(tr);
      }
      list.append(card);
      if (!ppl.length) list.append(el("p", "empty", "No tenants yet."));
      renderSent(); renderFormer(); renderPast();
      return;
    }
    // One table per building, in the building page's Units look.
    const shown = units.filter((x) => filter === "all" || state(x) === filter), byB = new Map();
    for (const u of shown) { const b = street(u.property); if (!byB.has(b)) byB.set(b, []); byB.get(b).push(u); }
    const order = (u) => (u.kind === "commercial" ? "0" : "1") + u.unit.replace(/\d+/, (x) => x.padStart(3, "0"));
    for (const [b, rows] of byB) {
      const all = units.filter((u) => street(u.property) === b), occ = all.filter(isOccupied).length, nm = window.buildingName(b);
      const { card, table } = UT.card(nm !== b ? `${nm} · ${b}` : b, `${occ} of ${all.length} occupied`, ["Unit", "Tenant", "Status", "Rent / mo#", "Balance#", "Lease"], [13, 27, 15, 14, 12, 19]);
      rows.sort((x, y) => (order(x) < order(y) ? -1 : 1)).forEach((u) => row(u).forEach((tr) => table.append(tr)));
      list.append(card);
    }
    if (!shown.length) list.append(el("p", "empty", "No spaces match."));
    renderSent(); renderFormer(); renderPast();
    if (jump) { const d = document.querySelector("#list tr.ut-more:not([hidden])"); if (d) d.previousElementSibling.scrollIntoView({ block: "center" }); jump = ""; }
  }

  function row(u) {
    const key = `${u.property}|${u.unit}`, st = state(u), k = encodeURIComponent(key);
    const kind = u.kind === "commercial" ? "Suite" : "Unit";
    const tr = el("tr", `ut-row s-${st}`);
    tr.append(UT.two(u.unit, u.kind === "commercial" ? "Commercial" : "Residential", null, `/unit?u=${k}`));
    if (!u.vacant) {
      const href = `/tenant?u=${k}`;
      tr.addEventListener("click", (e) => { if (!e.target.closest("a")) location.href = href; });
      tr.append(UT.two(u.tenant, u.company || u.email || "", null, href));
      tr.append(st === "notice" ? (() => { const td = UT.chip("Moving out", "due"); td.append(el("span", "ut-sub", dlong(u.move_out))); return td; })() : UT.chip("Occupied", "ok"));
      tr.append(UT.two(money(u.rent_cents || 0), u.rent_cents === 0 ? "no charge" : u.kind === "commercial" && u.sqft && window.KHRent ? KHRent.perYear(u.rent_cents, u.sqft) : u.next_rent ? `${money(u.next_rent.cents)} from ${new Date(u.next_rent.from + "-15T12:00:00").toLocaleDateString("en-US", { month: "short", year: "numeric" })}` : "", "num"));
      const o = u.owed_cents;
      tr.append(UT.two(o == null ? "–" : o > 0 ? money(o) : o < 0 ? `Credit ${money(-o)}` : "Paid up", "", `num${o > 0 ? " ut-bad" : o < 0 ? " ut-good" : ""}`));
      tr.append(UT.two(u.lease_type === "fixed" && u.lease_end ? `Ends ${dlong(u.lease_end)}` : u.lease_type === "month-to-month" ? "Month to month" : "–", u.move_in ? `Moved in ${dlong(u.move_in)}` : ""));
      return [tr];
    }
    // A company using the space (no lease): occupied, no charge.
    if (u.company) {
      tr.append(UT.two(u.company, "No lease"), UT.chip("Own use", "ok"), UT.two(money(0), "no charge", "num"), UT.two("–", "", "num"), UT.two("–", u.unit_notes || ""));
      tr.addEventListener("click", (e) => { if (!e.target.closest("a")) location.href = `/unit?u=${k}`; });
      return [tr];
    }
    // Empty space: the row opens the welcome link and move-in forms underneath.
    const ob = obFor(u);
    const tc = el("td"); tc.append(obChip(u)); if (ob) tc.append(el("span", "ut-sub", ob.email)); tr.append(tc);
    tr.append(UT.chip(u.space_status === "needs_work" ? "Needs work" : "Ready to rent", u.space_status === "needs_work" ? "due" : "bad"));
    tr.append(UT.two(u.asking_rent_cents ? money(u.asking_rent_cents) : "–", u.asking_rent_cents ? "asking" : "", "num"));
    tr.append(UT.two("–", "", "num"));
    tr.append(UT.two("–", u.vacant_since ? `Empty since ${dlong(u.vacant_since)}` : ""));
    const more = el("tr", "ut-more"); const td = el("td"); td.colSpan = 6; more.append(td); more.hidden = !open.has(key);
    const body = el("div", "t-body");
    body.append(welcomeBox(u, ob));
    if (ob && ob.status === "submitted") body.append(moveInForm(u, ob));
    else { const m = el("details", "tn-more"); m.append(el("summary", null, `Or move them in yourself`), moveInForm(u, ob)); body.append(m); }
    td.append(body);
    tr.classList.add("ut-toggle"); tr.setAttribute("aria-expanded", String(!more.hidden));
    tr.addEventListener("click", (e) => { if (e.target.closest("a")) return; more.hidden = !more.hidden; tr.setAttribute("aria-expanded", String(!more.hidden)); more.hidden ? open.delete(key) : open.add(key); });
    void kind; return [tr, more];
  }

  // ---------- Onboarding: a welcome link the new tenant fills in ----------
  const obFor = (u) => (data.onboarding || []).find((o) => o.property === u.property && o.unit === u.unit);
  function obChip(u) {
    const ob = obFor(u);
    if (!ob) return el("span", "tn-go", "Move in");
    return el("span", `kc ${ob.status === "submitted" ? "ok" : ob.expired ? "bad" : "due"}`, ob.status === "submitted" ? "Details in" : ob.expired ? "Link expired" : "Link sent");
  }
  const bdayAge = (v) => {
    if (!v) return "";
    const d = new Date(v + "T12:00:00Z"), now = new Date();
    let age = now.getFullYear() - d.getUTCFullYear();
    if (now.getMonth() < d.getUTCMonth() || (now.getMonth() === d.getUTCMonth() && now.getDate() < d.getUTCDate())) age--;
    return `${dlong(v)} · ${age}`;
  };
  function welcomeBox(u, ob) {
    const box = el("div", "lz ob");
    const err = el("p", "t-err");
    if (!ob) {
      box.append(el("p", "t-label", "Send a welcome link"),
        el("p", "lz-help ob-help", "They fill in their name, date of birth, phone, who lives with them and an emergency contact. You review it here, then move them in."));
      const f = { email: field(box, "Their email", { type: "email" }), move_in: field(box, "Move-in date", { type: "date" }), rent: field(box, "Monthly rent ($)", { decimal: true }) };
      const go = el("button", "t-btn t-done", "Send welcome link"); go.type = "button";
      go.addEventListener("click", async () => {
        err.textContent = ""; go.disabled = true; go.textContent = "Sending…";
        try {
          const out = await post("/api/onboarding", { property: u.property, unit: u.unit, email: f.email.value, move_in: f.move_in.value, rent: f.rent.value });
          if (out.dev_link) console.log("welcome link", out.dev_link);
          open.add(`${u.property}|${u.unit}`); await load();
        } catch (e) { err.textContent = e.message; go.disabled = false; go.textContent = "Send welcome link"; }
      });
      box.append(err, go); return box;
    }
    const act = async (what, btn, label) => {
      if (what === "cancel" && !confirm(`Cancel the welcome link for ${ob.email}? The link stops working.`)) return;
      err.textContent = ""; btn.disabled = true; btn.textContent = what === "resend" ? "Sending…" : "Cancelling…";
      try { await post(`/api/onboarding/${ob.id}/${what}`); open.add(`${u.property}|${u.unit}`); await load(); }
      catch (e) { err.textContent = e.message; btn.disabled = false; btn.textContent = label; }
    };
    const btns = el("div", "t-btns");
    const resend = el("button", "t-btn", "Resend link"); resend.type = "button"; resend.addEventListener("click", () => act("resend", resend, "Resend link"));
    const cancel = el("button", "t-btn", "Cancel link"); cancel.type = "button"; cancel.addEventListener("click", () => act("cancel", cancel, "Cancel link"));
    if (ob.status === "sent") {
      box.append(el("p", "t-label", ob.expired ? "Welcome link expired" : "Welcome link sent"),
        el("p", "t-meta", `${ob.email} · sent ${dshort(ob.sent_at)} · moving in ${dlong(ob.move_in)}${ob.rent_cents != null ? ` · ${money(ob.rent_cents)} a month` : ""}`),
        el("p", "lz-help ob-help", ob.expired ? "They didn't fill it in in time. Resend it to send a fresh link." : `Waiting for them to fill it in. The link works until ${dshort(ob.expires_at)}.`));
      btns.append(resend, cancel);
    } else {
      const d = ob.data || {};
      box.append(el("p", "t-label", `Filled in ${dshort(ob.submitted_at)}`));
      const dl = el("dl", "tp-dl ob-dl");
      const rowOf = (k, v) => { const r = el("div", "tp-r"); r.append(el("dt", null, k), el("dd", null, v || "–")); dl.append(r); };
      rowOf("Name", d.name); rowOf("Date of birth", bdayAge(d.dob)); rowOf("Phone", d.phone && fmtPhone(d.phone)); rowOf("Email", ob.email);
      const ROLE = { on_lease: "signs the lease", occupant: "child", cosigner: "co-signer" };
      (d.people || []).forEach((p) => rowOf(p.name, [ROLE[p.role] || "", p.age != null ? `age ${p.age}` : bdayAge(p.dob), p.phone && fmtPhone(p.phone), p.email].filter(Boolean).join(" · ")));
      if (d.emergency) rowOf("Emergency contact", [d.emergency.name, d.emergency.relationship, d.emergency.phone && fmtPhone(d.emergency.phone)].filter(Boolean).join(" · "));
      box.append(dl, el("p", "lz-help ob-help", "Check it, add the lease details below, then Move in. Their details and portal invite go with them."));
      btns.append(cancel);
    }
    box.append(err, btns); return box;
  }

  function moveInForm(u, ob) {
    const box = el("div", "lz"); box.append(el("p", "t-label", `Move in to ${street(u.property)} · ${u.unit}`));
    const f = {
      tenant: field(box, "Tenant's full name"), email: field(box, "Email", { type: "email" }), phone: field(box, "Phone", { type: "tel" }), dob: field(box, "Date of birth", { type: "date" }),
      household: field(box, "Also on the lease (comma between names)"), move_in: field(box, "Move-in date", { type: "date", value: data.today }),
      rent: field(box, "Monthly rent ($)", { decimal: true }),
      lease_type: field(box, "Lease type", { options: [["month-to-month", "Month to month"], ["fixed", "Fixed term"]] }),
      lease_end: field(box, "Lease ends", { type: "date" }),
      deposit: field(box, "Deposit received ($)", { decimal: true }), last_month: field(box, "Prepaid last month received ($)", { decimal: true })
    };
    if (u.kind === "commercial" && window.KHRent) KHRent.attach(f.rent, () => u.sqft || "");   // per sq ft / yr for suites (Dec 17)
    if (ob) {
      const d = ob.data || {};
      if (d.name) f.tenant.value = d.name;
      f.email.value = ob.email; if (d.phone) f.phone.value = d.phone; if (d.dob) f.dob.value = d.dob;
      const names = (d.people || []).map((p) => p.name); if (names.length) f.household.value = names.join(", ");
      f.move_in.value = ob.move_in; if (ob.rent_cents != null) f.rent.value = (ob.rent_cents / 100).toFixed(2);
    }
    const endWrap = f.lease_end.parentElement; endWrap.hidden = true;
    f.lease_type.addEventListener("change", () => { endWrap.hidden = f.lease_type.value !== "fixed"; });
    const checks = el("div", "tn-checks");
    const ck = (label, on) => { const l = el("label", "tn-ck"); const c = el("input"); c.type = "checkbox"; c.checked = on; l.append(c, el("span", null, label)); checks.append(l); return c; };
    const prorate = ck("Prorate the first month by day", true), invite = ck("Invite them to the rent portal", true);
    const skip = el("div", "tn-fields"); skip.hidden = true;
    const why = field(skip, "Why it isn't prorated"), okOn = field(skip, "Date the owner OK'd it (needed over $100)", { type: "date" });
    const note = el("p", "tn-note");
    const update = () => {
      const r = parseFloat(f.rent.value), d = f.move_in.value;
      const mid = d && +d.slice(8) !== 1;
      skip.hidden = !(mid && !prorate.checked);
      if (!(r > 0) || !mid) { note.textContent = ""; return; }
      const dim = new Date(+d.slice(0, 4), +d.slice(5, 7), 0).getDate(), day = +d.slice(8), days = dim - day + 1;
      const amt = money(Math.round(r * 100 * days / dim));
      okOn.parentElement.hidden = Math.round(r * 100 * days / dim) <= 10000;
      note.textContent = prorate.checked
        ? `First month: ${amt} (${money(Math.round(r * 100))} × ${days} ÷ ${dim} days, counting the move-in day), then ${money(Math.round(r * 100))} on each 1st.`
        : `Not prorating leaves ${amt} of rent uncharged. Rent starts with ${money(Math.round(r * 100))} on the next 1st.`;
    };
    [f.rent, f.move_in].forEach((x) => x.addEventListener("input", update)); prorate.addEventListener("change", update); update();
    const err = el("p", "t-err"); const go = el("button", "t-btn t-done", "Move in"); go.type = "button";
    go.addEventListener("click", async () => {
      err.textContent = "";
      const payload = { property: u.property, unit: u.unit, prorate: prorate.checked, invite: invite.checked, no_prorate_reason: why.value, owner_ok_on: okOn.value, onboarding: ob ? ob.id : "" };
      for (const [k, inp] of Object.entries(f)) payload[k] = inp.value;
      if (!confirm(`Move ${payload.tenant || "this tenant"} in to ${u.unit} on ${dlong(payload.move_in)}?`)) return;
      go.disabled = true; go.textContent = "Moving in…";
      try {
        const out = await post("/api/moves/in", payload);
        if (out.portal && out.portal.error) alert(`Moved in. The portal invite didn't go out: ${out.portal.error}`);
        if (afterMove) { afterMove(out); return; }
        open.add(`${u.property}|${u.unit}`); await load();
      } catch (e) { err.textContent = e.message; go.disabled = false; go.textContent = "Move in"; }
    });
    box.append(checks, skip, note, el("p", "tn-to", `Moving in to ${street(u.property)} · ${u.unit}`), err, go); return box;
  }

  // Documents shared with this tenant: they see them in their rent portal.
  function docsForm(u) {
    const box = el("div", "lz"); box.append(el("p", "t-label", "Documents (the tenant sees these in their rent portal)"));
    const ul = el("ul", "tn-docs"); box.append(ul);
    const err = el("p", "t-err");
    const list = async () => {
      ul.textContent = "";
      try {
        const res = await fetch(`/api/docs?${new URLSearchParams({ property: u.property, unit: u.unit })}`, { credentials: "same-origin", cache: "no-store" });
        const out = await res.json(); if (!res.ok) throw new Error(out.error);
        if (!out.docs.length) ul.append(el("li", "tn-doc-none", "Nothing shared yet."));
        for (const d of out.docs) {
          const li = el("li", "tn-doc"); const a = el("a", "tn-doc-a", d.title); a.href = `/api/docs/${d.id}`; a.target = "_blank"; a.rel = "noopener";
          const meta = el("span", "tn-doc-m", `${{ lease: "Lease", notice: "Notice", other: "Document" }[d.kind] || "Document"} · ${new Date(d.created_at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" })} · ${Math.max(1, Math.round(d.size / 1024))} KB`);
          const rm = el("button", "lg-x", "Remove"); rm.type = "button";
          rm.addEventListener("click", async () => { if (!confirm(`Remove "${d.title}"? The tenant won't see it anymore.`)) return; try { await post(`/api/docs/${d.id}/remove`); list(); } catch (e) { err.textContent = e.message; } });
          const left = el("div", "tn-doc-l"); left.append(a, meta); li.append(left, rm); ul.append(li);
        }
      } catch (e) { err.textContent = e.message || "Couldn't load documents."; }
    };
    const title = field(box, "Title (the tenant sees this)", { placeholder: "Lease 2026" });
    const kind = field(box, "Kind", { options: [["lease", "Lease"], ["notice", "Notice"], ["other", "Other"]] });
    const wrap = el("div", "lz-f"); wrap.append(el("span", null, "File (PDF, JPEG or PNG, up to 1.8 MB)"));
    const row = el("div", "tn-file"); const lab = el("label", "t-btn tn-file-btn", "Choose a file"); const file = el("input"); file.type = "file"; file.className = "sr"; file.accept = "application/pdf,image/jpeg,image/png";
    const fname = el("span", "tn-file-name", "No file chosen"); lab.append(file); row.append(lab, fname); wrap.append(row); box.append(wrap);
    file.addEventListener("change", () => { fname.textContent = file.files[0] ? file.files[0].name : "No file chosen"; });
    const go = el("button", "t-btn t-done", "Share with tenant"); go.type = "button";
    go.addEventListener("click", async () => {
      err.textContent = "";
      const f = file.files[0]; if (!f) { err.textContent = "Pick a file."; return; }
      if (f.size > 1800000) { err.textContent = "That file is over 1.8 MB. Save a smaller PDF and try again."; return; }
      go.disabled = true; go.textContent = "Uploading…";
      try {
        const data = await new Promise((ok, bad) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = bad; r.readAsDataURL(f); });
        await post("/api/docs", { property: u.property, unit: u.unit, title: title.value, kind: kind.value, data });
        title.value = ""; file.value = ""; fname.textContent = "No file chosen"; await list();
      } catch (e) { err.textContent = e.message; }
      go.disabled = false; go.textContent = "Share with tenant";
    });
    box.append(err, go); list(); return box;
  }

  function noticeForm(u) {
    const box = el("div", "lz"); box.append(el("p", "t-label", "Move-out date (they still live here until then)"));
    const d = field(box, "Move-out date", { type: "date", value: u.move_out || "" });
    const err = el("p", "t-err"); const go = el("button", "t-btn t-done", "Save move-out date"); go.type = "button";
    go.addEventListener("click", async () => {
      err.textContent = ""; go.disabled = true;
      try { await post("/api/moves/notice", { property: u.property, unit: u.unit, move_out: d.value }); await load(); }
      catch (e) { err.textContent = e.message; go.disabled = false; }
    });
    box.append(el("p", "lg-hint", "Then send them the Move-out email from Email."), err, go); return box;
  }

  function moveOutForm(u) {
    const box = el("div", "lz"); box.append(el("p", "t-label", "Move out (it shows as vacant after)"));
    const d = field(box, "Moved out on", { type: "date", value: u.move_out && u.move_out <= data.today ? u.move_out : data.today });
    const note = field(box, "Note (keys, condition, forwarding address)", { area: true, rows: 3 });
    box.append(el("p", "tn-note", `${u.owed_cents != null ? (u.owed_cents > 0 ? `They owe ${money(u.owed_cents)} today; that's kept as their final balance. ` : u.owed_cents < 0 ? `They have a ${money(-u.owed_cents)} credit; it's kept as their final balance. ` : "Paid up. ") : ""}No rent posts after the move-out month. Their portal login and autopay stop now. Their payments stay in the ledger. The deposit is handled outside Keeps House.`));
    const err = el("p", "t-err"); const go = el("button", "t-btn t-done t-danger", "Confirm move-out"); go.type = "button";
    go.addEventListener("click", async () => {
      if (!confirm(`Move ${u.tenant} out of ${u.unit} as of ${dlong(d.value)}? It shows as vacant after this.`)) return;
      err.textContent = ""; go.disabled = true; go.textContent = "Moving out…";
      try { await post("/api/moves/out", { property: u.property, unit: u.unit, move_out: d.value, note: note.value }); await load(); }
      catch (e) { err.textContent = e.message; go.disabled = false; go.textContent = "Move out"; }
    });
    box.append(err, go); return box;
  }

  function letterForm(u) {
    const box = el("div", "lz"); box.append(el("p", "t-label", `Email ${u.tenant}${u.email ? ` · ${u.email}` : ""}`));
    const pick = field(box, "Which email", { options: [["", "Choose…"], ...data.templates.map((t) => [t.key, t.name]), ["_blank", "Blank email"]] });
    const extra = el("div", "tn-fields"); box.append(extra);
    const subj = field(box, "Subject"), msg = field(box, "Message", { area: true, rows: 14 });
    const err = el("p", "t-err"); const send = el("button", "t-btn t-done", "Send"); send.type = "button"; send.disabled = true;
    const vals = {};
    let raw = { subject: "", body: "" };
    const refresh = async () => {
      err.textContent = "";
      try {
        const p = await post("/api/letters/preview", { property: u.property, unit: u.unit, subject: raw.subject, body: raw.body, fields: vals });
        subj.value = p.subject; msg.value = p.body;
        extra.textContent = "";
        for (const f of p.fields) {
          const inp = field(extra, f.key.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase()), { value: vals[f.key] || "" });
          inp.addEventListener("change", () => { vals[f.key] = inp.value; refresh(); });
        }
        // Send stays disabled while any blank is unfilled: a letter with blanks never goes out.
        send.disabled = !p.to || p.missing.length > 0;
        if (!p.to) err.textContent = "No email on file. Add one when you set up the lease.";
        else if (p.missing.length) err.textContent = `Still to fill in: ${p.missing.map((k) => k.replace(/_/g, " ")).join(", ")}.`;
      } catch (e) { err.textContent = e.message; }
    };
    pick.addEventListener("change", () => {
      const t = data.templates.find((x) => x.key === pick.value);
      raw = t ? { subject: t.subject, body: t.body } : { subject: "", body: "Hi {first_name},\n\n\n\n{your_name}" };
      for (const k of Object.keys(vals)) delete vals[k];
      refresh();
    });
    // Edits in the boxes are what's sent.
    subj.addEventListener("input", () => { raw.subject = subj.value; }); msg.addEventListener("input", () => { raw.body = msg.value; });
    send.addEventListener("click", async () => {
      if (!confirm(`Send "${subj.value}" to ${u.email || "this tenant"}?`)) return;
      err.textContent = ""; send.disabled = true; send.textContent = "Sending…";
      try { await post("/api/letters/send", { property: u.property, unit: u.unit, template: pick.value && pick.value !== "_blank" ? pick.value : null, subject: subj.value, body: msg.value, fields: vals });
        send.textContent = "Sent"; await load(); }
      catch (e) { err.textContent = e.message; send.disabled = false; send.textContent = "Send"; }
    });
    box.append(el("p", "tn-to", "To "), err, send);
    box.querySelector(".tn-to").append(Object.assign(el("b", null, u.tenant), {}), document.createTextNode(u.email ? ` · ${u.email}` : " · no email on file"));
    return box;
  }

  function templateForm(t) {
    const box = el("div", "lz");
    const name = field(box, "Name", { value: t ? t.name : "" }), subj = field(box, "Subject", { value: t ? t.subject : "" });
    const body = field(box, "Message", { area: true, rows: 14, value: t ? t.body : "Hi {first_name},\n\n\n\n{your_name}" });
    box.append(el("p", "lg-hint", "Fill-ins: {first_name} {name} {address} {unit} {rent} {move_in} {lease_end} {move_out} {portal_link} {today}. Any other {word} is asked for when you send."));
    const err = el("p", "t-err"); const btns = el("div", "t-btns");
    const save = el("button", "t-btn t-done", "Save email"); save.type = "button";
    save.addEventListener("click", async () => {
      err.textContent = ""; save.disabled = true;
      try { await post("/api/letters/templates", { key: t ? t.key : "", name: name.value, subject: subj.value, body: body.value }); await load(); }
      catch (e) { err.textContent = e.message; save.disabled = false; }
    });
    btns.append(save);
    if (t) {
      const del = el("button", "t-btn", "Remove"); del.type = "button";
      del.addEventListener("click", async () => { if (!confirm(`Remove the ${t.name} email?`)) return; try { await post(`/api/letters/templates/${t.key}/archive`); await load(); } catch (e) { err.textContent = e.message; } });
      btns.append(del);
    }
    box.append(err, btns); return box;
  }

  function renderTemplates() {
    const ul = $("#tpls"); ul.textContent = "";
    for (const t of data.templates) {
      const li = el("li", "trow tp"); const d = el("details"); const s = el("summary"); const top = el("span", "t-top");
      top.append(el("span", "t-where", t.name)); s.append(top, el("span", "t-what", t.subject)); d.append(s);
      const b = el("div", "t-body"); b.append(templateForm(t)); d.append(b); li.append(d); ul.append(li);
    }
  }
  if ($("#tpl-new")) $("#tpl-new").addEventListener("click", () => {
    const ul = $("#tpls"); if (ul.querySelector(".tp-draft")) return;
    const li = el("li", "trow tp tp-draft"); const b = el("div", "t-body"); b.append(el("p", "t-label", "New template"), templateForm(null)); li.append(b); ul.append(li);
  });
  function renderSent() {
    const box = $("#sent"); box.textContent = ""; 
    if (!data.sent.length) return;
    const { card, table } = UT.card("Sent", `${data.sent.length} email${data.sent.length === 1 ? "" : "s"}`, ["Email", "To", "Space", "Sent"], [40, 27, 15, 18]);
    for (const m of data.sent) {
      const tr = el("tr"); const nm = window.buildingName(street(m.property));
      tr.append(UT.two(m.subject), UT.two(m.tenant), UT.two(m.unit, nm), UT.two(dshort(m.sent_at)));
      table.append(tr);
    }
    box.append(card);
  }
  function renderFormer() {
    const box = $("#former"); box.textContent = ""; const f = data.former || [];
    $("#former-csv").hidden = !f.length;
    if (!f.length) return;
    const { card, table } = UT.card("Former tenants with a balance", `${f.length}`, ["Tenant", "Space", "Moved out", "Balance#", ""], [27, 15, 15, 14, 29]);
    for (const p of f) {
      const tr = el("tr"); const nm = window.buildingName(street(p.property));
      tr.append(UT.two(p.tenant, p.email || ""), UT.two(p.unit, nm), UT.two(dlong(p.move_out)),
        UT.two(p.final_balance_cents > 0 ? money(p.final_balance_cents) : `Credit ${money(-p.final_balance_cents)}`, p.final_balance_cents > 0 ? "owes the office" : "owed back", `num ${p.final_balance_cents > 0 ? "ut-bad" : "ut-good"}`));
      const act = el("td", "ut-acts"); const fs = el("a", "t-btn", "Final statement"); fs.href = `/api/statements/former/${p.id}`; fs.target = "_blank"; fs.rel = "noopener"; act.append(fs);
      tr.append(act); table.append(tr);
      // Record a payment that comes in after move-out : it comes off the balance and is emailed to the bookkeeper.
      // Only where they owe the manager; a credit owed back is settled with the deposit accounting, outside Keeps House.
      if (p.final_balance_cents <= 0) continue;
      const rb = el("button", "t-btn", "Record a payment"); rb.type = "button"; act.append(rb);
      const more = el("tr", "ut-more"); more.hidden = true; const td = el("td"); td.colSpan = 5; more.append(td);
      const lz = el("div", "lz");
      const amt = field(lz, "Amount ($)", { decimal: true }), on = field(lz, "Received on", { type: "date", value: data.today });
      const how = field(lz, "Method", { options: ["Cash", "Check", "Money Order", "Zelle", "ACH", "Other"].map((x) => [x, x]) }), ref = field(lz, "Check number or reference");
      const err = el("p", "t-err"); const go = el("button", "t-btn t-done", "Record payment"); go.type = "button";
      go.addEventListener("click", async () => {
        err.textContent = ""; go.disabled = true;
        try { await post("/api/moves/former-payment", { tenancy: p.id, amount: amt.value, received_on: on.value, method: how.value, reference: ref.value }); await load(); }
        catch (e) { err.textContent = e.message; go.disabled = false; }
      });
      lz.append(el("p", "tn-to", `From ${p.tenant}`), err, go); td.append(lz);
      rb.addEventListener("click", () => { more.hidden = !more.hidden; rb.classList.toggle("on", !more.hidden); });
      table.append(more);
    }
    box.append(card);
  }
  function renderPast() {
    const box = $("#past"); box.textContent = ""; 
    if (!data.past.length) return;
    const { card, table } = UT.card("Moved out", `${data.past.length}`, ["Tenant", "Space", "Lived there", "Final balance#"], [27, 15, 30, 28]);
    for (const p of data.past) {
      const tr = el("tr"); const nm = window.buildingName(street(p.property)); const c = p.final_balance_cents;
      tr.append(UT.two(p.tenant), UT.two(p.unit, nm), UT.two(`${p.move_in ? dlong(p.move_in) + " – " : "Moved out "}${dlong(p.move_out)}`),
        UT.two(c == null ? "–" : c > 0 ? money(c) : c < 0 ? `Credit ${money(-c)}` : "Paid up", "", `num${c > 0 ? " ut-bad" : ""}`));
      table.append(tr);
    }
    box.append(card);
  }
  window.TN = { letterForm, docsForm, noticeForm, moveOutForm, el, money, dlong, dshort, street, reload: load, post };
  // A unit page opens the move-in form over itself, with the building and unit filled in.
  window.TNMoveIn = (u, done) => {
    const d = new Date(); const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    if (!data) data = { today };
    afterMove = done || null;
    return moveInForm({ property: u.property, unit: u.unit }, null);
  };
  if (EMBED) return;
  load();
})();
