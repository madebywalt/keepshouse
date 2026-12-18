/* Keeps House — Contacts: vendors (with their trade), owners, lenders, utilities (with the buildings they serve). Work orders go to vendors from a ticket. */
(() => {
  "use strict";
  const $ = (s) => document.querySelector(s);
  const el = UT.el;
  const KINDS = [["vendor", "Vendors", "Vendor"], ["owner", "Owners", "Owner"], ["lender", "Lenders", "Lender"], ["utility", "Utilities", "Utility"], ["other", "Other", "Other"]];
  const SERVICES = ["Electric", "Gas", "Water", "Sewer", "Trash", "Internet"];
  const bname = (p) => window.buildingName(p);
  const host = (u) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch (e) { return ""; } };
  const TRADES = ["General contractor", "Plumber", "Electrician", "HVAC", "Roofer", "Handyman", "Cleaner", "Painter", "Locksmith", "Pest control", "Landscaping", "Appliance repair"];
  let data = [], signin = null, sugg = [], filter = (location.hash.slice(1) && KINDS.some(([k]) => k === location.hash.slice(1))) ? location.hash.slice(1) : "all";
  async function post(path, body) {
    const res = await fetch(path, { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify(body || {}) });
    const out = await res.json().catch(() => ({})); if (!res.ok) throw new Error(out.error || "Couldn't save."); return out;
  }
  async function load() {
    try { const out = await (await fetch("/api/contacts", { credentials: "same-origin", cache: "no-store" })).json(); data = out.contacts || []; signin = out.owner_signin || null;
      // Utility companies already in the books (meters, utility bills) that aren't in Contacts yet.
      try { const r = await fetch("/api/contacts/utility-suggestions", { credentials: "same-origin", cache: "no-store" }); sugg = r.ok ? (await r.json()).suggestions || [] : []; } catch (e) { sugg = []; } }
    catch (e) { $("#sub").textContent = "Couldn't load contacts."; return; }
    render();
  }
  function render() {
    const n = (k) => data.filter((c) => c.kind === k).length, jobs = data.reduce((a, c) => a + (c.open_jobs || 0), 0);
    const ks = $("#ct-stats"); ks.textContent = "";
    ks.append(UT.stats([
      { label: "Vendors", value: String(n("vendor")), sub: ((n) => `${n} trade${n === 1 ? "" : "s"}`)(new Set(data.filter((c) => c.kind === "vendor" && c.trade).map((c) => c.trade)).size), icon: "tool", tone: "mute" },
      { label: "Open work orders", value: String(jobs), sub: jobs ? "with vendors now" : "None out", icon: "out", tone: jobs ? "due" : "mute" },
      { label: "Owners", value: String(n("owner")), sub: ((n) => `${n} building${n === 1 ? "" : "s"} linked`)(data.filter((c) => c.kind === "owner").reduce((a, c) => a + c.buildings.length, 0)), icon: "vac", tone: "mute" },
      ((all, cov) => ({ label: "Utilities", value: String(n("utility")), sub: n("utility") ? `${cov} of ${all} buildings covered` : "None added", icon: "owe", tone: n("utility") && cov < all ? "due" : "mute" }))((window.BUILDING_ORDER || []).length, new Set(data.filter((c) => c.kind === "utility").flatMap((c) => c.serves || [])).size)
    ]));
    const pills = $("#ct-pills"); pills.textContent = "";
    for (const [id, label, cnt] of [["all", "All", data.length], ...KINDS.map(([k, l]) => [k, l, n(k)])]) {
      if (id !== "all" && !cnt && id !== "vendor" && !(id === "utility" && sugg.length)) continue;
      const b = el("button", "pill"); b.type = "button"; b.append(el("span", null, label), el("b", null, String(cnt)));
      b.setAttribute("aria-pressed", String(filter === id)); b.addEventListener("click", () => { filter = id; try { history.replaceState(null, "", id === "all" ? location.pathname : `#${id}`); } catch (e) {} render(); }); pills.append(b);
    }
    const list = $("#ct-list"); list.textContent = "";
    if (sugg.length && (filter === "all" || filter === "utility")) {
      // A suggestion card, not a list of contacts: what we found and where, then Add or dismiss (X) each one.
      const n = sugg.length;
      const { card, table } = UT.card(`Found ${n} possible contact${n === 1 ? "" : "s"} in your bills`, "", ["Name", "Service", "Buildings", ""], [30, 18, 36, 16]);
      card.classList.add("ct-sugg");
      const addOne = (sg) => post("/api/contacts/save", { kind: "utility", name: sg.name, trade: sg.trade, serves: sg.serves });
      const head = card.querySelector(".rp-head");
      if (n > 1) {
        const all = el("button", "t-btn", `Add all ${n}`); all.type = "button";
        all.addEventListener("click", async () => { all.disabled = true; all.textContent = "Adding…";
          try { for (const sg of sugg) await addOne(sg); await load(); } catch (e) { all.disabled = false; all.textContent = `Add all ${n}`; } });
        head.append(all);
      }
      head.after(el("p", "ct-sugg-q", "Add them to your contacts?"));
      for (const sg of sugg) {
        const tr = el("tr", "ut-row"); const td = el("td", "ct-sugg-add");
        const b = el("button", "t-btn", "Add"); b.type = "button";
        b.addEventListener("click", async (e) => { e.stopPropagation(); b.disabled = true; try { await addOne(sg); await load(); } catch (ex) { b.disabled = false; } });
        const x = el("button", "ct-x"); x.type = "button"; x.setAttribute("aria-label", "Dismiss"); x.title = "Dismiss";
        x.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>';
        x.addEventListener("click", async (e) => { e.stopPropagation(); x.disabled = true; try { await post("/api/contacts/utility-dismiss", { name: sg.name }); await load(); } catch (ex) { x.disabled = false; } });
        td.append(b, x);
        tr.append(UT.two(sg.name), UT.two(sg.trade || "–"), UT.two(sg.serves.length ? sg.serves.map(bname).join(", ") : "–"), td);
        tr.addEventListener("click", () => edit({ kind: "utility", name: sg.name, trade: sg.trade, serves: sg.serves }));
        table.append(tr);
      }
      list.append(card);
    }
    for (const [k, label] of KINDS) {
      if (filter !== "all" && filter !== k) continue;
      const cs = data.filter((c) => c.kind === k); if (!cs.length) continue;
      const head = k === "vendor" ? ["Name", "Trade", "Email", "Phone", "Open#"] : k === "owner" ? ["Name", "Buildings", "Email", "Phone", ""] : k === "utility" ? ["Name", "Service", "Buildings", "Phone", ""] : ["Name", "Company", "Email", "Phone", ""];
      const { card, table } = UT.card(label, `${cs.length}`, head, [26, 22, 26, 16, 10]);
      for (const c of cs) {
        const tr = el("tr", "ut-row"); tr.addEventListener("click", () => edit(c));
        const util = k === "utility";
        tr.append(util ? (() => { const td = el("td"); td.append(el("span", "ut-main", c.name)); if (c.website) { const a = el("a", "ut-sub ut-link", host(c.website)); a.href = c.website; a.target = "_blank"; a.rel = "noopener"; td.append(a); } return td; })()
            : UT.two(c.name, c.kind !== "vendor" && c.company && k === "owner" ? c.company : ""),
          UT.two(k === "vendor" || util ? c.trade || "–" : k === "owner" ? (c.buildings.join(", ") || "–") : c.company || "–"),
          util ? UT.two((c.serves || []).length ? c.serves.map(bname).join(", ") : "–") : (() => { const td = el("td"); if (c.email) { const a = el("a", "ut-main ut-link", c.email); a.href = `mailto:${c.email}`; td.append(a); } else td.append(el("span", "ut-main", "–")); return td; })(),
          (() => { const td = el("td"); if (c.phone) { const a = el("a", "ut-main ut-link", fmtPhone(c.phone)); a.href = `tel:${c.phone.replace(/[^\d+]/g, "")}`; td.append(a); } else td.append(el("span", "ut-main", "–")); return td; })(),
          UT.two(k === "vendor" ? String(c.open_jobs || 0) : "", "", "num"));
        table.append(tr);
      }
      if (k === "owner" && signin) {
        const p = el("p", "ct-note"); p.append("Owners with an email can see their buildings, read only, at ");
        const a = el("a", "ut-link", signin.replace(/^https:\/\//, "")); a.href = signin; a.target = "_blank"; a.rel = "noopener";
        p.append(a, ". They sign in with an emailed link.");
        card.append(p);
      }
      list.append(card);
    }
    if (!list.children.length) list.append(el("p", "empty", filter === "all" ? "No contacts yet. Add your vendors, owners, lenders and utilities." : "None yet."));
  }
  function edit(c) {
    c = c || { kind: filter !== "all" ? filter : "vendor" };
    let dlg = document.getElementById("ct-dlg");
    if (!dlg) { dlg = el("dialog", "side-dlg"); dlg.id = "ct-dlg"; document.body.append(dlg); dlg.addEventListener("click", (e) => { if (e.target === dlg) dlg.close(); }); }
    dlg.textContent = "";
    const head = el("div", "sd-head"); head.append(el("h2", "sd-title", c.id ? c.name : "Add a contact"));
    const x = el("button", "sd-x", "×"); x.type = "button"; x.setAttribute("aria-label", "Close"); x.addEventListener("click", () => dlg.close()); head.append(x);
    const body = el("div", "sd-body");
    const lab = (t, inp) => { const l = el("label", "lz-f"); l.append(el("span", null, t), inp); body.append(l); return inp; };
    const kind = lab("Type", el("select")); KINDS.forEach(([k, , one]) => kind.append(new Option(one, k))); kind.value = c.kind;
    const inp = (t, v, type, ph) => { const i = el("input"); i.type = type || "text"; i.value = v || ""; i.autocomplete = "off"; if (ph) i.placeholder = ph; return lab(t, i); };
    const name = inp("Name", c.name, "text", "Person or company");
    const company = inp("Company", c.company, "text", "Optional");
    const trade = inp("Trade", c.trade, "text", "e.g. Plumber"); trade.setAttribute("list", "ct-trades");
    const dl = el("datalist"); dl.id = "ct-trades"; body.append(dl);
    const website = inp("Website", c.website, "url", "Where to pay or report an outage");
    // Utilities: which buildings this one serves.
    const sv = el("fieldset", "lz-f ct-serves"); sv.append(el("legend", null, "Buildings it serves"));
    const boxes = (window.BUILDING_ORDER || []).map((p) => { const l = el("label", "ct-chk"); const cb = el("input"); cb.type = "checkbox"; cb.value = p; cb.checked = (c.serves || []).includes(p); l.append(cb, el("span", null, bname(p))); sv.append(l); return cb; });
    body.append(sv);
    const email = inp("Email", c.email, "email", "Where work orders and reports go");
    const phone = inp("Phone", c.phone, "tel");
    body.append(website.closest("label"), sv);   // website and buildings sit under the phone
    const notes = lab("Notes", el("textarea")); notes.rows = 4; notes.value = c.notes || "";
    const sync = () => {
      const k = kind.value, u = k === "utility";
      trade.closest("label").hidden = k !== "vendor" && !u;
      trade.closest("label").querySelector("span").textContent = u ? "Service" : "Trade";
      trade.placeholder = u ? "e.g. Electric" : "e.g. Plumber";
      dl.textContent = ""; (u ? SERVICES : TRADES).forEach((t) => dl.append(new Option(t)));
      sv.hidden = !u; company.closest("label").hidden = u;
      email.placeholder = u ? "Optional" : "Where work orders and reports go";
      phone.closest("label").querySelector("span").textContent = u ? "Phone (outages and service)" : "Phone";
    }; kind.addEventListener("change", sync); sync();
    const err = el("p", "t-err"); const save = el("button", "t-btn t-done", c.id ? "Save" : "Add contact"); save.type = "button";
    save.addEventListener("click", async () => {
      err.textContent = ""; save.disabled = true;
      try { await post("/api/contacts/save", { id: c.id, kind: kind.value, name: name.value, company: company.value, trade: trade.value, email: email.value, phone: phone.value, website: website.value, serves: boxes.filter((b) => b.checked).map((b) => b.value), notes: notes.value }); dlg.close(); await load(); }
      catch (e) { err.textContent = e.message; save.disabled = false; }
    });
    body.append(err, save);
    if (c.id) { const rm = el("button", "link-btn sd-rm", "Remove contact"); rm.type = "button";
      rm.addEventListener("click", async () => { if (!confirm(`Remove ${c.name} from Contacts? Past tickets keep their name.`)) return; try { await post(`/api/contacts/${c.id}/archive`); dlg.close(); await load(); } catch (e) { err.textContent = e.message; } });
      body.append(rm); }
    dlg.append(head, body); if (!dlg.open) dlg.showModal(); name.focus();
  }
  $("#ct-add").addEventListener("click", () => edit(null));
  const top = $("#ct-add-top"); if (top) top.addEventListener("click", () => edit(null));
  load();
})();
