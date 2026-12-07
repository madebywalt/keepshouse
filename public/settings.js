/* Keeps House — Settings: appearance (saved on this device), account, the office TV, and which buildings show. */
(() => {
  "use strict";
  const $ = (s) => document.querySelector(s);
  let current = "auto";
  try { current = localStorage.getItem("landlord.appearance") || "auto"; } catch (e) {}
  const buttons = document.querySelectorAll("[data-appearance]");
  const mark = () => buttons.forEach((b) => b.setAttribute("aria-checked", String(b.dataset.appearance === current)));
  buttons.forEach((b) => b.addEventListener("click", () => {
    current = b.dataset.appearance;
    try { current === "auto" ? localStorage.removeItem("landlord.appearance") : localStorage.setItem("landlord.appearance", current); } catch (e) {}
    if (current === "auto") document.documentElement.removeAttribute("data-theme"); else document.documentElement.setAttribute("data-theme", current);
    mark();
  }));
  mark();
  fetch("/api/work-orders", { credentials: "same-origin", cache: "no-store" }).then((r) => (r.ok ? r.json() : null))
    .then((o) => { $("#st-email").textContent = (o && o.email) || "Unknown"; }).catch(() => { $("#st-email").textContent = "Unknown"; });
  // Buildings shown: a switch per building (on = shown), saved on this device.
  const ul = $("#st-bldgs");
  let hidden = [...window.BUILDING_HIDDEN];
  for (const b of window.BUILDING_ALL) {
    const li = document.createElement("li"); li.className = "tp-li";
    const lab = document.createElement("label"); lab.className = "st-sw-row";
    const m = document.createElement("span"); m.className = "tp-main"; m.textContent = b;
    const sw = document.createElement("input"); sw.type = "checkbox"; sw.className = "st-sw"; sw.setAttribute("role", "switch"); sw.checked = !hidden.includes(b);
    sw.setAttribute("aria-label", `Show ${b}`);
    sw.addEventListener("change", () => {
      hidden = sw.checked ? hidden.filter((x) => x !== b) : [...new Set([...hidden, b])];
      try { localStorage.setItem("landlord.hidden", JSON.stringify(hidden)); } catch (e) {}
    });
    lab.append(m, sw); li.append(lab); ul.append(li);
  }
})();
// the vendor's email for work orders.
(() => {
  const inp = document.getElementById("st-vendor"), btn = document.getElementById("st-vendor-save"), msg = document.getElementById("st-vendor-msg");
  if (!inp) return;
  fetch("/api/settings/vendors", { credentials: "same-origin" }).then((r) => r.json()).then((s) => { inp.value = s.default_vendor_email || ""; }).catch(() => {});
  btn.addEventListener("click", async () => {
    msg.textContent = ""; btn.disabled = true;
    try {
      const r = await fetch("/api/settings/vendors", { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify({ default_vendor_email: inp.value }) });
      const o = await r.json().catch(() => ({})); if (!r.ok) throw new Error(o.error || "Couldn't save.");
      inp.value = o.default_vendor_email; msg.textContent = "Saved";
    } catch (e) { msg.textContent = e.message; }
    btn.disabled = false;
  });
})();
// Monthly close: last month by default; the summary updates as the month changes.
(() => {
  const m = document.getElementById("st-close-month"), dl = document.getElementById("st-close-dl"), sum = document.getElementById("st-close-sum");
  if (!m) return;
  const d = new Date(); d.setDate(1); d.setMonth(d.getMonth() - 1);
  m.value = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
  const money = (c) => (c < 0 ? "−" : "") + "$" + (Math.abs(c) / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const show = async () => {
    dl.href = `/api/close.csv?month=${m.value}`; document.getElementById("st-close-tot").href = `/api/close-totals.csv?month=${m.value}`; sum.textContent = "";
    const cats = document.getElementById("st-close-cats"); cats.textContent = "";
    try {
      const r = await fetch(`/api/close?month=${m.value}`, { credentials: "same-origin" }); const o = await r.json(); if (!r.ok) throw new Error(o.error);
      const t = o.totals;
      if (o.receipts_complete === false) { const w = document.createElement("p"); w.className = "st-warn"; w.textContent = "Rent receipts may be incomplete: this month is before you started collecting rent in Keeps House. Don't book the gap between billed and received as owed."; sum.append(w); }
      for (const [k, v] of [["Rent due", money(t.rent_due)], ["Fees and charges", money(t.fees_charges)], ["Credits", money(t.credits)], ["Payments received", money(t.received)], ["Stripe fees", money(t.stripe_fees)], ...(t.bills ? [["Bills", money(t.bills)]] : []), ["Rows in the file", String(t.rows)]]) {
        const row = document.createElement("div"); row.className = "tp-r"; const dt = document.createElement("dt"); dt.textContent = k; const dd = document.createElement("dd"); dd.textContent = v; row.append(dt, dd); sum.append(row);
      }
      // Totals by category , to tie out against the file.
      if (o.by_category && o.by_category.length) {
        const tb = document.createElement("table"); tb.className = "ut st-cat";
        tb.innerHTML = "<tr><th>Category</th><th>Kind</th><th class=\"num\">Rows</th><th class=\"num\">Total</th></tr>";
        for (const c of o.by_category) {
          const tr = document.createElement("tr");
          for (const [txt, cls] of [[c.category, ""], [c.kind === "billed" ? "Billed to tenants" : "Cash", ""], [String(c.rows), "num"], [money(c.cents), "num"]]) { const td = document.createElement("td"); td.textContent = txt; if (cls) td.className = cls; tr.append(td); }
          tb.append(tr);
        }
        const h = document.createElement("p"); h.className = "st-note st-pad"; h.textContent = "By category";
        cats.append(h, tb);
      }
    } catch (e) { const p = document.createElement("p"); p.className = "st-note st-pad"; p.textContent = "Couldn't load that month."; sum.append(p); }
  };
  m.addEventListener("change", show); show();
})();
// How you use Keeps House: owner, property manager or both (shared by everyone who signs in).
(() => {
  const bs = document.querySelectorAll("[data-role]"), note = document.getElementById("st-role-note");
  if (!bs.length) return;
  const mark = (r) => bs.forEach((b) => b.setAttribute("aria-checked", String(b.dataset.role === r)));
  fetch("/api/settings/account", { credentials: "same-origin" }).then((r) => r.json()).then((o) => mark(o.account_role || "both")).catch(() => {});
  bs.forEach((b) => b.addEventListener("click", async () => {
    const prev = [...bs].find((x) => x.getAttribute("aria-checked") === "true"); mark(b.dataset.role);
    try {
      const r = await fetch("/api/settings/account", { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify({ account_role: b.dataset.role }) });
      if (!r.ok) throw new Error();
    } catch (e) { if (prev) mark(prev.dataset.role); note.textContent = "Couldn't save. Try again."; }
  }));
})();
// Hosting (yourself or with us) and Stripe: what's set up, no secrets.
(() => {
  const plans = document.querySelectorAll("[data-plan]"), hdl = document.getElementById("st-host-dl"), sdl = document.getElementById("st-stripe-dl");
  if (!plans.length) return;
  const row = (dl, k, v, cls) => { const r = document.createElement("div"); r.className = "tp-r"; const dt = document.createElement("dt"); dt.textContent = k; const dd = document.createElement("dd"); dd.textContent = v; if (cls) dd.className = cls; r.append(dt, dd); dl.append(r); };
  const mark = (p) => plans.forEach((b) => b.setAttribute("aria-checked", String(b.dataset.plan === p)));
  fetch("/api/settings/hosting", { credentials: "same-origin" }).then((r) => r.json()).then((o) => {
    mark(o.plan);
    const h = o.hosting;
    row(hdl, "Runs on", `${h.provider} · worker “${h.worker}”`); row(hdl, "Database", `Cloudflare D1 · “${h.database}”`);
    row(hdl, "Keeps House address", h.app_host); if (h.portal_host) row(hdl, "Tenant portal", h.portal_host);
    row(hdl, "Staff sign-in", h.sign_in, h.access_team ? "" : "st-bad"); row(hdl, "Email", h.mail_from ? `${h.email} · ${h.mail_from.replace(/^.*<|>$/g, "")}` : h.email, h.email === "Not set up" ? "st-bad" : "");
    const s = o.stripe;
    row(sdl, "Account", s.connected ? (s.mode === "live" ? "Connected · live" : "Connected · test mode") : "Not connected", s.connected ? (s.mode === "live" ? "st-ok" : "st-warn") : "st-bad");
    row(sdl, "Payment updates (webhook)", s.webhook ? "Set up" : "Not set up", s.webhook ? "st-ok" : "st-bad");
    if (s.webhook_url) row(sdl, "Webhook address", s.webhook_url);
    row(sdl, "Bank payments (ACH)", s.bank ? "On · free for tenants" : "Off");
    row(sdl, "Card payments", s.cards ? `On · ${s.card_fee_pct}% fee` : "Off");
    row(sdl, "Late fees", s.late_fees ? "On" : "Off");
  }).catch(() => { row(hdl, "Hosting", "Couldn't load"); });
  plans.forEach((b) => b.addEventListener("click", async () => {
    const prev = [...plans].find((x) => x.getAttribute("aria-checked") === "true"); mark(b.dataset.plan);
    try { const r = await fetch("/api/settings/hosting", { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify({ plan: b.dataset.plan }) }); if (!r.ok) throw new Error(); }
    catch (e) { if (prev) mark(prev.dataset.plan); }
  }));
})();
// Sections across the top: General, Money, Communication, Hosting. The page shows one at a time (remembered in the address).
(() => {
  const nav = document.getElementById("st-tabs"); if (!nav) return;
  const TABS = [["general", "General", ["Company", "Appearance", "How you use Keeps House", "Account", "Team", "Buildings shown", "Office TV", "Roadmap"]],
    ["money", "Money", ["Stripe", "Monthly close"]], ["comms", "Communication", ["Email templates"]], ["hosting", "Hosting", ["Hosting", "Tenant portal address"]]];
  const cards = [...document.querySelectorAll("main section.st-card")];
  const tabOf = (c) => { const t = (c.querySelector(".tp-t") || {}).textContent || ""; return (TABS.find(([, , xs]) => xs.includes(t)) || TABS[0])[0]; };
  const show = (id) => {
    cards.forEach((c) => { c.hidden = tabOf(c) !== id; });
    nav.querySelectorAll("button").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.tab === id)));
    try { history.replaceState(null, "", `#${id}`); } catch (e) {}
  };
  TABS.forEach(([id, label]) => { const b = document.createElement("button"); b.type = "button"; b.className = "pill"; b.dataset.tab = id; b.append(Object.assign(document.createElement("span"), { textContent: label })); b.addEventListener("click", () => show(id)); nav.append(b); });
  const want = location.hash.slice(1);
  show(TABS.some(([id]) => id === want) ? want : "general");
})();

// Tenant portal address: the built-in address, plus the customer's own (pay.theircompany.com) with the one DNS record to add.
(() => {
  "use strict";
  const box = document.getElementById("pd-body"); if (!box) return;
  const el = (t, c, x) => { const e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; };
  const api = async (path, body) => {
    const r = await fetch(path, body ? { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : { credentials: "same-origin", cache: "no-store" });
    const o = await r.json().catch(() => ({})); if (!r.ok) throw new Error(o.error || "Couldn't save."); return o;
  };
  const copyBtn = (v) => { const b = el("button", "pd-copy", "Copy"); b.type = "button"; b.addEventListener("click", () => { try { navigator.clipboard.writeText(v); b.textContent = "Copied"; setTimeout(() => (b.textContent = "Copy"), 1500); } catch (e) {} }); return b; };
  function render(o) {
    box.textContent = "";
    const list = el("ul", "pd-list");
    for (const h of o.built_in) { const li = el("li"); const a = el("a", "pd-host", h); a.href = `https://${h}`; a.target = "_blank"; a.rel = "noopener"; li.append(a, el("span", "kc ok", "Connected")); list.append(li); }
    for (const d of o.domains) {
      const li = el("li", "pd-item"); const top = el("div", "pd-top");
      top.append(el("span", "pd-host", d.hostname), el("span", `kc ${d.status === "active" ? "ok" : d.status === "failed" ? "bad" : "due"}`, d.status === "active" ? "Connected" : d.status === "failed" ? "Not connected" : "Waiting"));
      li.append(top);
      if (d.status !== "active") {
        li.append(el("p", "pd-detail", d.detail || "Waiting for the DNS record"));
        const sub = d.hostname.split(".")[0];
        const rec = el("div", "pd-rec");
        for (const [k, v, cp] of [["Type", "CNAME"], ["Name", sub, true], ["Points to", o.target, true]]) { const r = el("div", "pd-r"); r.append(el("span", "pd-k", k), el("code", null, v)); if (cp) r.append(copyBtn(v)); else r.append(el("span")); rec.append(r); }
        li.append(rec, el("p", "pd-help", "Add this record where your domain is managed (GoDaddy, Squarespace, Namecheap, Cloudflare and so on). It usually connects within minutes, sometimes up to a day."));
      }
      const acts = el("div", "pd-acts");
      if (d.status !== "active") { const c = el("button", "t-btn", "Check now"); c.type = "button"; c.addEventListener("click", async () => { c.disabled = true; c.textContent = "Checking…"; try { render(await api("/api/settings/portal-domains/check", { hostname: d.hostname })); } catch (e) { err.textContent = e.message; c.disabled = false; c.textContent = "Check now"; } }); acts.append(c); }
      const rm = el("button", "link-btn sd-rm", "Remove"); rm.type = "button";
      rm.addEventListener("click", async () => { if (!confirm(`Stop using ${d.hostname} for the tenant portal?`)) return; try { render(await api("/api/settings/portal-domains/remove", { hostname: d.hostname })); } catch (e) { err.textContent = e.message; } });
      acts.append(rm); li.append(acts); list.append(li);
    }
    box.append(list);
    const add = el("form", "pd-add"); add.noValidate = true;
    const inp = el("input"); inp.type = "text"; inp.placeholder = "pay.yourcompany.com"; inp.autocomplete = "off"; inp.setAttribute("aria-label", "Your portal address"); inp.inputMode = "url";
    const go = el("button", "t-btn t-done", "Add address"); go.type = "submit";
    add.append(inp, go);
    const err = el("p", "t-err");
    add.addEventListener("submit", async (e) => { e.preventDefault(); err.textContent = ""; go.disabled = true; try { render(await api("/api/settings/portal-domains/add", { hostname: inp.value })); } catch (x) { err.textContent = x.message; go.disabled = false; } });
    box.append(add, err);
    if (!o.ready && o.domains.length) box.append(el("p", "pd-help", "Connecting your own address switches on with Keeps House hosting."));
  }
  api("/api/settings/portal-domains").then(render).catch(() => { box.append(el("p", "st-note", "Couldn't load the portal address.")); });
})();

// Company: name, mailing address, phone and reply-to email shown to tenants and vendors.
(() => {
  const f = document.getElementById("st-co-form");
  if (!f) return;
  const F = ["name", "address", "phone", "email"], el = (k) => document.getElementById("st-co-" + k), msg = document.getElementById("st-co-msg");
  fetch("/api/settings/company", { credentials: "same-origin", cache: "no-store" }).then((r) => r.json()).then((o) => F.forEach((k) => { el(k).value = o[k] || ""; })).catch(() => {});
  f.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!el("name").value.trim()) { msg.textContent = "Enter your company name."; el("name").focus(); return; }
    const btn = f.querySelector("button"); btn.disabled = true; msg.textContent = "Saving...";
    try {
      const r = await fetch("/api/settings/company", { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify(Object.fromEntries(F.map((k) => [k, el(k).value]))) });
      const o = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(o.error || "Couldn't save.");
      F.forEach((k) => { el(k).value = o[k] || ""; }); msg.textContent = "Saved. New emails use these details.";
    } catch (err) { msg.textContent = err.message; } finally { btn.disabled = false; }
  });
})();
