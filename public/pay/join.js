/* Rent portal: set up an account with the code from a door notice. The code (after #, or typed) is the only key. */
(() => {
  "use strict";
  const $ = (s) => document.querySelector(s);
  const show = (id) => { ["v-code", "v-email", "v-sent"].forEach((v) => ($("#" + v).hidden = v !== id)); $("#loading").hidden = true; };
  // Haitian Creole when the door notice was printed in it (/join?l=ht#CODE).
  const HT = new URLSearchParams(location.search).get("l") === "ht";
  const T = HT ? {
    title: "Kreye kont lwaye ou", codeLede: "Tape kòd ki sou papye ki te anba pòt ou a.", code: "Kòd", next: "Kontinye",
    emailLede: "Tape adrès imèl ou. N ap voye yon lyen ba ou pou w antre.", email: "Imèl", send: "Voye yon lyen ban mwen", sending: "N ap voye…",
    check: "Gade imèl ou", junk: "Pa wè imèl la? Gade nan dosye spam (junk) ou.",
    codeLen: "Kòd la gen 8 lèt ak chif, tankou ABCD-2345.", emailBad: "Tape adrès imèl ou.",
    sent: (e, who) => `Si ${e} se imèl ${who} genyen pou ou a, yon lyen pou w antre ap rive kounye a. Si se pa li, ${who} ap verifye epi voye yon lyen ba ou byento.`,
  } : null;
  if (T) {
    document.documentElement.lang = "ht";
    document.title = T.title;
    document.querySelectorAll("#v-code h1, #v-email h1").forEach((h) => (h.textContent = T.title));
    const set = (sel, txt) => { const e = document.querySelector(sel); if (e) e.textContent = txt; };
    set("#v-code .lede", T.codeLede); set("#code-form .field > span", T.code); set("#code-form button[type=submit]", T.next);
    set("#v-email .lede", T.emailLede); set("#join-form .field > span", T.email); set("#join-btn", T.send);
    set("#v-sent h1", T.check); const l = document.querySelectorAll("#v-sent .lede"); if (l[1]) l[1].textContent = T.junk;
  }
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
    if (c.length !== 8) { $("#code-err").textContent = T ? T.codeLen : "The code is 8 letters and numbers, like ABCD-2345."; $("#code").focus(); return; }
    open(c);
  });
  $("#join-form").addEventListener("submit", async (e) => {
    e.preventDefault(); const err = $("#join-err"); err.textContent = "";
    const email = $("#email").value.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { err.textContent = T ? T.emailBad : "Enter your email address."; $("#email").focus(); return; }
    const btn = $("#join-btn"); btn.disabled = true; btn.textContent = T ? T.sending : "Sending…";
    try {
      await api("/tapi/join", { code, email });
      const who = (info && info.company) || "your property manager";
      $("#sent-msg").textContent = T ? T.sent(email, who) : `If ${email} matches what ${who} has on file, a sign-in link is on its way now. If not, ${who} will check and email you a link soon.`;
      show("v-sent");
    } catch (x) { err.textContent = x.message; }
    finally { btn.disabled = false; btn.textContent = T ? T.send : "Email me a link"; }
  });
  if (code.length === 8) open(code); else show("v-code");
})();
