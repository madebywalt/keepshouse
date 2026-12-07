/* Keeps House — Alerts: post a message to the top of tenants' rent portal (everyone, one building or one tenant)
   for a set time; see what's showing and take one down. */
(() => {
  "use strict";
  const $ = (s) => document.querySelector(s);
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const street = (p) => String(p).replace(/\s+-\s+COM$/i, "");
  const when = (iso) => new Date(iso).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/New_York" }) + " ET";
  let units = [];
  const api = async (path, body) => {
    const res = await fetch(path, body ? { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : { credentials: "same-origin", cache: "no-store" });
    const out = await res.json().catch(() => ({})); if (!res.ok) throw new Error(out.error || "Couldn't save."); return out;
  };
  const scope = () => document.querySelector("input[name=scope]:checked").value;
  const dur = () => document.querySelector("input[name=dur]:checked").value;
  function endsAt() {
    if (dur() === "custom") { const v = $("#al-until").value; return v ? new Date(v) : null; }
    return new Date(Date.now() + Number(dur()) * 864e5);
  }
  function who() {
    const s = scope();
    if (s === "all") return "every tenant";
    if (s === "building") return `everyone at ${$("#al-b").value}`;
    const o = $("#al-u").selectedOptions[0]; return o ? o.textContent : "the tenant";
  }
  function sum() {
    $("#al-b-wrap").hidden = scope() !== "building"; $("#al-u-wrap").hidden = scope() !== "unit"; $("#al-until-wrap").hidden = dur() !== "custom";
    $("#al-count").textContent = `${$("#al-msg").value.length} / 400`;
    const e = endsAt();
    $("#al-sum").textContent = e && Number.isFinite(e.getTime()) ? `Shows to ${who()} until ${when(e.toISOString())}.` : "";
  }
  function row(a, live) {
    const li = el("li", "tp-li al-li"); const m = el("div", "tp-main");
    const target = a.scope === "all" ? "All tenants" : a.scope === "building" ? a.building : (() => { const u = units.find((x) => x.property === a.property && x.unit === a.unit); return `${u && u.tenant ? u.tenant + " · " : ""}${street(a.property)} · ${a.unit}`; })();
    const top = el("span", "al-top"); top.append(el("i", `kc ${a.level === "urgent" ? "bad" : "mute"}`, a.level === "urgent" ? "Urgent" : "Notice"), el("b", null, target));
    m.append(top, el("span", "al-msg", a.message), el("small", null, a.removed_at ? `Removed ${when(a.removed_at)}` : live ? `Until ${when(a.ends_at)}` : `Ended ${when(a.ends_at)}`));
    li.append(m);
    if (live) {
      const rm = el("button", "t-btn al-rm", "Take down"); rm.type = "button";
      rm.addEventListener("click", async () => { if (!confirm("Take this alert down now?")) return; try { await api(`/api/alerts/${a.id}/remove`, {}); load(); } catch (e) { alert(e.message); } });
      li.append(rm);
    }
    return li;
  }
  async function load() {
    const [r, list] = await Promise.all([api("/api/roster"), api("/api/alerts")]).catch(() => [null, null]);
    if (!r || !list) { $("#sub").textContent = "Couldn't load alerts."; return; }
    units = r.units.filter((u) => window.showBuilding(u.property));
    const bs = [...new Set(units.map((u) => street(u.property)))].sort(window.byPurchase);
    const bsel = $("#al-b"), keepB = bsel.value; bsel.textContent = ""; bs.forEach((b) => bsel.append(new Option(b, b))); if (keepB) bsel.value = keepB;
    const usel = $("#al-u"), keepU = usel.value; usel.textContent = "";
    units.filter((u) => !u.vacant).sort((a, b) => a.tenant.localeCompare(b.tenant)).forEach((u) => usel.append(new Option(`${u.tenant} · ${street(u.property)} · ${u.unit}`, `${u.property}|${u.unit}`)));
    if (keepU) usel.value = keepU;
    const now = list.now;
    const live = list.alerts.filter((a) => !a.removed_at && a.ends_at > now), past = list.alerts.filter((a) => a.removed_at || a.ends_at <= now);
    const ll = $("#al-live"); ll.textContent = ""; if (!live.length) ll.append(el("li", "tp-none", "No alerts showing."));
    live.forEach((a) => ll.append(row(a, true)));
    const pl = $("#al-past"); pl.textContent = ""; if (!past.length) pl.append(el("li", "tp-none", "Nothing yet."));
    past.slice(0, 20).forEach((a) => pl.append(row(a, false)));
    sum();
  }
  // Opened from a building or tenant page: preselect who.
  const q = new URLSearchParams(location.search);
  if (q.get("b")) { document.querySelector("input[name=scope][value=building]").checked = true; }
  if (q.get("u")) { document.querySelector("input[name=scope][value=unit]").checked = true; }
  document.querySelectorAll("input[name=scope], input[name=dur]").forEach((i) => i.addEventListener("change", sum));
  ["#al-msg", "#al-until", "#al-b", "#al-u"].forEach((s) => $(s).addEventListener("input", sum));
  $("#al-form").addEventListener("submit", async (e) => {
    e.preventDefault(); $("#al-err").textContent = "";
    const end = endsAt(); if (!end || !Number.isFinite(end.getTime())) { $("#al-err").textContent = "Choose how long it shows."; return; }
    const body = { scope: scope(), message: $("#al-msg").value, level: $("#al-level").value, ends_at: end.toISOString() };
    if (body.scope === "building") body.building = $("#al-b").value;
    if (body.scope === "unit") [body.property, body.unit] = $("#al-u").value.split("|");
    if (!confirm(`Post this alert to ${who()}? It shows in their rent portal right away.`)) return;
    const go = $("#al-go"); go.disabled = true; go.textContent = "Posting…";
    try { await api("/api/alerts", body); $("#al-msg").value = ""; await load(); } catch (x) { $("#al-err").textContent = x.message; }
    go.disabled = false; go.textContent = "Post alert";
  });
  load().then(() => { if (q.get("b")) $("#al-b").value = q.get("b"); if (q.get("u")) $("#al-u").value = q.get("u"); sum(); });
})();
