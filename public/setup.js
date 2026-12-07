/* Keeps House: "Get set up", the first-run checklist on the Dashboard. Steps tick themselves off from real data (/api/setup). */
(() => {
  "use strict";
  const box = document.getElementById("setup"); if (!box) return;
  const WORDS = {
    company: ["Add your company details", "Your name, address and phone, for emails, statements and the rent portal."],
    buildings: ["Add your buildings and units", "Each building and the units in it."],
    tenants: ["Add your tenants", "Move each tenant into their unit, with rent and lease dates."],
    balances: ["Set starting balances", "What each tenant owes today, so every ledger starts right."],
    stripe: ["Turn on online rent", "Connect your Stripe account so tenants can pay by bank."],
    portal: ["Invite tenants to the rent portal", "Send invites by email, or print door notices with a QR code."],
    team: ["Add your team", "Optional. Everyone signs in with a link sent to their email."],
  };
  const el = (t, c, x) => { const e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; };
  const tick = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 12.5 4 4 8-9"/></svg>';
  async function hide(v) {
    await fetch("/api/setup/hide", { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify({ hidden: v }) }).catch(() => {});
  }
  function render(s) {
    box.textContent = "";
    const need = s.steps.filter((x) => !x.optional), left = need.filter((x) => !x.done).length;
    const head = el("div", "su-head"), t = el("div", "su-t");
    t.append(el("h2", "su-h", left ? "Get set up" : "You're set up"), el("p", "su-sub", left ? `${s.done} of ${s.total} done` : "Everything's in place. You can hide this now."));
    head.append(t);
    if (s.admin) {
      const x = el("button", "su-hide", "Hide"); x.type = "button";
      x.addEventListener("click", async () => { x.disabled = true; await hide(true); box.hidden = true; });
      head.append(x);
    }
    const bar = el("div", "su-bar"); bar.setAttribute("role", "progressbar"); bar.setAttribute("aria-valuemin", "0"); bar.setAttribute("aria-valuemax", String(s.total)); bar.setAttribute("aria-valuenow", String(s.done));
    const fill = el("i"); fill.style.width = `${Math.round((s.done / s.total) * 100)}%`; bar.append(fill);
    const ol = el("ol", "su-list");
    let next = s.steps.find((x) => !x.done && !x.optional) || s.steps.find((x) => !x.done);
    for (const st of s.steps) {
      const [title, line] = WORDS[st.id] || [st.id, ""];
      const li = el("li", "su-step" + (st.done ? " done" : "") + (st === next ? " next" : ""));
      const mark = el("span", "su-mark"); mark.innerHTML = st.done ? tick : ""; mark.setAttribute("aria-hidden", "true");
      const txt = el("div", "su-txt"); txt.append(el("b", null, title), el("span", null, st.count && !st.done ? `${line} ${st.count} set.` : line));
      li.append(mark, txt);
      if (!st.done) { const a = el("a", st === next ? "btn su-go su-next" : "btn su-go", st === next ? "Start" : "Open"); a.href = st.href; li.append(a); }
      else li.append(el("span", "sr", "Done"));
      ol.append(li);
    }
    box.append(head, bar, ol);
    box.hidden = false;
  }
  fetch("/api/setup", { credentials: "same-origin", cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).then((s) => {
    if (!s || s.hidden || !s.steps) return;
    render(s);
  }).catch(() => {});
})();
