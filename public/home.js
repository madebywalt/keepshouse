/* Keeps House — home: the greeting's time of day (dash.js finishes the line). */
(() => {
  const h = Number(new Intl.DateTimeFormat("en-US", { hour: "numeric", hour12: false, timeZone: "America/New_York" }).format(new Date()));
  document.getElementById("greet").dataset.part = h < 5 ? "Late one" : h < 12 ? "Morning" : h < 17 ? "Afternoon" : "Evening";
})();
