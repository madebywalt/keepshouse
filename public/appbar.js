/* Keeps House top bar: show the small title and hairline once the page's large title scrolls under the bar. */
(() => {
  const bar = document.querySelector(".appbar");
  const big = document.querySelector("[data-large-title]");
  if (!bar) return;
  if (!big || !("IntersectionObserver" in window)) { bar.classList.add("always"); return; }
  new IntersectionObserver(([e]) => bar.classList.toggle("scrolled", !e.isIntersecting),
    { rootMargin: `-${bar.offsetHeight}px 0px 0px 0px` }).observe(big);
})();
