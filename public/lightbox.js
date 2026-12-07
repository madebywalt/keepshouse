/* Photo viewer: a plain click on a photo opens it large on the same page .
   Arrows or swipe move between photos, Esc or a tap outside closes. Cmd/Ctrl-click still opens a new tab.
   Usage: any <a data-lightbox="group" href="photo-url"> ... </a>. Styles are injected here so it works on every page. */
(() => {
  const css = `
  dialog.lbx:focus { outline: none; }
  dialog.lbx { position: fixed; inset: 0; width: 100vw; height: 100dvh; max-width: none; max-height: none; margin: 0; padding: 0; border: 0; background: transparent; color: #fff; overflow: hidden; }
  dialog.lbx::backdrop { background: rgba(8, 9, 8, .9); -webkit-backdrop-filter: blur(6px); backdrop-filter: blur(6px); }
  .lbx-stage { position: absolute; inset: 0; display: grid; place-items: center; padding: 64px 72px 72px; box-sizing: border-box; }
  .lbx-img { max-width: calc(100vw - 144px); max-height: calc(100dvh - 136px); object-fit: contain; border-radius: 14px; box-shadow: 0 24px 80px rgba(0,0,0,.5); user-select: none; -webkit-user-drag: none; }
  .lbx-btn { position: absolute; display: grid; place-items: center; width: 44px; height: 44px; border-radius: 999px; border: 0; padding: 0; cursor: pointer;
    background: rgba(255,255,255,.12); color: #fff; transition: background .15s ease; }
  .lbx-btn:hover { background: rgba(255,255,255,.22); }
  .lbx-btn:focus-visible { outline: 2px solid #fff; outline-offset: 2px; }
  .lbx-btn svg { width: 20px; height: 20px; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
  .lbx-x { top: 16px; right: 16px; }
  .lbx-prev { left: 16px; top: 50%; transform: translateY(-50%); }
  .lbx-next { right: 16px; top: 50%; transform: translateY(-50%); }
  .lbx-count { position: absolute; left: 0; right: 0; bottom: 24px; text-align: center; font: 500 14px/1 system-ui, -apple-system, sans-serif; color: rgba(255,255,255,.75); }
  @media (max-width: 640px) { .lbx-stage { padding: 64px 12px 64px; } .lbx-img { max-width: calc(100vw - 24px); max-height: calc(100dvh - 140px); } .lbx-prev, .lbx-next { top: auto; bottom: 12px; transform: none; } .lbx-count { bottom: 26px; } }
  @media (prefers-reduced-motion: no-preference) { dialog.lbx[open] .lbx-img { animation: lbx-in .18s ease-out; } @keyframes lbx-in { from { opacity: 0; transform: scale(.97); } } }`;
  const icon = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
  let dlg, img, count, prev, next, list = [], at = 0;
  function build() {
    const st = document.createElement("style"); st.textContent = css; document.head.append(st);
    dlg = document.createElement("dialog"); dlg.className = "lbx"; dlg.tabIndex = -1; dlg.setAttribute("aria-label", "Photo");
    dlg.innerHTML = `<div class="lbx-stage"><img class="lbx-img" alt=""></div>
      <button type="button" class="lbx-btn lbx-x" aria-label="Close">${icon("M6 6l12 12M18 6 6 18")}</button>
      <button type="button" class="lbx-btn lbx-prev" aria-label="Previous photo">${icon("M15 5l-7 7 7 7")}</button>
      <button type="button" class="lbx-btn lbx-next" aria-label="Next photo">${icon("M9 5l7 7-7 7")}</button>
      <p class="lbx-count" aria-live="polite"></p>`;
    document.body.append(dlg);
    img = dlg.querySelector(".lbx-img"); count = dlg.querySelector(".lbx-count"); prev = dlg.querySelector(".lbx-prev"); next = dlg.querySelector(".lbx-next");
    dlg.querySelector(".lbx-x").addEventListener("click", () => dlg.close());
    prev.addEventListener("click", () => show(at - 1)); next.addEventListener("click", () => show(at + 1));
    dlg.addEventListener("click", (e) => { if (e.target === dlg || e.target.classList.contains("lbx-stage")) dlg.close(); });
    dlg.addEventListener("keydown", (e) => { if (e.key === "ArrowLeft") show(at - 1); else if (e.key === "ArrowRight") show(at + 1); });
    let x0 = null;
    dlg.addEventListener("touchstart", (e) => { x0 = e.touches[0].clientX; }, { passive: true });
    dlg.addEventListener("touchend", (e) => { if (x0 == null) return; const dx = e.changedTouches[0].clientX - x0; x0 = null; if (Math.abs(dx) > 50) show(at + (dx < 0 ? 1 : -1)); });
    dlg.addEventListener("close", () => { img.removeAttribute("src"); document.documentElement.style.overflow = ""; });
  }
  function show(i) {
    if (!list.length) return;
    at = (i + list.length) % list.length;
    img.src = list[at].href; img.alt = list[at].alt || "Photo";
    const many = list.length > 1;
    prev.hidden = next.hidden = count.hidden = !many;
    count.textContent = many ? `${at + 1} of ${list.length}` : "";
  }
  window.openLightbox = (items, i = 0) => {
    if (!dlg) build();
    list = items; show(i);
    document.documentElement.style.overflow = "hidden";
    if (!dlg.open) { dlg.showModal(); dlg.focus(); }
  };
  document.addEventListener("click", (e) => {
    const a = e.target.closest && e.target.closest("a[data-lightbox]");
    if (!a || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
    e.preventDefault();
    const links = [...document.querySelectorAll(`a[data-lightbox="${CSS.escape(a.dataset.lightbox)}"]`)];
    window.openLightbox(links.map((l) => ({ href: l.href, alt: (l.querySelector("img") || {}).alt })), links.indexOf(a));
  });
})();
