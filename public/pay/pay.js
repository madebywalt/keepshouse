/* Tenant rent portal (the tenant portal). Sign in by emailed link, see what's due, pay by bank or card,
   save methods, autopay. Stripe.js collects every bank and card detail; this page never sees them.
   ?demo shows sample data on previews (never on the live host). */
(() => {
  "use strict";
  const $ = (s) => document.querySelector(s);
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const money = (c) => "$" + (c / 100).toLocaleString("en-US", { minimumFractionDigits: c % 100 ? 2 : 0, maximumFractionDigits: 2 });
  const money2 = (c) => "$" + (c / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const monthName = (iso) => new Date(iso.slice(0, 10) + "T12:00:00").toLocaleDateString("en-US", { month: "long" });
  // Dates in the current year drop the year.
  const day = (iso) => { const d = new Date(iso.length > 10 ? iso : iso + "T12:00:00");
    return d.toLocaleDateString("en-US", d.getFullYear() === new Date().getFullYear() ? { month: "short", day: "numeric" } : { month: "short", day: "numeric", year: "numeric" }); };
  const LIVE = !new URLSearchParams(location.search).has("demo") && !new URLSearchParams(location.search).has("preview");
  const DEMO = !LIVE && new URLSearchParams(location.search).has("demo");
  // Staff preview from a Keeps House tenant page: read-only, served on the Keeps House host behind Access.
  const PREVIEW = !LIVE && !DEMO ? new URLSearchParams(location.search).get("preview") : null;
  const pv = (path) => `/api/preview${path}${path.includes("?") ? "&" : "?"}pu=${encodeURIComponent(PREVIEW)}`;
  if (PREVIEW) {
    document.documentElement.classList.add("is-preview");
    const bar = document.createElement("div"); bar.className = "pv-bar"; bar.setAttribute("role", "note");
    bar.innerHTML = '<span><b>Preview</b> · what this tenant sees. Buttons are off.</span><a href="#" id="pv-close">Close</a>';
    document.body.prepend(bar);
    bar.querySelector("#pv-close").addEventListener("click", (e) => { e.preventDefault(); history.length > 1 ? history.back() : window.close(); });
    // Links to the tenant's own files (statement, documents) open through the preview route.
    document.addEventListener("click", (e) => { const a = e.target.closest && e.target.closest('a[href^="/tapi/"]'); if (a) { e.preventDefault(); window.open(pv(a.getAttribute("href")), "_blank", "noopener"); } }, true);
  }
  const ICON = {
    bank: '<svg viewBox="0 0 24 24"><path d="M3 9.5 12 4l9 5.5M5 10v8M9.5 10v8M14.5 10v8M19 10v8M3.5 20h17"/></svg>',
    card: '<svg viewBox="0 0 24 24"><rect x="3" y="5.5" width="18" height="13" rx="2.5"/><path d="M3 10h18M7 15h3"/></svg>',
    note: '<svg viewBox="0 0 24 24"><path d="M6.5 3.5h8l4 4v13h-12z"/><path d="M14.5 3.5v4h4M9.5 12h5M9.5 16h5"/></svg>',
    wrench: '<svg viewBox="0 0 24 24"><path d="M14.5 4.5a4.5 4.5 0 0 0-4.3 5.8L4 16.5 7.5 20l6.2-6.2a4.5 4.5 0 0 0 5.8-4.3l-2.6 2.6-2.8-.6-.6-2.8z"/></svg>',
    cash: '<svg viewBox="0 0 24 24"><rect x="3" y="6.5" width="18" height="11" rx="2"/><circle cx="12" cy="12" r="2.5"/></svg>'
  };
  let me = null, stripeJs = null, elements = null, payKey = null;
  const newKey = () => [...crypto.getRandomValues(new Uint8Array(12))].map((b) => b.toString(16).padStart(2, "0")).join("");

  // ---------- API ----------
  const AUTOPAY_ON_ADD = false;
  // ---------- Tenant app layout (not one long page): tabs at the bottom, each its own screen ----------
  // Home: what's due and Pay, then Request a repair and Message the office. Repairs, Messages and Account are their own tabs.
  const TAB_IC = {
    home: '<path d="M4 11.2 12 4.5l8 6.7V20h-5.5v-5.5h-5V20H4z"/>',
    repairs: '<path d="M14.6 4.2a4.4 4.4 0 0 0-4.9 5.9l-5.6 5.6a1.9 1.9 0 0 0 2.7 2.7l5.6-5.6a4.4 4.4 0 0 0 5.9-4.9l-2.7 2.7-2.4-.5-.5-2.4z"/>',
    messages: '<path d="M4.5 5.5h15v10.5H10l-4.5 3.5v-3.5h-1z"/>',
    account: '<circle cx="12" cy="8.5" r="3.6"/><path d="M5 19.5c1-3.4 3.8-5.3 7-5.3s6 1.9 7 5.3"/>'
  };
  const TABS = [["", "Home", "home"], ["repairs", "Repairs", "repairs"], ["messages", "Messages", "messages"], ["account", "Account", "account"]];
  (function appLayout() {
    const home = document.getElementById("v-home"), cols = home && home.querySelector(".cols");
    if (!cols) return;
    const main = document.createElement("div"); main.className = "home1 ptab"; main.dataset.tab = "";
    main.append(document.getElementById("due"));
    const next = document.createElement("section"); next.className = "next";
    const rp = document.getElementById("q-repair"); rp.className = "btn btn-line next-rep"; rp.textContent = "Request a repair";
    const rpl = document.createElement("p"); rpl.className = "next-l"; rpl.textContent = "Something broken? Tell us and add photos.";
    const ms = document.getElementById("q-msg"); ms.className = "link next-msg"; ms.textContent = `Message ${BRAND.short || BRAND.name}`;
    next.append(rp, rpl, ms); main.append(next);
    const q = document.getElementById("quick"); if (q) { q.hidden = true; main.append(q); }
    const panel = (tab, title, ids) => {
      const p = document.createElement("div"); p.className = "home1 ptab ptab-list"; p.dataset.tab = tab; p.hidden = true;
      const h = document.createElement("h1"); h.className = "ptab-h"; h.textContent = title; p.append(h);
      for (const id of ids) { const t = document.getElementById(id); if (t) p.append(t); }
      return p;
    };
    const rep = panel("repairs", "Repairs", ["t-repairs"]);
    const rb = document.createElement("button"); rb.type = "button"; rb.className = "btn btn-line ptab-new"; rb.textContent = "Request a repair";
    rb.addEventListener("click", () => { const f = document.getElementById("rep-form"); if (f) { f.hidden = false; const d = document.getElementById("rep-done"); if (d) d.hidden = true; const tx = document.getElementById("rep-text"); if (tx) tx.focus(); } });
    rep.querySelector(".ptab-h").after(rb);
    const rf = rep.querySelector("#rep-form"), rd = rep.querySelector("#rep-done"), ro = rep.querySelector("#rep-open");
    if (rf) { const box = document.createElement("article"); box.className = "tile rep-box";
      const bk = document.createElement("a"); bk.href = "#repairs"; bk.className = "back rep-back"; bk.innerHTML = '<svg viewBox="0 0 13 22" aria-hidden="true"><path d="M11 2 2 11l9 9"/></svg><span>Repairs</span>';
      bk.addEventListener("click", (e) => { e.preventDefault(); rf.hidden = true; if (rd) rd.hidden = true; });
      const bh = document.createElement("h2"); bh.className = "rep-h"; bh.textContent = "Request a repair";
      box.append(bh, rf); if (rd) box.append(rd); rb.after(box); box.before(bk);
      const syncBk = () => { bk.hidden = rf.hidden; bh.hidden = rf.hidden; const h1 = rep.querySelector(".ptab-h"); if (h1) h1.hidden = !rf.hidden; rep.querySelectorAll("#t-repairs, #t-building").forEach((x) => x.classList.toggle("rep-dim", !rf.hidden)); };
      new MutationObserver(syncBk).observe(rf, { attributes: true, attributeFilter: ["hidden"] }); syncBk();
      const sync = () => { box.hidden = rf.hidden && (!rd || rd.hidden); rb.hidden = !rf.hidden; }; sync();
      new MutationObserver(sync).observe(rf, { attributes: true, attributeFilter: ["hidden"] }); if (rd) new MutationObserver(sync).observe(rd, { attributes: true, attributeFilter: ["hidden"] }); }
    if (ro) ro.hidden = true;
    const rh = rep.querySelector("#t-repairs > h2"); if (rh) rh.textContent = "Your requests";
    // Your building: common-area repairs (Dec 17).
    const yb = document.createElement("article"); yb.className = "tile"; yb.id = "t-building"; yb.hidden = true;
    yb.innerHTML = '<h2>Your building</h2><p class="muted yb-lead">Repairs we already know about in shared spaces. If one affects you too, tap Me too instead of sending a new request.</p><ul class="list" id="b-tickets"></ul>';
    rep.append(yb);
    const acct = panel("account", "Account", ["t-howpay", "t-activity", "t-me", "t-lease", "t-docs"]);
    const so = document.createElement("button"); so.type = "button"; so.className = "btn btn-line ptab-out"; so.textContent = "Sign out";
    so.addEventListener("click", () => document.getElementById("signout").click()); acct.append(so);
    const msgs = document.getElementById("t-msgs"); if (msgs) { msgs.hidden = true; main.append(msgs); }   // the Messages tab is the thread
    cols.replaceWith(main); main.after(rep, acct);
    const bar = document.createElement("nav"); bar.className = "ptabs"; bar.setAttribute("aria-label", "Rent portal"); bar.hidden = true;
    bar.innerHTML = TABS.map(([h, label, ic]) => `<a class="ptab-a" href="#${h}" data-tab="${h}"><svg viewBox="0 0 24 24" aria-hidden="true">${TAB_IC[ic]}</svg><span>${label}</span></a>`).join("");
    const top = document.querySelector(".frame > header.top"); if (top) top.after(bar); else document.body.append(bar); document.body.classList.add("has-ptabs");
    rp.addEventListener("click", (e) => { e.stopImmediatePropagation(); location.hash = "repairs"; setTimeout(() => { const f = document.getElementById("rep-form"); if (f) { f.hidden = false; const d = document.getElementById("rep-done"); if (d) d.hidden = true; const tx = document.getElementById("rep-text"); if (tx) tx.focus({ preventScroll: true }); } }, 60); }, true);
  })();
  function markTab(tab) {
    document.querySelectorAll(".ptab").forEach((p) => { p.hidden = p.dataset.tab !== tab; });
    document.querySelectorAll(".ptab-a").forEach((a) => { const on = a.dataset.tab === tab; a.classList.toggle("on", on); if (on) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current"); });
    const g = document.querySelector("#v-home .greet"), al = document.getElementById("alerts");
    if (g) g.hidden = tab !== ""; document.body.dataset.ptab = tab;
  }

  async function api(method, path, data) {
    if (DEMO) return demoApi(method, path, data);
    if (PREVIEW && method !== "GET") throw new Error("This is a preview. Buttons are off.");
    const res = await fetch(PREVIEW ? pv(path) : path, { method, credentials: "same-origin", cache: "no-store",
      headers: data ? { "content-type": "application/json" } : {}, body: data ? JSON.stringify(data) : undefined });
    const out = await res.json().catch(() => ({}));
    if (res.status === 401 && path === "/tapi/me") return null;
    if (!res.ok && !(res.status === 402 && out.status)) throw new Error(out.error || "Something went wrong. Try again.");
    return out;
  }

  // ---------- Views ----------
  const views = ["login", "sent", "auth", "home", "thread", "profile", "invite"];
  function show(v) {
    $("#loading").hidden = true;
    views.forEach((n) => ($(`#v-${n}`).hidden = n !== v));
    $("#signout").hidden = v !== "home" && v !== "thread";
    const pb = document.querySelector(".ptabs"); if (pb && v !== "home" && v !== "thread") pb.hidden = true;
    window.scrollTo(0, 0);
  }
  // The messages thread is its own view (#messages); everything else is home.
  function route() {
    if (!me) return;
    // First sign-in: the tenant confirms their details once, before anything else (never in a staff preview).
    // no forced details screen at first sign-in; tenants see and change their details in Account.
    if (PROFILE_GATE && PROFILE_ON && me.profile && me.profile.needed && !PREVIEW) { const pb = document.querySelector(".ptabs"); if (pb) pb.hidden = true; show("profile"); fillProfile(me.profile.prefill || {}); return; }
    const tab = location.hash.slice(1);
    const bar = document.querySelector(".ptabs"); if (bar) bar.hidden = false;
    if (tab === "messages") { show("thread"); loadThread(); markTab("messages"); }
    else { show("home"); markTab(tab === "repairs" || tab === "account" ? tab : ""); }
  }
  addEventListener("hashchange", route);

  // Personal invite link: building and unit, then a code to the email on file (or one they type), then the details screen.
  let ivTok = "";
  async function startInvite() {
    ivTok = location.hash.slice(1); history.replaceState(null, "", "/"); show("invite");
    try { const o = await api("POST", "/tapi/invite/open", { token: ivTok });
      $("#iv-where").textContent = `${o.street} · ${o.unit}`;
      if (o.email_hint) $("#iv-lead").textContent = `We'll email a 6-digit code to ${o.email_hint} to make sure it's you.`;
      else { $("#iv-lead").textContent = "Enter your email and we'll send you a 6-digit code. You'll use this email to sign in."; $("#iv-email-f").hidden = false; }
    } catch (e) { $("#iv-title").textContent = "This link has expired"; $("#iv-where").textContent = ""; $("#iv-send").hidden = true; $("#iv-err").textContent = e.message;
      const m = el("a", "btn btn-line", ""); m.href = BRAND.phone ? `tel:${BRAND.phone.replace(/[^0-9+]/g, "")}` : "#"; m.textContent = BRAND.phone ? `Call ${BRAND.short || BRAND.name}: ${BRAND.phone}` : `Contact ${BRAND.name}`; $("#iv-err").after(m); }
  }
  async function ivSend() {
    $("#iv-err").textContent = ""; const b = $("#iv-send-go"); b.disabled = true;
    try { const o = await api("POST", "/tapi/invite/code", { token: ivTok, email: $("#iv-email").value });
      $("#iv-send").hidden = true; $("#iv-code").hidden = false; $("#iv-sent").textContent = "We sent you a code. It works for 15 minutes."; $("#iv-dev").textContent = o.dev_code ? `Test mode, no email sent: ${o.dev_code}` : ""; $("#iv-code-in").focus(); }
    catch (e) { $("#iv-err").textContent = e.message; }
    b.disabled = false;
  }
  $("#iv-send").addEventListener("submit", (e) => { e.preventDefault(); ivSend(); });
  $("#iv-again").addEventListener("click", () => { $("#iv-code").hidden = true; $("#iv-send").hidden = false; ivSend(); });
  $("#iv-code").addEventListener("submit", async (e) => {
    e.preventDefault(); $("#iv-err").textContent = ""; const b = $("#iv-code-go"); b.disabled = true;
    try { await api("POST", "/tapi/invite/verify", { token: ivTok, email: $("#iv-email").value, code: $("#iv-code-in").value }); await load(); }
    catch (x) { $("#iv-err").textContent = x.message; }
    b.disabled = false;
  });


  async function start() {
    if (location.pathname === "/invite") { startInvite(); return; }
    if (location.pathname === "/auth") {
      const tok = location.hash.slice(1);
      history.replaceState(null, "", "/");
      show("auth");
      try { await api("POST", "/tapi/auth", { token: tok }); }
      catch (e) { $("#auth-err").textContent = e.message; $("#auth-new").hidden = false; document.querySelector("#v-auth h1").textContent = "Let's try that again"; return; }
    }
    await load();
  }
  async function load() {
    try { me = await api("GET", "/tapi/me"); }
    catch (e) { me = null; }
    if (!me) { show("login"); return; }
    render(); route();
  }

  // ---------- First sign-in profile ----------
  // On once the CMO has checked the screen's words (Dec 17); ?demo=profile shows it on previews.
  const PROFILE_ON = true;
  const PROFILE_GATE = false;
  let pfFilled = false;
  function adultRow(a = {}) {
    const row = el("div", "pf-adult");
    const n = el("input"); n.placeholder = "Name"; n.value = a.name || ""; n.setAttribute("aria-label", "Name");
    const p = el("input"); p.type = "tel"; p.inputMode = "tel"; p.placeholder = "Phone"; p.value = a.phone || ""; p.setAttribute("aria-label", "Phone");
    const x = el("button", "link pf-x", "Remove"); x.type = "button"; x.addEventListener("click", () => row.remove());
    row.append(n, p, x); $("#pf-adults").append(row);
  }
  function fillProfile(p) {
    if (pfFilled) return; pfFilled = true;
    const v = (id, x) => { $(id).value = x || ""; };
    v("#pf-first", p.legal_first); v("#pf-last", p.legal_last); v("#pf-pref", p.preferred); v("#pf-dob", p.dob); v("#pf-email", p.email); v("#pf-phone", p.phone);
    v("#pf-em-name", p.em_name); v("#pf-em-rel", p.em_rel); v("#pf-em-phone", p.em_phone);
    (p.adults || []).forEach(adultRow);
    if (p.vehicle) { v("#pf-v-make", p.vehicle.make); v("#pf-v-color", p.vehicle.color); v("#pf-v-plate", p.vehicle.plate); }
  }
  $("#pf-add-adult").addEventListener("click", () => adultRow());
  // Account > My details: reopen the same screen with what they confirmed, to change anything ("change these anytime in Account").
  let pfEditing = false;
  function editProfile() {
    const c0 = me.contact || {};
    pfFilled = false; $("#pf-adults").textContent = ""; fillProfile((me.profile && (me.profile.data || me.profile.prefill)) || { email: c0.email, phone: c0.phone, em_name: c0.emergency_name, em_phone: c0.emergency_phone });
    const d = (me.profile && me.profile.data) || {};
    const setR = (n, v) => { if (v === true || v === false) { const r = document.querySelector(`input[name="${n}"][value="${v ? "yes" : "no"}"]`); if (r) { r.checked = true; r.dispatchEvent(new Event("change")); } } };
    setR("pf-texts", d.texts_ok); setR("pf-pets", d.pets); $("#pf-pet-type").value = d.pets_type || "";
    // The legal name is the one on the lease; changing it goes through "Request a name change" so the office updates the lease too.
    const ln = ((me.tenant && me.tenant.name) || "").trim().split(/\s+/);
    if (ln[0]) { $("#pf-first").value = ln.slice(0, -1).join(" ") || ln[0]; $("#pf-last").value = ln.length > 1 ? ln[ln.length - 1] : ""; }
    $("#pf-first").readOnly = $("#pf-last").readOnly = true; $("#pf-legal-note").hidden = false;
    document.querySelector("#v-profile .hello").textContent = "Your details"; $("#pf-lead").textContent = "Change anything that's out of date, then save.";
    $("#pf-cancel").hidden = false; pfEditing = true; $("#pf-go").textContent = "Save";
    const pb = document.querySelector(".ptabs"); if (pb) pb.hidden = true; show("profile");
  }
  $("#pf-cancel").addEventListener("click", () => { pfEditing = false; $("#pf-cancel").hidden = true; route(); });
  document.querySelectorAll('input[name="pf-pets"]').forEach((r) => r.addEventListener("change", () => { document.querySelector(".pf-pet-type").hidden = r.value !== "yes" || !r.checked; }));
  $("#pf-form").addEventListener("submit", async (e) => {
    e.preventDefault(); const err = $("#pf-err"), btn = $("#pf-go"); err.textContent = "";
    const radio = (n) => { const r = document.querySelector(`input[name="${n}"]:checked`); return r ? r.value === "yes" : null; };
    const body = {
      legal_first: $("#pf-first").value, legal_last: $("#pf-last").value, preferred: $("#pf-pref").value, dob: $("#pf-dob").value,
      email: $("#pf-email").value, phone: $("#pf-phone").value, texts_ok: radio("pf-texts"),
      em_name: $("#pf-em-name").value, em_rel: $("#pf-em-rel").value, em_phone: $("#pf-em-phone").value,
      adults: [...document.querySelectorAll(".pf-adult")].map((r) => ({ name: r.children[0].value, phone: r.children[1].value })),
      pets: radio("pf-pets"), pets_type: $("#pf-pet-type").value,
      vehicle: { make: $("#pf-v-make").value, color: $("#pf-v-color").value, plate: $("#pf-v-plate").value }
    };
    btn.disabled = true; btn.textContent = "Saving…";
    try { await api("POST", "/tapi/profile/confirm", body); const back = pfEditing ? "account" : ""; me.profile = { needed: false }; pfEditing = false; $("#pf-cancel").hidden = true; location.hash = back; await load(); }
    catch (x) { err.textContent = x.message; }
    btn.disabled = false; btn.textContent = pfEditing ? "Save" : "Save and continue";
  });

  // ---------- Sign in ----------
  $("#login-form").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const email = $("#email").value.trim(), btn = $("#login-btn"), err = $("#login-err");
    err.textContent = "";
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { err.textContent = "Enter your email address."; return; }
    btn.disabled = true; btn.textContent = "Sending…";
    try {
      const out = await api("POST", "/tapi/login", { email });
      $("#sent-to").textContent = email;
      const dev = $("#dev-link"); dev.hidden = !out.dev_link; dev.textContent = "";
      if (out.dev_link) { dev.append("Test mode, no email sent: "); const a = el("a", null, "open the sign-in link"); a.href = out.dev_link; dev.append(a); }
      show("sent");
    } catch (e) { err.textContent = e.message; }
    finally { btn.disabled = false; btn.textContent = "Email me a link"; }
  });
  $("#again").addEventListener("click", () => show("login"));
  $("#auth-new").addEventListener("click", () => show("login"));
  $("#signout").addEventListener("click", async () => { try { await api("POST", "/tapi/logout", {}); } catch (e) {} me = null; show("login"); });

  // ---------- Account ----------
  function render() {
    const m = me, month = monthName(m.today);
    $("#hello").textContent = `Hi, ${m.tenant.first}`;
    $("#where").textContent = `${m.tenant.street} · ${m.tenant.unit}`;
    const due = $("#due"), btn = $("#pay-open");
    const ym = m.today.slice(0, 7);
    const lateFee = m.history.filter((h) => h.charge === "late_fee" && String(h.on).slice(0, 7) === ym).reduce((x, h) => x + h.amount_cents, 0);
    const pastDue = m.due_cents > 0 && (lateFee > 0 || (m.balance_set && m.due_cents > m.rent_cents));
    const nextMonth = new Date(+m.today.slice(0, 4), +m.today.slice(5, 7), 1).toLocaleDateString("en-US", { month: "long" });
    const sub = $("#due-sub"); sub.textContent = "";
    const paid = m.due_cents === 0 && !m.processing_cents, clearing = m.due_cents === 0 && !!m.processing_cents;
    $("#due-paid").hidden = !paid; $("#due-amt").hidden = paid;
    if (m.due_cents > 0) {
      // Part paid this month: say what's left, not "December rent $100".
      const part = !pastDue && m.rent_cents > 0 && m.due_cents < m.rent_cents;
      $("#due-k").textContent = pastDue && m.due_cents > m.rent_cents ? "Balance due" : part ? `Left to pay for ${month}` : `${month} rent`;
      $("#due-amt").textContent = money(m.due_cents);
      if (pastDue) {
        sub.append(el("span", "due-chip", "Past due"));
        sub.append(el("span", null, lateFee ? `includes ${money(lateFee)} late fee` : `includes ${month} rent of ${money(m.rent_cents)}`));
      } else sub.append(el("span", null, `Due ${month} 1`));
    } else if (clearing) {
      $("#due-k").textContent = `${month} rent`;
      $("#due-amt").textContent = "Processing";
      sub.append(el("span", null, "Bank payments take 3–5 business days to clear. We'll email a receipt when it does."));
    } else {
      $("#due-k").textContent = `${month} rent`;
      $("#due-paid-t").textContent = `${month} is paid`;
      sub.append(el("span", null, `Next due ${nextMonth} 1`));
    }
    due.classList.toggle("paid", paid);
    due.classList.toggle("clearing", clearing);
    $("#due-proc").hidden = !(m.processing_cents && m.due_cents > 0);
    $("#due-proc").textContent = `${money(m.processing_cents)} clearing · 3–5 business days`;
    btn.disabled = !m.payments_on;
    btn.textContent = !m.payments_on ? "Online payments open soon" : m.due_cents > 0 ? `Pay ${money(m.due_cents)}` : "Make a payment";
    btn.classList.toggle("btn-mint", m.due_cents > 0 || !m.payments_on);
    btn.classList.toggle("btn-ghost-dark", m.due_cents === 0 && m.payments_on);
    // Autopay line under Pay: on (amount and day), or one tap to turn it on. Never switched on without the tenant.
    const dap = $("#due-ap"); dap.hidden = !m.payments_on; dap.textContent = "";
    if (m.autopay) dap.textContent = `Autopay is on: ${money(m.rent_cents)} on the 1st`;
    else { const b = el("button", "link due-ap-on", "Turn on autopay"); b.type = "button"; b.addEventListener("click", turnOnAutopay); dap.append(b); }

    // How you pay: autopay, methods, add one
    $("#t-howpay").hidden = !m.payments_on;
    const sw = $("#ap-switch");
    sw.setAttribute("aria-checked", String(!!m.autopay));
    $("#ap-sub").textContent = m.autopay ? `On. Rent comes out on the 1st from ${m.autopay.label}.`
      : m.methods.length ? "Pay rent automatically on the 1st of each month." : "Add a bank account to turn on autopay.";
    sw.disabled = !m.methods.length && !m.autopay;

    // Methods
    $("#add-open").textContent = m.cards_on ? "Add a bank account or card" : "Add a bank account";
    $("#methods-fine").textContent = m.cards_on ? `Bank payments are free. Credit cards add a ${(m.card_fee_bps / 100).toFixed(1)}% fee.` : "Bank payments are free.";
    const ml = $("#methods"); ml.textContent = "";
    for (const pm of m.methods) {
      const li = el("li"); const ic = el("span", "ic"); ic.innerHTML = pm.type === "card" ? ICON.card : ICON.bank;
      const main = el("div", "main"); main.append(el("div", "t", pm.label),
        el("div", "s", pm.type === "card" ? (pm.fee_bps ? `Credit card · ${(pm.fee_bps / 100).toFixed(1)}% fee` : "Debit card · no fee") : "Bank account · no fee"));
      const rm = el("button", "rm", "Remove"); rm.type = "button"; rm.setAttribute("aria-label", `Remove ${pm.label}`);
      rm.addEventListener("click", () => removeMethod(pm, rm));
      li.append(ic, main, rm); ml.append(li);
    }

    renderLease(m.lease); renderContact(m.contact || {});
    loadTickets(); loadMessages(); loadDocs(); loadAlerts();

    // History
    const hl = $("#history"); hl.textContent = "";
    $("#history-empty").hidden = !!m.history.length;
    const rows = [...m.history].sort((a, b) => (a.on < b.on ? 1 : a.on > b.on ? -1 : 0));
    // Last three rows; the statement has everything (or, before a balance is set, "See all" opens the rest here).
    $("#stmt-link").hidden = !m.balance_set;
    const more = $("#hist-more"); more.hidden = m.balance_set || rows.length <= 2;
    const shown = histAll ? rows : rows.slice(0, 2);
    more.textContent = histAll ? "Show fewer" : `See all ${rows.length}`; more.classList.toggle("open", histAll);
    for (const h of shown) {
      const li = el("li"); const ic = el("span", "ic");
      if (h.charge) {
        // A late fee, charge or credit on the ledger: what it was, the amount, and whether it added or took off.
        ic.innerHTML = ICON.note;
        const mn = el("div", "main"); mn.append(el("div", "t", day(h.on)), el("div", "s", h.label));
        const rt = el("div", "amt"); rt.append(el("div", null, money2(h.amount_cents)));
        rt.append(el("div", `chip ${h.status === "credit" ? "ok" : "plain"}`, h.status === "credit" ? "Credit" : "Charge"));
        li.append(ic, mn, rt); hl.append(li); continue;
      }
      ic.innerHTML = /card|visa|mastercard|amex|discover/i.test(h.method) ? ICON.card : h.offline ? ICON.cash : ICON.bank;
      const main = el("div", "main");
      main.append(el("div", "t", day(h.on)), el("div", "s", h.autopay ? `${h.method} · Autopay` : h.method));
      const right = el("div", "amt"); right.append(el("div", null, money2(h.amount_cents)));
      const chip = h.status === "succeeded" ? ["ok", "Paid"] : h.status === "processing" ? ["wait", "Processing"]
        : h.status === "requires_action" ? ["wait", "Needs action"] : h.status === "reversed" ? ["bad", "Reversed"]
        : ["bad", h.status === "canceled" ? "Canceled" : "Didn't go through"];
      right.append(el("div", `chip ${chip[0]}`, chip[1]));
      li.append(ic, main, right); hl.append(li);
    }
  }

  let histAll = false;
  $("#hist-more").addEventListener("click", () => { histAll = !histAll; render(); });

  // ---------- Messages and documents ----------
  const stamp = (iso) => { const d = new Date(iso), n = new Date();
    return d.toDateString() === n.toDateString() ? d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" }) : d.toLocaleDateString("en-US", { month: "short", day: "numeric" }); };
  // Home shows the latest message as a preview (peek: nothing is marked read); the thread view marks the manager's messages read.
  async function loadMessages() {
    let out; try { out = await api("GET", "/tapi/messages?peek=1"); } catch (e) { return; }
    const last = out.messages[out.messages.length - 1];
    const unread = out.messages.some((x) => x.sender === "staff" && !x.read_at);
    $("#msg-prev").hidden = !last; $("#pm-empty").hidden = !!last;
    $("#msg-write").hidden = !!last;
    if (!last) return;
    $("#msg-prev").classList.toggle("unread", unread); $("#msg-dot").hidden = !unread;
    $("#msg-who").textContent = last.sender === "staff" ? `${BRAND.name}` : "You";
    $("#msg-body").textContent = last.body;
    $("#msg-when").textContent = stamp(last.created_at);
  }
  async function loadThread() {
    let out; try { out = await api("GET", "/tapi/messages"); } catch (e) { return; }
    const ol = $("#pm-msgs"); $("#pm-empty2").hidden = !!out.messages.length;
    window.KHBubbles.render(ol, out.messages.slice(-50), { me: "tenant", photoBase: "/tapi/messages/photo/" });
    requestAnimationFrame(() => window.scrollTo(0, document.documentElement.scrollHeight));
    if (ol.lastElementChild) ol.lastElementChild.scrollIntoView({ block: "nearest" });
  }
  const openThread = () => { location.hash = "messages"; };
  $("#msg-prev").addEventListener("click", openThread);
  $("#msg-write").addEventListener("click", openThread);
  $("#q-msg").addEventListener("click", openThread);
  $("#th-back").addEventListener("click", (e) => { e.preventDefault(); history.length > 1 && document.referrer !== "" ? history.back() : (location.hash = ""); loadMessages(); });
  const pmComp = window.KHBubbles.composer($("#pm-form"), $("#pm-text"), $("#pm-send"));
  $("#pm-form").addEventListener("submit", async (e) => {
    e.preventDefault(); $("#pm-err").textContent = "";
    const btn = $("#pm-send"), text = $("#pm-text").value, photos = pmComp.photos(); if (!text.trim() && !photos.length) return; btn.disabled = true;
    try { await api("POST", "/tapi/messages", { body: text, photos }); pmComp.reset(); await loadThread(); loadMessages(); }
    catch (x) { $("#pm-err").textContent = x.message; pmComp.fit(); }
  });
  // Quick actions
  // The quick-action tile is the one way into a repair request.
  $("#q-repair").addEventListener("click", () => { $("#rep-form").hidden = false; $("#rep-done").hidden = true; $("#t-repairs").scrollIntoView({ behavior: "smooth", block: "start" }); setTimeout(() => $("#rep-text").focus({ preventScroll: true }), 350); });
  $("#q-docs").addEventListener("click", () => $("#t-docs").scrollIntoView({ behavior: "smooth", block: "start" }));
  // Alerts from the manager (everyone, this building or this apartment), shown until the manager's end time.
  async function loadAlerts() {
    let out; try { out = await api("GET", "/tapi/alerts"); } catch (e) { return; }
    const box = $("#alerts"); box.textContent = ""; box.hidden = !out.alerts.length;
    for (const a of out.alerts) {
      const d = el("div", `alert ${a.level === "urgent" ? "urgent" : ""}`); d.setAttribute("role", a.level === "urgent" ? "alert" : "status");
      const ic = el("span", "alert-ic"); ic.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4 2.8 19.5h18.4z"/><path d="M12 10v4.5M12 17v.5"/></svg>';
      const tx = el("div", "alert-tx"); tx.append(el("span", "alert-k", a.level === "urgent" ? `Urgent from ${BRAND.name}` : `From ${BRAND.name}`), el("p", "alert-m", a.message));
      d.append(ic, tx); box.append(d);
    }
  }
  async function loadDocs() {
    let out; try { out = await api("GET", "/tapi/docs"); } catch (e) { return; }
    $("#t-docs").hidden = !out.docs.length;
    $("#q-docs").hidden = !out.docs.length; $("#quick").classList.toggle("two", !out.docs.length);
    const ul = $("#docs"); ul.textContent = "";
    for (const d of out.docs) {
      const li = el("li"); const ic = el("span", "ic"); ic.innerHTML = ICON.note;
      const main = el("div", "main"); const a = el("a", "t doc-a", d.title); a.href = `/tapi/docs/${d.id}`; a.target = "_blank"; a.rel = "noopener";
      main.append(a, el("div", "s", `${{ lease: "Lease", notice: "Notice", other: "Document" }[d.kind] || "Document"} · ${day(d.created_at)}`));
      li.append(ic, main); ul.append(li);
    }
  }

  // ---------- Repairs ----------
  let repPhotos = [];
  async function loadTickets() {
    let out; try { out = await api("GET", "/tapi/tickets"); } catch (e) { return; }
    bTickets = out.building || []; drawBuilding();
    const ul = $("#tickets"); ul.textContent = ""; const old = $("#tickets-old"); old.textContent = "";
    $("#tickets-empty").hidden = !!out.tickets.length;
    const done = out.tickets.filter((t) => t.status === "done");
    const tog = $("#tickets-done"); tog.hidden = !done.length;
    tog.textContent = `${done.length} done`; tog.classList.toggle("open", !old.hidden);
    for (const tk of [...out.tickets.filter((t) => t.status !== "done"), ...done]) {
      const li = el("li"); const ic = el("span", "ic"); ic.innerHTML = ICON.wrench;
      const chip = tk.status === "done" ? ["ok", "Done"] : tk.status === "scheduled" ? ["wait", `Scheduled ${new Date(tk.scheduled).toLocaleDateString("en-US", { month: "short", day: "numeric" })}`] : ["plain", "Received"];
      const d = new Date(tk.opened), sameYear = d.getFullYear() === new Date().getFullYear();
      const sent = d.toLocaleDateString("en-US", sameYear ? { month: "short", day: "numeric" } : { month: "short", day: "numeric", year: "numeric" });
      // On phones the chip moves to the date line so the summary gets the full width.
      const sub = el("div", "s rep-sub"); sub.append(el("span", null, `Sent ${sent}`), el("span", `chip ${chip[0]} rep-chip-in`, chip[1]));
      const main = el("div", "main"); main.append(el("div", "t rep-sum", tk.summary), sub);
      const right = el("div", "amt rep-chip-out"); right.append(el("div", `chip ${chip[0]}`, chip[1]));
      li.append(ic, main, right); (tk.status === "done" ? old : ul).append(li);
    }
  }
  // Building tickets: title, where and status only; Me too instead of a duplicate request.
  let bTickets = [];
  const bChip = (b) => b.status === "fixed" ? ["ok", `Fixed ${b.closed ? new Date(b.closed).toLocaleDateString("en-US", { month: "short", day: "numeric" }) : ""}`.trim()]
    : b.status === "scheduled" ? ["wait", `Scheduled ${new Date(b.scheduled).toLocaleDateString("en-US", { month: "short", day: "numeric" })}`] : ["plain", "Reported"];
  function bRow(b) {
    const li = el("li"); const ic = el("span", "ic"); ic.innerHTML = ICON.wrench;
    const c = bChip(b); const main = el("div", "main"); const sub = el("div", "s rep-sub"); sub.append(el("span", `chip ${c[0]}`, c[1]));
    main.append(el("div", "t rep-sum", b.title)); if (b.area) main.append(el("div", "s b-area", b.area)); main.append(sub);
    li.append(ic, main);
    if (b.status !== "fixed") {
      const m = el("button", `btn btn-line metoo${b.metoo ? " on" : ""}`); m.type = "button"; m.disabled = b.metoo;
      const lbl = () => { m.textContent = ""; if (b.metoo) { const ic = el("span", "metoo-ck"); ic.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 8.5 6.5 12 13 4.5"/></svg>'; m.append(ic, "You're added"); m.setAttribute("aria-label", "You're added"); } else m.append("Me too"); };
      lbl();
      m.addEventListener("click", async () => { if (b.metoo) return; m.disabled = true; try { await api("POST", "/tapi/tickets/metoo", { id: b.id }); b.metoo = true; lbl(); m.classList.add("on"); drawBuilding(); } catch (e) { m.disabled = false; } });
      li.append(m);
    }
    return li;
  }
  function drawBuilding() {
    const box = document.getElementById("t-building"), ul = document.getElementById("b-tickets"); if (!box || !ul) return;
    ul.textContent = ""; bTickets.forEach((b) => ul.append(bRow(b))); box.hidden = !bTickets.length;
    drawMatch();
  }
  // Starting a new request: open building repairs show first, to cut duplicates.
  function drawMatch() {
    let m = document.getElementById("rep-match");
    const open = bTickets.filter((b) => b.status !== "fixed");
    if (!m) { m = el("div", "rep-match"); m.id = "rep-match"; const f = document.getElementById("rep-form"); if (!f) return; f.prepend(m); }
    m.textContent = ""; m.hidden = !open.length; if (!open.length) return;
    m.append(el("p", "rep-l", "Is it one of these?"));
    const ul = el("ul", "list"); open.forEach((b) => ul.append(bRow(b))); m.append(ul, el("p", "muted", "If not, tell us below."));
  }

  $("#tickets-done").addEventListener("click", () => { const o = $("#tickets-old"); o.hidden = !o.hidden; $("#tickets-done").classList.toggle("open", !o.hidden); });
  async function shrink(file) {
    const bm = await createImageBitmap(file, { imageOrientation: "from-image" });
    const k = Math.min(1, 1600 / Math.max(bm.width, bm.height));
    const c = document.createElement("canvas"); c.width = Math.round(bm.width * k); c.height = Math.round(bm.height * k);
    c.getContext("2d").drawImage(bm, 0, 0, c.width, c.height);
    return c.toDataURL("image/jpeg", 0.8);
  }
  function drawPhotos() {
    const box = $("#rep-photos"); box.querySelectorAll(".rep-thumb").forEach((x) => x.remove());
    repPhotos.forEach((src, i) => {
      const t = el("button", "rep-thumb"); t.type = "button"; t.setAttribute("aria-label", "Remove photo");
      const img = el("img"); img.src = src; img.alt = ""; t.append(img, el("span", "rep-x", "×"));
      t.addEventListener("click", () => { repPhotos.splice(i, 1); drawPhotos(); });
      box.insertBefore(t, box.querySelector(".rep-add"));
    });
    box.querySelector(".rep-add").hidden = repPhotos.length >= 3;
  }
  $("#rep-open").addEventListener("click", () => { $("#rep-form").hidden = false; $("#rep-open").hidden = true; $("#rep-done").hidden = true; $("#rep-text").focus(); });
  $("#rep-cancel").addEventListener("click", () => {
    repPhotos = []; drawPhotos(); $("#rep-text").value = ""; $("#rep-entry").checked = false; $("#rep-err").textContent = "";
    $("#rep-form").hidden = true; $("#rep-open").hidden = false;
  });
  $("#rep-file").addEventListener("change", async (e) => {
    for (const f of [...e.target.files].slice(0, 3 - repPhotos.length)) { try { repPhotos.push(await shrink(f)); } catch (x) {} }
    e.target.value = ""; drawPhotos();
  });
  $("#rep-form").addEventListener("submit", async (e) => {
    e.preventDefault(); $("#rep-err").textContent = "";
    const btn = $("#rep-send"); btn.disabled = true; btn.textContent = "Sending…";
    try {
      await api("POST", "/tapi/tickets", { summary: $("#rep-text").value, entry_ok: $("#rep-entry").checked, photos: repPhotos });
      repPhotos = []; drawPhotos(); $("#rep-text").value = ""; $("#rep-entry").checked = false;
      $("#rep-form").hidden = true; $("#rep-open").hidden = false; $("#rep-done").hidden = false; loadTickets();
    } catch (x) { $("#rep-err").textContent = x.message; }
    btn.disabled = false; btn.textContent = "Send request";
  });

  function renderLease(L) {
    const dl = $("#lease"); dl.textContent = "";
    const fmt = (d) => (d ? new Date(d + "T12:00:00").toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" }) : null);
    const mtm = L.type === "month-to-month";
    const rows = [
      ...(L.business ? [["Business", L.business]] : []),
      [L.business ? "Signed by" : "Tenant", L.name],
      ["Also on the lease", L.household.length ? L.household : null, "people"],
      [L.business || /^suite/i.test(L.unit || "") ? "Space" : "Home", `${L.street} · ${L.unit}`],
      ["Move-in date", fmt(L.start)],
      ["Lease ends", L.end ? fmt(L.end) : mtm ? "No end date" : null],
      ["Lease type", L.type === "fixed" ? "Fixed term" : mtm ? "Month to month" : null],
      ["Monthly rent", L.rent_cents ? money2(L.rent_cents) : null],
      ["Deposit on file", L.deposit_cents != null ? money2(L.deposit_cents) : null]
    ];
    // A move-out date only exists once notice is given, so that row shows only then (right after Lease ends).
    if (L.move_out) rows.splice(5, 0, ["Move-out date", fmt(L.move_out)]);
    // Prepaid last month isn't part of every lease, so it shows only when the manager has one on file.
    if (L.last_month_cents) rows.push(["Last month prepaid", money2(L.last_month_cents)]);
    for (const [k, v, cls] of rows) {
      const row = el("div", "lease-row");
      let dd;
      if (!v) dd = el("dd", "ask", `Ask ${BRAND.name}`);
      else if (Array.isArray(v)) { dd = el("dd", "people"); v.forEach((n) => dd.append(el("span", null, n))); }   // one person per line
      else dd = el("dd", cls || null, v);
      row.append(el("dt", null, k), dd);
      dl.append(row);
    }
  }

  // ---------- My contact details ----------
  const fmtPhone = (x) => { const d = String(x || "").replace(/\D/g, "").replace(/^1(?=\d{10}$)/, ""); return d.length === 10 ? `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}` : (x || ""); };
  function renderContact(c) {
    const dl = $("#me-dl"); dl.textContent = "";
    const p = (me && me.profile && (me.profile.data || me.profile.prefill)) || { email: c.email, phone: c.phone, em_name: c.emergency_name, em_phone: c.emergency_phone };
    const yn = (x, y, nn) => (x === true ? y : x === false ? nn : "");
    const dob = (d) => { if (!/^\d{4}-\d{2}-\d{2}$/.test(d || "")) return ""; return new Date(d + "T12:00:00").toLocaleDateString("en-US", { month: "long", day: "numeric", year: "numeric" }); };
    const rows = p ? [
      ["Legal name", (me.tenant && me.tenant.name) || [p.legal_first, p.legal_last].filter(Boolean).join(" ")],
      ["Goes by", p.preferred],
      ["Date of birth", dob(p.dob)],
      ["Email", p.email || c.email],
      ["Mobile", fmtPhone(p.phone || c.phone)],
      [`Texts from ${BRAND.short || BRAND.name}`, yn(p.texts_ok, "Yes", "No")],
      ["Emergency contact", p.em_name ? [p.em_name + (p.em_rel ? ` (${p.em_rel})` : ""), fmtPhone(p.em_phone)].filter(Boolean).join(" · ") : ""],
      ["Lives with you", (p.adults || []).filter((a) => a && a.name).map((a) => a.name).join(", ") || (me.profile && me.profile.data ? "Just me" : "")],
      ["Pets", p.pets === true ? (p.pets_type || "Yes") : p.pets === false ? "No pets" : ""],
      ["Vehicle", p.vehicle ? [p.vehicle.color, p.vehicle.make, p.vehicle.plate].filter(Boolean).join(" · ") : ""]
    ] : [["Phone", c.phone], ["Email for updates", c.email], ["Emergency contact", c.emergency_name ? `${c.emergency_name}${c.emergency_phone ? ` · ${c.emergency_phone}` : ""}` : ""]];
    for (const [k, v] of rows) {
      const row = el("div", "lease-row"); let dd;
      if (!v) dd = el("dd", "ask", "Not added yet");
      else { dd = el("dd"); String(v).split(" · ").forEach((part, i) => dd.append(el("span", "nw", (i ? " · " : "") + part))); }
      row.append(el("dt", null, k), dd); dl.append(row);
    }
  }
  $("#me-edit").addEventListener("click", (ev) => {
    if (PROFILE_ON && me) { ev.stopImmediatePropagation(); editProfile(); return; }
    const c = me.contact || {};
    $("#me-phone").value = c.phone || ""; $("#me-email").value = c.email || ""; $("#me-ename").value = c.emergency_name || ""; $("#me-ephone").value = c.emergency_phone || "";
    $("#me-form").hidden = false; $("#me-edit").hidden = true; $("#me-done").hidden = true; $("#me-err").textContent = ""; $("#me-phone").focus();
  });
  $("#me-cancel").addEventListener("click", () => { $("#me-form").hidden = true; $("#me-edit").hidden = false; });
  $("#me-form").addEventListener("submit", async (e) => {
    e.preventDefault(); $("#me-err").textContent = "";
    const btn = $("#me-save"); btn.disabled = true; btn.textContent = "Saving…";
    const body = { phone: $("#me-phone").value, email: $("#me-email").value, emergency_name: $("#me-ename").value, emergency_phone: $("#me-ephone").value };
    try { await api("POST", "/tapi/profile", body); me.contact = { ...me.contact, ...body }; renderContact(me.contact); $("#me-form").hidden = true; $("#me-edit").hidden = false; $("#me-done").hidden = false; }
    catch (x) { $("#me-err").textContent = x.message; }
    btn.disabled = false; btn.textContent = "Save";
  });

  // Name change: a request to the manager, sent as a message.
  $("#name-open").addEventListener("click", () => { $("#name-form").hidden = false; $("#name-open").hidden = true; $("#name-done").hidden = true; $("#name-err").textContent = ""; $("#name-new").value = ""; $("#name-why").value = ""; $("#name-new").focus(); });
  $("#name-cancel").addEventListener("click", () => { $("#name-form").hidden = true; $("#name-open").hidden = false; });
  $("#name-form").addEventListener("submit", async (e) => {
    e.preventDefault(); $("#name-err").textContent = "";
    const btn = $("#name-send"); btn.disabled = true; btn.textContent = "Sending…";
    try { await api("POST", "/tapi/name-request", { name: $("#name-new").value, reason: $("#name-why").value }); $("#name-form").hidden = true; $("#name-open").hidden = false; $("#name-done").hidden = false; loadMessages(); }
    catch (x) { $("#name-err").textContent = x.message; }
    btn.disabled = false; btn.textContent = "Send request";
  });

  async function removeMethod(pm, btn) {
    if (!confirmInline(btn)) return;
    try { await api("DELETE", `/tapi/methods/${pm.id}`); await load(); }
    catch (e) { btn.textContent = "Couldn't remove"; }
  }
  // Two taps to remove, no browser dialog.
  function confirmInline(btn) {
    if (btn.dataset.armed) return true;
    btn.dataset.armed = "1"; btn.textContent = "Tap to confirm";
    setTimeout(() => { delete btn.dataset.armed; btn.textContent = "Remove"; }, 4000);
    return false;
  }

  $("#add-ap-switch").addEventListener("click", () => { const s = $("#add-ap-switch"); s.setAttribute("aria-checked", String(s.getAttribute("aria-checked") !== "true")); });
  // ---------- Autopay ----------
  $("#ap-switch").addEventListener("click", async () => {
    const sw = $("#ap-switch"), on = sw.getAttribute("aria-checked") !== "true";
    const pm = on ? (me.methods.find((x) => x.type === "us_bank_account") || me.methods[0]) : null;
    if (on && !pm) return;
    sw.setAttribute("aria-checked", String(on)); sw.disabled = true;
    try { const out = await api("POST", "/tapi/autopay", { pm: pm ? pm.id : null }); me.autopay = out.autopay; }
    catch (e) { sw.setAttribute("aria-checked", String(!on)); }
    finally { render(); }
  });

  // ---------- Sheets ----------
  let openSheet = null;
  function sheet(id) {
    openSheet = $(id); $("#scrim").hidden = false; openSheet.hidden = false;
    document.body.style.overflow = "hidden";
    const f = openSheet.querySelector("input, button"); if (f) setTimeout(() => f.focus({ preventScroll: true }), 50);
  }
  function close() {
    if (!openSheet) return;
    openSheet.hidden = true; $("#scrim").hidden = true; document.body.style.overflow = ""; openSheet = null;
    if (elements) { elements = null; $("#pe").textContent = ""; }
  }
  $("#scrim").addEventListener("click", close);
  document.querySelectorAll("[data-close]").forEach((b) => b.addEventListener("click", () => { close(); if (b.closest("#pay-done")) load(); }));
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") close(); });

  // ---------- Pay ----------
  $("#pay-open").addEventListener("click", () => {
    if (!me.methods.length) { openAdd(true); return; }
    payKey = newKey();
    $("#pay-form-wrap").hidden = false; $("#pay-done").hidden = true; $("#pay-err").textContent = "";
    const amt = $("#pay-amt"); amt.value = me.due_cents ? (me.due_cents / 100).toFixed(me.due_cents % 100 ? 2 : 0) : (me.rent_cents / 100).toFixed(0);
    $("#pay-hint").textContent = me.due_cents ? `You owe ${money(me.due_cents)}. You can pay part now and the rest later.` : "You're paid up. Anything you pay now goes toward next month.";
    const box = $("#pay-methods"); box.textContent = "";
    const first = (me.autopay && me.methods.find((x) => x.id === me.autopay.pm)) || me.methods.find((x) => x.type === "us_bank_account") || me.methods[0];
    for (const pm of me.methods) {
      const lab = el("label", "choice"); const r = el("input"); r.type = "radio"; r.name = "pm"; r.value = pm.id; r.checked = pm === first;
      r.addEventListener("change", summary);
      const t = el("span", "t", pm.label); const s = el("span", "s", pm.fee_bps ? `${(pm.fee_bps / 100).toFixed(1)}% fee` : "No fee");
      lab.append(r, t, s); box.append(lab);
    }
    const add = el("button", "link", me.cards_on ? "+ Add a bank account or card" : "+ Add a bank account"); add.type = "button";
    add.addEventListener("click", () => { close(); openAdd(true); }); box.append(add);
    summary(); sheet("#s-pay");
  });
  $("#pay-amt").addEventListener("input", summary);
  function cents() { const v = Number(String($("#pay-amt").value).replace(/[$,\s]/g, "")); return Number.isFinite(v) ? Math.round(v * 100) : NaN; }
  function chosen() { const r = document.querySelector("input[name=pm]:checked"); return r && me.methods.find((x) => x.id === r.value); }
  function summary() {
    const c = cents(), pm = chosen(), sum = $("#pay-sum"); sum.textContent = "";
    const fee = pm && pm.fee_bps && c > 0 ? Math.round((c * pm.fee_bps) / 10000) : 0;
    const add = (k, v, cls) => { sum.append(el("dt", cls || null, k), el("dd", cls || null, v)); };
    if (c > 0) {
      add("Rent", money2(c));
      add(pm && pm.type === "card" ? "Card fee" : "Fee", fee ? money2(fee) : "Free");
      add("Total", money2(c + fee), "tot");
    }
    const go = $("#pay-go"); go.disabled = !(c >= 100 && pm);
    go.textContent = c >= 100 ? `Pay ${money2(c + fee)}` : "Pay";
  }
  $("#pay-go").addEventListener("click", async () => {
    const c = cents(), pm = chosen(), go = $("#pay-go"), err = $("#pay-err"); err.textContent = "";
    if (!(c >= 100)) { err.textContent = "The smallest payment is $1."; return; }
    go.disabled = true; go.textContent = "Paying…";
    try {
      let out = await api("POST", "/tapi/pay", { amount_cents: c, pm: pm.id, key: payKey });
      if (out.status === "requires_action" && out.client_secret) {
        const s = await stripe();
        const r = await s.handleNextAction({ clientSecret: out.client_secret });
        out = { ...out, status: r.error ? "failed" : r.paymentIntent.status === "succeeded" ? "succeeded" : "processing", failure: r.error?.message };
      }
      if (out.status === "failed") throw new Error(out.failure ? `${out.failure} No money was taken.` : "Your payment didn't go through. No money was taken.");
      $("#pay-form-wrap").hidden = true; $("#pay-done").hidden = false;
      const total = out.rent_cents + out.fee_cents;
      $("#done-h").textContent = out.status === "succeeded" ? "Payment received" : "Payment sent";
      $("#done-p").textContent = out.status === "succeeded"
        ? `${money2(total)} from ${out.method}. A receipt is on its way to ${me.tenant.email}.`
        : `${money2(total)} from ${out.method}. Bank payments take 3–5 business days to clear. We'll email a receipt to ${me.tenant.email} when it does.`;
    } catch (e) { err.textContent = e.message; payKey = newKey(); summary(); }
  });

  // ---------- Add a payment method (Stripe Payment Element) ----------
  function loadStripeJs() {
    if (window.Stripe) return Promise.resolve();
    return new Promise((ok, bad) => { const s = document.createElement("script"); s.src = "https://js.stripe.com/v3/"; s.onload = ok; s.onerror = bad; document.head.append(s); });
  }
  async function stripe() {
    if (stripeJs) return stripeJs;
    await loadStripeJs(); stripeJs = window.Stripe(me.publishable_key); return stripeJs;
  }
  let payAfterAdd = false;
  // Turn on autopay from the home card: with a bank on file, open How you pay at the switch; with none, add one
  // (its sheet has autopay switched on, with the line saying what the tenant agrees to).
  function turnOnAutopay() {
    const bank = me.methods.find((x) => x.type === "us_bank_account");
    if (!bank) { openAdd(false); return; }
    const d = $("#t-howpay").closest("details"); if (d) d.open = true;
    $("#t-howpay").scrollIntoView({ behavior: "smooth", block: "start" }); $("#ap-switch").focus({ preventScroll: true });
  }
  async function openAdd(thenPay) {
    payAfterAdd = !!thenPay;
    // Autopay is on by default when a bank is added, unless it's already on; the tenant can switch it off here.
    const apRow = $("#add-ap"), apSw = $("#add-ap-switch");
    // Held until the CMO and PM have checked the consent line (Dec 17): the switch stays hidden and nothing changes.
    apRow.hidden = !AUTOPAY_ON_ADD || !!me.autopay || !me.payments_on;
    apSw.setAttribute("aria-checked", "true");
    $("#add-ap-sub").textContent = `We'll take ${money(me.rent_cents)} from this bank account on the 1st of each month. Turn off any time.`;
    $("#add-h").textContent = me.cards_on ? "Add a bank account or card" : "Add a bank account";
    $("#add-err").textContent = ""; $("#add-go").disabled = true; $("#add-go").textContent = "Save";
    const pe = $("#pe"); pe.textContent = "";
    sheet("#s-add");
    if (DEMO) { pe.append(el("div", "pe-demo", "Stripe's bank and card form appears here.")); $("#add-go").disabled = false; return; }
    try {
      const { client_secret } = await api("POST", "/tapi/setup", {});
      const s = await stripe();
      const dark = matchMedia("(prefers-color-scheme: dark)").matches && document.documentElement.dataset.theme !== "light";
      elements = s.elements({ clientSecret: client_secret, appearance: {
        theme: dark ? "night" : "stripe",
        variables: { fontFamily: "Geist, system-ui, sans-serif", borderRadius: "14px", colorPrimary: dark ? "#8EE4B6" : "#0F251C",
          colorBackground: dark ? "#111A16" : "#FBFAF7", colorText: dark ? "#E7EEE9" : "#12201A" } },
        fonts: [{ cssSrc: "https://fonts.googleapis.com/css2?family=Geist:wght@400;500;600&display=swap" }] });
      const peEl = elements.create("payment", { layout: "tabs", defaultValues: { billingDetails: { name: me.tenant.name, email: me.tenant.email } } });
      peEl.mount("#pe");
      peEl.on("ready", () => { $("#add-go").disabled = false; });
    } catch (e) { $("#add-err").textContent = e.message || "Couldn't load the form. Try again."; }
  }
  $("#add-open").addEventListener("click", () => openAdd(false));
  $("#add-go").addEventListener("click", async () => {
    const go = $("#add-go"), err = $("#add-err"); err.textContent = ""; go.disabled = true; go.textContent = "Saving…";
    try {
      if (!DEMO) {
        const s = await stripe();
        const r = await s.confirmSetup({ elements, confirmParams: { return_url: location.origin + "/" }, redirect: "if_required" });
        if (r.error) throw new Error(r.error.message);
        if (r.setupIntent && r.setupIntent.status === "requires_action") {
          err.textContent = "Your bank will send a small test deposit in 1–2 business days. Stripe will email you how to confirm it.";
          go.textContent = "Save"; go.disabled = false; return;
        }
      }
      const had = new Set(me.methods.map((x) => x.id)), wantAp = !$("#add-ap").hidden && $("#add-ap-switch").getAttribute("aria-checked") === "true";
      close(); await load();
      const added = me.methods.find((x) => !had.has(x.id) && x.type === "us_bank_account");
      if (wantAp && added && !me.autopay) { try { const out = await api("POST", "/tapi/autopay", { pm: added.id }); me.autopay = out.autopay; render(); } catch (e) {} }
      if (payAfterAdd && me.methods.length) $("#pay-open").click();
    } catch (e) { err.textContent = e.message; go.disabled = false; go.textContent = "Save"; }
  });

  // ---------- Demo data for design review (previews only) ----------
  const demo = {
    tenant: { name: "Nora Bell", first: "Nora", email: "tenant@example.com", street: "14 Alder Row", unit: "Unit 1" },
    today: new Date().toISOString().slice(0, 10), rent_cents: 55000, due_cents: 55000, processing_cents: 0, paid_month_cents: 0, balance_set: false,
    methods: [{ id: "pm_demo1", type: "us_bank_account", label: "Chase ••6789", fee_bps: 0 }, { id: "pm_demo2", type: "card", label: "Visa ••4242", fee_bps: 290, funding: "credit" }],
    autopay: null,
    history: [
      { id: "pi_d1", on: "2026-11-01T14:02:00Z", amount_cents: 55000, method: "Chase ••6789", status: "succeeded", autopay: true },
      { id: "R-1", on: "2026-11-03", amount_cents: 55000, method: "Cash", status: "succeeded", offline: true }
    ],
    payments_on: true, cards_on: true, card_fee_bps: 290, publishable_key: null,
    contact: { phone: "(412) 555-0142", email: "tenant@example.com", emergency_name: "", emergency_phone: "" },
    lease: { name: "Nora Bell", household: [], street: "14 Alder Row", unit: "Unit 1", start: "2026-11-01", end: null,
      move_out: null, type: "month-to-month", rent_cents: 55000, deposit_cents: null }
  };
  const demoState = new URLSearchParams(location.search).get("demo");
  if (demoState === "profile") demo.profile = { needed: true, prefill: { legal_first: "Daphnée", legal_last: "Joseph", email: "daphnee@example.com", phone: "412-555-0182", adults: [] } };
  if (demoState === "paid") { demo.due_cents = 0; demo.processing_cents = 55000; demo.history.unshift({ id: "pi_d2", on: new Date().toISOString(), amount_cents: 55000, method: "Chase ••6789", status: "processing" }); }
  if (demoState === "new") { demo.methods = []; demo.history = []; }
  if (demoState === "done") { demo.due_cents = 0; demo.processing_cents = 0; demo.autopay = { pm: "pm_demo1", label: "Chase ••6789" }; demo.history.unshift({ id: "pi_d3", on: new Date().toISOString(), amount_cents: 55000, method: "Chase ••6789", status: "succeeded", autopay: true }); }
  if (demoState === "late") { demo.due_cents = 62500; demo.history.unshift(
    { id: "C-1", on: "2026-12-06", amount_cents: 7500, charge: "late_fee", label: "Late fee · December rent", status: "added" },
    { id: "C-2", on: "2026-11-20", amount_cents: 2500, charge: "credit", label: "Credit for the hallway light outage", status: "credit" }); }
  if (demoState === "full") demo.lease = { name: "Nora Marie-Claire Bell", household: ["Jean-Baptiste Emmanuel Bell", "Anne-Sophie Lucienne Bell-Toussaint"],
    street: "14 Alder Row", unit: "Unit 1", start: "2026-11-01", end: "2027-10-31", move_out: "2027-10-31", type: "fixed", rent_cents: 55000, deposit_cents: 55000, last_month_cents: 55000 };
  async function demoApi(method, path, data) {
    path = path.split("?")[0];
    await new Promise((r) => setTimeout(r, 250));
    if (path === "/tapi/me") return demoState === "login" ? null : JSON.parse(JSON.stringify(demo));
    if (path === "/tapi/login") return { ok: true };
    if (path === "/tapi/messages" && method === "GET") return { messages: demoState === "new" ? [] : [
      { id: "M1", sender: "tenant", body: "Is the water going to be off tomorrow morning?", created_at: "2026-12-04T14:10:00Z" },
      { id: "M2", sender: "staff", body: "Yes, from 9 to 11am while the plumber replaces the main valve. Sorry for the trouble.", created_at: "2026-12-04T15:02:00Z" }] };
    if (path === "/tapi/docs" && method === "GET") return { docs: demoState === "new" ? [] : [{ id: "DOC-1", title: "Lease 2026", kind: "lease", created_at: "2026-11-01T15:00:00Z" }, { id: "DOC-2", title: "Water shut-off notice, Dec 5", kind: "notice", created_at: "2026-12-04T15:00:00Z" }] };
    if (path === "/tapi/tickets/metoo") return { ok: true };
    if (path === "/tapi/tickets" && method === "GET") return { building: [{ id: "D-B1", title: "Replace hallway light, 2nd floor", area: "Hallway", status: "scheduled", scheduled: new Date(Date.now() + 2 * 864e5).toISOString(), metoo: false }, { id: "D-B2", title: "Front door closer sticks", area: "Entry", status: "fixed", closed: new Date(Date.now() - 3 * 864e5).toISOString() }], tickets: demoState === "new" ? [] : [
      { id: "D-1", summary: "Kitchen faucet drips even when it's off", opened: "2026-12-02T15:00:00Z", status: "scheduled", scheduled: "2026-12-08T14:00:00Z" },
      { id: "D-2", summary: "Hallway light out on the second floor", opened: "2026-11-18T15:00:00Z", status: "done" }] };
    if (path === "/tapi/profile" || path === "/tapi/name-request") return { ok: true };
    if (path === "/tapi/alerts") return { alerts: demoState === "new" ? [] : [{ id: "A-1", level: demoState === "late" ? "urgent" : "info", message: "Water will be off Tuesday, 9 to 11 am, while the plumber replaces the main valve.", ends_at: "2026-12-09T05:00:00Z" }] };
    if (path === "/tapi/autopay") { demo.autopay = data.pm ? { pm: data.pm, label: demo.methods.find((m) => m.id === data.pm).label } : null; return { autopay: demo.autopay }; }
    if (path === "/tapi/pay") { const pm = demo.methods.find((m) => m.id === data.pm); const fee = pm.fee_bps ? Math.round(data.amount_cents * pm.fee_bps / 10000) : 0;
      return { status: pm.type === "card" ? "succeeded" : "processing", rent_cents: data.amount_cents, fee_cents: fee, method: pm.label }; }
    if (path.startsWith("/tapi/methods/")) { demo.methods = demo.methods.filter((m) => !path.endsWith(m.id)); return { ok: true }; }
    return { ok: true };
  }

  start();
})();

// Phone fields read 412-212-6677: formatted as you type a full US number and when you leave the field.
(function () {
  const isPhone = (el) => el && el.tagName === "INPUT" && (el.type === "tel" || /phone|mobile/i.test(el.id + " " + (el.name || "")));
  const fmt = (v) => { const d = String(v || "").replace(/\D/g, "").replace(/^1(?=\d{10}$)/, ""); return d.length === 10 ? `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}` : null; };
  const fix = (el) => { const f = fmt(el.value); if (f && f !== el.value) el.value = f; };
  document.addEventListener("input", (e) => { if (isPhone(e.target) && e.inputType !== "deleteContentBackward") fix(e.target); });
  document.addEventListener("focusout", (e) => { if (isPhone(e.target)) fix(e.target); });
  const scan = () => document.querySelectorAll("input").forEach((el) => { if (isPhone(el) && document.activeElement !== el) fix(el); });
  document.addEventListener("focusin", scan); document.addEventListener("click", () => setTimeout(scan, 0), true);
  if (document.readyState !== "loading") setTimeout(scan, 0); else document.addEventListener("DOMContentLoaded", scan);
  setTimeout(scan, 800); setTimeout(scan, 2000);
})();
