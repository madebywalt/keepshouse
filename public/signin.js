/* Keeps House staff sign-in: asks for an emailed sign-in link. The same message shows whether or not the address is on the team. */
(function () {
  "use strict";
  var form = document.getElementById("si-form"), input = document.getElementById("si-email"), msg = document.getElementById("si-msg");
  if (new URLSearchParams(location.search).get("e") === "link") {
    msg.className = "si-msg si-err"; msg.textContent = "That link has expired or was already used. Ask for a new one.";
  }
  form.addEventListener("submit", function (e) {
    e.preventDefault();
    var email = input.value.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { msg.className = "si-msg si-err"; msg.textContent = "Check the email address."; input.focus(); return; }
    var btn = form.querySelector("button"); btn.disabled = true; msg.className = "si-msg"; msg.textContent = "Sending...";
    fetch("/api/staff/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: email }) })
      .then(function (r) { return r.json().then(function (j) { return { ok: r.ok, j: j }; }); })
      .then(function (x) {
        btn.disabled = false;
        if (!x.ok) { msg.className = "si-msg si-err"; msg.textContent = (x.j && x.j.error) || "Something went wrong. Try again."; return; }
        msg.className = "si-msg"; msg.textContent = "If " + email + " is on the team, a sign-in link is on its way. It works for 20 minutes.";
      })
      .catch(function () { btn.disabled = false; msg.className = "si-msg si-err"; msg.textContent = "Couldn't reach the server. Try again."; });
  });
})();
