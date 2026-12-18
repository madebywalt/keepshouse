/* Keeps House — Tickets (phone). The same open work orders as the TV board, as a short list:
   filter pills on top, one line per ticket, tap for the full note, photos and ticket number. */
(() => {
  "use strict";
  const $ = (s) => document.querySelector(s);
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const FOLLOW_DAYS = 14, RANK = { Urgent: 0, High: 1, Normal: 2, Low: 3 };
  // Same lanes as the board, checked in order.
  const LANES = [
    { id: "now", label: "Urgent", test: (t) => t.priority === "Urgent" },
    { id: "vendor", label: "Needs vendor", test: (t) => !t.vendor },
    { id: "follow", label: "Follow up", test: (t) => t.days >= FOLLOW_DAYS || /wait|parts|hold|estimate/i.test(t.status) },
    { id: "progress", label: "In progress", test: () => true }
  ];
  let tickets = [], filter = "all";
  const ONE = document.body.classList.contains("tk-one");   // ticket.html: one ticket's page
  const ONE_ID = ONE ? new URLSearchParams(location.search).get("id") || "" : "";
  try { filter = sessionStorage.getItem("landlord.tickets.filter") || "all"; } catch (e) {}

  const parseNotes = (j) => { try { return (JSON.parse(j || "[]") || []).filter((n) => n && n.text); } catch (e) { return []; } };
  const MAX_PHOTOS = 4, MAX_EDGE = 1600, QUALITY = 0.8;
  async function shrink(file) {
    const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
    const k = Math.min(1, MAX_EDGE / Math.max(bmp.width, bmp.height));
    const c = document.createElement("canvas"); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
    return c.toDataURL("image/jpeg", QUALITY);
  }
  async function post(path, body) {
    const res = await fetch(path, { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify(body || {}) });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(out.error || "Couldn't save. Try again.");
    return out;
  }
  
  function normalize(r) {
    const opened = Date.parse(r.opened_at);
    const days = Number.isFinite(opened) ? Math.max(0, Math.floor((Date.now() - opened) / 864e5)) : 0;
    const t = { id: String(r.id), num: r.num || null, property: r.property || "", unit: r.unit || "", summary: r.summary || "", raw: r.raw_summary || "",
      priority: RANK[r.priority] != null ? r.priority : "Normal", status: String(r.status || "New"),
      vendor: (r.vendor || "").trim(), days, kind: r.kind || "repair", area: r.area || "", hidden: !!r.tenant_hidden, metoo: r.metoo || 0,
      photos: r.photo_ids ? String(r.photo_ids).split(",") : [], notes: parseNotes(r.notes), job: r.vendor_job ? (() => { try { return JSON.parse(r.vendor_job); } catch (e) { return null; } })() : null };
    t.lane = LANES.find((l) => l.test(t)).id;
    return t;
  }

  async function load() {
    try {
      const res = await fetch("/api/work-orders?all=1", { credentials: "same-origin", cache: "no-store" });
      if (!res.ok || !(res.headers.get("content-type") || "").includes("json")) throw new Error(res.status);
      tickets = (await res.json()).rows.map(normalize)
        .sort((a, b) => LANES.findIndex((l) => l.id === a.lane) - LANES.findIndex((l) => l.id === b.lane) || RANK[a.priority] - RANK[b.priority] || b.days - a.days);
      render();
    } catch (e) {
      $("#sub").textContent = "Couldn't load tickets. Pull down to try again.";
    }
  }

  function render() {
    if (ONE) return renderOne();
    const all = tickets, imp = all.filter((t) => t.kind === "improvement");
    const repairsOnly = all.filter((t) => t.kind !== "improvement");
    if (filter === "improvements") return renderList(imp, imp.length, true, repairsOnly.length);
    return renderList(repairsOnly, imp.length);
  }
  function renderList(tickets, impCount, impMode, repairsCount) {
    const n = tickets.length;
    $("#sub").textContent = n ? `${n} open ${n === 1 ? "ticket" : "tickets"}` : "Nothing open";
    // At a glance (stat tiles), like Buildings, Tenants and Rent.
    const cnt = (f) => tickets.filter(f).length, urgent = cnt((t) => t.priority === "Urgent"), noVendor = cnt((t) => !t.vendor);
    const withVendor = tickets.filter((t) => t.job && t.job.status !== "done"), opened = withVendor.filter((t) => t.job.status === "seen").length, old = cnt((t) => t.days >= FOLLOW_DAYS);
    const oldest = tickets.reduce((a, t) => Math.max(a, t.days), 0);
    const ks = $("#tk-stats"); ks.textContent = "";
    ks.append(UT.stats([
      { label: "Open tickets", value: String(n), sub: urgent ? `${urgent} urgent` : "None urgent", icon: "tool", tone: urgent ? "bad" : "mute" },
      { label: "Needs a vendor", value: String(noVendor), sub: noVendor ? "No one assigned yet" : "All assigned", icon: "people", tone: noVendor ? "due" : "in" },
      { label: "With vendors", value: String(withVendor.length), sub: withVendor.length ? `${opened} opened the link` : "None sent", icon: "out", tone: "mute" },
      { label: "Open 14+ days", value: String(old), sub: n ? `oldest ${oldest} day${oldest === 1 ? "" : "s"}` : "Nothing open", icon: "due", tone: old ? "due" : "in" }
    ]));
    // Pills
    const pills = $("#pills"); pills.textContent = "";
    const counts = Object.fromEntries(LANES.map((l) => [l.id, tickets.filter((t) => t.lane === l.id).length]));
    if (!impMode && filter !== "all" && !counts[filter]) filter = "all";
    for (const [id, label, count] of [["all", impCount ? "Repairs" : "All", impMode ? repairsCount : n], ...(impMode ? [] : LANES).map((l) => [l.id, l.label, counts[l.id]])]) {
      if (id !== "all" && !count) continue;
      const b = el("button", `pill p-${id}`); b.type = "button";
      b.append(el("span", null, label), el("b", null, String(count)));
      b.setAttribute("aria-pressed", String(filter === id));
      b.addEventListener("click", () => { filter = id; try { sessionStorage.setItem("landlord.tickets.filter", id); } catch (e) {} render(); });
      pills.append(b);
    }
    if (impCount) { const b = el("button", "pill p-imp"); b.type = "button"; b.append(el("span", null, "Improvements"), el("b", null, String(impCount)));
      b.setAttribute("aria-pressed", String(filter === "improvements")); b.addEventListener("click", () => { filter = filter === "improvements" ? "all" : "improvements"; try { sessionStorage.setItem("landlord.tickets.filter", filter); } catch (e) {} render(); }); pills.append(b); }
    // List: one table per building, in the Units look.
    const list = $("#list"); list.textContent = "";
    const shown = impMode ? tickets : tickets.filter((t) => filter === "all" || t.lane === filter);
    $("#empty").hidden = !!shown.length;
    $("#empty").textContent = "Nothing here.";
    const street = (p) => p.replace(/\s+-\s+COM$/i, ""), byB = new Map();
    for (const t of shown) { const b = street(t.property); if (!byB.has(b)) byB.set(b, []); byB.get(b).push(t); }
    const order = window.byPurchase || ((x, y) => (x < y ? -1 : 1));
    for (const b of [...byB.keys()].sort(order)) {
      const ts = byB.get(b), nm = window.buildingName ? window.buildingName(b) : b, urg = ts.filter((t) => t.priority === "Urgent").length;
      const { card, table } = UT.card(nm !== b ? `${nm} · ${b}` : b, `${ts.length} open${urg ? ` · ${urg} urgent` : ""}`,
        ["Ticket", "Space", "Priority", "Status", "Vendor", "Open#"], [34, 12, 11, 15, 18, 10]);
      ts.forEach((t) => table.append(row(t)));
      list.append(card);
    }
  }

  // List row: one line per ticket; it opens the ticket's own page.
  function row(t) {
    // Status shows where the work stands (priority has its own column), so skip the Urgent lane here.
    const href = `/ticket?id=${encodeURIComponent(t.id)}`, lane = LANES.slice(1).find((l) => l.test(t));
    const tr = el("tr", `ut-row l-${t.lane}`); tr.addEventListener("click", (e) => { if (!e.target.closest("a")) location.href = href; });
    const j = t.job, d = (x) => new Date(x).toLocaleDateString("en-US", { month: "short", day: "numeric" });
    const vn = (j && j.vendor) || "Vendor";
    const vsub = j ? (j.status === "done" ? `${vn} finished` : j.status === "seen" ? `Opened the link ${d(j.seen_at)}` : `Link sent ${d(j.sent_at)}`) : "";
    tr.append(UT.two(t.summary, [t.num && `#${t.num}`, t.notes.length && `${t.notes.length} note${t.notes.length === 1 ? "" : "s"}`, t.photos.length && `${t.photos.length} photo${t.photos.length === 1 ? "" : "s"}`].filter(Boolean).join(" · "), null, href),
      UT.two(t.unit || "Whole building"),
      UT.chip(t.priority, t.priority === "Urgent" ? "bad" : t.priority === "Low" ? "mute" : "mute"),
      (() => { const td = UT.chip(lane.label, lane.id === "progress" ? "ok" : "due"); if (t.status) td.append(el("span", "ut-sub", t.status)); return td; })(),
      UT.two(t.vendor || "None yet", vsub),
      UT.two(t.days === 0 ? "Today" : `${t.days} day${t.days === 1 ? "" : "s"}`, "", `num${t.days >= FOLLOW_DAYS ? " ut-bad" : ""}`));
    return tr;
  }

  // One ticket's page: what's wrong, where, who's on it, photos, notes, and the actions.
  let tenantsByUnit = null;
  async function renderOne() {
    const root = $("#k-root"); root.textContent = "";
    const t = tickets.find((x) => x.id === ONE_ID);
    if (!t) {
      $("#k-title").textContent = "Ticket closed"; $("#sub").textContent = "This ticket is done or doesn't exist.";
      const p = el("p", "empty"); const a = el("a", null, "Back to Tickets"); a.href = "/tickets"; p.append(a); root.append(p); return;
    }
    const bld = t.property.replace(/\s+-\s+COM$/i, "");
    document.title = `${t.summary} · Keeps House`;
    $("#k-title").textContent = t.summary;
    // Edit the work order (far right of the title).
    document.querySelector(".tk-edit")?.remove();
    const eb = el("button", "t-btn tk-edit", "Edit"); eb.type = "button"; eb.addEventListener("click", () => editTicket(t));
    document.querySelector(".head").append(eb);
    const sub = $("#sub"); sub.textContent = "";
    const bl = el("a", "sub-link", bld); bl.href = `/buildings?b=${encodeURIComponent(bld)}`; sub.append(bl, document.createTextNode(" · "));
    if (t.unit) { const ul = el("a", "sub-link", t.unit); ul.href = `/unit?u=${encodeURIComponent(`${t.property}|${t.unit}`)}`; sub.append(ul); } else sub.append(document.createTextNode("Whole building"));
    sub.append(document.createTextNode(` · opened ${t.days === 0 ? "today" : t.days === 1 ? "1 day ago" : `${t.days} days ago`}`));
    const kp = el("div", "kpis");
    const kpi = (k, n, chip, cls) => { const d = el("div", "kpi"); d.append(el("span", "kpi-k", k), el("b", "kpi-n sm", n)); const s = el("span", "kpi-s"); if (chip) s.append(el("i", `kc ${cls}`, chip)); d.append(s); return d; };
    const lane = LANES.find((l) => l.id === t.lane);
    kp.append(kpi("Priority", t.priority, t.priority === "Urgent" ? "Urgent" : null, "bad"), kpi("Status", t.status, lane.label, t.lane === "now" ? "bad" : t.lane === "follow" ? "due" : "mute"),
      kpi("Vendor", t.vendor || "None yet", t.vendor ? null : "Needs vendor", "due"), kpi("Ticket", t.num ? `#${t.num}` : t.id, null, null));
    root.append(kp);
    const grid = el("div", "tp-grid"); const left = el("div", "tp-col"), right = el("div", "tp-col"); grid.append(left, right); root.append(grid);
    const card = (title) => { const c = el("section", "card tp-card"); const h = el("div", "tp-h"); h.append(el("h2", "tp-t", title)); c.append(h); return c; };
    // What's wrong
    const what = card("What's wrong"); const wb = el("div", "tp-body"); wb.append(el("p", "t-full", t.summary));
    if (t.raw && t.raw !== t.summary) wb.append(el("p", "t-raw", `Reported as: “${t.raw}”`));
    what.append(wb); left.append(what);
    // Actions
    const act = card("Update"); const ab = el("div", "tp-body"); ab.append(actions(t, ab)); act.append(ab); left.append(act);
    // Vendor: send the work order (email or a link to text), see whether they've opened it or finished.
    left.append(vendorCard(t, card));
    // Photos
    if (t.photos.length) {
      const ph = card("Photos"); const g = el("div", "t-photos tp-body");
      for (const id of t.photos) { const a = el("a"); a.href = `/api/photos/${id}`; a.dataset.lightbox = "ticket"; const img = el("img"); img.src = `/api/photos/${id}`; img.alt = "Ticket photo"; img.loading = "lazy"; a.append(img); g.append(a); }
      ph.append(g); right.append(ph);
    }
    // Type, and for a common-area ticket: where it is and whether the building's tenants see it (Dec 17).
    {
      const mc = card("Type and tenants"); const b = el("div", "tp-body tk-meta"); mc.append(b);
      const save = async (patch) => { try { await post(`/api/tickets/${t.id}/meta`, patch); Object.assign(t, patch.kind ? { kind: patch.kind } : {}, patch.area !== undefined ? { area: patch.area } : {}, patch.tenant_hidden !== undefined ? { hidden: patch.tenant_hidden } : {}); renderOne(); } catch (e) { alert(e.message); } };
      const seg = el("div", "appear tk-kind"); seg.setAttribute("role", "radiogroup"); seg.setAttribute("aria-label", "Type");
      for (const [v, l] of [["repair", "Repair"], ["improvement", "Improvement"]]) { const x = el("button", null, l); x.type = "button"; x.setAttribute("role", "radio"); x.setAttribute("aria-checked", String(t.kind === v)); x.addEventListener("click", () => t.kind !== v && save({ kind: v })); seg.append(x); }
      b.append(seg, el("p", "st-note", t.kind === "improvement" ? "Improvements stay off the repairs count and the repairs board, never show to tenants, and are tagged Improvement in Books." : "Repairs count toward open repairs and show on the repairs board."));
      if (!t.unit && t.kind !== "improvement") {
        const area = el("select"); ["", "Hallway", "Stairs", "Entry", "Laundry", "Basement", "Outside", "Roof", "Other"].forEach((a) => area.append(new Option(a || "Where in the building?", a))); area.value = t.area;
        area.addEventListener("change", () => save({ area: area.value }));
        const lab = el("label", "lz-f"); lab.append(el("span", null, "Common area"), area); b.append(lab);
        const sw = el("input"); sw.type = "checkbox"; sw.className = "st-sw"; sw.setAttribute("role", "switch"); sw.checked = !t.hidden; sw.addEventListener("change", () => save({ tenant_hidden: !sw.checked }));
        const r = el("label", "st-sw-row"); r.append(el("span", "tp-main", "Show to the building's tenants"), sw); b.append(r);
        b.append(el("p", "st-note", `Tenants see the title, where and the status only. ${t.metoo ? `${t.metoo} home${t.metoo === 1 ? "" : "s"} said me too.` : "No one has said me too yet."}`));
      }
      right.append(mc);
    }
    // Notes
    const nc = card("Notes"); const nl = el("ul", "tp-list");
    if (!t.notes.length) nl.append(el("li", "tp-none", "No notes yet."));
    for (const n of t.notes) { const li = el("li", "tp-li"); const m = el("span", "tp-main"); m.append(el("span", null, n.by === "vendor" ? `Vendor: ${n.text}` : String(n.by || "").startsWith("vendor:") ? `${n.by.slice(7)}: ${n.text}` : n.text)); const w = Date.parse(n.at); if (w) m.append(el("small", null, new Date(w).toLocaleDateString("en-US", { month: "short", day: "numeric" }))); li.append(m); nl.append(li); }
    nc.append(nl); right.append(nc);
    // Who lives there
    if (t.unit) {
      if (!tenantsByUnit) { try { const r = await fetch("/api/roster", { credentials: "same-origin" }); tenantsByUnit = r.ok ? (await r.json()).units : []; } catch (e) { tenantsByUnit = []; } }
      const u = tenantsByUnit.find((x) => x.property === t.property && x.unit === t.unit);
      const wc = card("Unit"); const wl = el("ul", "tp-list"); const li = el("li", "tp-li");
      if (u && !u.vacant) { const a = el("a", "tp-main tp-link"); a.href = `/tenant?u=${encodeURIComponent(`${u.property}|${u.unit}`)}`; const sm = el("small"); [bld, u.unit, u.phone && fmtPhone(u.phone)].filter(Boolean).forEach((x, i) => sm.append(el("span", "nw", (i ? "· " : "") + x), document.createTextNode(" "))); a.append(el("span", null, u.tenant), sm); li.append(a); }
      else li.append(el("span", "tp-none", `${t.unit} is vacant.`));
      wl.append(li); wc.append(wl); right.append(wc);
    }
  }

  // ---------- Edit a work order: title, details, space, priority, status, vendor ----------
  async function editTicket(t) {
    let dlg = document.getElementById("tk-dlg");
    if (!dlg) { dlg = el("dialog", "side-dlg"); dlg.id = "tk-dlg"; document.body.append(dlg); dlg.addEventListener("click", (e) => { if (e.target === dlg) dlg.close(); }); }
    dlg.textContent = "";
    const head = el("div", "sd-head"); head.append(el("h2", "sd-title", "Edit work order"));
    const x = el("button", "sd-x", "×"); x.type = "button"; x.setAttribute("aria-label", "Close"); x.addEventListener("click", () => dlg.close()); head.append(x);
    const body = el("div", "sd-body");
    const lab = (txt, inp) => { const l = el("label", "lz-f"); l.append(el("span", null, txt), inp); body.append(l); return inp; };
    const title = el("input"); title.value = t.summary; title.maxLength = 200; lab("Title", title);
    const details = el("textarea"); details.rows = 5; details.value = t.raw || ""; details.placeholder = "What's wrong, in more detail"; lab("Details", details);
    if (!tenantsByUnit) { try { const r = await fetch("/api/roster", { credentials: "same-origin" }); tenantsByUnit = r.ok ? (await r.json()).units : []; } catch (e) { tenantsByUnit = []; } }
    const space = el("select"); space.append(new Option("Whole building", ""));
    tenantsByUnit.filter((u) => u.property === t.property).sort((a, b) => a.unit.localeCompare(b.unit, undefined, { numeric: true })).forEach((u) => space.append(new Option(u.unit, u.unit)));
    space.value = t.unit || ""; lab("Space", space);
    const pri = el("select"); ["Urgent", "Normal", "Low"].forEach((p) => pri.append(new Option(p, p))); pri.value = ["Urgent", "Normal", "Low"].includes(t.priority) ? t.priority : "Normal"; lab("Priority", pri);
    const status = el("input"); status.value = t.status; status.setAttribute("list", "tk-statuses"); lab("Status", status);
    const sdl = el("datalist"); sdl.id = "tk-statuses"; ["New", "Assigned", "Scheduled", "Waiting on parts", "Waiting on estimate", "On hold", "In progress"].forEach((v) => sdl.append(new Option(v))); body.append(sdl);
    const vend = el("select"); vend.append(new Option("None yet", ""), new Option("Office", "Office"));
    try { const cs = (await (await fetch("/api/contacts", { credentials: "same-origin" })).json()).contacts || []; cs.filter((c) => c.kind === "vendor").forEach((c) => vend.append(new Option(c.trade ? `${c.name} · ${c.trade}` : c.name, c.name))); } catch (e) {}
    if (t.vendor && ![...vend.options].some((o) => o.value === t.vendor)) vend.append(new Option(t.vendor, t.vendor));
    vend.value = t.vendor || ""; lab("Vendor", vend);
    body.append(el("small", "sd-help", "To send the vendor a link with the job and photos, use the Vendor card on the ticket."));
    const err = el("p", "t-err"); const save = el("button", "t-btn t-done", "Save changes"); save.type = "button";
    save.addEventListener("click", async () => {
      err.textContent = ""; save.disabled = true; save.textContent = "Saving…";
      try { await post(`/api/tickets/${t.id}/edit`, { summary: title.value, details: details.value, unit: space.value, priority: pri.value, status: status.value, vendor: vend.value }); dlg.close(); await load(); }
      catch (e) { err.textContent = e.message; save.disabled = false; save.textContent = "Save changes"; }
    });
    body.append(err, save); dlg.append(head, body); if (!dlg.open) dlg.showModal(); title.focus();
  }

  // ---------- Work order for a vendor (any vendor in Contacts; the vendor is one) ----------
  let vendors = null;
  function vendorCard(t, card) {
    const c = card("Vendor"); const b = el("div", "tp-body vj"); c.append(b);
    const j = t.job, d = (x) => new Date(x).toLocaleDateString("en-US", { month: "short", day: "numeric" });
    const err = el("p", "t-err");
    const linkBox = el("div", "vj-link"); linkBox.hidden = true;
    const showLink = (link, who) => {
      linkBox.textContent = ""; linkBox.hidden = false;
      const inp = el("input"); inp.readOnly = true; inp.value = link; inp.addEventListener("focus", () => inp.select());
      const cp = el("button", "t-btn", "Copy link"); cp.type = "button";
      cp.addEventListener("click", async () => { try { await navigator.clipboard.writeText(link); cp.textContent = "Copied"; } catch (e) { inp.select(); } });
      linkBox.append(el("p", "vj-note", `Text this link to ${who}. It works for 30 days and shows the job, the address and the photos.`), inp, cp);
    };
    const who = (j && j.vendor) || "the vendor";
    if (j && j.status === "done") b.append(el("p", "vj-st", `${who} marked this done ${d(j.done_at)}.`));
    else if (j) {
      const st = el("p", "vj-st"); st.append(el("span", `kc ${j.status === "seen" ? "ok" : "due"}`, j.status === "seen" ? "Opened" : "Sent"),
        document.createTextNode(` ${who} · sent ${d(j.sent_at)}${j.email ? ` to ${j.email}` : " as a link"}${j.seen_at ? ` · opened ${d(j.seen_at)}` : " · not opened yet"}`));
      b.append(st);
    } else b.append(el("p", "vj-note", "Send this work order to a vendor. They get a link to see the job and photos, add notes and photos, and mark it done. It all shows here."));
    if (j && j.status === "done") return c;
    const sel = el("select", "vj-email"); const em = el("input", "vj-email"); em.type = "email"; em.placeholder = "Vendor's email"; em.autocomplete = "off";
    const fill = () => { const v = (vendors || []).find((x) => x.id === sel.value); em.value = v ? v.email || "" : ""; };
    sel.addEventListener("change", fill);
    const row = el("div", "t-btns");
    const send = el("button", "t-btn t-done", j ? "Send a new link" : "Email the work order"); send.type = "button";
    const copy = el("button", "t-btn", "Get a link to text"); copy.type = "button";
    const go = async (emailIt, btn) => {
      err.textContent = ""; btn.disabled = true;
      try {
        const out = await post(`/api/tickets/${t.id}/vendor`, { contact_id: sel.value, send: emailIt, email: em.value });
        if (emailIt) { btn.textContent = "Sent"; vendors = null; setTimeout(load, 900); } else { showLink(out.link, out.vendor); btn.disabled = false; }
      } catch (e) { err.textContent = e.message; btn.disabled = false; }
    };
    send.addEventListener("click", () => go(true, send)); copy.addEventListener("click", () => go(false, copy));
    row.append(send, copy);
    if (j) { const cx = el("button", "t-btn", "Cancel link"); cx.type = "button";
      cx.addEventListener("click", async () => { if (!confirm(`Cancel ${who}'s link? It stops working.`)) return; try { await post(`/api/vendor-jobs/${j.id}/cancel`); await load(); } catch (e) { err.textContent = e.message; } }); row.append(cx); }
    const add = el("a", "vj-add", "Add a vendor in Contacts"); add.href = "/contacts#vendor";
    b.append(sel, em, row, linkBox, err, add);
    const draw = () => {
      sel.textContent = "";
      const vs = (vendors || []).filter((x) => x.kind === "vendor");
      if (!vs.length) sel.append(new Option("No vendors yet", ""));
      vs.forEach((v) => sel.append(new Option(v.trade ? `${v.name} · ${v.trade}` : v.name, v.id)));
      const cur = j && vs.find((v) => v.name === j.vendor); if (cur) sel.value = cur.id;
      fill();
    };
    if (vendors) draw(); else fetch("/api/contacts", { credentials: "same-origin" }).then((r) => r.json()).then((o) => { vendors = o.contacts || []; draw(); }).catch(() => draw());
    return c;
  }

  // ---------- Actions: urgency, note/photos, mark done ----------
  function actions(t, li) {
    const box = el("div", "t-actions");
    const err = el("p", "t-err");

    const seg = el("div", "t-urg"); seg.setAttribute("role", "radiogroup"); seg.setAttribute("aria-label", "Urgency");
    for (const p of ["Urgent", "Normal", "Low"]) {
      const b = el("button", `u-${p.toLowerCase()}`, p); b.type = "button";
      b.setAttribute("role", "radio"); b.setAttribute("aria-checked", String(t.priority === p));
      b.addEventListener("click", async () => {
        if (t.priority === p) return;
        err.textContent = "";
        try { await post(`/api/tickets/${t.id}/priority`, { priority: p }); t.priority = p; await load(); }
        catch (e) { err.textContent = e.message; }
      });
      seg.append(b);
    }

    const row = el("div", "t-btns");
    const noteBtn = el("button", "t-btn", "Add note or photo"); noteBtn.type = "button";
    const doneBtn = el("button", "t-btn t-done", "Mark done"); doneBtn.type = "button";
    row.append(noteBtn, doneBtn);

    // Note composer
    const comp = el("div", "t-comp"); comp.hidden = true;
    const ta = el("textarea"); ta.rows = 3; ta.maxLength = 1000; ta.placeholder = "e.g. Part ordered, arriving Tuesday";
    const shots = []; const strip = el("div", "t-shots");
    const add = el("label", "t-addphoto"); const fi = el("input"); fi.type = "file"; fi.accept = "image/*"; fi.multiple = true;
    add.append(fi, el("span", null, "+ Photo"));
    const save = el("button", "submit t-save", "Save note"); save.type = "button";
    const drawShots = () => {
      strip.querySelectorAll("img").forEach((i) => i.remove());
      shots.forEach((src) => { const i = el("img"); i.src = src; i.alt = "New photo"; strip.insertBefore(i, add); });
      add.hidden = shots.length >= MAX_PHOTOS;
    };
    fi.addEventListener("change", async () => {
      for (const f of [...fi.files].slice(0, MAX_PHOTOS - shots.length)) { try { shots.push(await shrink(f)); } catch (e) { err.textContent = "Couldn't read that photo."; } }
      fi.value = ""; drawShots();
    });
    strip.append(add);
    comp.append(ta, strip, save);
    noteBtn.addEventListener("click", () => { comp.hidden = !comp.hidden; if (!comp.hidden) ta.focus(); });
    save.addEventListener("click", async () => {
      err.textContent = ""; save.disabled = true; save.textContent = "Saving…";
      try { await post(`/api/tickets/${t.id}/notes`, { text: ta.value, photos: shots }); await load(); }
      catch (e) { err.textContent = e.message; save.disabled = false; save.textContent = "Save note"; }
    });

    // Mark done: tap twice, then a short Undo.
    let armed = false, armTimer = null;
    doneBtn.addEventListener("click", async () => {
      if (!armed) {
        armed = true; doneBtn.textContent = "Tap again to confirm"; doneBtn.classList.add("armed");
        armTimer = setTimeout(() => { armed = false; doneBtn.textContent = "Mark done"; doneBtn.classList.remove("armed"); }, 4000);
        return;
      }
      clearTimeout(armTimer); doneBtn.disabled = true; err.textContent = "";
      try {
        await post(`/api/tickets/${t.id}/done`);
        li.textContent = "";
        const gone = el("div", "t-gone");
        gone.append(el("span", null, `Done: ${t.property.replace(/\s+-\s+COM$/i, "")}${t.unit ? " · " + t.unit : ""}`));
        const undo = el("button", "link-undo", "Undo"); undo.type = "button";
        undo.addEventListener("click", async () => {
          undo.disabled = true;
          try { await post(`/api/tickets/${t.id}/reopen`); } catch (e) { undo.textContent = e.message; return; }
          load();
        });
        gone.append(undo); li.append(gone);
        setTimeout(() => { if (li.isConnected && li.querySelector(".t-gone")) load(); }, 8000);
      } catch (e) { err.textContent = e.message; doneBtn.disabled = false; armed = false; doneBtn.textContent = "Mark done"; }
    });

    box.append(el("p", "t-label", "Urgency"), seg, row, comp, err);
    return box;
  }

  load();
  document.addEventListener("visibilitychange", () => { if (!document.hidden) load(); });
})();
