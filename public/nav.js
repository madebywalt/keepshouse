/* Keeps House navigation: a left sidebar on laptops and a bottom tab bar on phones, on every screen but the TV board.
   Dashboard, Buildings, Tenants, Rent, Tickets, Rent portal, and TV mode (opens the board full screen). */
(() => {
  "use strict";
  const I = {
    dash: '<path d="M4 13h6V4H4zM14 20h6v-9h-6zM4 20h6v-4H4zM14 4v4h6V4z"/>',
    bldg: '<path d="M4 20V6l7-3v17M11 20h9V10l-9-3M7 9h1M7 13h1M7 17h1M15 13h1M15 17h1"/>',
    ten: '<circle cx="9" cy="8" r="3.2"/><path d="M3.5 19.5c.8-3.2 3-5 5.5-5s4.7 1.8 5.5 5M16 5.2a3 3 0 0 1 0 5.6M18 14.6c1.4.8 2.3 2.4 2.6 4.9"/>',
    rent: '<rect x="3" y="6" width="18" height="12" rx="2"/><circle cx="12" cy="12" r="2.6"/><path d="M6.5 9.5v5M17.5 9.5v5"/>',
    tix: '<path d="M14.5 4.5a4.5 4.5 0 0 0-4.3 5.8L4 16.5 7.5 20l6.2-6.2a4.5 4.5 0 0 0 5.8-4.3l-2.6 2.6-2.8-.6-.6-2.8z"/>',
    opex: '<path d="M12 3v18M16.5 7.5c-.8-1.3-2.4-2-4.3-2-2.5 0-4.2 1.3-4.2 3.1 0 4.4 8.7 2.4 8.7 6.9 0 1.9-1.9 3.4-4.5 3.4-2 0-3.7-.8-4.5-2.3"/>',
    ct: '<rect x="4" y="3" width="15" height="18" rx="2"/><circle cx="11.5" cy="10" r="2.6"/><path d="M7.5 17c.6-2 2.1-3.1 4-3.1s3.4 1.1 4 3.1M19 7h2M19 12h2M19 17h2"/>',
    co: '<path d="M4 20V9l8-5 8 5v11M9 20v-6h6v6M3 20h18"/>',
    portal: '<rect x="3" y="5" width="18" height="14" rx="2.5"/><path d="M3 10h18M7 15h4"/>',
    msg: '<path d="M4 5h16v11H9l-5 4z"/>',
    search: '<circle cx="11" cy="11" r="6.5"/><path d="m16 16 4.5 4.5"/>',
    gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
    alert: '<path d="M12 4 2.8 19.5h18.4z"/><path d="M12 10v4.5M12 17v.5"/>',
    tv: '<rect x="3" y="5" width="18" height="12" rx="2"/><path d="M8 21h8M12 17v4"/>'
  };
  const I_dash = ["/", "Dashboard", "dash", ["/", "/index.html", "/new"]];
  const I_bldg = ["/buildings", "Buildings", "bldg", ["/buildings", "/unit"]];
  const I_ten = ["/tenants", "Tenants", "ten", ["/tenants", "/tenant"]];
  const I_rent = ["/owes", "Rent", "rent", ["/owes", "/rent"]];
  const I_portal = ["/portal", "Rent portal", "portal", ["/portal"]];
  const I_ct = ["/contacts", "Contacts", "ct", ["/contacts"]];
  const I_tix = ["/tickets", "Tickets", "tix", ["/tickets", "/report", "/ticket"]];
  const I_msg = ["/messages", "Messages", "msg", ["/messages"]];
  const I_alert = ["/alerts", "Alerts", "alert", ["/alerts"]];
  const groups = [[null, [I_dash]], ["Property", [I_bldg, I_ten, I_ct]], ["Money", [I_rent, I_portal]], ["Service", [I_tix, I_msg, I_alert]]];
  const here = location.pathname.replace(/\.html$/, "").replace(/\/$/, "") || "/";
  const svg = (k) => `<svg viewBox="0 0 24 24" aria-hidden="true">${I[k]}</svg>`;
  const link = ([href, label, icon, match], cls) => {
    const on = match.some((m) => (m === "/" ? here === "/" : here === m || here.startsWith(m + "/")));
    const text = cls === "tab" && label === "Dashboard" ? "Home" : label;
    return `<a class="${cls}${on ? " on" : ""}" href="${href}"${on ? ' aria-current="page"' : ""} data-k="${icon}">${svg(icon)}<span>${text}</span></a>`;
  };
  const side = document.createElement("nav");
  side.className = "side"; side.setAttribute("aria-label", "Keeps House");
  side.innerHTML = `<a class="side-brand" href="/" aria-label="Keeps House, home"><span class="kh-mark" aria-hidden="true">keeps<svg viewBox="0 0 20 20" focusable="false"><path d="M10 1.6 18.4 8.6V17a1.6 1.6 0 0 1-1.6 1.6H3.2A1.6 1.6 0 0 1 1.6 17V8.6Z"/></svg></span></a>
    <button type="button" class="side-search" data-search>${svg("search")}<span>Search</span><kbd>/</kbd></button>
    <div class="side-links">${groups.map(([label, xs]) => `${label ? `<p class="side-sec">${label}</p>` : ""}${xs.map((x) => link(x, "side-link")).join("")}`).join("")}</div>
    <div class="side-foot"><a class="side-link" href="/tv" target="_blank" rel="noopener">${svg("tv")}<span>TV mode</span><svg class="side-ext" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 16 16 8M9 8h7v7"/></svg><span class="sr">(opens in a new tab)</span></a>
      ${link(["/settings", "Settings", "gear", ["/settings"]], "side-link")}</div>`;
  // Phone: five high-level tabs (Home, Property, Money, Service, Settings). Each opens its section's first page, and
  // a row of pills at the top of the page switches between that section's pages .
  const I_set = ["/settings", "Settings", "gear", ["/settings"]];
  // Phone tabs: Home, Property, Tenants, Service, Settings. Rent and the rent portal sit with Tenants.
  const sections = [["Home", "dash", [I_dash]], ["Property", "bldg", [I_bldg, I_ct]], ["Tenants", "ten", [I_ten, I_rent, I_portal]],
    ["Service", "tix", [I_tix, I_msg, I_alert]], ["Settings", "gear", [I_set]]];
  const isOn = ([, , , match]) => match.some((m) => (m === "/" ? here === "/" : here === m || here.startsWith(m + "/")));
  const tabs = document.createElement("nav");
  tabs.className = "tabs"; tabs.setAttribute("aria-label", "Keeps House");
  tabs.innerHTML = sections.map(([label, icon, xs]) => {
    const on = xs.some(isOn), k = xs.some((x) => x[2] === "msg") ? "msg" : icon;
    return `<a class="tab${on ? " on" : ""}" href="${xs[0][0]}"${on ? ' aria-current="page"' : ""} data-k="${k}">${svg(icon)}<span>${label}</span></a>`;
  }).join("");
  const cur = sections.find(([, , xs]) => xs.length > 1 && xs.some(isOn));
  if (cur) {
    const sub = document.createElement("nav"); sub.className = "subnav"; sub.setAttribute("aria-label", cur[0]);
    sub.innerHTML = cur[2].map((x) => `<a class="subnav-a${isOn(x) ? " on" : ""}" href="${x[0]}"${isOn(x) ? ' aria-current="page"' : ""} data-k="${x[2]}">${x[1]}</a>`).join("");
    const head = document.querySelector("main .head");
    if (head) head.before(sub);
  }
  document.body.prepend(side);
  document.body.append(tabs);
  document.body.classList.add("has-nav");
  if (["/buildings", "/tenants", "/owes", "/contacts", "/tickets", "/portal", "/messages", "/settings", "/alerts"].includes(here)) document.body.classList.add("nav-top");

  // Add-ons: a private add-on laid over this build can list extra pages in /addons/nav.json, as
  // [{ "href": "/x", "label": "X", "group": "Money", "icon": "opex", "match": ["/x"] }]. Public installs have none.
  fetch("/addons/nav.json", { credentials: "same-origin" }).then((r) => (r.ok && /json/.test(r.headers.get("content-type") || "") ? r.json() : [])).then((items) => {
    if (!Array.isArray(items)) return;
    for (const it of items.slice(0, 8)) {
      const href = String(it.href || ""), label = String(it.label || "").slice(0, 24), group = String(it.group || "");
      if (!/^\/[a-z0-9/_-]*$/i.test(href) || !label) continue;
      const x = [href, label, I[it.icon] ? it.icon : "dash", Array.isArray(it.match) && it.match.length ? it.match.map(String) : [href]];
      const tmp = document.createElement("div"); tmp.innerHTML = link(x, "side-link");
      const secs = [...side.querySelectorAll(".side-sec")], sec = secs.find((p) => p.textContent === group);
      const box = side.querySelector(".side-links");
      if (sec) { let n = sec.nextElementSibling; while (n && !n.classList.contains("side-sec")) { if (!n.nextElementSibling || n.nextElementSibling.classList.contains("side-sec")) break; n = n.nextElementSibling; } (n || sec).after(tmp.firstChild); }
      else box.append(tmp.firstChild);
      const sub = document.querySelector(".subnav");
      if (sub && cur && cur[0] === group) {
        const a = document.createElement("a"); a.className = "subnav-a" + (isOn(x) ? " on" : ""); a.href = href; a.dataset.k = x[2]; a.textContent = label;
        if (isOn(x)) a.setAttribute("aria-current", "page");
        sub.append(a);
      }
    }
  }).catch(() => {});

  // Unread messages: a count on the Messages item.
  fetch("/api/messages", { credentials: "same-origin", cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).then((m) => {
    const n = m ? m.threads.reduce((a, t) => a + (t.unread || 0), 0) : 0;
    if (!n) return;
    document.querySelectorAll('[data-k="msg"]').forEach((a) => { const b = document.createElement("b"); b.className = "nav-count"; b.textContent = String(n); b.setAttribute("aria-label", `${n} unread`); a.append(b); });
  }).catch(() => {});

  // ---------- Search: tenants, units, buildings and open tickets ----------
  const phoneBtn = document.createElement("button");
  phoneBtn.type = "button"; phoneBtn.className = "nav-search-btn"; phoneBtn.setAttribute("data-search", ""); phoneBtn.setAttribute("aria-label", "Search"); phoneBtn.innerHTML = svg("search");
  (document.querySelector(".appbar-end") || document.querySelector(".home .head") || document.body).append(phoneBtn);
  let data = null;
  const street = (p) => p.replace(/\s+-\s+COM$/i, "");
  const dlg = document.createElement("dialog"); dlg.className = "srch";
  dlg.innerHTML = `<form method="dialog" class="srch-box"><label class="sr" for="srch-q">Search</label>${svg("search")}<input id="srch-q" type="text" placeholder="Tenant, unit, building or ticket" autocomplete="off" enterkeyhint="go"><button type="submit" class="srch-x">Close</button></form><ul class="srch-res" id="srch-res"></ul>`;
  document.body.append(dlg);
  const q = dlg.querySelector("#srch-q"), res = dlg.querySelector("#srch-res");
  async function ensure() {
    if (data) return data;
    const [r, w] = await Promise.all([fetch("/api/roster", { credentials: "same-origin" }).then((x) => x.json()), fetch("/api/work-orders", { credentials: "same-origin" }).then((x) => x.json())]).catch(() => [null, null]);
    data = { units: r ? r.units : [], tickets: w ? (w.rows || []).filter((t) => !t.is_sample) : [] };
    return data;
  }
  function draw() {
    const term = q.value.trim().toLowerCase(); res.textContent = "";
    if (!term || !data) return;
    const out = [];
    const bset = new Set();
    for (const u of data.units) {
      const b = street(u.property);
      if (b.toLowerCase().includes(term) && !bset.has(b)) { bset.add(b); out.push(["Building", b, "", `/buildings?b=${encodeURIComponent(b)}`]); }
      const hay = `${u.tenant || ""} ${u.unit} ${b}`.toLowerCase();
      if (hay.includes(term)) out.push([u.vacant ? "Vacant" : "Tenant", u.vacant ? `${u.unit} · Vacant` : u.tenant, `${b} · ${u.unit}`, u.vacant ? `/buildings?b=${encodeURIComponent(b)}` : `/tenant?u=${encodeURIComponent(`${u.property}|${u.unit}`)}`]);
    }
    for (const t of data.tickets) if (`${t.summary} ${t.unit} ${street(t.property)} #${t.num || ""} ${t.num || ""}`.toLowerCase().includes(term)) out.push(["Ticket", t.summary, `${street(t.property)} · ${t.unit || "Whole building"}`, `/ticket?id=${encodeURIComponent(t.id)}`]);
    if (!out.length) { const li = document.createElement("li"); li.className = "srch-none"; li.textContent = "Nothing matches."; res.append(li); return; }
    for (const [kind, title, sub, href] of out.slice(0, 30)) {
      const li = document.createElement("li"); const a = document.createElement("a"); a.href = href; a.className = "srch-item";
      a.innerHTML = `<span class="srch-k"></span><span class="srch-t"></span><span class="srch-s"></span>`;
      a.children[0].textContent = kind; a.children[1].textContent = title; a.children[2].textContent = sub;
      a.addEventListener("click", () => dlg.close());
      li.append(a); res.append(li);
    }
  }
  q.addEventListener("input", draw);
  const openSearch = async () => { if (!dlg.open) dlg.showModal(); q.focus(); await ensure(); draw(); };
  document.querySelectorAll("[data-search]").forEach((b) => b.addEventListener("click", openSearch));
  addEventListener("keydown", (e) => { if (e.key === "/" && !/input|textarea|select/i.test(document.activeElement?.tagName || "") && !dlg.open) { e.preventDefault(); openSearch(); } });
})();
