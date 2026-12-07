/* Keeps House board. Open work orders sorted into what needs to happen next. Cloudflare Access signs people
   in before the page loads; the worker re-checks that sign-in and serves tickets from D1. */
(() => {
  "use strict";
  // On a phone the board is too big to be useful; the Tickets list is the phone view. ?tv keeps the board.
  if (window.innerWidth < 700 && !new URLSearchParams(location.search).has("tv")) { location.replace("/tickets"); return; }

  const CFG = window.DISPATCH_CONFIG || {};
  const REFRESH_MS = (CFG.refreshSeconds || 60) * 1000;
  const PAGE_MS = (CFG.pageSeconds || 15) * 1000;
  const FOLLOW_DAYS = CFG.followUpDays || 14;
  const RANK = { Urgent: 0, High: 1, Normal: 2, Low: 3 };

  // Every open ticket lands in exactly one lane, checked in this order.
  const LANES = [
    { id: "now", title: "Do now", why: "Urgent — needs action today", test: (t) => t.priority === "Urgent",
      empty: "No urgent tickets" },
    { id: "vendor", title: "Needs a vendor", why: "Nobody assigned yet", test: (t) => !t.vendor,
      empty: "Every ticket has a vendor" },
    { id: "follow", title: "Follow up", why: `Waiting on parts, or open ${FOLLOW_DAYS}+ days`,
      test: (t) => t.days >= FOLLOW_DAYS || /wait|parts|hold|estimate/i.test(t.status), empty: "Nothing stalled" },
    { id: "progress", title: "In progress", why: "Assigned or scheduled", test: () => true, empty: "Nothing in progress" }
  ];

  const $ = (s, root = document) => root.querySelector(s);
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const isWide = () => window.innerWidth >= 900;
  const cleanStatus = (s) => String(s || "New").trim();
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

  // ---------- Data ----------
  let tickets = [], isStaff = true, lastOk = null, loadError = false;
  const pages = {};            // lane id → current page
  let pageTimer = null;

  function normalize(r) {
    const opened = Date.parse(r.opened_at);
    const days = Number.isFinite(opened) ? Math.max(0, Math.floor((Date.now() - opened) / 864e5)) : 0;
    return {
      id: String(r.id), property: r.property || "", unit: r.unit || "", summary: r.summary || "",
      priority: RANK[r.priority] != null ? r.priority : "Normal", status: cleanStatus(r.status),
      vendor: (r.vendor || "").trim(), days, opened, sample: !!r.is_sample,
      fromDispatch: r.source === "dispatch", 
      photos: Number(r.photo_count) || 0
    };
  }

  async function load() {
    try {
      const res = await fetch("/api/work-orders", { credentials: "same-origin", cache: "no-store" });
      if (res.status === 403) { isStaff = false; tickets = []; lastOk = new Date(); loadError = false; render(); return; }
      // An expired Access session answers with a redirect to its login page; reload to sign in again.
      if (res.status === 401 || res.redirected || !(res.headers.get("content-type") || "").includes("json")) {
        // Reload at most once every five minutes, so a misconfigured login can't loop.
        let last = 0; try { last = Number(sessionStorage.getItem("dispatch.reloadAt")) || 0; } catch (e) {}
        if (Date.now() - last > 5 * 60 * 1000) {
          try { sessionStorage.setItem("dispatch.reloadAt", String(Date.now())); } catch (e) {}
          location.reload(); return;
        }
        throw new Error("sign-in needed");
      }
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = await res.json();
      isStaff = true;
      tickets = body.rows.map(normalize);
      lastOk = new Date(); loadError = false;
    } catch (err) {
      console.error(err);
      loadError = true;
    }
    render();
  }

  function sortLanes() {
    const out = Object.fromEntries(LANES.map((l) => [l.id, []]));
    for (const t of tickets) out[LANES.find((l) => l.test(t)).id].push(t);
    // Do now and Needs a vendor: highest priority first, then oldest. Follow up and In progress: oldest first.
    const byPrio = (a, b) => (RANK[a.priority] - RANK[b.priority]) || (b.days - a.days);
    const byAge = (a, b) => (b.days - a.days) || (RANK[a.priority] - RANK[b.priority]);
    out.now.sort(byPrio); out.vendor.sort(byPrio); out.follow.sort(byAge); out.progress.sort(byAge);
    return out;
  }

  // ---------- Render ----------
  function renderHeadline(byLane) {
    const h = $("#headline"); h.textContent = "";
    if (!lastOk) { h.textContent = loadError ? "Can't reach the database" : "Loading work orders…"; return; }
    if (!isStaff) { h.textContent = "This account isn't on the Keeps House list"; return; }
    if (!tickets.length) { h.append(el("span", "g", "All clear — no open work orders")); return; }
    const parts = [];
    if (byLane.now.length) parts.push(["r", plural(byLane.now.length, "urgent", "urgent")]);
    if (byLane.vendor.length) parts.push(["b", plural(byLane.vendor.length, "needs a vendor", "need a vendor")]);
    if (byLane.follow.length) parts.push(["u", plural(byLane.follow.length, "to follow up", "to follow up")]);
    if (!parts.length) parts.push(["g", "Everything is assigned and moving"]);
    parts.forEach(([cls, text], i) => {
      if (i) h.append(el("span", "sep", "·"));
      h.append(el("span", cls, text));
    });
  }

  function cardFor(t, lane, i) {
    const li = el("li", "card");
    li.style.setProperty("--i", i);
    const where = el("p", "where", t.property);
    if (t.unit) where.append(el("span", null, " · " + t.unit));
    li.append(where);
    li.append(el("p", "age" + (t.days >= FOLLOW_DAYS ? " late" : ""), t.days === 0 ? "Today" : `${t.days}d`));
    li.append(el("p", "what", t.summary));
    const who = el("p", "who");
    if (lane === "now") {
      who.append(el("span", t.vendor ? "" : "hi", t.vendor ? t.vendor : "No vendor yet"), document.createTextNode(` · ${t.status}`));
    } else if (lane === "vendor") {
      who.append(el("b", null, t.priority), document.createTextNode(` priority · opened ${t.days === 0 ? "today" : plural(t.days, "day", "days") + " ago"}`));
    } else {
      who.append(el("b", null, t.vendor || "Unassigned"), document.createTextNode(` · ${t.status}`));
    }
    li.append(who);
    if (t.photos) {
      const tags = el("p", "tags");
      if (t.photos) tags.append(el("span", "tag", t.photos === 1 ? "1 photo" : `${t.photos} photos`));
      li.append(tags);
    }
    li.setAttribute("aria-label", `${t.property} ${t.unit}: ${t.summary}. ${t.priority} priority, ${t.days} days open, ${t.vendor || "no vendor"}, ${t.status}.`);
    return li;
  }

  function renderLanes(byLane, { turn } = {}) {
    const wrap = $("#lanes");
    wrap.textContent = "";
    clearTimeout(pageTimer);

    if (!lastOk || !isStaff || (loadError && !tickets.length)) {
      if (!lastOk && !loadError) return;
      const n = el("div", "notice"), b = el("b"), s = el("span");
      b.textContent = !isStaff ? "Not on the Keeps House list" : "Can't reach the database";
      s.textContent = !isStaff ? "Ask the owner to add your email." : "Retrying every minute.";
      n.append(b, s); wrap.append(n);
      return;
    }

    let anyPaged = false;
    for (const lane of LANES) {
      const list = byLane[lane.id];
      const sec = el("section", `lane l-${lane.id}` + (list.length ? "" : " zero"));
      sec.setAttribute("aria-label", `${lane.title}: ${list.length}`);
      const head = el("div", "lane-head");
      head.append(el("h2", null, lane.title), el("span", "n", list.length), el("p", "why", lane.why));
      sec.append(head);
      const ul = el("ul", "cards" + (turn ? " turning" : ""));
      sec.append(ul);
      wrap.append(sec);

      if (!list.length) { const e = el("p", "lane-empty"); e.append(el("b", null, "✓"), document.createTextNode(lane.empty)); ul.replaceWith(e); continue; }

      if (!isWide()) { list.forEach((t, i) => ul.append(cardFor(t, lane.id, i))); continue; }

      // Fit as many cards as the lane holds; page through the rest.
      let per = list.length;
      list.forEach((t, i) => ul.append(cardFor(t, lane.id, i)));
      const limit = ul.getBoundingClientRect().bottom;
      const cards = [...ul.children];
      const fits = cards.findIndex((c) => c.getBoundingClientRect().bottom > limit + 1);
      if (fits !== -1) {
        per = Math.max(1, fits);
        // Leave room for the "more" line under the list.
        const more = el("p", "lane-more"); sec.append(more);
        const limit2 = ul.getBoundingClientRect().bottom;
        while (per > 1 && cards[per - 1].getBoundingClientRect().bottom > limit2 + 1) per--;
        const total = Math.ceil(list.length / per);
        const p = (pages[lane.id] || 0) % total;
        pages[lane.id] = p;
        ul.textContent = "";
        list.slice(p * per, p * per + per).forEach((t, i) => ul.append(cardFor(t, lane.id, i)));
        const label = el("span", null, `${list.length - per} more`);
        const dots = el("span");
        for (let i = 0; i < total; i++) dots.append(el("i", i === p ? "on" : ""));
        more.append(label, dots);
        anyPaged = true;
      }
    }
    if (anyPaged) pageTimer = setTimeout(() => {
      for (const id in pages) pages[id] = (pages[id] || 0) + 1;
      renderLanes(sortLanes(), { turn: true });
    }, PAGE_MS);
  }

  function renderFoot() {
    const dot = $("#sync-dot"), txt = $("#sync-text");
    const time = (d) => d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
    if (loadError) { dot.dataset.state = "error"; txt.textContent = lastOk ? `Can't reach the database · last update ${time(lastOk)}` : "Can't reach the database · retrying"; }
    else if (lastOk) { dot.dataset.state = "ok"; txt.textContent = `Updated ${time(lastOk)}`; }
    $("#sample-flag").hidden = !tickets.some((t) => t.sample);
    $("#total").textContent = lastOk && isStaff ? `${plural(tickets.length, "open work order", "open work orders")}` : "";
  }

  function render() {
    const byLane = sortLanes();
    renderHeadline(byLane); renderFoot(); renderLanes(byLane);
  }

  // ---------- Clock and office-screen niceties ----------
  function tickClock() {
    const now = new Date();
    $("#clock").textContent = now.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
  }
  async function keepAwake() {
    try { if ("wakeLock" in navigator && document.visibilityState === "visible") await navigator.wakeLock.request("screen"); } catch (e) {}
  }
  let idleTimer = null;
  function wake() {
    document.body.classList.remove("idle");
    clearTimeout(idleTimer);
    idleTimer = setTimeout(() => document.body.classList.add("idle"), 3000);
  }
  function toggleFullscreen() {
    if (document.fullscreenElement) document.exitFullscreen?.();
    else document.documentElement.requestFullscreen?.().catch(() => {});
  }
  let resizeTimer = null;
  window.addEventListener("resize", () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(render, 150); });
  document.addEventListener("click", (ev) => { if (ev.target.closest("[data-action=fullscreen]")) toggleFullscreen(); });
  document.addEventListener("keydown", (ev) => {
    if (ev.target.closest("input, textarea")) return;
    if (ev.key === "f" || ev.key === "F") toggleFullscreen();
  });

  async function start() {
    tickClock(); setInterval(tickClock, 5000);
    if (document.fonts) { try { await document.fonts.ready; } catch (e) {} }
    await load();
    setInterval(load, REFRESH_MS);
    keepAwake();
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") { keepAwake(); load(); } });
    ["mousemove", "keydown", "touchstart"].forEach((e) => document.addEventListener(e, wake, { passive: true }));
    wake();
  }
  start();
})();
