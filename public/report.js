/* Keeps House — File a ticket. Saves to /api/tickets; photos are shrunk on the phone before upload. */
(() => {
  "use strict";
  const $ = (s) => document.querySelector(s);
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const MAX_PHOTOS = 4, MAX_EDGE = 1600, QUALITY = 0.8;

  let units = [];          // [{property, unit}]
  let photos = [];         // [{dataUrl}]
  let building = null;     // street name the person picked
  let ai = null;           // last suggestion {summary, issue, trade}, or null
  let useAi = true;        // false after "Use my words"
  let aiFor = "";          // the raw text the suggestion was made from
  let aiTimer = null, aiSeq = 0;

  // Old rosters list commercial units as a separate "- COM" property. Group them under their street.
  const street = (property) => property.replace(/\s+-\s+COM$/i, "");

  // ---------- Buildings and units ----------
  async function loadUnits() {
    try {
      const res = await fetch("/api/units", { credentials: "same-origin", cache: "no-store" });
      if (!res.ok || !(res.headers.get("content-type") || "").includes("json")) throw new Error(res.status);
      units = (await res.json()).rows;
      renderBuildings();
    } catch (e) {
      $("#buildings").textContent = "";
      $("#buildings").append(el("p", "loading", "Couldn't load buildings. Refresh to try again."));
    }
  }

  function chip(name, value, label, sub, onPick, wide) {
    const lab = el("label", "chip" + (wide ? " wide" : ""));
    const input = el("input"); input.type = "radio"; input.name = name; input.value = value;
    input.addEventListener("change", onPick);
    const span = el("span", null, label);
    if (sub) span.append(el("small", null, sub));
    lab.append(input, span);
    return lab;
  }

  function renderBuildings() {
    const box = $("#buildings"); box.textContent = "";
    const streets = [...new Set(units.map((u) => street(u.property)))].filter(window.showBuilding).sort(window.byPurchase);
    for (const s of streets) {
      const n = units.filter((u) => street(u.property) === s).length;
      box.append(chip("building", s, s, `${n} ${n === 1 ? "unit" : "units"}`, () => { building = s; renderUnits(); }));
    }
  }

  function renderUnits() {
    const set = $("#unit-set"), box = $("#units");
    box.textContent = "";
    const list = units.filter((u) => street(u.property) === building);
    for (const u of list) {
      const com = /-\s*COM$/i.test(u.property);
      box.append(chip("unit", JSON.stringify([u.property, u.unit]), u.unit, com ? "Commercial" : null, () => {}));
    }
    // A building-wide problem (roof, gutters, hallway) goes on the main property with no unit.
    const main = list.find((u) => !/-\s*COM$/i.test(u.property)) || list[0];
    box.append(chip("unit", JSON.stringify([main.property, ""]), "Whole building / common area", null, () => {}, true));
    set.hidden = false;
    if (list.length === 1) box.querySelector("input").checked = true;
    set.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" });
  }

  // ---------- Photos ----------
  async function shrink(file) {
    const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" }).catch(() => null);
    let w, h, draw;
    if (bitmap) { w = bitmap.width; h = bitmap.height; draw = (ctx, cw, ch) => ctx.drawImage(bitmap, 0, 0, cw, ch); }
    else {
      const img = await new Promise((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = bad; i.src = URL.createObjectURL(file); });
      w = img.naturalWidth; h = img.naturalHeight; draw = (ctx, cw, ch) => ctx.drawImage(img, 0, 0, cw, ch);
    }
    const scale = Math.min(1, MAX_EDGE / Math.max(w, h));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(w * scale); canvas.height = Math.round(h * scale);
    draw(canvas.getContext("2d"), canvas.width, canvas.height);
    return canvas.toDataURL("image/jpeg", QUALITY);
  }

  function renderPhotos() {
    const box = $("#photos");
    box.querySelectorAll(".thumb").forEach((t) => t.remove());
    const add = box.querySelector(".add-photo");
    photos.forEach((p, i) => {
      const t = el("div", "thumb");
      const img = el("img"); img.src = p.dataUrl; img.alt = `Photo ${i + 1}`;
      const rm = el("button", null, "×"); rm.type = "button"; rm.setAttribute("aria-label", `Remove photo ${i + 1}`);
      rm.addEventListener("click", () => { photos.splice(i, 1); renderPhotos(); });
      t.append(img, rm);
      box.insertBefore(t, add);
    });
    add.hidden = photos.length >= MAX_PHOTOS;
  }

  $("#photo-input").addEventListener("change", async (ev) => {
    const files = [...ev.target.files].slice(0, MAX_PHOTOS - photos.length);
    ev.target.value = "";
    for (const f of files) {
      try { photos.push({ dataUrl: await shrink(f) }); }
      catch (e) { $("#error").textContent = "Couldn't read that photo. Try another."; }
    }
    renderPhotos();
  });

  // ---------- AI tidy-up ----------
  async function loadCatalog() {
    try {
      const res = await fetch("/api/catalog", { credentials: "same-origin" });
      const c = await res.json();
      const fill = (sel, list, blank) => {
        sel.textContent = "";
        sel.append(new Option(blank, ""));
        list.forEach((v) => sel.append(new Option(v, v)));
      };
      fill($("#issue"), c.issues, "Not sure");
      fill($("#trade"), c.trades, "No trade");
    } catch (e) {}
  }

  async function tidy() {
    const text = $("#summary").value.trim();
    if (text.length < 8 || text === aiFor) return;
    const seq = ++aiSeq;
    const box = $("#ai"); box.hidden = false; box.classList.add("busy");
    $("#ai-state").textContent = "Tidying up…";
    const pick = document.querySelector("input[name=unit]:checked");
    const [property, unit] = pick ? JSON.parse(pick.value) : [building || "", ""];
    try {
      const res = await fetch("/api/suggest", {
        method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" },
        body: JSON.stringify({ text, property, unit })
      });
      if (!res.ok) throw new Error(res.status);
      const s = await res.json();
      if (seq !== aiSeq) return;               // a newer request is on its way
      ai = s; aiFor = text; useAi = true;
      $("#clean").value = s.summary;
      $("#issue").value = s.issue; $("#trade").value = s.trade;
      $("#ai-state").textContent = s.rewritten ? "Tidied up" : "Picked the issue and trade";
      $("#hint").textContent = "Check it reads right. You can edit it, or change the issue and trade.";
    } catch (e) {
      if (seq !== aiSeq) return;
      box.hidden = true; ai = null;             // no AI: the form still works with the person's words
    } finally {
      if (seq === aiSeq) box.classList.remove("busy");
    }
  }
  $("#summary").addEventListener("input", () => { clearTimeout(aiTimer); aiTimer = setTimeout(tidy, 1100); });
  $("#summary").addEventListener("blur", () => { clearTimeout(aiTimer); tidy(); });
  $("#ai-undo").addEventListener("click", () => {
    useAi = false; $("#ai").hidden = true;
    $("#hint").textContent = "Using your words as written.";
  });

  // ---------- Submit ----------
  $("#form").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const err = $("#error"); err.textContent = "";
    const unitPick = document.querySelector("input[name=unit]:checked");
    const summary = $("#summary").value.trim();
    if (!building) { err.textContent = "Pick a building."; return; }
    if (!unitPick) { err.textContent = "Pick a unit, or Whole building."; return; }
    if (summary.length < 3) { err.textContent = "Say what's wrong."; $("#summary").focus(); return; }
    const [property, unit] = JSON.parse(unitPick.value);
    const priority = document.querySelector("input[name=priority]:checked").value;
    const handler = "me";       // every ticket is assigned to the office for now
    const tidied = useAi && !$("#ai").hidden && $("#clean").value.trim();
    const finalSummary = tidied || summary;
    const issue = useAi && !$("#ai").hidden ? $("#issue").value : "";
    const trade = useAi && !$("#ai").hidden ? $("#trade").value : "";

    const btn = $("#submit"); btn.disabled = true; btn.textContent = "Saving…";
    try {
      const res = await fetch("/api/tickets", {
        method: "POST", credentials: "same-origin",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ property, unit, summary: finalSummary, rawSummary: summary, issue, trade, priority, handler,
          photos: photos.map((p) => p.dataUrl) })
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || "Couldn't save. Try again.");
      ticketId = body.id; resetFixed();
      $("#form").hidden = true;
      $("#done-text").textContent = `${street(property)}${unit ? " · " + unit : ""} — ${finalSummary}`
        + (handler === "me" ? " · Assigned to you" : " · Needs a vendor");
      $("#done").hidden = false;
      window.scrollTo(0, 0);
    } catch (e) {
      err.textContent = e.message || "Couldn't save. Try again.";
    } finally {
      btn.disabled = false; btn.textContent = "Log it";
    }
  });

  // ---------- Already fixed it: log the ticket as finished, with what was done ----------
  let ticketId = null;
  function resetFixed() {
    $("#fixed").hidden = false; $("#fix-note").value = ""; $("#fix-error").textContent = "";
    $("#mark-done").disabled = false; $("#mark-done").textContent = "Mark done";
    $("#done h2").textContent = "Logged";
    $("#done-note").textContent = "It's on the board now.";
  }
  $("#mark-done").addEventListener("click", async () => {
    const btn = $("#mark-done"), err = $("#fix-error"); err.textContent = "";
    btn.disabled = true; btn.textContent = "Saving…";
    const post = (action, data) => fetch(`/api/tickets/${encodeURIComponent(ticketId)}/${action}`, {
      method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify(data || {}) })
      .then(async (r) => { if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || "Couldn't save. Try again."); });
    try {
      const text = $("#fix-note").value.trim();
      if (text) await post("notes", { text });
      await post("done");
      $("#fixed").hidden = true;
      $("#done h2").textContent = "Done";
      $("#done-text").textContent += text ? ` · ${text}` : "";
      $("#done-note").textContent = "Logged as finished.";
    } catch (e) { err.textContent = e.message; btn.disabled = false; btn.textContent = "Mark done"; }
  });

  $("#another").addEventListener("click", () => {
    $("#form").reset(); photos = []; building = null; ai = null; aiFor = ""; useAi = true;
    $("#ai").hidden = true; $("#hint").textContent = "Say where in the unit and what you see. We'll tidy up the wording for the vendor.";
    renderPhotos(); $("#unit-set").hidden = true;
    document.querySelectorAll("input[name=building]").forEach((i) => (i.checked = false));
    $("#done").hidden = true; $("#form").hidden = false; window.scrollTo(0, 0);
  });

  loadUnits();
  loadCatalog();
})();
