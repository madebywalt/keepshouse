/* Keeps House — which buildings show, and in what order: the order the owner bought them.
   Hidden buildings stay in the database; they just don't appear in the app. */
window.BUILDING_ORDER = [];
// Building names.
window.BUILDING_NAMES = {};
window.buildingName = (addr) => window.BUILDING_NAMES[addr] || addr;
// One rule for occupied, everywhere (and the same as the money section): a tenant on a lease, or a company using the space (e.g. the manager's office).
window.isOccupied = (u) => !u.vacant || !!u.company;
window.BUILDING_HIDDEN = [];
// Settings can change which buildings show (saved on this device).
try { const h = JSON.parse(localStorage.getItem("landlord.hidden") || "null"); if (Array.isArray(h)) window.BUILDING_HIDDEN = h; } catch (e) {}
window.BUILDING_ALL = [...new Set([...window.BUILDING_ORDER])];
// Buildings are kept in Keeps House (name, owner, order, money-section id); the lists above are only the first-load fallback.
window.BUILDING_FIN = {};
(() => {
  const norm = (s) => String(s).toLowerCase().replace(/\bstreet\b/, "st").replace(/\s+/g, " ").trim();
  window.showBuilding = (name) => !window.BUILDING_HIDDEN.map(norm).includes(norm(name));
  window.byPurchase = (a, b) => {
    const order = window.BUILDING_ORDER.map(norm), ia = order.indexOf(norm(a)), ib = order.indexOf(norm(b));
    return (ia < 0 ? 999 : ia) - (ib < 0 ? 999 : ib) || a.localeCompare(b);
  };
  let deviceHidden = null;
  try { deviceHidden = JSON.parse(localStorage.getItem("landlord.hidden") || "null"); } catch (e) {}
  const apply = (list) => {
    if (!Array.isArray(list) || !list.length) return;
    window.BUILDING_ORDER = list.filter((b) => !b.hidden).map((b) => b.property);
    window.BUILDING_ALL = list.map((b) => b.property);
    window.BUILDING_NAMES = Object.fromEntries(list.filter((b) => b.name).map((b) => [b.property, b.name]));
    window.BUILDING_FIN = Object.fromEntries(list.filter((b) => b.fin_id).map((b) => [b.property, b.fin_id]));
    const always = list.filter((b) => b.hidden).flatMap((b) => [b.property, b.name].filter(Boolean));
    window.BUILDING_HIDDEN = [...new Set([...(Array.isArray(deviceHidden) ? deviceHidden : []), ...always])];
  };
  try { apply(JSON.parse(localStorage.getItem("landlord.buildings") || "null")); } catch (e) {}
  window.BUILDINGS_READY = fetch("/api/buildings", { credentials: "same-origin", cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).then((o) => {
    if (!o || !o.buildings) return;
    apply(o.buildings);
    try { localStorage.setItem("landlord.buildings", JSON.stringify(o.buildings)); } catch (e) {}
  }).catch(() => {});
})();

// Tables in the building page's Units look (Buildings and Tenants pages too).
// Phone numbers as people read them: 4125550142 -> (412) 555-0142; +1 is dropped; anything else shows as typed.
window.fmtPhone = (s) => {
  const raw = String(s || "").trim(), d = raw.replace(/\D/g, "");
  const n = d.length === 11 && d[0] === "1" ? d.slice(1) : d;
  if (n.length === 10) return `${n.slice(0, 3)}-${n.slice(3, 6)}-${n.slice(6)}`;
  if (n.length === 7) return `${n.slice(0, 3)}-${n.slice(3)}`;
  return raw;
};
window.UT = (() => {
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  // A card with a title, a note on the right and a table with these headers (headers ending in "#" are right-aligned numbers).
  // widths (optional, percentages) fix the columns so every table of the same kind lines up.
  const card = (title, note, headers, widths) => {
    const c = el("div", "card ut-card"); const h = el("div", "rp-head"); h.append(el("h2", "ut-title", title)); if (note) h.append(el("span", "rp-sum", note)); c.append(h);
    const w = el("div", "rp-wrap"); const t = el("table", "ut"); const tr = el("tr");
    headers.forEach((x, i) => { const th = el("th", x.endsWith("#") ? "num" : null, x.replace(/#$/, "")); if (widths) th.style.width = `${widths[i]}%`; tr.append(th); });
    if (widths) t.classList.add("ut-fixed"); t.append(tr); w.append(t); c.append(w); label(t);
    return { card: c, table: t };
  };
  // Phone: each row becomes a card, and each cell shows its column name (from the header row).
  const label = (t) => {
    const run = () => { const hs = [...t.querySelectorAll("tr:first-child > th")].map((h) => h.textContent);
      t.querySelectorAll("tr").forEach((r) => { if (r.querySelector("th") || r.classList.contains("ut-more")) return; [...r.children].forEach((c, i) => { if (!c.dataset.label) c.dataset.label = hs[i] || ""; }); }); };
    run(); new MutationObserver(run).observe(t, { childList: true });
  };
  // A cell with a main line (text, or a link when href is given) and a grey line under it.
  const two = (main, sub, cls, href) => { const td = el("td", cls); const m = el(href ? "a" : "span", href ? "ut-main ut-link" : "ut-main", main); if (href) m.href = href; td.append(m); if (sub) td.append(el("span", "ut-sub", sub)); return td; };
  const chip = (text, cls) => { const td = el("td"); td.append(el("span", `kc ${cls}`, text)); return td; };
  // Stat tiles : label, icon chip, big number, a grey line under it.
  const ICON = {
    in: '<path d="M10 15V5M5.5 9.5 10 5l4.5 4.5"/>',
    out: '<path d="M10 5v10M5.5 10.5 10 15l4.5-4.5"/>',
    due: '<rect x="3.5" y="4.5" width="13" height="12" rx="2.5"/><path d="M3.5 8.5h13M7 3v3M13 3v3"/>',
    vac: '<path d="M3.5 9 10 3.8 16.5 9"/><path d="M5.5 7.6V16h9V7.6"/><path d="M8.5 16v-4h3v4"/>',
    people: '<circle cx="7.5" cy="7" r="2.6"/><path d="M2.8 16c.5-2.7 2.4-4.2 4.7-4.2s4.2 1.5 4.7 4.2"/><circle cx="13.6" cy="7.6" r="2.1"/><path d="M13 11.8c2.1-.2 3.7 1.1 4.2 3.6"/>',
    tool: '<path d="M12.6 3.6a3.6 3.6 0 0 0-4.4 4.6L3.6 12.8a1.6 1.6 0 0 0 2.3 2.3l4.6-4.6a3.6 3.6 0 0 0 4.6-4.4l-2.2 2.2-2-.4-.4-2z"/>',
    owe: '<circle cx="10" cy="10" r="6.5"/><path d="M12 7.6c-.4-.7-1.2-1.1-2-1.1-1.2 0-2 .7-2 1.6 0 2.2 4.1 1.2 4.1 3.6 0 .9-.9 1.7-2.1 1.7-.9 0-1.7-.4-2.1-1.2M10 5.2v1.3M10 13.4v1.3"/>'
  };
  const stats = (items) => {
    const g = el("div", "ks");
    for (const x of items) {
      const t = el("div", "ks-tile"); const top = el("div", "ks-top"); top.append(el("span", "ks-label", x.label));
      if (x.icon !== null) { const ic = el("span", `ks-i ${x.tone || "mute"}`); ic.setAttribute("aria-hidden", "true"); ic.innerHTML = `<svg viewBox="0 0 20 20">${ICON[x.icon] || ICON.in}</svg>`; top.append(ic); }
      t.append(top, el("span", `ks-val${x.valCls ? " " + x.valCls : ""}`, x.value), el("span", "ks-sub", x.sub || ""));
      g.append(t);
    }
    return g;
  };
  return { el, card, two, chip, stats, label };
})();
