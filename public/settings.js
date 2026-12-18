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
  // Privacy: blur sensitive information on this device (theme.js applies it on every page).
  const psw = $("#st-private-sw");
  if (psw) {
    try { psw.checked = localStorage.getItem("landlord.private") === "1"; } catch (e) {}
    psw.addEventListener("change", () => { if (window.khSetPrivate) window.khSetPrivate(psw.checked); });
  }
  fetch("/api/work-orders", { credentials: "same-origin", cache: "no-store" }).then((r) => (r.ok ? r.json() : null))
    .then((o) => { $("#st-email").textContent = (o && o.email) || "Unknown"; }).catch(() => { $("#st-email").textContent = "Unknown"; });
  // About you: the signed-in person's own details.
  (function () {
    const f = { full_name: $("#me-full"), preferred_name: $("#me-pref"), phone: $("#me-phone"), title: $("#me-title") };
    if (!f.full_name) return;
    const save = $("#me-save"), saved = $("#me-saved"), err = $("#me-err");
    let last = "";
    const cur = () => JSON.stringify(Object.fromEntries(Object.entries(f).map(([k, el]) => [k, el.value.trim()])));
    const dirty = () => { save.hidden = cur() === last; if (!save.hidden) saved.hidden = true; };
    const fill = (o) => { for (const k in f) f[k].value = o[k] || ""; last = cur(); dirty(); };
    fetch("/api/me", { credentials: "same-origin", cache: "no-store" }).then((r) => r.json()).then(fill).catch(() => {});
    for (const k in f) f[k].addEventListener("input", dirty);
    save.addEventListener("click", async () => {
      err.textContent = ""; save.disabled = true;
      try {
        const r = await fetch("/api/me", { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: cur() });
        const o = await r.json(); if (!r.ok) throw new Error(o.error || "Couldn't save.");
        fill(o); saved.hidden = false;
      } catch (e) { err.textContent = e.message; } finally { save.disabled = false; }
    });
  })();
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
  const now = document.getElementById("st-plan-now"), hdl = document.getElementById("st-host-dl"), sdl = document.getElementById("st-stripe-dl");
  if (!now) return;
  const row = (dl, k, v, cls) => { const r = document.createElement("div"); r.className = "tp-r"; const dt = document.createElement("dt"); dt.textContent = k; const dd = document.createElement("dd"); dd.textContent = v; if (cls) dd.className = cls; r.append(dt, dd); dl.append(r); };
  const mark = (o) => {
    now.textContent = "";
    const hosted = o.plan === "hosted";
    const top = document.createElement("div"); top.className = "st-plan-top";
    const t = document.createElement("b"); t.textContent = hosted ? "We host it" : "Host it yourself";
    const chip = document.createElement("span"); chip.className = "kc ok"; chip.textContent = "Your plan";
    top.append(t, chip);
    const d = document.createElement("p"); d.className = "st-note";
    d.textContent = hosted ? "We run Keeps House for you: updates, backups and support." : "Keeps House runs on your own Cloudflare account. You pay Cloudflare directly for anything over their free tier.";
    now.append(top, d);
    if (hosted && o.price) {
      const usd = (c) => "$" + (c / 100).toLocaleString("en-US", { minimumFractionDigits: c % 100 ? 2 : 0 });
      if (typeof o.price === "string") { const pr = document.createElement("p"); pr.className = "st-note"; pr.textContent = o.price; now.append(pr); }
      else {
        const big = document.createElement("p"); big.className = "st-price"; big.textContent = `${usd(o.price.monthly_cents)} a month`;
        const pr = document.createElement("p"); pr.className = "st-note";
        pr.textContent = `${o.price.units} units: $29 for the first 20, then $1 a month for each unit after that. Pay for the year (${usd(o.price.yearly_cents)}) and get two months free.`;
        now.append(big, pr);
        const dc = o.price.discount;
        if (dc && dc.until && dc.until >= new Date().toISOString().slice(0, 10)) {
          const until = new Date(dc.until + "T12:00:00").toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" });
          const d = document.createElement("p"); d.className = "st-disc";
          d.textContent = dc.percent >= 100 ? `Free until ${until} with code ${dc.code}.` : `${dc.percent}% off until ${until} with code ${dc.code}.`;
          if (dc.percent >= 100) big.classList.add("st-struck"); pr.after(d);
        }
      }
      if (typeof o.price === "object") {
        const g = document.createElement("div"); g.className = "appear st-appear st-cycle"; g.setAttribute("role", "radiogroup"); g.setAttribute("aria-label", "How you pay");
        const opts = [["monthly", "Pay monthly", `${usd(o.price.monthly_cents)} a month`], ["yearly", "Pay yearly", `${usd(o.price.yearly_cents)} a year`]];
        const btns = opts.map(([v, label, price]) => { const b = document.createElement("button"); b.type = "button"; b.setAttribute("role", "radio"); b.dataset.cycle = v;
          const l1 = document.createElement("span"); l1.className = "cy-l"; l1.textContent = label; const l2 = document.createElement("span"); l2.className = "cy-p"; l2.textContent = price; b.append(l1, l2); return b; });
        const note = document.createElement("p"); note.className = "st-note st-cycle-note";
        const set = (v) => { btns.forEach((b) => b.setAttribute("aria-checked", String(b.dataset.cycle === v))); note.textContent = v === "yearly" ? "Billed once a year. The change starts with your next bill." : "Billed each month. The change starts with your next bill."; };
        set(o.cycle || "monthly");
        btns.forEach((b) => b.addEventListener("click", async () => {
          const prev = btns.find((x) => x.getAttribute("aria-checked") === "true")?.dataset.cycle; if (prev === b.dataset.cycle) return; set(b.dataset.cycle);
          try { const r = await fetch("/api/settings/billing", { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify({ cycle: b.dataset.cycle }) }); if (!r.ok) throw new Error(); }
          catch (e) { set(prev); note.textContent = "Couldn't save. Try again."; }
        }));
        g.append(...btns); now.append(g, note);
        // Real billing (Stripe Checkout and Stripe's billing portal), shown once it's switched on for this install.
        fetch("/api/settings/billing", { credentials: "same-origin" }).then((r) => r.json()).then((bs) => {
          if (!bs || !bs.available) return;
          const btn = document.createElement("button"); btn.type = "button"; btn.className = "btn st-bill"; btn.textContent = bs.active ? "Manage billing" : "Set up billing";
          const er = document.createElement("p"); er.className = "t-err";
          btn.addEventListener("click", async () => {
            btn.disabled = true; er.textContent = "";
            try {
              const cyc = btns.find((x) => x.getAttribute("aria-checked") === "true")?.dataset.cycle || "monthly";
              const r = await fetch(bs.active ? "/api/settings/billing/portal" : "/api/settings/billing/checkout", { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify({ cycle: cyc }) });
              const x = await r.json(); if (!r.ok || !x.url) throw new Error(x.error || "Couldn't open billing.");
              location.href = x.url;
            } catch (e) { er.textContent = e.message; btn.disabled = false; }
          });
          note.after(btn, er);
        }).catch(() => {});
        const pd = o.price.discount, live = pd && pd.until && pd.until >= new Date().toISOString().slice(0, 10);
        if (!live) {
          const f = document.createElement("form"); f.className = "st-code"; f.noValidate = true;
          const lab = document.createElement("label"); lab.className = "lz-f"; const sp = document.createElement("span"); sp.textContent = "Have a code?";
          const inp = document.createElement("input"); inp.id = "st-code-in"; inp.autocomplete = "off"; inp.autocapitalize = "characters"; inp.spellcheck = false; inp.maxLength = 30;
          lab.append(sp, inp);
          const go = document.createElement("button"); go.type = "submit"; go.className = "t-btn"; go.textContent = "Apply";
          const er = document.createElement("p"); er.className = "t-err";
          f.append(lab, go, er); now.append(f);
          f.addEventListener("submit", async (e) => {
            e.preventDefault(); er.textContent = ""; go.disabled = true;
            try {
              const r = await fetch("/api/settings/code", { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify({ code: inp.value }) });
              const x = await r.json(); if (!r.ok) throw new Error(x.error || "Couldn't apply that code.");
              const h = await (await fetch("/api/settings/hosting", { credentials: "same-origin" })).json(); mark(h);
            } catch (x) { er.textContent = x.message; } finally { go.disabled = false; }
          });
        }
      }
    }
  };
  fetch("/api/settings/hosting", { credentials: "same-origin" }).then((r) => r.json()).then((o) => {
    mark(o);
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
})();
// Settings: a short list of sections; each section (General, Money...) is its own page with its cards.
// No side menu and no long scroll.
(() => {
  const main = document.querySelector("main.wrap"); if (!main) return;
  const GROUPS = [["general", "General", "Company, appearance, privacy, buildings shown", ["Company", "Appearance", "Privacy", "How you use Keeps House", "Buildings shown"]],
    ["money", "Money", "Rent portal, Stripe, late fees, monthly close", ["Rent portal", "Stripe", "Late fees", "Monthly close"]],
    ["communication", "Communication", "Email templates", ["Email templates"]],
    ["office", "Office", "Repairs board for the office TV", ["Repairs board for the office TV"]],
    ["hosting", "Hosting", "Your plan and the tenant portal address", ["Hosting", "Tenant portal address"]],
    ["account", "Account", "Your name, sign-in, team, your data, roadmap", ["About you", "Account", "Team", "Your data", "Roadmap"]]];
  const ICON = {
    general: '<circle cx="12" cy="12" r="3"/><path d="M12 3v2.5M12 18.5V21M3 12h2.5M18.5 12H21M5.6 5.6l1.8 1.8M16.6 16.6l1.8 1.8M5.6 18.4l1.8-1.8M16.6 7.4l1.8-1.8"/>',
    money: '<rect x="3" y="6" width="18" height="12" rx="2"/><circle cx="12" cy="12" r="2.6"/>',
    communication: '<path d="M4 6h16v11H9l-5 3.5z"/>',
    office: '<rect x="3" y="5" width="18" height="12" rx="2"/><path d="M8 21h8M12 17v4"/>',
    hosting: '<rect x="4" y="4" width="16" height="7" rx="1.5"/><rect x="4" y="13" width="16" height="7" rx="1.5"/><path d="M8 7.5h.01M8 16.5h.01"/>',
    account: '<circle cx="12" cy="8.5" r="3.6"/><path d="M5 19.5c1-3.4 3.8-5.3 7-5.3s6 1.9 7 5.3"/>'
  };
  const cards = [...main.querySelectorAll("section.st-card")];
  const title = (c) => ((c.querySelector(".tp-t") || {}).textContent || "").trim();
  const head = main.querySelector(":scope > header.head"), h1 = head && head.querySelector("h1"), sub = head && head.querySelector(".sub");
  const barTitle = document.querySelector(".appbar-title");
  const list = document.createElement("div"); list.className = "st-list st-root";
  const pages = new Map();
  for (const [id, label, hint, names] of GROUPS) {
    const mine = names.map((n) => cards.find((c) => title(c) === n)).filter(Boolean); if (!mine.length) continue;
    const pg = document.createElement("div"); pg.className = "st-sec"; pg.hidden = true; pg.append(...mine); pages.set(id, { pg, label });
    const a = document.createElement("a"); a.className = "st-row st-row2"; a.href = `#${id}`;
    a.innerHTML = `<svg class="st-row-i" viewBox="0 0 24 24" aria-hidden="true">${ICON[id]}</svg>`;
    const tx = document.createElement("span"); tx.className = "st-row-t";
    const n = document.createElement("b"); n.textContent = label; const hEl = document.createElement("small"); hEl.textContent = hint;
    tx.append(n, hEl); a.append(tx); list.append(a);
  }
  cards.forEach((c) => { if (!c.closest(".st-sec")) c.hidden = true; });
  head.after(list); list.after(...[...pages.values()].map((p) => p.pg));
  const back = document.createElement("a"); back.className = "st-back"; back.href = "#"; back.innerHTML = '<svg viewBox="0 0 13 22" aria-hidden="true"><path d="M11 2 2 11l9 9"/></svg><span>Settings</span>';
  head.before(back);
  const show = () => {
    const id = location.hash.slice(1), p = pages.get(id);
    list.hidden = !!p; back.hidden = !p;
    pages.forEach((x) => { x.pg.hidden = x !== p; });
    // A card named like its section drops its own label (no doubled "Hosting" / "Account").
    pages.forEach((x) => x.pg.querySelectorAll(".st-card").forEach((c) => { const th = c.querySelector(".tp-h"), t = (c.querySelector(".tp-t") || {}).textContent; if (th) th.hidden = t === x.label; c.classList.toggle("st-solo", t === x.label); }));
    if (h1) h1.textContent = p ? p.label : "Settings";
    if (sub) sub.hidden = !!p;
    if (barTitle) barTitle.textContent = p ? p.label : "Settings";
    document.body.classList.toggle("st-in", !!p);
    window.scrollTo(0, 0);
  };
  addEventListener("hashchange", show);
  back.addEventListener("click", (e) => { e.preventDefault(); location.hash = ""; });
  show();
})();
// Repairs board: its direct address, to type into the TV.
(() => {
  const code = document.getElementById("st-board-url"), b = document.getElementById("st-board-copy"); if (!code) return;
  const url = `${location.origin}/tv`; code.textContent = url;
  b.addEventListener("click", () => { try { navigator.clipboard.writeText(url).then(() => { b.textContent = "Copied"; setTimeout(() => (b.textContent = "Copy"), 1500); }, () => {}); } catch (e) {} });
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
  const F = ["name", "short", "address", "phone", "email"], el = (k) => document.getElementById("st-co-" + k), msg = document.getElementById("st-co-msg");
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

// Late fees: the lease's rule, set here; off until switched on.
(() => {
  const $ = (s) => document.getElementById(s); if (!$("lf-on")) return;
  const g = $("lf-grace"); for (let d = 0; d <= 15; d++) g.append(new Option(d === 0 ? "due date (the 1st)" : `${d}${d === 1 ? "st" : d === 2 ? "nd" : d === 3 ? "rd" : "th"}`, String(d)));
  const usd = (c) => "$" + (c / 100).toLocaleString("en-US", { minimumFractionDigits: c % 100 ? 2 : 0 });
  const read = () => ({ on: $("lf-on").checked, grace_days: Number(g.value), from: $("lf-from").value,
    first: { type: $("lf-first-t").value, value: Number($("lf-first").value || 0) }, daily_cents: Math.round(Number($("lf-daily").value || 0) * 100),
    cap: { type: $("lf-cap-t").value, value: Number($("lf-cap").value || 0) } });
  const sum = () => {
    const r = read(), rent = 100000, first = r.first.type === "flat" ? r.first.value * 100 : rent * r.first.value / 100;
    const cap = r.cap.type === "none" ? null : r.cap.type === "flat" ? r.cap.value * 100 : rent * r.cap.value / 100, day = r.grace_days + 1;
    const ord = (d) => `${d}${d % 10 === 1 && d !== 11 ? "st" : d % 10 === 2 && d !== 12 ? "nd" : d % 10 === 3 && d !== 13 ? "rd" : "th"}`;
    const m = r.from ? new Date(r.from + "-15T12:00:00Z").toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" }) : "";
    $("lf-sum").textContent = !r.on ? "Off. No late fees are charged." :
      `On $1,000 rent: ${usd(first)} on the ${ord(day)}${r.daily_cents ? `, then ${usd(r.daily_cents)} a day` : ""}${cap != null ? `, at most ${usd(cap)} a month` : ""}.${m ? ` Starts with ${m} rent.` : ""}`;
    $("lf-cap").disabled = $("lf-cap-t").value === "none";
    $("lf-fields").hidden = !r.on;
    const dirty = JSON.stringify(r) !== base; $("lf-save").hidden = !dirty; if (dirty) $("lf-saved").hidden = true;
  };
  let base = "";
  const fill = (r) => { $("lf-on").checked = !!r.on; g.value = String(r.grace_days ?? 5); $("lf-from").value = r.from || "";
    $("lf-first").value = r.first.value; $("lf-first-t").value = r.first.type; $("lf-daily").value = r.daily_cents ? (r.daily_cents / 100).toString() : "";
    $("lf-cap").value = r.cap.type === "none" ? "" : r.cap.value; $("lf-cap-t").value = r.cap.type; base = JSON.stringify(read()); sum(); };
  document.querySelectorAll("#st-late input, #st-late select").forEach((x) => x.addEventListener("input", sum));
  $("lf-on").addEventListener("change", sum);
  fetch("/api/settings/late-fees", { credentials: "same-origin" }).then((r) => r.json()).then(fill).catch(() => {});
  $("lf-save").addEventListener("click", async () => {
    const b = $("lf-save"); $("lf-err").textContent = ""; b.disabled = true; b.textContent = "Saving…";
    try { const r = await fetch("/api/settings/late-fees", { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify(read()) });
      const o = await r.json(); if (!r.ok) throw new Error(o.error || "Couldn't save."); fill(o); $("lf-saved").hidden = false; b.textContent = "Save late fees"; }
    catch (e) { $("lf-err").textContent = e.message; b.textContent = "Save late fees"; }
    b.disabled = false;
  });
})();

// Company logo: shown on the rent portal and work orders.
(() => {
  const file = document.getElementById("br-file"); if (!file) return;
  const img = document.getElementById("br-logo-img"), ph = document.getElementById("br-logo-ph"), rm = document.getElementById("br-remove"), err = document.getElementById("br-err");
  const show = (o) => { img.hidden = !o.logo; ph.style.display = o.logo ? "none" : ""; if (o.logo) img.src = o.logo; rm.hidden = !o.logo; };
  const post = async (b) => {
    const r = await fetch("/api/settings/brand", { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify(b) });
    const o = await r.json(); if (!r.ok) throw new Error(o.error || "Couldn't save."); return o;
  };
  fetch("/api/settings/brand", { credentials: "same-origin", cache: "no-store" }).then((r) => r.json()).then(show).catch(() => {});
  rm.addEventListener("click", async () => { err.textContent = ""; try { show(await post({ logo: "" })); } catch (e) { err.textContent = e.message; } });
  const readAs = (f) => new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(f); });
  file.addEventListener("change", async () => {
    const f = file.files[0]; file.value = ""; if (!f) return; err.textContent = "";
    try {
      let data;
      if (f.type === "image/svg+xml") { if (f.size > 300000) throw new Error("That SVG is too big. Use one under 300 KB."); data = await readAs(f); }
      else {
        // Shrink photos and big PNGs to at most 512px on the long side, kept as PNG so transparency survives.
        const url = await readAs(f); const im = new Image(); await new Promise((ok, no) => { im.onload = ok; im.onerror = () => no(new Error("That file isn't an image we can read.")); im.src = url; });
        const k = Math.min(1, 512 / Math.max(im.naturalWidth, im.naturalHeight)); const c = document.createElement("canvas");
        c.width = Math.max(1, Math.round(im.naturalWidth * k)); c.height = Math.max(1, Math.round(im.naturalHeight * k));
        c.getContext("2d").drawImage(im, 0, 0, c.width, c.height); data = c.toDataURL("image/png");
      }
      show(await post({ logo: data }));
    } catch (e) { err.textContent = e.message; }
  });
})();
