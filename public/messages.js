/* Keeps House — Messages: every tenant conversation, newest first; open one to read and reply.
   A reply goes to the tenant by email and shows in their rent portal. */
(() => {
  "use strict";
  const $ = (s) => document.querySelector(s);
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const street = (p) => p.replace(/\s+-\s+COM$/i, "");
  const when = (iso) => { const d = new Date(iso), now = new Date();
    return d.toDateString() === now.toDateString() ? d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" })
      : d.toLocaleDateString("en-US", d.getFullYear() === now.getFullYear() ? { month: "short", day: "numeric" } : { month: "short", day: "numeric", year: "numeric" }); };
  let threads = [], units = [], current = null;
  const api = async (path, opts = {}) => {
    const res = await fetch(path, { credentials: "same-origin", cache: "no-store", ...opts, headers: opts.body ? { "content-type": "application/json" } : {} });
    const out = await res.json().catch(() => ({})); if (!res.ok) throw new Error(out.error || "Couldn't load."); return out;
  };

  async function load() {
    try { const [m, r] = await Promise.all([api("/api/messages"), api("/api/roster")]); threads = m.threads; units = r.units.filter((u) => !u.vacant && window.showBuilding(u.property)); }
    catch (e) { $("#sub").textContent = "Couldn't load messages."; return; }
    const unread = threads.reduce((a, t) => a + (t.unread || 0), 0);
    $("#sub").textContent = `${threads.length} conversation${threads.length === 1 ? "" : "s"}${unread ? ` · ${unread} unread` : ""}`;
    renderList(); route();
  }
  function renderList() {
    const ul = $("#threads"); ul.textContent = ""; $("#threads-empty").hidden = !!threads.length;
    for (const t of threads) {
      const on = current && current.property === t.property && current.unit === t.unit;
      const li = el("li"); const a = el("a", `trow ms-row${t.unread ? " unread" : ""}${on ? " on" : ""}`); if (on) a.setAttribute("aria-current", "true"); a.href = `/messages?u=${encodeURIComponent(`${t.property}|${t.unit}`)}`;
      a.addEventListener("click", (e) => { e.preventDefault(); history.pushState(null, "", a.href); route(); });
      const top = el("span", "t-top"); top.append(el("i", "t-dot"), el("span", "t-where", t.tenant), el("span", "t-age", when(t.last_at)));
      a.append(top, el("span", "t-what", `${street(t.property)} · ${t.unit}`), el("span", "t-what ms-last", `${t.last_sender === "staff" ? "You: " : ""}${t.last_body}`));
      if (t.unread) top.append(el("b", "ms-badge", String(t.unread)));
      li.append(a); ul.append(li);
    }
  }
  async function route() {
    const key = new URLSearchParams(location.search).get("u");
    document.body.classList.toggle("ms-open", !!key);
    $("#ms-thread").hidden = !key;
    if (!key) { current = null; renderList(); return; }
    const [property, unit] = key.split("|");
    const u = units.find((x) => x.property === property && x.unit === unit);
    current = { property, unit }; renderList();
    $("#ms-who").textContent = u ? u.tenant : "Tenant";
    $("#ms-where").textContent = `${street(property)} · ${unit}${u && u.email ? ` · ${u.email}` : u ? " · no email on file" : ""}`;
    const ol = $("#ms-msgs"); ol.textContent = "";
    try {
      const out = await api(`/api/messages/thread?${new URLSearchParams({ property, unit })}`);
      if (!out.messages.length) ol.append(el("li", "ms-none", "No messages yet. Write the first one below."));
      for (const m of out.messages) {
        const li = el("li", `ms-msg from-${m.sender}`); li.append(el("p", "ms-body", m.body), el("span", "ms-meta", `${m.sender === "staff" ? "Office" : out.tenant} · ${when(m.created_at)}${m.sender === "staff" && m.read_at ? " · Read" : ""}`));
        ol.append(li);
      }
      const t = threads.find((x) => x.property === property && x.unit === unit); if (t && t.unread) { t.unread = 0; renderList(); document.querySelectorAll(".nav-count").forEach((b) => { const n = threads.reduce((a, x) => a + (x.unread || 0), 0); if (n) b.textContent = String(n); else b.remove(); }); }
      ol.lastElementChild && ol.lastElementChild.scrollIntoView({ block: "nearest" });
    } catch (e) { ol.append(el("li", "ms-none", e.message)); }
  }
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
  $("#ms-form").addEventListener("submit", async (e) => {
    e.preventDefault(); if (!current) return;
    const btn = $("#ms-send"); $("#ms-err").textContent = ""; btn.disabled = true; btn.textContent = "Sending…";
    try { await api("/api/messages", { method: "POST", body: JSON.stringify({ ...current, body: $("#ms-text").value }) }); $("#ms-text").value = ""; await load(); }
    catch (x) { $("#ms-err").textContent = x.message; }
    btn.disabled = false; btn.textContent = "Send";
  });
  addEventListener("popstate", route);
  load();
})();
