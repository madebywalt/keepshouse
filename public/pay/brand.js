/* Fills the company name, address and phone from /api/brand (set by the COMPANY_* vars). */
window.BRAND = { name: "your property manager", address: "", phone: "" };
(function () {
  "use strict";
  function paint() {
    var b = window.BRAND;
    document.querySelectorAll("[data-brand]").forEach(function (el) {
      var k = el.getAttribute("data-brand");
      if (k === "name") el.textContent = b.name;
      else if (k === "foot") el.textContent = b.name;   // no street address in page footers (Kennedy, Dec 7)
      else if (k === "phone" && b.phone) { el.textContent = b.phone; el.setAttribute("href", "tel:" + b.phone.replace(/[^0-9+]/g, "")); }
    });
  }
  fetch("/api/brand").then(function (r) { return r.ok ? r.json() : null; }).then(function (j) {
    if (j && j.name) window.BRAND = j;
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", paint); else paint();
  }).catch(function () {});
})();
