/* Rent portal: set up an account with the code from a door notice. The code (after #, or typed) is the only key. */
(() => {
  "use strict";
  const $ = (s) => document.querySelector(s);
  const show = (id) => { ["v-code", "v-email", "v-sent"].forEach((v) => ($("#" + v).hidden = v !== id)); $("#loading").hidden = true; };
  const clean = (v) => String(v || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);
  async function api(path, body) {
    const res = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(out.error || "Something went wrong. Try again in a minute.");
    return out;
  }
  let code = clean(decodeURIComponent(location.hash.slice(1))), info = null;
  if (location.hash) history.replaceState(null, "", location.pathname);
  async function open(c, errEl) {
    try {
      info = await api("/tapi/join/open", { code: c }); code = c;
      $("#where").textContent = `${info.building} · ${info.unit}`;
      show("v-email"); $("#email").focus();
    } catch (e) { show("v-code"); $("#code").value = c ? `${c.slice(0, 4)}${c.length > 4 ? "-" + c.slice(4) : ""}` : ""; (errEl || $("#code-err")).textContent = c ? e.message : ""; }
  }
  $("#code-form").addEventListener("submit", (e) => {
    e.preventDefault(); $("#code-err").textContent = "";
    const c = clean($("#code").value);
    if (c.length !== 8) { $("#code-err").textContent = "The code is 8 letters and numbers, like ABCD-2345."; $("#code").focus(); return; }
    open(c);
  });
  $("#join-form").addEventListener("submit", async (e) => {
    e.preventDefault(); const err = $("#join-err"); err.textContent = "";
    const email = $("#email").value.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { err.textContent = "Enter your email address."; $("#email").focus(); return; }
    const btn = $("#join-btn"); btn.disabled = true; btn.textContent = "Sending…";
    try {
      await api("/tapi/join", { code, email, name: $("#name").value.trim() });
      const who = (info && info.company) || "your property manager";
      $("#sent-msg").textContent = `If ${email} matches what ${who} has on file, a sign-in link is on its way now. If not, ${who} will check and email you a link soon.`;
      show("v-sent");
    } catch (x) { err.textContent = x.message; }
    finally { btn.disabled = false; btn.textContent = "Email me a link"; }
  });
  if (code.length === 8) open(code); else show("v-code");
})();
