/* Keeps House — Rent portal admin. Invite tenants to the tenant portal, see who's signed in and on autopay,
   and follow online payments (processing → paid, or failed). */
(() => {
  "use strict";
  const $ = (s) => document.querySelector(s);
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const street = (p) => p.replace(/\s+-\s+COM$/i, "");
  const money = (c) => "$" + (c / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const day = (iso) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });
  let data = null, filter = "all";
  const open = new Set();

  async function load() {
    const res = await fetch("/api/portal", { credentials: "same-origin", cache: "no-store" });
    if (!res.ok) { $("#sub").textContent = "Couldn't load the portal."; return; }
    data = await res.json(); render(); doorBuildings();
  }
  async function post(path, body) {
    const res = await fetch(path, { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify(body || {}) });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(out.error || "Couldn't save.");
    return out;
  }

  function render() {
    const s = data.settings;
    const setup = $("#setup"); setup.textContent = "";
    for (const [ok, text] of [[s.stripe, s.test_mode ? "Stripe connected (test mode)" : "Stripe connected"], [s.webhook, "Stripe payment updates"], [s.email, "Sign-in emails"], [s.late_fees, "Late fees (Section 7)"]]) {
      setup.append(el("li", ok ? "ok" : "no", `${ok ? "✓" : "○"} ${text}${ok ? "" : ": not set up"}`));
    }
    const byUnit = new Map(data.tenants.map((t) => [`${t.property}|${t.unit}`, t]));
    const rows = data.units.filter((u) => window.showBuilding(u.property)).map((u) => ({ ...u, acct: byUnit.get(`${u.property}|${u.unit}`) || null }))
      .sort((a, b) => window.byPurchase(street(a.property), street(b.property)) || a.unit.localeCompare(b.unit, undefined, { numeric: true }));
    const state = (r) => (!r.acct ? "none" : !r.acct.active ? "off" : r.acct.last_login_at ? "in" : "invited");
    const counts = { all: rows.length, none: rows.filter((r) => state(r) === "none").length, in: rows.filter((r) => state(r) === "in").length };
    const ap = rows.filter((r) => r.acct && r.acct.autopay).length;
    $("#sub").textContent = `${counts.in} of ${rows.length} signed in · ${ap} on autopay · ${counts.none} not invited`;
    const pills = $("#pills"); pills.textContent = "";
    for (const [id, label] of [["all", "All"], ["none", "Not invited"], ["in", "Signed in"]]) {
      const b = el("button", "pill"); b.type = "button"; b.append(el("span", null, label), el("b", null, String(counts[id])));
      b.setAttribute("aria-pressed", String(filter === id)); b.addEventListener("click", () => { filter = id; render(); }); pills.append(b);
    }
    const list = $("#list"); list.textContent = "";
    rows.filter((r) => filter === "all" || state(r) === filter).forEach((r) => list.append(row(r, state(r))));

    const st = $("#stmt"); st.textContent = "";
    for (let i = 0; i < 3; i++) {
      const dt = new Date(); dt.setDate(1); dt.setMonth(dt.getMonth() - i);
      const m = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, "0")}`;
      const a = el("a", "t-btn", dt.toLocaleDateString("en-US", { month: "long", year: "numeric" })); a.href = `/api/portal/statement?month=${m}`;
      st.append(a);
    }
    const pays = $("#pays"); pays.textContent = ""; $("#pays-empty").hidden = !!data.payments.length;
    for (const p of data.payments) {
      const li = el("li", `trow opay s-${p.status}`); const d = el("details"); const sm = el("summary");
      const top = el("span", "t-top"); top.append(el("i", "t-dot"), el("span", "t-where", p.tenant), el("span", "o-amt", money(p.rent_cents + p.fee_cents)));
      const label = { succeeded: "Paid", processing: "Processing", failed: "Failed", requires_action: "Needs action", canceled: "Canceled", reversed: "Reversed" }[p.status] || p.status;
      sm.append(top, el("span", "t-what", `${label} · ${day(p.created_at)}`), el("span", "t-what", `${street(p.property)} · ${p.unit}`));
      const body = el("div", "t-body");
      const bits = [`${p.method_label || p.method_type}${p.autopay ? " · autopay" : ""}`];
      if (p.fee_cents) bits.push(`Rent ${money(p.rent_cents)} + card fee ${money(p.fee_cents)}`);
      if (p.status === "succeeded") bits.push(p.ledger_id ? `In the rent ledger as ${p.ledger_id}` : "Ledger entry pending");
      if (p.status === "processing") bits.push("Bank payment clearing (3–5 business days)");
      if (p.reversed_cents) bits.push(`${money(p.reversed_cents)} reversed in the ledger`);
      if (p.failure) bits.push(p.failure);
      bits.push(`Stripe ${p.id}`);
      bits.forEach((x) => body.append(el("p", "t-meta", x)));
      d.append(sm, body); li.append(d); pays.append(li);
    }
  }

  function row(r, st) {
    const key = `${r.property}|${r.unit}`;
    const li = el("li", `trow prt s-${st}`); const d = el("details"); d.open = open.has(key);
    d.addEventListener("toggle", () => (d.open ? open.add(key) : open.delete(key)));
    const s = el("summary"); const top = el("span", "t-top");
    const tag = { none: "Not invited", invited: "Invited", in: "Signed in", off: "Turned off" }[st];
    top.append(el("i", "t-dot"), el("span", "t-where", r.tenant), el("span", "o-amt", r.acct && r.acct.autopay ? "Autopay" : tag));
    s.append(top, el("span", "t-what", `${street(r.property)} · ${r.unit}`));
    if (r.acct) s.append(el("span", "t-what", r.acct.email + (r.acct.invited_at ? ` · invited ${day(r.acct.invited_at)}` : "")));
    d.append(s);
    const body = el("div", "t-body"); const err = el("p", "t-err");
    if (!r.acct) {
      const email = el("input", "o-note"); email.type = "email"; email.placeholder = "Tenant's email"; email.autocomplete = "off";
      const go = el("button", "submit t-save", "Send invite"); go.type = "button";
      go.addEventListener("click", async () => {
        err.textContent = ""; go.disabled = true; go.textContent = "Sending…";
        try { const out = await post("/api/portal/tenants", { email: email.value, property: r.property, unit: r.unit, name: r.tenant });
          open.add(key); if (out.dev_link) alertLink(out.dev_link); await load(); }
        catch (e) { err.textContent = e.message; go.disabled = false; go.textContent = "Send invite"; }
      });
      body.append(email, go, err);
    } else {
      const btns = el("div", "t-btns");
      const resend = el("button", "t-btn", "Resend invite"); resend.type = "button";
      resend.addEventListener("click", async () => { resend.disabled = true; try { await post(`/api/portal/tenants/${r.acct.id}/invite`); resend.textContent = "Sent"; } catch (e) { err.textContent = e.message; resend.disabled = false; } });
      const tog = el("button", "t-btn", r.acct.active ? "Turn off access" : "Turn on access"); tog.type = "button";
      tog.addEventListener("click", async () => { try { await post(`/api/portal/tenants/${r.acct.id}`, { active: !r.acct.active }); await load(); } catch (e) { err.textContent = e.message; } });
      btns.append(resend, tog); body.append(btns, err);
    }
    body.append(leaseForm(r));
    const lg = el("div", "lg"); body.append(lg);
    const fill = () => ledgerBox(r, lg);
    if (d.open) fill(); else d.addEventListener("toggle", () => { if (d.open && !lg.dataset.loaded) fill(); });
    d.append(body); li.append(d); return li;
  }

  // Lease details shown to the tenant under "My lease". Blank fields show "Ask the office".
  function leaseForm(r) {
    const L = (data.leases || []).find((x) => x.property === r.property && x.unit === r.unit) || {};
    let hh = []; try { hh = JSON.parse(L.household || "[]"); } catch (e) {}
    const box = el("div", "lz lz-lease"); box.append(el("p", "t-label", "Lease details (tenant sees these)"));
    const field = (label, name, value, type) => {
      const lab = el("label", "lz-f"); lab.append(el("span", null, label));
      let inp;
      if (type === "select") {
        inp = el("select"); [["", "Not set"], ["fixed", "Fixed term"], ["month-to-month", "Month to month"]].forEach(([v, t]) => inp.append(new Option(t, v)));
        inp.value = value || "";
      } else { inp = el("input"); inp.type = type || "text"; inp.value = value ?? ""; if (type === "text") inp.autocomplete = "off"; }
      inp.name = name; lab.append(inp); box.append(lab); return inp;
    };
    const dollars = (c) => (c == null ? "" : (c / 100).toFixed(2));
    const f = {
      lease_start: field("Move-in date", "lease_start", L.lease_start, "date"),
      lease_end: field("Lease ends", "lease_end", L.lease_end, "date"),
      move_out: field("Move-out date (after notice)", "move_out", L.move_out, "date"),
      lease_type: field("Lease type", "lease_type", L.lease_type, "select"),
      household: field("Also on the lease (comma between names)", "household", hh.join(", "), "text"),
      deposit_cents: field("Deposit on file ($)", "deposit_cents", dollars(L.deposit_cents), "text"),
      last_month_cents: field("Prepaid last month on file ($)", "last_month_cents", dollars(L.last_month_cents), "text")
    };
    f.deposit_cents.inputMode = f.last_month_cents.inputMode = "decimal";
    const err = el("p", "t-err"); const save = el("button", "t-btn t-done t-save-lease", "Save lease details"); save.type = "button";
    save.addEventListener("click", async () => {
      err.textContent = ""; save.disabled = true; save.textContent = "Saving…";
      const payload = { property: r.property, unit: r.unit };
      for (const [k, inp] of Object.entries(f)) payload[k] = inp.value;
      try { await post("/api/portal/lease", payload); save.textContent = "Saved"; await load(); }
      catch (e) { err.textContent = e.message; save.disabled = false; save.textContent = "Save lease details"; }
    });
    box.append(err, save); return box;
  }
  // The unit's ledger: starting balance, rent each 1st, late fees, charges, credits, payments, running balance.
  const todayET = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());
  const signed = (c) => (c < 0 ? "−" : "") + money(Math.abs(c));
  // Credits over $100 and waived late fees need the owner's OK, with its date.
  const askOk = (what) => {
    const d = prompt(`${what} needs the owner's OK. Date they OK'd it (YYYY-MM-DD):`, todayET());
    return d && /^\d{4}-\d{2}-\d{2}$/.test(d.trim()) ? d.trim() : null;
  };
  async function ledgerBox(r, box) {
    box.dataset.loaded = "1"; box.textContent = "";
    box.append(el("p", "t-label", "Ledger"));
    const q = new URLSearchParams({ property: r.property, unit: r.unit });
    let L;
    try { const res = await fetch(`/api/portal/ledger?${q}`, { credentials: "same-origin", cache: "no-store" }); L = await res.json(); if (!res.ok) throw new Error(L.error); }
    catch (e) { box.append(el("p", "t-err", "Couldn't load the ledger.")); return; }
    if (!L.set) { box.append(el("p", "t-meta", "No starting balance yet. The ledger starts once this tenant's opening balance is set.")); return; }
    const err = el("p", "t-err");
    const now = el("div", "lg-now"); now.append(el("span", null, L.owed_cents < 0 ? "Credit now" : "Owes now"), el("b", null, money(Math.abs(L.owed_cents))));
    const head = el("div", "lg-row lg-head"); head.append(el("span", "lg-l", "Newest first"), el("span", "lg-a", "Amount"), el("span", "lg-b", "Balance"));
    const tbl = el("ul", "lg-list");
    for (const x of [...L.lines].reverse()) {
      const li = el("li", `lg-row k-${x.kind}${x.voided ? " voided" : ""}`);
      const left = el("div", "lg-l"); left.append(el("span", "lg-d", day(x.on + "T12:00:00")), el("span", "lg-t", x.label));
      if (x.voided) left.append(el("span", "lg-v", `${x.kind === "late_fee" ? "Waived" : "Voided"}: ${x.void_reason}${x.approved_on ? ` · Owner OK'd ${day(x.approved_on + "T12:00:00")}` : ""}`));
      else if (x.approved_on) left.append(el("span", "lg-v", `Owner OK'd ${day(x.approved_on + "T12:00:00")}`));
      const bal = el("span", "lg-b"); if (!x.voided) { bal.append(el("i", null, "Balance "), document.createTextNode(signed(x.balance_cents))); }
      li.append(left, el("span", "lg-a", signed(x.amount_cents)), bal);
      if (x.id && x.id.startsWith("C-") && !x.voided) {
        const waive = x.kind === "late_fee";
        const v = el("button", "lg-x", waive ? "Waive" : "Void"); v.type = "button";
        v.addEventListener("click", async () => {
          const why = prompt(waive ? "Why is this late fee waived? (the tenant may see it)" : "Why is this being voided?");
          if (!why) return;
          const body = { reason: why };
          if (waive) { body.owner_ok_on = askOk("Waiving a late fee"); if (!body.owner_ok_on) return; }
          try { await post(`/api/portal/charges/${x.id}/void`, body); await ledgerBox(r, box); await load(); } catch (e) { err.textContent = e.message; }
        });
        li.append(v);
      }
      tbl.append(li);
    }
    box.append(now, head, tbl);
    // Add a charge or credit.
    const add = el("div", "lg-add");
    const kind = el("select"); [["charge", "Charge"], ["credit", "Credit"]].forEach(([v, t]) => kind.append(new Option(t, v)));
    const amt = el("input"); amt.inputMode = "decimal"; amt.placeholder = "Amount ($)";
    const note = el("input"); note.placeholder = "What it's for"; note.autocomplete = "off";
    const go = el("button", "t-btn", "Add"); go.type = "button";
    go.addEventListener("click", async () => {
      err.textContent = "";
      const cents = Math.round(parseFloat(amt.value) * 100);
      const body = { property: r.property, unit: r.unit, kind: kind.value, amount_cents: cents, note: note.value };
      if (kind.value === "credit" && cents > 10000) { body.owner_ok_on = askOk("A credit over $100"); if (!body.owner_ok_on) return; }
      go.disabled = true;
      try { await post("/api/portal/charges", body); await ledgerBox(r, box); await load(); }
      catch (e) { err.textContent = e.message; go.disabled = false; }
    });
    add.append(kind, amt, note, go);
    box.append(add, el("p", "lg-hint", "The tenant reads this note."), err);
    // Prepaid last month's rent: only in the lease's final month or the month of move-out , and only once.
    const lease = (data.leases || []).find((x) => x.property === r.property && x.unit === r.unit);
    const m1 = (d) => d && `${d.slice(0, 7)}-01`, t = todayET();
    const ending = lease && ((lease.lease_end && t >= m1(lease.lease_end)) || (lease.move_out && t >= m1(lease.move_out)));
    if (lease && lease.last_month_cents > 0 && !L.lines.some((x) => x.kind === "last_month" && !x.voided)) {
      const lmBox = el("div", "lg-lm");
      if (ending) {
        const lm = el("button", "t-btn", `Apply last month's rent (${money(lease.last_month_cents)})`); lm.type = "button";
        lm.addEventListener("click", async () => {
          if (!confirm(`Take ${money(lease.last_month_cents)} prepaid last month's rent off ${r.tenant}'s balance?`)) return;
          try { await post("/api/portal/charges", { property: r.property, unit: r.unit, kind: "last_month" }); await ledgerBox(r, box); await load(); } catch (e) { err.textContent = e.message; }
        });
        lmBox.append(lm);
      } else lmBox.append(el("p", "t-meta", `Prepaid last month's rent on file: ${money(lease.last_month_cents)}. It can be applied in the lease's final month or the month of move-out.`));
      box.append(lmBox);
    }
  }
  function alertLink(link) { console.log("dev sign-in link", link); }

  load();

  // ---------- Door notices: a PDF with a code per unit ----------
  const doorForm = $("#door"), doorB = $("#door-b");
  function doorBuildings() {
    if (!data || doorB.options.length) return;
    const bs = [...new Set(data.units.map((u) => u.property))].filter((p) => !window.showBuilding || window.showBuilding(p))
      .sort((a, b) => (window.byPurchase ? window.byPurchase(street(a), street(b)) : a.localeCompare(b)));
    for (const b of bs) doorB.append(Object.assign(document.createElement("option"), { value: b, textContent: street(b) }));
  }
  doorForm.addEventListener("submit", async (e) => {
    e.preventDefault(); const err = $("#door-err"), go = $("#door-go"); err.textContent = "";
    if (!doorB.value) { err.textContent = "Pick a building."; return; }
    go.disabled = true; go.textContent = "Making the PDF…";
    try {
      const q = new URLSearchParams({ b: doorB.value }); if ($("#door-all").checked) q.set("all", "1");
      const res = await fetch(`/api/portal/door-notices?${q}`, { credentials: "same-origin", cache: "no-store" });
      if (!res.ok) { const o = await res.json().catch(() => ({})); throw new Error(o.error || "Couldn't make the PDF."); }
      const blob = await res.blob(), name = ((res.headers.get("content-disposition") || "").match(/filename="([^"]+)"/) || [])[1] || "door-notices.pdf";
      const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: name });
      document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 60e3);
    } catch (x) { err.textContent = x.message; }
    finally { go.disabled = false; go.textContent = "Download the PDF"; }
  });

  // ---------- Join requests waiting for staff ----------
  async function loadJoin() {
    const res = await fetch("/api/portal/join-requests", { credentials: "same-origin", cache: "no-store" });
    if (!res.ok) return;
    const { requests } = await res.json(), ul = $("#jr"); ul.textContent = "";
    $("#jr-box").hidden = !requests.length;
    for (const r of requests) {
      const li = el("li", "trow jr-row"), main = el("div", "jr-main");
      const what = el("span", "t-what", `${r.name ? r.email + " · " : ""}${street(r.property)} · ${r.unit} · `); what.append(el("span", "nw", day(r.created_at)));
      main.append(el("span", "t-where", r.name || r.email), what);
      const btns = el("div", "t-btns"), err = el("p", "t-err");
      const ok = el("button", "submit", "Approve"), no = el("button", "t-btn", "Decline"); ok.type = no.type = "button";
      const act = (action, b) => async () => {
        ok.disabled = no.disabled = true; err.textContent = "";
        try { await post(`/api/portal/join-requests/${r.id}`, { action }); await Promise.all([loadJoin(), load()]); }
        catch (x) { err.textContent = x.message; ok.disabled = no.disabled = false; }
      };
      ok.addEventListener("click", act("approve")); no.addEventListener("click", act("decline"));
      btns.append(ok, no); li.append(main, btns, err); ul.append(li);
    }
  }
  loadJoin().catch(() => {});
})();
