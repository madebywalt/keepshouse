/* Keeps House — one tenant's page: balance, lease, actions (email, move-out date, move out, statement,
   preview their portal), details, recent activity, messages, documents, repairs and emails sent.
   The forms come from tenants.js (window.TN). */
(() => {
  "use strict";
  const T = window.TN, { el, money, dlong, street } = T;
  const $ = (s) => document.querySelector(s);
  const key = new URLSearchParams(location.search).get("u") || "";
  const [property, unit] = key.split("|");
  const get = (u) => fetch(u, { credentials: "same-origin", cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  const dshort = (d) => new Date(d.length > 10 ? d : d + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" });
  const signed = (c) => (c < 0 ? "−" : "") + money(Math.abs(c));
  const card = (title, extra) => {
    const c = el("section", "card tp-card"); const h = el("div", "tp-h"); h.append(el("h2", "tp-t", title)); if (extra) h.append(extra); c.append(h); return c;
  };
  const kpi = (k, n, chipText, chipCls, sub, small) => {
    const a = el("div", "kpi"); a.append(el("span", "kpi-k", k), el("b", `kpi-n${small ? " sm" : ""}`, n));
    const s = el("span", "kpi-s"); if (sub) s.append(el("span", null, sub)); if (chipText) s.append(el("i", `kc ${chipCls}`, chipText)); a.append(s); return a;
  };
  let panelFor = null;
  const monthShort = (ym) => new Date(ym + "-15T12:00:00Z").toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" });
  const nextYm = () => { const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() + 1); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`; };
  // "Mar 4, 1988 · 38"
  const bday = (v) => {
    if (!v) return "–";
    const d = new Date(v + "T12:00:00Z"), now = new Date();
    let age = now.getFullYear() - d.getUTCFullYear();
    if (now.getMonth() < d.getUTCMonth() || (now.getMonth() === d.getUTCMonth() && now.getDate() < d.getUTCDate())) age--;
    return `${d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" })} · ${age}`;
  };

  // A person on the lease: relationship, email, phone, notes; editable.
  const ROLES = [["on_lease", "On the lease"], ["occupant", "Lives here, not on the lease"], ["cosigner", "Co-signer"]];
  async function personCard(name) {
    let dlg = document.getElementById("person-dlg");
    if (!dlg) { dlg = el("dialog", "person-dlg"); dlg.id = "person-dlg"; document.body.append(dlg);
      dlg.addEventListener("click", (e) => { if (e.target === dlg) dlg.close(); }); }
    dlg.textContent = "";
    const head = el("div", "pd-head"); head.append(el("h2", "pd-name", name));
    const x = el("button", "pd-x", "Close"); x.type = "button"; x.addEventListener("click", () => dlg.close()); head.append(x);
    const body = el("div", "pd-body"); dlg.append(head, body);
    if (!dlg.open) dlg.showModal();
    body.append(el("p", "tp-none", "Loading…"));
    let out; try { const r = await fetch(`/api/household?${new URLSearchParams({ property, unit })}`, { credentials: "same-origin", cache: "no-store" }); out = await r.json(); } catch (e) { out = { people: [] }; }
    const p = (out.people || []).find((x) => x.name === name) || { role: "on_lease" };
    const view = () => {
      body.textContent = "";
      const dl = el("dl", "tp-dl");
      for (const [k, v] of [["Relationship", (ROLES.find((r) => r[0] === p.role) || ROLES[0])[1]], ["Email", p.email || "–"], ["Phone", p.phone ? fmtPhone(p.phone) : "–"], ["Date of birth", bday(p.dob)], ["Notes", p.notes || "–"]]) {
        const r = el("div", "tp-r"); r.append(el("dt", null, k), el("dd", null, v)); dl.append(r);
      }
      const btns = el("div", "tp-form-btns pd-btns");
      if (p.phone) { const c = el("a", "t-btn", "Call"); c.href = `tel:${p.phone.replace(/[^\d+]/g, "")}`; btns.append(c); }
      const ed = el("button", "t-btn", "Edit"); ed.type = "button"; ed.addEventListener("click", edit); btns.append(ed);
      body.append(dl, btns);
    };
    const edit = () => {
      body.textContent = "";
      const f = el("form", "tp-form lz pd-form"); f.noValidate = true;
      const inp = (label, value, opts = {}) => { const lab = el("label", "lz-f"); lab.append(el("span", null, label)); let i;
        if (opts.options) { i = el("select"); opts.options.forEach(([v, t]) => i.append(new Option(t, v))); } else if (opts.area) { i = el("textarea"); i.rows = 3; } else { i = el("input"); i.type = opts.type || "text"; i.autocomplete = "off"; }
        i.value = value || ""; lab.append(i); if (opts.wide) lab.classList.add("wide"); f.append(lab); return i; };
      const v = { role: inp("Relationship", p.role, { options: ROLES, wide: true }), email: inp("Email", p.email, { type: "email" }), phone: inp("Phone", p.phone, { type: "tel" }), dob: inp("Date of birth", p.dob, { type: "date" }), notes: inp("Notes", p.notes, { area: true, wide: true }) };
      const err = el("p", "t-err"); const row = el("div", "tp-form-btns");
      const cancel = el("button", "t-btn", "Cancel"); cancel.type = "button"; cancel.addEventListener("click", view);
      const save = el("button", "t-btn t-done", "Save"); save.type = "submit"; row.append(cancel, save); f.append(err, row);
      f.addEventListener("submit", async (e) => {
        e.preventDefault(); err.textContent = ""; save.disabled = true; save.textContent = "Saving…";
        const b = { property, unit, name, role: v.role.value, email: v.email.value, phone: v.phone.value, dob: v.dob.value, notes: v.notes.value };
        try { await T.post("/api/household", b); Object.assign(p, b); view(); } catch (ex) { err.textContent = ex.message; save.disabled = false; save.textContent = "Save"; }
      });
      body.append(f); v.email.focus();
    };
    view();
  }

  T.render = async (data) => {
    panelFor = null;
    const u = data.units.find((x) => x.property === property && x.unit === unit);
    const root = $("#t-root"); root.textContent = "";
    if (!u || u.vacant) {
      $("#t-name").textContent = u ? `${u.unit} · Vacant` : "Not found";
      $("#sub").textContent = u ? `${street(u.property)} · no current tenant` : "This tenant isn't on the roster.";
      const p = el("p", "empty"); const a = el("a", null, "Back to Tenants"); a.href = "/tenants"; p.append(a); root.append(p); return;
    }
    document.title = `${u.tenant} · Keeps House`;
    $("#t-name").textContent = u.tenant; $("#bar-title").textContent = u.tenant;
    const sub = $("#sub"); sub.textContent = "";
    const bl = el("a", "sub-link", street(u.property)); bl.href = `/buildings?b=${encodeURIComponent(street(u.property))}`;
    const ul = el("a", "sub-link", u.unit); ul.href = `/unit?u=${encodeURIComponent(key)}`;
    sub.append(bl, document.createTextNode(" · "), ul);

    // Numbers
    const kp = el("div", "kpis");
    kp.append(
      u.owed_cents == null ? kpi("Balance", "–", "Not set up", "mute")
        : kpi("Balance", money(Math.abs(u.owed_cents)), u.owed_cents > 0 ? "Owes" : u.owed_cents < 0 ? "Credit" : "Paid up", u.owed_cents > 0 ? "bad" : "ok"),
      kpi("Rent", money(u.rent_cents), null, null, u.next_rent ? `a month · ${money(u.next_rent.cents)} from ${monthShort(u.next_rent.from)}` : "a month"),
      kpi("Lease", u.lease_type === "fixed" && u.lease_end ? `Ends ${dshort(u.lease_end)}` : u.lease_type === "month-to-month" ? "Month to month" : "–", null, null, u.move_in ? `Since ${dlong(u.move_in)}` : "", true),
      kpi("Moving out", u.move_out ? dshort(u.move_out) : "No", u.move_out ? "Notice given" : "None planned", u.move_out ? "due" : "mute", null, true)
    );
    root.append(kp);

    // Actions
    const wrap = el("div", "tn tp-acts"); const btns = el("div", "t-btns"); const panel = el("div", "tn-panel");
    const show = (name, fn, b) => {
      if (panelFor === name) { panelFor = null; panel.textContent = ""; btns.querySelectorAll(".t-btn").forEach((x) => x.classList.remove("on")); return; }
      panelFor = name; panel.textContent = ""; panel.append(fn(u)); btns.querySelectorAll(".t-btn").forEach((x) => x.classList.toggle("on", x === b));
    };
    for (const [t, fn] of [["Email", T.letterForm], ["Move-out date", T.noticeForm], ["Move out", T.moveOutForm]]) {
      const b = el("button", "t-btn", t); b.type = "button"; b.addEventListener("click", () => show(t, fn, b)); btns.append(b);
    }
    const msg = el("a", "t-btn", "Message"); msg.href = `/messages?u=${encodeURIComponent(key)}`; btns.append(msg);
    const alertBtn = el("a", "t-btn", "Alert"); alertBtn.href = `/alerts?u=${encodeURIComponent(key)}`; btns.append(alertBtn);
    if (u.owed_cents != null) {
      const st = el("a", "t-btn", "Statement"); st.target = "_blank"; st.rel = "noopener";
      st.href = `/api/statements/unit?${new URLSearchParams({ property, unit })}`; btns.append(st);
    }
    const pv = el("a", "t-btn", "Preview their portal"); pv.target = "_blank"; pv.rel = "noopener";
    pv.href = `/pay/?preview=${encodeURIComponent(key)}`; btns.append(pv);
    wrap.append(btns, panel); root.append(wrap);

    const grid = el("div", "tp-grid"); const left = el("div", "tp-col"), right = el("div", "tp-col"); grid.append(left, right); root.append(grid);

    // Details: read, or edit in place.
    const editBtn = el("button", "tp-edit", "Edit"); editBtn.type = "button";
    const det = card("Details", editBtn); left.append(det);
    const portal = { in: "Signed in", invited: "Invited, not signed in yet", off: "Turned off" }[u.portal] || "Not invited";
    const showDetails = () => {
      det.querySelectorAll(".tp-dl, .tp-form").forEach((x) => x.remove()); editBtn.hidden = false;
      const dl = el("dl", "tp-dl");
      for (const [k, v] of [["Email", u.email || "No email on file"], ["Phone", u.phone ? fmtPhone(u.phone) : "–"], ["Date of birth", bday(u.dob)], ["Also on the lease", (u.household || []).join(", ") || "–"],
        ["Moved in", u.move_in ? dlong(u.move_in) : "–"], ["Lease", u.lease_type === "fixed" ? `Fixed term${u.lease_end ? `, ends ${dlong(u.lease_end)}` : ""}` : u.lease_type === "month-to-month" ? "Month to month" : "–"],
        ["Deposit", u.deposit_cents != null ? money(u.deposit_cents) : "–"], ["Prepaid last month", u.last_month_cents != null ? money(u.last_month_cents) : "–"], ["Rent portal", portal]]) {
        const r = el("div", "tp-r");
        if (k === "Also on the lease" && (u.household || []).length) {
          // Each person opens a card with their details.
          const dd = el("dd", "tp-people");
          u.household.forEach((n) => { const b = el("button", "tp-person", n); b.type = "button"; b.addEventListener("click", () => personCard(n)); dd.append(b); });
          r.append(el("dt", null, k), dd);
        } else r.append(el("dt", null, k), el("dd", /Deposit|Prepaid/.test(k) ? "num" : null, v));
        dl.append(r);
      }
      det.append(dl);
      // Emergency contact (the tenant adds it in their portal).
      fetch(`/api/household?${new URLSearchParams({ property, unit })}`, { credentials: "same-origin", cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).then((h) => {
        const e = h && h.people.find((x) => x.role === "emergency"); if (!e || !dl.isConnected) return;
        const r = el("div", "tp-r"); r.append(el("dt", null, "Emergency contact"), el("dd", null, `${e.name}${e.phone ? ` · ${fmtPhone(e.phone)}` : ""}`));
        dl.insertBefore(r, dl.children[3] || null);
      }).catch(() => {});
    };
    const editDetails = () => {
      det.querySelectorAll(".tp-dl, .tp-form").forEach((x) => x.remove()); editBtn.hidden = true;
      const f = el("form", "tp-form lz"); f.noValidate = true;
      const inp = (label, value, opts = {}) => {
        const lab = el("label", "lz-f"); lab.append(el("span", null, label));
        let i;
        if (opts.options) { i = el("select"); opts.options.forEach(([v, t]) => i.append(new Option(t, v))); }
        else { i = el("input"); i.type = opts.type || "text"; if (opts.decimal) i.inputMode = "decimal"; i.autocomplete = "off"; }
        i.value = value == null ? "" : value; lab.append(i);
        if (opts.help) lab.append(el("small", "lz-help", opts.help));
        if (opts.wide) lab.classList.add("wide");
        f.append(lab); return i;
      };
      const dollars = (c) => (c == null ? "" : (c / 100).toFixed(2));
      const x = {
        tenant: inp("Name", u.tenant, { wide: true }),
        rent: inp("Monthly rent ($)", u.next_rent ? (u.next_rent.cents / 100).toFixed(2) : dollars(u.rent_cents), { decimal: true }),
        rent_from: inp("New rent starts", u.next_rent ? u.next_rent.from : nextYm(), { type: "month", help: "Months before this keep the old rent" }),
        email: inp("Email", u.email, { type: "email", wide: true }), phone: inp("Phone", u.phone, { type: "tel" }),
        dob: inp("Date of birth", u.dob, { type: "date" }),
        household: inp("Also on the lease", (u.household || []).join(", "), { help: "Comma between names" }),
        lease_start: inp("Moved in", u.move_in, { type: "date" }),
        lease_type: inp("Lease type", u.lease_type || "", { options: [["month-to-month", "Month to month"], ["fixed", "Fixed term"], ["", "Not set"]] }),
        lease_end: inp("Lease ends", u.lease_end, { type: "date" }),
        deposit_cents: inp("Deposit ($)", dollars(u.deposit_cents), { decimal: true }), last_month_cents: inp("Prepaid last month ($)", dollars(u.last_month_cents), { decimal: true })
      };
      const endWrap = x.lease_end.parentElement; const syncEnd = () => { endWrap.hidden = x.lease_type.value !== "fixed"; }; syncEnd();
      x.lease_type.addEventListener("change", syncEnd);
      const err = el("p", "t-err"); const row = el("div", "tp-form-btns");
      const cancel = el("button", "t-btn", "Cancel"); cancel.type = "button"; cancel.addEventListener("click", showDetails);
      const save = el("button", "t-btn t-done", "Save"); save.type = "submit";
      row.append(cancel, save); f.append(err, row);
      f.addEventListener("submit", async (e) => {
        e.preventDefault(); err.textContent = ""; save.disabled = true; save.textContent = "Saving…";
        const b = { property, unit };
        for (const [k, i] of Object.entries(x)) if (k !== "rent" && k !== "rent_from") b[k] = i.value;
        if (b.lease_type !== "fixed") b.lease_end = "";
        const was = u.next_rent ? u.next_rent.cents : u.rent_cents;
        const newRent = Math.round(parseFloat(String(x.rent.value).replace(/[$,\s]/g, "")) * 100);
        try {
          if (Number.isFinite(newRent) && newRent !== was) await T.post("/api/rent/change", { property, unit, rent: x.rent.value, effective: x.rent_from.value });
          await T.post("/api/portal/lease", b); await T.reload();
        }
        catch (ex) { err.textContent = ex.message; save.disabled = false; save.textContent = "Save"; }
      });
      det.append(f); x.tenant.focus();
    };
    editBtn.addEventListener("click", editDetails);
    showDetails();

    // Activity (ledger, newest first)
    const act = card("Activity"); left.append(act);
    // Messages, Documents, Repairs, Emails
    const msgs = card("Messages"); right.append(msgs);
    const docs = card("Documents"); const dp = el("div", "tn-panel"); dp.append(T.docsForm(u)); docs.append(dp); right.append(docs);
    const tix = card("Repairs"); right.append(tix);
    const sent = card("Emails sent"); left.append(sent);

    const mine = (data.sent || []).filter((m) => m.property === property && m.unit === unit);
    const sl = el("ul", "tp-list");
    if (!mine.length) sl.append(el("li", "tp-none", "No emails sent from Keeps House yet."));
    for (const m of mine) { const li = el("li", "tp-li"); li.append(el("span", "tp-main", m.subject), el("span", "tp-side", dshort(m.sent_at))); sl.append(li); }
    sent.append(sl);

    const [L, M, W] = await Promise.all([get(`/api/portal/ledger?${new URLSearchParams({ property, unit })}`), get("/api/messages"), get("/api/work-orders")]);
    // Activity
    const al = el("ul", "tp-list");
    if (!L || !L.set) al.append(el("li", "tp-none", "The ledger starts once this tenant's opening balance is set."));
    else for (const x of [...L.lines].reverse().slice(0, 10)) {
      const li = el("li", `tp-li${x.voided ? " voided" : ""}`);
      const m = el("span", "tp-main"); m.append(el("span", null, x.label), el("small", null, dlong(x.on)));
      li.append(m, el("span", `tp-side num${x.amount_cents < 0 ? " pos" : ""}`, signed(x.amount_cents))); al.append(li);
    }
    act.append(al);
    if (L && L.set) { const more = el("a", "tp-more", "Charges, credits and the full ledger"); more.href = "/portal"; act.append(more); }
    // Messages
    const th = M && M.threads.find((t) => t.property === property && t.unit === unit);
    const ml = el("ul", "tp-list");
    if (!th) ml.append(el("li", "tp-none", "No messages yet."));
    else { const li = el("li", "tp-li"); const m = el("span", "tp-main"); m.append(el("span", null, `${th.last_sender === "staff" ? "You: " : ""}${th.last_body}`), el("small", null, dshort(th.last_at)));
      li.append(m); if (th.unread) li.append(el("b", "ms-badge", String(th.unread))); ml.append(li); }
    msgs.append(ml); const mo = el("a", "tp-more", th ? "Open the conversation" : "Write a message"); mo.href = `/messages?u=${encodeURIComponent(key)}`; msgs.append(mo);
    // Repairs
    const open = W ? W.rows.filter((t) => !t.is_sample && t.property === property && t.unit === unit) : [];
    const tl = el("ul", "tp-list");
    if (!open.length) tl.append(el("li", "tp-none", "No open repairs."));
    for (const t of open) { const li = el("li", "tp-li"); const a = el("a", "tp-main tp-link"); a.href = `/ticket?id=${encodeURIComponent(t.id)}`;
      a.append(el("span", null, t.summary), el("small", null, `Opened ${dshort(t.opened_at)}${t.vendor ? ` · ${t.vendor}` : ""}`));
      li.append(a); if (t.priority === "Urgent") li.append(el("i", "kc bad", "Urgent")); tl.append(li); }
    tix.append(tl);
  };
})();
