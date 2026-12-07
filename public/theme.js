// Apply the saved appearance (Auto / Light / Dark) before first paint. Kept external so the CSP needs no inline script.
(function () {
  var a = "auto";
  try { a = localStorage.getItem("landlord.appearance") || "auto"; } catch (e) {}
  if (a === "light" || a === "dark") document.documentElement.setAttribute("data-theme", a);
})();
