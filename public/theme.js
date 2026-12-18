// Apply the saved appearance (Auto / Light / Dark) before first paint. Kept external so the CSP needs no inline script.
(function () {
  var a = "auto";
  try { a = localStorage.getItem("landlord.appearance") || "auto"; } catch (e) {}
  if (a === "light" || a === "dark") document.documentElement.setAttribute("data-theme", a);
})();

// Privacy (Settings > Privacy, or the eye button in the header): on this device, money, money percentages, emails,
// phone numbers and dates of birth are not shown. Their text is taken out of the page (not just blurred), in the page
// and in its same-origin frames, and put back when Privacy is turned off. A tap on a hidden
// item shows it until the next page.
(function () {
  var MASK = "••••";
  var on = false;
  try { on = localStorage.getItem("landlord.private") === "1"; } catch (e) {}
  if (on) document.documentElement.classList.add("kh-private");
  var MONEY = /[$€£]\s?\d|\d[\d,]*\.\d\d\b|\d(\.\d)?k\b|[^\s@]+@[^\s@]+\.[a-z]{2,}|\(?\d{3}\)?[\s.-]\d{3}-\d{4}/i;
  var MONEY_G = /[$€£]\s?[\d,]+(\.\d+)?k?|\d[\d,]*\.\d\d\b|\b\d+(\.\d)?k\b|[^\s@]+@[^\s@]+\.[a-z]{2,}|\(?\d{3}\)?[\s.-]\d{3}-\d{4}/gi, PCT_G = /\d[\d.,]*\s?%/g;
  var PCT = /\d\s?%/, MONEYCTX = /collect|paid|rent|owe|owed|income|expense|cash|margin|yield|cap rate|noi|budget|spend|cost|fee|balance|revenue|profit|debt|loan|interest|money/i;
  var SKIP = "input, textarea, select, button, script, style, noscript, .kh-peek, [data-kh-keep]";
  var masked = [];
  function isOn() { return document.documentElement.classList.contains("kh-private"); }
  // The text with its money, emails, phones and money percentages swapped for dots, or null when there are none.
  function hidden(n, t) {
    var el = n.parentElement;
    if (el && el.closest(".kh-sens")) return MASK;
    if (/^\s*\.\d\d\s*$/.test(t)) return "";   // the cents of an amount drawn in its own span
    var out = t.replace(MONEY_G, MASK);
    if (PCT.test(out) && el) { var box = el.closest(".kpi, .ks-tile, tr, li, .card, .tile, figure, section, article") || el.parentElement; if (box && MONEYCTX.test(box.textContent || "")) out = out.replace(PCT_G, MASK); }
    return out === t ? null : out;
  }
  function mark(root) {
    if (!isOn() || !root || !root.ownerDocument) return;
    var d = root.ownerDocument, w = d.createTreeWalker(root, 4), n, hit = [];
    while ((n = w.nextNode())) {
      var t = n.nodeValue;
      if (!t || !t.trim() || (n.__khMasked != null && t === n.__khMasked)) continue;
      var el = n.parentElement; if (!el || el.closest(SKIP)) continue;
      var h = hidden(n, t); if (h != null) hit.push([n, h]);
    }
    for (var i = 0; i < hit.length; i++) {
      var x = hit[i][0], pe = x.parentElement; x.__khReal = x.nodeValue; x.__khMasked = hit[i][1]; x.nodeValue = hit[i][1]; pe.classList.add("kh-hid"); masked.push(x);
    }
    for (var k = 0; k < masked.length; k++) big(masked[k]);
    var tips = root.querySelectorAll ? root.querySelectorAll("[title]") : [];
    for (var j = 0; j < tips.length; j++) { var tt = tips[j].getAttribute("title"); if (tt && (MONEY.test(tt) || PCT.test(tt))) { tips[j].setAttribute("data-kh-title", tt); tips[j].removeAttribute("title"); } }
  }
  // A big number (a hero amount): the dots sit at about half its height, not as large blobs. Checked on every pass,
  // because a frame's styles may arrive after its text was hidden.
  function big(x) {
    var pe = x.parentElement; if (!pe || pe.hasAttribute("data-kh-style") || x.__khReal == null) return;
    try { var fs = parseFloat(pe.ownerDocument.defaultView.getComputedStyle(pe).fontSize); if (/^[\s•−–-]*$/.test(pe.textContent) && fs > 44) {
      pe.setAttribute("data-kh-style", pe.getAttribute("style") || ""); pe.style.fontSize = Math.round(fs * 0.5) + "px"; pe.style.letterSpacing = ".1em"; pe.style.verticalAlign = ".35em"; } } catch (e) {}
  }
  function frameDocs() {
    var out = [], fs = document.querySelectorAll("iframe");
    for (var i = 0; i < fs.length; i++) { try { var d = fs[i].contentDocument; if (d && d.body) out.push([fs[i], d]); } catch (e) {} }
    return out;
  }
  function markAll() {
    mark(document.body);
    var fd = frameDocs();
    for (var i = 0; i < fd.length; i++) {
      var f = fd[i][0], d = fd[i][1];
      mark(d.body);
      if (f.__khObs !== d) { f.__khObs = d; try { new MutationObserver(soon).observe(d.body, { childList: true, subtree: true, characterData: true }); } catch (e) {} }
    }
  }
  function restore(n) { if (n.__khReal != null && n.nodeValue === n.__khMasked) n.nodeValue = n.__khReal; n.__khReal = null; n.__khMasked = null; var pe = n.parentElement; if (pe) { pe.classList.remove("kh-hid"); if (pe.hasAttribute("data-kh-style")) { pe.setAttribute("style", pe.getAttribute("data-kh-style")); pe.removeAttribute("data-kh-style"); } } }
  function unmarkAll() {
    for (var i = 0; i < masked.length; i++) restore(masked[i]);
    masked = [];
    var docs = [document].concat(frameDocs().map(function (x) { return x[1]; }));
    docs.forEach(function (d) {
      var ts = d.querySelectorAll("[data-kh-title]"); for (var j = 0; j < ts.length; j++) { ts[j].setAttribute("title", ts[j].getAttribute("data-kh-title")); ts[j].removeAttribute("data-kh-title"); }
      var ps = d.querySelectorAll(".kh-peek"); for (var k = 0; k < ps.length; k++) ps[k].classList.remove("kh-peek");
    });
  }
  function sync() {
    var b = document.querySelectorAll("[data-kh-eye]");
    for (var i = 0; i < b.length; i++) { b[i].setAttribute("aria-pressed", String(isOn())); b[i].setAttribute("aria-label", isOn() ? "Show money and contact details" : "Hide money and contact details"); }
    var sw = document.getElementById("st-private-sw"); if (sw) sw.checked = isOn();
  }
  window.khSetPrivate = function (v) {
    try { v ? localStorage.setItem("landlord.private", "1") : localStorage.removeItem("landlord.private"); } catch (e) {}
    document.documentElement.classList.toggle("kh-private", !!v);
    if (v) markAll(); else unmarkAll();
    sync();
  };
  window.khMarkSensitive = function () { markAll(); };
  var timer = null;
  function soon() { if (!timer) timer = setTimeout(function () { timer = null; markAll(); }, 30); }
  document.addEventListener("DOMContentLoaded", function () {
    markAll(); sync();
    new MutationObserver(soon).observe(document.body, { childList: true, subtree: true, characterData: true });
  });
  document.addEventListener("load", function (e) { if (e.target && e.target.tagName === "IFRAME" && isOn()) soon(); }, true);
  document.addEventListener("click", function (e) {
    if (!isOn()) return;
    var t = e.target.closest && e.target.closest(".kh-hid");
    if (!t) return;
    var any = false;
    for (var i = 0; i < masked.length; i++) if (t.contains(masked[i])) { restore(masked[i]); any = true; }
    if (any) { t.classList.add("kh-peek"); e.preventDefault(); e.stopPropagation(); }
  }, true);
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
