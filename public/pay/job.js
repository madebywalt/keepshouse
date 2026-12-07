/* the manager: a work order for the vendor. The link's token (after #) is the only key; nothing is stored in the browser. */
(() => {
  "use strict";
  const $ = (s) => document.querySelector(s);
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
  const tok = location.hash.slice(1);
  const MAX_PHOTOS = 4, MAX_EDGE = 1600, QUALITY = 0.8;
  const show = (id) => { ["v-bad", "v-job"].forEach((v) => ($("#" + v).hidden = v !== id)); $("#loading").hidden = true; };
  const when = (iso) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric" });
  async function api(path, body) {
    const res = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token: tok, ...body }) });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(out.error || "Something went wrong. Try again in a minute.");
    return out;
  }
  async function shrink(file) {
    const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
    const k = Math.min(1, MAX_EDGE / Math.max(bmp.width, bmp.height));
    const c = document.createElement("canvas"); c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
    c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
    return c.toDataURL("image/jpeg", QUALITY);
  }

  const shots = [];
  const drawShots = () => {
    const box = $("#jb-shots"), add = box.querySelector(".jb-add");
    box.querySelectorAll("img").forEach((i) => i.remove());
    shots.forEach((src) => { const i = el("img"); i.src = src; i.alt = "New photo"; box.insertBefore(i, add); });
    add.hidden = shots.length >= MAX_PHOTOS;
  };
  $("#jb-file").addEventListener("change", async (e) => {
    for (const f of [...e.target.files].slice(0, MAX_PHOTOS - shots.length)) { try { shots.push(await shrink(f)); } catch (x) { $("#jb-err").textContent = "Couldn't read that photo."; } }
    e.target.value = ""; drawShots();
  });

  function render(j) {
    $("#jb-where").textContent = [j.building, j.street, j.unit].filter(Boolean).join(" · ");
    $("#jb-title").textContent = j.summary; document.title = j.summary;
    const pri = $("#jb-pri"); pri.textContent = j.priority === "Urgent" ? "Urgent" : `${j.priority} priority`; pri.className = `jb-tag ${j.priority === "Urgent" ? "bad" : "mute"}`;
    $("#jb-open").textContent = `${j.num ? `Work order #${j.num} · ` : ""}Opened ${when(j.opened_at)}`;
    if (j.vendor) $("#jb-lede").textContent = `For ${j.vendor} from ${BRAND.name}. Add notes and photos as you go, then mark it done. Need to get in? Contact ${BRAND.name}${BRAND.phone ? ` at ${BRAND.phone}` : ""}.`;
    const ps = $("#jb-photos"); ps.textContent = ""; $("#jb-photos-sec").hidden = !j.photos.length;
    j.photos.forEach((src) => { const a = el("a"); a.href = src; a.dataset.lightbox = "job"; const i = el("img"); i.src = src; i.alt = "Work order photo"; i.loading = "lazy"; a.append(i); ps.append(a); });
    const ul = $("#jb-notes"); ul.textContent = "";
    if (!j.notes.length) ul.append(el("li", "jb-none", "No notes yet."));
    j.notes.forEach((n) => { const li = el("li"); li.append(el("p", null, n.text), el("small", null, `${n.who} · ${when(n.at)}`)); ul.append(li); });
    $("#jb-done").hidden = !j.done; $("#jb-form").hidden = j.done;
    if (j.done) $("#jb-done-msg").textContent = `Marked done${j.done_at ? ` ${when(j.done_at)}` : ""}. Thanks. ${BRAND.name} has it.`;
    show("v-job");
  }

  async function send(done) {
    const err = $("#jb-err"), a = $("#jb-note"), b = $("#jb-finish"); err.textContent = "";
    if (done && !confirm(`Mark this work order done? ${BRAND.name} will be told.`)) return;
    a.disabled = b.disabled = true;
    try { render(await api(done ? "/tapi/job/done" : "/tapi/job/note", { text: $("#jb-text").value, photos: shots })); $("#jb-text").value = ""; shots.length = 0; drawShots(); }
    catch (e) { err.textContent = e.message; }
    a.disabled = b.disabled = false;
  }
  $("#jb-form").addEventListener("submit", (e) => { e.preventDefault(); send(false); });
  $("#jb-finish").addEventListener("click", () => send(true));

  (async () => {
    try { render(await api("/tapi/job/open", {})); }
    catch (e) { $("#bad-msg").textContent = e.message; show("v-bad"); }
  })();
})();
