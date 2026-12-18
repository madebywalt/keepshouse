/* Keeps House: tap a column header to sort a table, tap again to reverse; an arrow marks the active column; the choice
   is remembered on this device. Used on Buildings, Contacts and Tickets. Rows that carry a detail
   row under them (tr.ut-more) move with it. Numbers and money sort as numbers, units in natural order (Unit 2 before 10). */
(() => {
  "use strict";
  const KEY = `landlord.sort.${location.pathname}`;
  let pref = {}; try { pref = JSON.parse(localStorage.getItem(KEY) || "{}"); } catch (e) {}
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(pref)); } catch (e) {} };
  const val = (td) => {
    if (!td) return "";
    const main = td.querySelector(".ut-main") || td; const t = (main.textContent || "").trim();
    const money = t.match(/^[−-]?\$[\d,]+(\.\d+)?/); if (money) return Number(t.replace(/[^\d.−-]/g, "").replace("−", "-"));
    if (/^\d[\d,]*(\.\d+)?$/.test(t)) return Number(t.replace(/,/g, ""));
    const d = Date.parse(t); if (/^[A-Z][a-z]{2} \d{1,2}(, \d{4})?$/.test(t) && !isNaN(d)) return d;
    return t.toLowerCase();
  };
  const cmp = (a, b) => (typeof a === "number" && typeof b === "number" ? a - b : String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: "base" }));
  function sortTable(t, col, dir) {
    const head = t.querySelector("tr:first-child"); if (!head) return;
    const groups = []; let cur = null;
    [...t.querySelectorAll(":scope > tr, :scope > tbody > tr")].forEach((tr) => {
      if (tr === head) return;
      if (tr.classList.contains("ut-more") && cur) cur.push(tr); else { cur = [tr]; groups.push(cur); }
    });
    groups.sort((x, y) => cmp(val(x[0].children[col]), val(y[0].children[col])) * dir);
    const parent = head.parentNode; groups.forEach((g) => g.forEach((tr) => parent.append(tr)));
    [...head.children].forEach((th, i) => th.setAttribute("aria-sort", i === col ? (dir > 0 ? "ascending" : "descending") : "none"));
  }
  function enhance(t) {
    if (t.dataset.sortable) return; t.dataset.sortable = "1";
    const head = t.querySelector("tr:first-child"); if (!head) return;
    [...head.children].forEach((th, i) => {
      if (th.tagName !== "TH" || !th.textContent.trim() || th.querySelector(".ut-sort")) return;
      const label = th.textContent; th.textContent = "";
      const b = document.createElement("button"); b.type = "button"; b.className = "ut-sort"; b.textContent = label;
      b.addEventListener("click", () => { const dir = pref.col === i ? -pref.dir : 1; pref = { col: i, dir }; save(); document.querySelectorAll("table.ut").forEach((x) => sortTable(x, i, dir)); });
      th.append(b); th.setAttribute("aria-sort", "none");
    });
    if (pref.col != null) sortTable(t, pref.col, pref.dir || 1);
  }
  const run = () => document.querySelectorAll("main table.ut").forEach(enhance);
  new MutationObserver(run).observe(document.body, { childList: true, subtree: true });
  run();
})();
