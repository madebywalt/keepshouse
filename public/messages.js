/* Keeps House — Messages, iMessage style: a searchable list of tenant conversations, newest first;
   open one to read and reply. A reply goes to the tenant by email and shows in their rent portal. */
(() => {
  "use strict";
  const $ = (s) => document.querySelector(s);
  const B = window.KHBubbles;
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const street = (p) => p.replace(/\s+-\s+COM$/i, "");
  let threads = [], units = [], current = null;
  const api = async (path, opts = {}) => {
    const res = await fetch(path, { credentials: "same-origin", cache: "no-store", ...opts, headers: opts.body ? { "content-type": "application/json" } : {} });
    const out = await res.json().catch(() => ({})); if (!res.ok) throw new Error(out.error || "Couldn't load."); return out;
  };
  const avatar = (name, cls = "") => { const a = el("span", `ms-av ${cls}`, B.initials(name)); a.setAttribute("aria-hidden", "true"); return a; };

  async function load() {
    try { const [m, r] = await Promise.all([api("/api/messages"), api("/api/roster")]); threads = m.threads; units = r.units.filter((u) => !u.vacant && window.showBuilding(u.property)); }
    catch (e) { $("#threads-load").textContent = "Couldn't load messages."; return; }
    $("#threads-load").hidden = true;
    renderList(); route();
  }
  function renderList() {
    const ul = $("#threads"); ul.textContent = "";
    const q = $("#ms-q").value.trim().toLowerCase();
    const list = threads.filter((t) => !q || `${t.tenant} ${street(t.property)} ${t.unit} ${t.last_body}`.toLowerCase().includes(q));
    $("#threads-empty").hidden = !!threads.length;
    if (threads.length && !list.length) ul.append(el("li", "ms-empty", "No conversations match."));
    for (const t of list) {
      const on = current && current.property === t.property && current.unit === t.unit;
      const li = el("li"); const a = el("a", `ms-row${t.unread ? " unread" : ""}${on ? " on" : ""}`); if (on) a.setAttribute("aria-current", "true");
      a.href = `/messages?u=${encodeURIComponent(`${t.property}|${t.unit}`)}`;
      a.addEventListener("click", (e) => { e.preventDefault(); history.pushState(null, "", a.href); route(); });
      const dot = el("span", "ms-dot"); dot.setAttribute("aria-label", t.unread ? "Unread" : ""); if (!t.unread) dot.setAttribute("aria-hidden", "true");
      const main = el("span", "ms-row-main");
      const top = el("span", "ms-row-top"); top.append(el("span", "ms-name", t.tenant), el("span", "ms-time", B.short(t.last_at)));
      main.append(top, el("span", "ms-unit", `${street(t.property)} · ${t.unit}`), el("span", "ms-prev", `${t.last_sender === "staff" ? "You: " : ""}${t.last_body}`));
      a.append(dot, avatar(t.tenant), main); li.append(a); ul.append(li);
      const toggle = async () => { const read = !!t.unread; try { await api("/api/messages/read", { method: "POST", body: JSON.stringify({ property: t.property, unit: t.unit, read }) }); t.unread = read ? 0 : 1; renderList(); } catch (e) {} };
      a.addEventListener("contextmenu", (e) => { e.preventDefault(); menu(e.clientX, e.clientY, t.unread ? "Mark as read" : "Mark as unread", toggle); });
      let sx = null, sy = 0, lp = null;
      a.addEventListener("touchstart", (e) => { sx = e.touches[0].clientX; sy = e.touches[0].clientY; lp = setTimeout(() => { lp = null; menu(sx, sy, t.unread ? "Mark as read" : "Mark as unread", toggle); }, 550); }, { passive: true });
      a.addEventListener("touchmove", (e) => { if (lp) { clearTimeout(lp); lp = null; } if (sx == null) return; const dx = e.touches[0].clientX - sx, dy = Math.abs(e.touches[0].clientY - sy); if (dx > 70 && dy < 30) { sx = null; toggle(); } }, { passive: true });
      a.addEventListener("touchend", () => { if (lp) { clearTimeout(lp); lp = null; } sx = null; });
    }
  }
  async function route() {
    const key = new URLSearchParams(location.search).get("u");
    document.body.classList.toggle("ms-open", !!key);
    $("#ms-thread").hidden = !key;
    if (!key) { current = null; renderList(); return; }
    const [property, unit] = key.split("|");
    const u = units.find((x) => x.property === property && x.unit === unit);
    const t = threads.find((x) => x.property === property && x.unit === unit);
    const name = (u && u.tenant) || (t && t.tenant) || "Tenant";
    current = { property, unit }; renderList();
    $("#ms-av").textContent = B.initials(name);
    $("#ms-who").textContent = name; $("#ms-who").href = `/tenant?u=${encodeURIComponent(`${property}|${unit}`)}`;
    $("#ms-where").textContent = `${street(property)} · ${unit}`;
    $("#ms-note").textContent = u && !u.email ? "No email on file: the tenant sees it in their rent portal." : "The tenant gets it by email and in their rent portal.";
    const ol = $("#ms-msgs"); ol.textContent = "";
    try {
      const out = await api(`/api/messages/thread?${new URLSearchParams({ property, unit })}`);
      B.render(ol, out.messages, { me: "staff", empty: "No messages yet. Write the first one below.", photoBase: "/api/messages/photo/" });
      if (t && t.unread) { t.unread = 0; renderList(); document.querySelectorAll(".nav-count").forEach((b) => { const n = threads.reduce((a, x) => a + (x.unread || 0), 0); if (n) b.textContent = String(n); else b.remove(); }); }
      requestAnimationFrame(() => { if (innerWidth < 900) window.scrollTo(0, document.documentElement.scrollHeight); ol.scrollTop = ol.scrollHeight; if (ol.lastElementChild) ol.lastElementChild.scrollIntoView({ block: "nearest" }); });
    } catch (e) { ol.append(el("li", "khb-none", e.message)); }
  }
  // Small menu for Mark as read / unread.
  function menu(x, y, label, act) {
    document.querySelectorAll(".ms-menu").forEach((n) => n.remove());
    const d = el("div", "ms-menu"); const b = el("button", null, label); b.type = "button"; b.addEventListener("click", () => { d.remove(); act(); }); d.append(b);
    d.style.left = `${Math.min(x, innerWidth - 200)}px`; d.style.top = `${Math.min(y, innerHeight - 60)}px`; document.body.append(d);
    setTimeout(() => document.addEventListener("click", () => d.remove(), { once: true }), 0);
  }
  $("#ms-q").addEventListener("input", renderList);
  // New message: pick a tenant from a searchable list.
  const pick = $("#ms-pick"), pq = $("#ms-pick-q"), pres = $("#ms-pick-res");
  const drawPick = () => {
    const term = pq.value.trim().toLowerCase(); pres.textContent = "";
    const list = [...units].sort((a, b) => a.tenant.localeCompare(b.tenant)).filter((u) => `${u.tenant} ${u.unit} ${street(u.property)}`.toLowerCase().includes(term));
    if (!list.length) { pres.append(el("li", "srch-none", "No tenant matches.")); return; }
    for (const u of list) {
      const li = el("li"); const a = el("a", "srch-item ms-pick-item"); a.href = `/messages?u=${encodeURIComponent(`${u.property}|${u.unit}`)}`;
      a.append(el("span", "srch-t", u.tenant), el("span", "srch-s", `${street(u.property)} · ${u.unit}`));
      a.addEventListener("click", (e) => { e.preventDefault(); pick.close(); history.pushState(null, "", a.href); route(); setTimeout(() => $("#ms-text").focus(), 50); });
      li.append(a); pres.append(li);
    }
  };
  pq.addEventListener("input", drawPick);
  $("#ms-new").addEventListener("click", () => { pq.value = ""; drawPick(); pick.showModal(); pq.focus(); });
  $("#ms-back").addEventListener("click", (e) => { e.preventDefault(); history.pushState(null, "", "/messages"); route(); });
  const comp = B.composer($("#ms-form"), $("#ms-text"), $("#ms-send"));
  $("#ms-form").addEventListener("submit", async (e) => {
    e.preventDefault(); if (!current) return;
    const btn = $("#ms-send"); const text = $("#ms-text").value, photos = comp.photos(); if (!text.trim() && !photos.length) return;
    $("#ms-err").textContent = ""; btn.disabled = true;
    try { await api("/api/messages", { method: "POST", body: JSON.stringify({ ...current, body: text, photos }) }); comp.reset(); await load(); }
    catch (x) { $("#ms-err").textContent = x.message; comp.fit(); }
  });
  addEventListener("popstate", route);
  load();
})();
