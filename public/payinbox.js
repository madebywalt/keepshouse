/* Keeps House — Rent: Payments to confirm (Dec 17). Zelle, Venmo and Cash App notices from the payments email address
   (or pasted in), matched to a tenant by name or a name staff set once. Confirm puts it on the tenant's ledger with its
   method and transaction number; nothing posts without a tap. */
(() => {
  "use strict";
  const box = document.getElementById("pi"); if (!box) return;
  const el = (t, c, x) => { const e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; };
  const money = (c) => "$" + (c / 100).toLocaleString("en-US", { minimumFractionDigits: 2 });
  const day = (d) => new Date(d + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" });
  let units = [];
  const post = async (path, body) => { const r = await fetch(path, { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }); const o = await r.json().catch(() => ({})); if (!r.ok) throw new Error(o.error || "Couldn't save."); return o; };
  async function load() {
    let o; try { const [a, b] = await Promise.all([fetch("/api/payment-inbox", { credentials: "same-origin", cache: "no-store" }).then((r) => r.json()), fetch("/api/roster", { credentials: "same-origin" }).then((r) => r.json())]); o = a; units = (b.units || []).filter((u) => !u.vacant); } catch (e) { return; }
    if (o.off) return;
    box.textContent = ""; box.hidden = false;
    const h = el("div", "tp-h"); h.append(el("h2", "tp-t", o.items.length ? `Payments to confirm (${o.items.length})` : "Payments to confirm"));
    const add = el("button", "tp-edit", "Paste a notice"); add.type = "button"; h.append(add); box.append(h);
    if (!o.items.length) box.append(el("p", "st-note st-pad", "Zelle, Venmo and Cash App payments emailed to your payments address show up here to confirm."));
    if (o.address) { const p = el("p", "st-note st-pad pi-addr"); p.append("Your payments address: "); const c = el("code", null, o.address); p.append(c, ". Have your bank's payment emails forwarded there (in Gmail: a filter for Zelle, Venmo or Cash App that forwards to this address)."); box.append(p); }
    const ul = el("ul", "tp-list");
    for (const it of o.items) {
      const li = el("li", "tp-li pi-row"); const m = el("div", "tp-main");
      m.append(el("span", null, `${money(it.amount_cents)} · ${it.source} from ${it.sender}`), el("small", null, `${day(it.sent_on)}${it.txn ? ` · #${it.txn}` : ""}`));
      const sel = el("select", "pi-who"); sel.append(new Option("Which tenant?", ""));
      units.sort((a, b) => a.tenant.localeCompare(b.tenant)).forEach((u) => sel.append(new Option(`${u.tenant} · ${u.property.replace(/\s+-\s+COM$/i, "")} · ${u.unit}`, `${u.property}|${u.unit}`)));
      if (it.property) sel.value = `${it.property}|${it.unit}`;
      const ok = el("button", "t-btn t-done", "Confirm"); ok.type = "button"; const no = el("button", "link-btn", "Not rent"); no.type = "button";
      const err = el("p", "t-err");
      ok.addEventListener("click", async () => { if (!sel.value) { err.textContent = "Pick the tenant first."; return; } const [property, unit] = sel.value.split("|"); ok.disabled = true; try { await post("/api/payment-inbox/decide", { id: it.id, property, unit }); load(); } catch (e) { err.textContent = e.message; ok.disabled = false; } });
      no.addEventListener("click", async () => { try { await post("/api/payment-inbox/decide", { id: it.id, action: "dismiss" }); load(); } catch (e) { err.textContent = e.message; } });
      const acts = el("div", "pi-acts"); acts.append(sel, ok, no);
      li.append(m, acts, err); ul.append(li);
    }
    box.append(ul);
    add.addEventListener("click", () => {
      if (box.querySelector(".pi-paste")) return;
      const f = el("div", "tp-body pi-paste"); const ta = el("textarea"); ta.rows = 5; ta.placeholder = "Paste the whole payment email here (for example a Chase Zelle notice).";
      const go = el("button", "t-btn t-done", "Add"); go.type = "button"; const e2 = el("p", "t-err");
      go.addEventListener("click", async () => { go.disabled = true; try { await post("/api/payment-inbox/paste", { text: ta.value }); load(); } catch (x) { e2.textContent = x.message; go.disabled = false; } });
      f.append(ta, e2, go); h.after(f); ta.focus();
    });
  }
  load();
})();
