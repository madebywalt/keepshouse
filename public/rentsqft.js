/* Keeps House: rent per square foot. Commercial: rent as $ a month or $ / sq ft / yr, either filled
   from the other (monthly = rate x square feet / 12), always shown together. Residential: monthly, with a small
   staff-only footnote of $ / sq ft / mo. */
(() => {
  "use strict";
  const usd = (c) => "$" + (c / 100).toLocaleString("en-US", { minimumFractionDigits: c % 100 ? 2 : 0, maximumFractionDigits: 2 });
  const rate = (c, f) => "$" + (c / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + f;
  const sq = (n) => `${Number(n).toLocaleString("en-US")} sq ft`;
  window.KHRent = {
    // Commercial: "$750 a month · $15.00 / sq ft / yr (600 sq ft)"; residential: "$750 a month".
    line(cents, sqft, commercial) {
      if (cents == null) return "–";
      if (!commercial) return `${usd(cents)} a month`;
      return sqft ? `${usd(cents)} a month · ${rate(cents * 12 / sqft, " / sq ft / yr")} (${sq(sqft)})` : `${usd(cents)} a month · Add square feet to see $ / sq ft / yr`;
    },
    // Residential footnote: "$1.25 / sq ft / mo (600 sq ft)"; "" when there's no square footage.
    foot(cents, sqft, commercial) { return !commercial && cents > 0 && sqft ? `${rate(cents / sqft, " / sq ft / mo")} (${sq(sqft)})` : ""; },
    perYear(cents, sqft) { return sqft && cents ? rate(cents * 12 / sqft, " / sq ft / yr") : ""; },
    // Pair a monthly dollar input with a $ / sq ft / yr input; typing in either fills the other.
    attach(monthly, sqftOf) {
      if (!monthly || monthly.dataset.khrent) return; monthly.dataset.khrent = "1";
      const wrap = document.createElement("label"); wrap.className = "lz-f kh-psf";
      const span = document.createElement("span"); span.textContent = "Or $ / sq ft / yr";
      const inp = document.createElement("input"); inp.inputMode = "decimal"; inp.autocomplete = "off";
      const note = document.createElement("small"); note.className = "kh-psf-note";
      wrap.append(span, inp, note);
      const host = monthly.closest("label") || monthly; host.after(wrap);
      const n = (v) => Number(String(v).replace(/[$,\s]/g, ""));
      const fromMonthly = () => { const s = n(sqftOf()), m = n(monthly.value); note.textContent = !s ? "Add square feet to see $ / sq ft / yr" : m ? `= ${usd(Math.round(m * 100))} a month` : ""; inp.disabled = !s; inp.value = s && m ? (m * 12 / s).toFixed(2) : ""; };
      const fromRate = () => { const s = n(sqftOf()), r = n(inp.value); if (s && r) { monthly.value = (r * s / 12).toFixed(2).replace(/\.00$/, ""); note.textContent = `= ${usd(Math.round(r * s / 12 * 100))} a month`; } };
      monthly.addEventListener("input", fromMonthly); inp.addEventListener("input", fromRate);
      fromMonthly(); return { refresh: fromMonthly, wrap };
    }
  };
})();
