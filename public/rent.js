/* Keeps House — Collect rent. Pick a building and apartment, check the tenant, tap Collect.
   Saves to /api/payments; it lands in the rent ledger. */
(() => {
  "use strict";
  const $ = (s) => document.querySelector(s);
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const OTHER_METHODS = [["Check", "Check"], ["Money Order", "Money order"], ["Zelle", "Zelle"], ["Venmo", "Venmo"], ["Cash App", "Cash App"], ["ACH", "ACH"]];   // Cash is the default button
  const street = (property) => property.replace(/\s+-\s+COM$/i, "");
  const money = (cents) => "$" + (cents / 100).toLocaleString("en-US", { minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2 });
  const fmtDay = (iso) => new Date(iso + "T12:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric" });

  let rows = [], recent = [], today = "";
  let building = null, pick = null;       // pick = {property, unit, tenant, rent_cents}
  let other = false, key = "", lastId = null;

  async function load() {
    try {
      const res = await fetch("/api/tenants", { credentials: "same-origin", cache: "no-store" });
      if (!res.ok || !(res.headers.get("content-type") || "").includes("json")) throw new Error(res.status);
      const body = await res.json();
      rows = body.rows; recent = body.recent; today = body.today;
      $("#date").value = today; $("#date").max = today;
      renderBuildings();
      // Opened from Who owes: jump straight to that apartment.
      const q = new URLSearchParams(location.search), qp = q.get("p"), qu = q.get("u");
      const hit = qp && rows.find((r) => r.property === qp && r.unit === qu && r.tenant);
      if (hit) {
        building = street(hit.property);
        const bi = [...document.querySelectorAll("input[name=building]")].find((i) => i.value === building); if (bi) bi.checked = true;
        renderUnits();
        const ui = [...document.querySelectorAll("input[name=unit]")].find((i) => i.value === JSON.stringify([hit.property, hit.unit]));
        if (ui) ui.checked = true;
        choose(hit);
      }
    } catch (e) {
      $("#buildings").textContent = "";
      $("#buildings").append(el("p", "loading", "Couldn't load buildings. Refresh to try again."));
    }
  }

  function chip(name, value, label, sub, onPick, disabled) {
    const lab = el("label", "chip" + (disabled ? " off" : ""));
    const input = el("input"); input.type = "radio"; input.name = name; input.value = value; input.disabled = !!disabled;
    input.addEventListener("change", onPick);
    const span = el("span", null, label);
    if (sub) span.append(el("small", null, sub));
    lab.append(input, span);
    return lab;
  }

  function renderBuildings() {
    const box = $("#buildings"); box.textContent = "";
    const streets = [...new Set(rows.map((r) => street(r.property)))].filter(window.showBuilding).sort(window.byPurchase);
    for (const s of streets) {
      const n = rows.filter((r) => street(r.property) === s && r.tenant).length;
      if (!n) continue;     // no one renting here: nothing to collect, so don't show it
      box.append(chip("building", s, s, `${n} ${n === 1 ? "tenant" : "tenants"}`, () => { building = s; renderUnits(); }));
    }
  }

  function renderUnits() {
    const box = $("#units"); box.textContent = "";
    $("#pay").hidden = true; pick = null;
    const isCom = (r) => /-\s*COM$/i.test(r.property);
    const list = rows.filter((x) => street(x.property) === building);
    // Commercial units first, then apartments, each in roster order.
    for (const r of [...list.filter(isCom), ...list.filter((x) => !isCom(x))]) {
      const com = /-\s*COM$/i.test(r.property);
      const sub = r.tenant ? r.tenant.split(/\s+/)[0] : "Vacant";
      box.append(chip("unit", JSON.stringify([r.property, r.unit]), r.unit, sub, () => choose(r), !r.tenant));
    }
    $("#unit-set").hidden = false;
    scrollTo("#unit-set");
  }

  function scrollTo(sel) {
    $(sel).scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
  }

  function choose(r) {
    pick = r; key = crypto.randomUUID(); $("#error").textContent = "";
    $("#tenant").textContent = r.tenant;
    $("#where").textContent = `${street(r.property)} · ${r.unit}` + (r.rent_cents ? ` · ${money(r.rent_cents)}/mo` : "");
    // Show anything already collected for this apartment this month, so nobody records it twice.
    const month = today.slice(0, 7);
    const got = recent.filter((p) => p.property === r.property && p.unit === r.unit && p.received_on.slice(0, 7) === month);
    const already = $("#already");
    if (got.length) {
      const total = got.reduce((a, p) => a + p.amount_cents, 0);
      already.textContent = `Already collected ${money(total)} this month (${got.map((p) => fmtDay(p.received_on)).join(", ")})`;
      already.hidden = false;
    } else already.hidden = true;
    setOther(!r.rent_cents);
    $("#pay").hidden = false;
    scrollTo("#pay");
  }

  function setOther(on) {
    other = on;
    $("#other").hidden = !on;
    $("#toggle-other").hidden = !pick || !pick.rent_cents;
    $("#toggle-other").textContent = on ? `Collect ${money(pick.rent_cents || 0)} instead` : "Collect a different amount";
    if (on) { $("#amount").value = ""; setTimeout(() => $("#amount").focus(), 50); }
    label();
  }

  function cents() {
    if (!other) return pick ? pick.rent_cents : 0;
    const v = Number(String($("#amount").value).replace(/[$,\s]/g, ""));
    return Number.isFinite(v) && v > 0 ? Math.round(v * 100) : 0;
  }
  function label() {
    const c = cents();
    $("#submit").textContent = c ? `Collect ${money(c)}` : "Enter an amount";
    $("#submit").disabled = !c;
  }

  // Paid by
  // Paid by: Cash is one tap; Other opens the rest. Picking one shows it on the Other button.
  const REF_LABEL = { Cash: "Note", Check: "Check #", "Money Order": "Money order #", Zelle: "Zelle note", Venmo: "Venmo note", "Cash App": "Cash App note", ACH: "Reference" };
  function onMethod(value, text) {
    const ref = $("#reference");
    ref.closest("label").firstChild.textContent = REF_LABEL[value] || "Reference";
    ref.inputMode = value === "Check" || value === "Money Order" ? "numeric" : "text";
    const btn = $("#other-btn");
    btn.classList.toggle("on", value !== "Cash");
    btn.firstChild.textContent = value === "Cash" ? "Other " : `${text} `;
    if (value === "Cash") showMore(false);
  }
  function showMore(on) { $("#more").hidden = !on; $("#other-btn").setAttribute("aria-expanded", String(on)); }
  document.querySelector("input[name=method][value=Cash]").addEventListener("change", () => onMethod("Cash"));
  OTHER_METHODS.forEach(([value, text]) => {
    const lab = el("label");
    const input = el("input"); input.type = "radio"; input.name = "method"; input.value = value;
    input.addEventListener("change", () => { onMethod(value, text); showMore(false); });
    lab.append(input, el("span", null, text));
    $("#more").append(lab);
  });
  $("#other-btn").addEventListener("click", () => showMore($("#more").hidden));

  $("#toggle-other").addEventListener("click", () => setOther(!other));
  $("#amount").addEventListener("input", label);

  $("#form").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const err = $("#error"); err.textContent = "";
    if (!pick) { err.textContent = "Pick a unit."; return; }
    const c = cents();
    if (!c) { err.textContent = "Enter an amount."; return; }
    const btn = $("#submit"); btn.disabled = true; btn.textContent = "Saving…";
    try {
      const res = await fetch("/api/payments", {
        method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" },
        body: JSON.stringify({ property: pick.property, unit: pick.unit, amount: (c / 100).toFixed(2),
          method: document.querySelector("input[name=method]:checked").value,
          reference: $("#reference").value, receivedOn: $("#date").value, key })
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || "Couldn't save. Try again.");
      lastId = body.id;
      recent.unshift({ id: body.id, property: pick.property, unit: pick.unit, amount_cents: body.amount_cents, received_on: $("#date").value || today });
      $("#form").hidden = true;
      $("#done-amount").textContent = `${money(body.amount_cents)} collected`;
      $("#done-text").textContent = `${body.tenant} · ${street(pick.property)} ${pick.unit}`;
      $("#undo").hidden = false; $("#undo").textContent = "Undo";
      $("#done").hidden = false;
      window.scrollTo(0, 0);
    } catch (e) {
      err.textContent = e.message || "Couldn't save. Try again.";
    } finally {
      label();
    }
  });

  $("#undo").addEventListener("click", async () => {
    if (!lastId) return;
    const btn = $("#undo"); btn.disabled = true; btn.textContent = "Undoing…";
    try {
      const res = await fetch(`/api/payments/${lastId}`, { method: "DELETE", credentials: "same-origin" });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || "Couldn't undo.");
      recent = recent.filter((p) => p.id !== lastId); lastId = null;
      $("#done-amount").textContent = "Undone";
      $("#done-text").textContent = "Nothing was recorded.";
      $("#done .note").hidden = true; btn.hidden = true;
    } catch (e) {
      btn.textContent = e.message;
    } finally { btn.disabled = false; }
  });

  $("#another").addEventListener("click", () => {
    $("#form").reset(); pick = null; building = null; lastId = null;
    $("#date").value = today; $("#pay").hidden = true; $("#unit-set").hidden = true;
    onMethod("Cash");
    $("#done .note").hidden = false;
    $("#done").hidden = true; $("#form").hidden = false; window.scrollTo(0, 0);
  });

  load();
})();
