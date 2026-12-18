/* Keeps House: iMessage-style message bubbles and composer, shared by staff Messages and the tenant portal.
   KHBubbles.render(ol, messages, { me: "staff" | "tenant" }) and KHBubbles.composer(form, textarea, button). */
(() => {
  "use strict";
  if (window.KHBubbles) return;
  const css = `
.khb { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
.khb-time { align-self: center; margin: 14px 0 6px; font-size: 12px; font-weight: 500; color: var(--ink-2, #6B716D); }
.khb-time:first-child { margin-top: 0; }
.khb-m { max-width: min(78%, 520px); margin-top: 2px; display: flex; flex-direction: column; }
.khb-m.new-group { margin-top: 10px; }
.khb-time + .khb-m { margin-top: 0; }
.khb-m.mine { align-self: flex-end; align-items: flex-end; }
.khb-m.theirs { align-self: flex-start; align-items: flex-start; }
.khb-b { margin: 0; padding: 8px 13px; border-radius: 18px; font-size: 15px; line-height: 1.38; white-space: pre-wrap; overflow-wrap: anywhere; text-align: left; letter-spacing: normal; }
.khb-m.mine .khb-b { background: #1F7A4D; color: #fff; }
.khb-m.theirs .khb-b { background: var(--khb-grey, #E6E7E3); color: var(--ink, #111614); }
.khb-m.mine.last .khb-b { border-bottom-right-radius: 6px; }
.khb-m.theirs.last .khb-b { border-bottom-left-radius: 6px; }
.khb-who { font-size: 12px; color: var(--ink-2, #6B716D); margin: 0 0 3px 13px; }
.khb-st { margin-top: 3px; font-size: 11.5px; font-weight: 500; color: var(--ink-2, #6B716D); }
.khb-none { color: var(--ink-2, #6B716D); padding: 12px 0; font-size: 14px; }
[data-theme="dark"] .khb-m.theirs .khb-b, html.dark .khb-m.theirs .khb-b { background: #26302B; color: #F1F5F1; }
@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) .khb-m.theirs .khb-b { background: #26302B; color: #F1F5F1; } }
.khc { display: flex; align-items: flex-end; gap: 8px; }
.khc textarea { flex: 1 1 auto; min-width: 0; box-sizing: border-box; resize: none; min-height: 40px; max-height: 148px; padding: 9px 16px; border-radius: 20px; border: 1px solid var(--line-2, #D5D7D2); background: var(--tile, #fff); color: var(--ink, #111614); font: inherit; font-size: 16px; line-height: 1.35; overflow-y: auto; }
.khc textarea:focus { outline: none; border-color: var(--ink-2, #6B716D); }
.khc-send { flex: none; width: 40px; height: 40px; border-radius: 50%; border: 0; padding: 0; display: grid; place-items: center; background: #1F7A4D; color: #fff; cursor: pointer; transition: opacity .15s; }
.khc-send:disabled { opacity: .35; cursor: default; }
.khc-photo { flex: none; width: 40px; height: 40px; border-radius: 50%; border: 0; padding: 0; display: grid; place-items: center; background: none; color: var(--ink-2, #6B716D); cursor: pointer; }
.khc-photo svg { width: 24px; height: 24px; fill: none; stroke: currentColor; stroke-width: 1.6; stroke-linecap: round; stroke-linejoin: round; }
.khc-thumbs { display: flex; gap: 8px; margin: 0 0 8px 48px; flex-wrap: wrap; }
.khc-thumbs[hidden] { display: none; }
.khc-thumb { position: relative; width: 56px; height: 56px; border-radius: 12px; overflow: hidden; border: 0; padding: 0; cursor: pointer; background: #E6E7E3; }
.khc-thumb img { width: 100%; height: 100%; object-fit: cover; display: block; }
.khc-thumb span { position: absolute; top: 2px; right: 4px; color: #fff; font-weight: 700; text-shadow: 0 1px 2px rgba(0,0,0,.6); }
.khb-m > a { display: block; line-height: 0; }
.khb-m.mine > a { align-self: flex-end; }
.khb-m.theirs > a { align-self: flex-start; }
.khb-img { display: block; max-width: min(240px, 100%); border-radius: 16px; margin-bottom: 3px; cursor: zoom-in; }
.khc-send svg { width: 18px; height: 18px; fill: none; stroke: currentColor; stroke-width: 2.2; stroke-linecap: round; stroke-linejoin: round; }
`;
  const st = document.createElement("style"); st.textContent = css; document.head.append(st);
  const el = (t, c, x) => { const e = document.createElement(t); if (c) e.className = c; if (x != null) e.textContent = x; return e; };
  const label = (d) => {
    const n = new Date(), t = d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
    if (d.toDateString() === n.toDateString()) return `Today ${t}`;
    const y = new Date(n); y.setDate(n.getDate() - 1); if (d.toDateString() === y.toDateString()) return `Yesterday ${t}`;
    if (n - d < 6 * 864e5) return `${d.toLocaleDateString("en-US", { weekday: "long" })} ${t}`;
    return `${d.toLocaleDateString("en-US", d.getFullYear() === n.getFullYear() ? { month: "short", day: "numeric" } : { month: "short", day: "numeric", year: "numeric" })}, ${t}`;
  };
  // List time: today the time, this week the weekday, older the date.
  const short = (iso) => {
    const d = new Date(iso), n = new Date();
    if (d.toDateString() === n.toDateString()) return d.toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit" });
    if (n - d < 6 * 864e5) return d.toLocaleDateString("en-US", { weekday: "short" });
    return d.toLocaleDateString("en-US", d.getFullYear() === n.getFullYear() ? { month: "short", day: "numeric" } : { month: "numeric", day: "numeric", year: "2-digit" });
  };
  function render(ol, messages, { me, empty, photoBase } = {}) {
    ol.textContent = ""; ol.classList.add("khb");
    if (!messages.length) { if (empty) ol.append(el("li", "khb-none", empty)); return; }
    let prev = null;
    const lastMine = [...messages].reverse().find((m) => m.sender === me);
    messages.forEach((m, i) => {
      const d = new Date(m.created_at);
      if (!prev || d - new Date(prev.created_at) > 15 * 60e3) ol.append(el("li", "khb-time", label(d)));
      const next = messages[i + 1];
      const breakAfter = !next || next.sender !== m.sender || new Date(next.created_at) - d > 15 * 60e3;
      const li = el("li", `khb-m ${m.sender === me ? "mine" : "theirs"}${!prev || prev.sender !== m.sender ? " new-group" : ""}${breakAfter ? " last" : ""}`);
      for (const pid of (m.photos || [])) { const a = el("a"); a.href = `${photoBase || ""}${pid}`; a.target = "_blank"; a.rel = "noopener"; const im = el("img", "khb-img"); im.src = a.href; im.alt = "Photo"; im.loading = "lazy"; a.append(im); li.append(a); }
      if (!(m.photos && m.photos.length && m.body === "Photo")) li.append(el("p", "khb-b", m.body));
      if (m === lastMine) li.append(el("span", "khb-st", m.read_at ? "Read" : "Delivered"));
      ol.append(li); prev = m;
    });
  }
  async function shrink(file) {
    const bm = await createImageBitmap(file, { imageOrientation: "from-image" });
    const k = Math.min(1, 1600 / Math.max(bm.width, bm.height));
    const c = document.createElement("canvas"); c.width = Math.round(bm.width * k); c.height = Math.round(bm.height * k);
    c.getContext("2d").drawImage(bm, 0, 0, c.width, c.height); return c.toDataURL("image/jpeg", 0.8);
  }
  function composer(form, ta, btn) {
    btn.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5M6 11l6-6 6 6"/></svg>';
    btn.setAttribute("aria-label", "Send"); btn.classList.add("khc-send");
    form.classList.add("khc"); ta.rows = 1;
    // Photo button on the left (up to 3 photos a message).
    let photos = [];
    const pb = el("label", "khc-photo"); pb.setAttribute("aria-label", "Add a photo"); pb.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3.5" y="6" width="17" height="13" rx="3"/><circle cx="12" cy="12.5" r="3.4"/><path d="M8.5 6l1.4-2h4.2l1.4 2"/></svg>';
    const fi = el("input"); fi.type = "file"; fi.accept = "image/*"; fi.multiple = true; fi.hidden = true; pb.append(fi); form.prepend(pb);
    const thumbs = el("div", "khc-thumbs"); thumbs.hidden = true; form.before(thumbs);
    const draw = () => { thumbs.textContent = ""; thumbs.hidden = !photos.length; photos.forEach((src, i) => { const t = el("button", "khc-thumb"); t.type = "button"; t.setAttribute("aria-label", "Remove photo"); const im = el("img"); im.src = src; im.alt = ""; t.append(im, el("span", null, "×")); t.addEventListener("click", () => { photos.splice(i, 1); draw(); fit(); }); thumbs.append(t); }); };
    fi.addEventListener("change", async () => { for (const f of [...fi.files].slice(0, 3 - photos.length)) { try { photos.push(await shrink(f)); } catch (e) {} } fi.value = ""; draw(); fit(); });
    const fit = () => { ta.style.height = "auto"; ta.style.height = Math.min(ta.scrollHeight + 2, 148) + "px"; btn.disabled = !ta.value.trim() && !photos.length; };
    ta.addEventListener("input", fit); fit();
    const fine = window.matchMedia && matchMedia("(pointer: fine)").matches;
    ta.addEventListener("keydown", (e) => { if (fine && e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); if (!btn.disabled) form.requestSubmit(); } });
    return { reset: () => { ta.value = ""; photos = []; draw(); fit(); }, fit, photos: () => photos.slice() };
  }
  // First name plus last name: "Marie-Josée Pierre-Louis" is MP.
  const initials = (name) => { const w = String(name || "").trim().split(/\s+/).filter((x) => /\p{L}/u.test(x)); if (!w.length) return "?";
    const f = (x) => (x.match(/\p{L}/u) || ["?"])[0].toUpperCase(); return w.length > 1 ? f(w[0]) + f(w[w.length - 1]) : f(w[0]); };
  window.KHBubbles = { render, composer, short, initials };
})();
