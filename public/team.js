/* Keeps House: Settings > Team, shown when staff sign in by emailed link. Add or remove who can sign in. */
(() => {
  "use strict";
  const card = document.getElementById("st-team-card"); if (!card) return;
  const list = document.getElementById("st-team"), form = document.getElementById("st-team-add"), msg = document.getElementById("st-team-msg");
  const el = (t, c, x) => { const e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; };
  const post = (path, body) => fetch(path, { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })
    .then((r) => r.json().then((j) => { if (!r.ok) throw new Error(j.error || "Couldn't save."); return j; }));
  async function load() {
    const r = await fetch("/api/staff", { credentials: "same-origin", cache: "no-store" });
    if (!r.ok) return;
    const d = await r.json();
    if (d.mode !== "email") return;
    card.hidden = false;
    const mode = document.getElementById("st-mode"); if (mode) mode.textContent = "Email link";
    const em = document.getElementById("st-email"); if (em && d.me) em.textContent = d.me;
    const out = document.getElementById("st-signout");
    if (out) { out.href = "#"; out.onclick = async (e) => { e.preventDefault(); await fetch("/api/staff/logout", { method: "POST", credentials: "same-origin" }); location.href = "/signin"; }; }
    list.textContent = "";
    for (const p of d.staff) {
      const li = el("li", "tp-li"); const main = el("span", "tp-main");
      main.append(el("span", null, p.name || p.email), el("span", "tp-sub", `${p.name ? p.email + " · " : ""}${p.role === "owner" ? "Admin" : p.role === "maintenance" ? "Repairs only" : "Team"}`));
      li.append(main);
      if (p.email !== d.me) {
        const b = el("button", "btn btn-quiet", "Remove"); b.type = "button";
        b.onclick = async () => { b.disabled = true; try { await post("/api/staff/remove", { email: p.email }); await load(); } catch (e) { msg.textContent = e.message; b.disabled = false; } };
        li.append(b);
      }
      list.append(li);
    }
  }
  form.addEventListener("submit", async (e) => {
    e.preventDefault(); msg.textContent = "";
    const email = document.getElementById("st-team-email"), name = document.getElementById("st-team-name"), role = document.getElementById("st-team-role");
    try { await post("/api/staff", { email: email.value, name: name.value, role: role ? role.value : "staff" }); email.value = ""; name.value = ""; if (role) role.value = "staff"; msg.textContent = "Added. They can sign in at this address with their email."; await load(); }
    catch (err) { msg.textContent = err.message; }
  });
  load().catch(() => {});
})();
