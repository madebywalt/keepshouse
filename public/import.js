/* Keeps House: import tenants from a spreadsheet (Tenants page). Read a CSV, match its columns, check every row on the
   server, show what will happen, then import. Nothing is saved until the person presses Import. */
(() => {
  "use strict";
  const box = document.getElementById("imp"), open = document.getElementById("imp-open");
  if (!box || !open) return;
  const FIELDS = [
    ["building", "Building", ["building", "property", "address", "building address", "street"]],
    ["unit", "Unit", ["unit", "apt", "apartment", "suite", "unit number", "space"]],
    ["tenant", "Tenant", ["tenant", "name", "tenant name", "resident", "full name"]],
    ["email", "Email", ["email", "e-mail", "email address"]],
    ["phone", "Phone", ["phone", "phone number", "mobile", "cell"]],
    ["rent", "Rent", ["rent", "monthly rent", "rent amount"]],
    ["lease_start", "Lease start", ["lease start", "start", "move in", "move-in", "move in date", "lease from"]],
    ["lease_end", "Lease end", ["lease end", "end", "lease to", "expires", "lease expiration"]],
    ["balance", "Owes today", ["balance", "owes", "owed", "balance owed", "owes today", "amount owed", "current balance"]],
    ["deposit", "Deposit", ["deposit", "security deposit"]],
  ];
  const TEMPLATE = "Building,Unit,Tenant,Email,Phone,Rent,Lease start,Lease end,Owes today,Deposit\n" +
    "123 Main St,Unit 1,Jane Example,jane@example.com,(412) 555-0100,1250,2026-01-01,2026-12-31,0,1250\n";
  const el = (t, c, x) => { const e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; };
  const norm = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

  // CSV: quoted fields, doubled quotes, commas and new lines inside quotes.
  function parse(text) {
    const rows = []; let row = [], f = "", q = false;
    text = text.replace(/^﻿/, "");
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) { if (c === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
      else if (c === '"') q = true;
      else if (c === ",") { row.push(f); f = ""; }
      else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; row.push(f); rows.push(row); row = []; f = ""; }
      else f += c;
    }
    if (f || row.length) { row.push(f); rows.push(row); }
    return rows.filter((r) => r.some((x) => String(x).trim()));
  }

  let rows = null, map = null;
  async function post(commit) {
    const res = await fetch("/api/tenants/import", { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" },
      body: JSON.stringify({ commit, rows }) });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(out.error || "Couldn't check the file. Try again in a minute.");
    return out;
  }

  function start() {
    box.textContent = "";
    const h = el("div", "tp-h"); h.append(el("h2", "tp-t", "Import from a spreadsheet")); h.querySelector("h2").id = "imp-h";
    const body = el("div", "imp-body");
    body.append(el("p", "imp-lede", "Add all your current tenants at once. Save your spreadsheet as a CSV file with one row per tenant. New buildings and units are added for you."));
    const cols = el("p", "imp-cols"); cols.append(el("b", null, "Columns: "), "Building, Unit, Tenant, Rent. Optional: Email, Phone, Lease start, Lease end, Owes today, Deposit.");
    const tpl = el("a", "imp-tpl", "Download a template");
    tpl.href = URL.createObjectURL(new Blob([TEMPLATE], { type: "text/csv" })); tpl.download = "keepshouse-tenants-template.csv";
    const pick = el("label", "t-btn imp-pick"); pick.append("Choose a CSV file");
    const inp = el("input"); inp.type = "file"; inp.accept = ".csv,text/csv"; inp.className = "sr"; pick.append(inp);
    const err = el("p", "imp-err"); err.setAttribute("role", "alert");
    inp.addEventListener("change", () => {
      const f = inp.files && inp.files[0]; if (!f) return;
      if (f.size > 2_000_000) { err.textContent = "That file is too big. Split it into smaller files and import them one at a time (up to 500 rows each)."; return; }
      const r = new FileReader();
      r.onload = () => read(String(r.result || ""), f.name, err);
      r.onerror = () => { err.textContent = "Couldn't read that file."; };
      r.readAsText(f);
    });
    const acts = el("div", "imp-acts"); acts.append(pick, tpl);
    body.append(cols, acts, err);
    box.append(h, body);
  }

  async function read(text, name, err) {
    err.textContent = "";
    const all = parse(text);
    if (all.length < 2) { err.textContent = "That file has no rows under the header."; return; }
    const head = all[0].map(norm);
    map = {};
    for (const [k, , names] of FIELDS) { const ns = names.map(norm); const i = head.findIndex((h) => ns.includes(h)); if (i >= 0) map[k] = i; }
    const missing = FIELDS.slice(0, 3).concat([FIELDS[5]]).filter(([k]) => map[k] == null).map(([, label]) => label);
    if (missing.length) { err.textContent = `Couldn't find these columns: ${missing.join(", ")}. Check the header row, or start from the template.`; return; }
    rows = all.slice(1).map((r) => Object.fromEntries(Object.entries(map).map(([k, i]) => [k, r[i] ?? ""])));
    try { review(await post(false), name); } catch (e) { err.textContent = e.message; }
  }

  function review(out, name) {
    const s = out.summary;
    box.querySelector(".imp-body").remove();
    const body = el("div", "imp-body");
    body.append(el("p", "imp-file", name));
    const facts = el("ul", "imp-facts");
    const fact = (n, label, cls) => { const li = el("li", cls || ""); li.append(el("b", null, String(n)), el("span", null, label)); facts.append(li); };
    if (s.ready || !s.problems) fact(s.ready, s.ready === 1 ? "tenant ready to import" : "tenants ready to import", s.ready ? "ok" : "");
    if (s.new_buildings) fact(s.new_buildings, s.new_buildings === 1 ? "new building" : "new buildings");
    if (s.new_units) fact(s.new_units, s.new_units === 1 ? "new unit" : "new units");
    if (s.skipped) fact(s.skipped, s.skipped === 1 ? "row skipped: the unit already has a tenant" : "rows skipped: the unit already has a tenant");
    if (s.problems) fact(s.problems, s.problems === 1 ? "row to fix" : "rows to fix", "bad");
    body.append(facts);
    const flagged = out.rows.filter((r) => r.errors.length || r.skip);
    if (flagged.length) {
      const wrap = el("div", "imp-wrap"), t = el("table", "imp-table"), tb = el("tbody");
      const hr = el("tr"); ["Row", "Unit", "Tenant", s.problems ? "What's wrong" : "Why skipped"].forEach((x) => hr.append(el("th", null, x)));
      const th = el("thead"); th.append(hr); t.append(th);
      for (const r of flagged.slice(0, 100)) {
        const tr = el("tr", r.errors.length ? "bad" : "skip");
        tr.append(el("td", null, String(r.row)), el("td", null, [r.building, r.unit].filter(Boolean).join(" · ")), el("td", null, r.tenant || "–"), el("td", null, r.errors.join(" ") || r.skip));
        tb.append(tr);
      }
      t.append(tb); wrap.append(t); body.append(wrap);
      // Phones: the same rows stacked, one block each.
      const list = el("ul", "imp-list");
      for (const r of flagged.slice(0, 100)) {
        const li = el("li", r.errors.length ? "bad" : "skip");
        li.append(el("b", null, [`Row ${r.row}`, r.building, r.unit].filter(Boolean).join(" · ")), el("span", null, r.tenant || "No name"), el("span", "why", r.errors.join(" ") || r.skip));
        list.append(li);
      }
      body.append(list);
    }
    const acts = el("div", "imp-acts"), err = el("p", "imp-err"); err.setAttribute("role", "alert");
    if (s.problems) {
      body.append(el("p", "imp-note", "Fix those rows in your spreadsheet, save it as a CSV and choose it again. Nothing has been saved yet."));
      const again = el("button", "t-btn", "Choose the file again"); again.type = "button"; again.addEventListener("click", start); acts.append(again);
    } else if (s.ready) {
      body.append(el("p", "imp-note", "Each tenant's balance starts at what they owe today. Rent is added on the 1st of each month from here on."));
      const go = el("button", "t-btn t-done", s.ready === 1 ? "Import 1 tenant" : `Import ${s.ready} tenants`); go.type = "button";
      go.addEventListener("click", async () => {
        go.disabled = true; go.textContent = "Importing…"; err.textContent = "";
        try {
          const r = await post(true);
          box.textContent = "";
          const done = el("div", "imp-body imp-done");
          done.append(el("p", "imp-lede", `${r.imported} ${r.imported === 1 ? "tenant" : "tenants"} imported.`));
          const ref = el("a", "t-btn", "See your tenants"); ref.href = "/tenants"; done.append(ref);
          box.append(done);
        } catch (e) { err.textContent = e.message; go.disabled = false; go.textContent = (s.ready === 1 ? "Import 1 tenant" : `Import ${s.ready} tenants`); }
      });
      const cancel = el("button", "t-btn", "Cancel"); cancel.type = "button"; cancel.addEventListener("click", start);
      acts.append(go, cancel);
    } else {
      body.append(el("p", "imp-note", "There's nothing new to import from this file."));
      const again = el("button", "t-btn", "Choose another file"); again.type = "button"; again.addEventListener("click", start); acts.append(again);
    }
    body.append(acts, err);
    box.append(body);
  }

  open.addEventListener("click", () => {
    const show = box.hidden;
    box.hidden = !show; open.setAttribute("aria-expanded", String(show));
    if (show) { start(); box.scrollIntoView({ block: "nearest", behavior: "smooth" }); }
  });
  if (location.hash === "#import") open.click();
})();
