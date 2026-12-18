/* Fills the company name, address and phone from /api/brand (set by the COMPANY_* vars). */
window.BRAND = { name: "your property manager", address: "", phone: "" };
(function () {
  "use strict";
  function paint() {
    var b = window.BRAND;
    document.querySelectorAll("[data-brand]").forEach(function (el) {
      var k = el.getAttribute("data-brand");
      if (k === "name") el.textContent = b.name;
      else if (k === "short") el.textContent = b.short || b.name;
      else if (k === "foot") el.textContent = b.name;   // no street address in page footers
      else if (k === "phone" && b.phone) { el.textContent = b.phone; el.setAttribute("href", "tel:" + b.phone.replace(/[^0-9+]/g, "")); }
    });
  }
  function logo() {
    var b = window.BRAND, mark = document.querySelector(".mark");
    if (!mark || !b.logo) return;
    mark.textContent = ""; var im = document.createElement("img"); im.src = b.logo; im.alt = ""; im.className = "mark-logo"; mark.append(im, b.short || b.name);
    var av = document.querySelector(".th-av"); if (av) { av.textContent = ""; var i2 = document.createElement("img"); i2.src = b.logo; i2.alt = ""; av.append(i2); }
  }
  fetch("/api/brand").then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
    if (j && j.name) window.BRAND = j;
    var go = function () { paint(); logo(); };
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", go); else go();
  }).catch(function () {});
})();
