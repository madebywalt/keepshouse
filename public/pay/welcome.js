/* the manager: new-tenant welcome form. The link's token (after #) is the only key; nothing is stored in the browser. */
(() => {
  "use strict";
  const $ = (s, r = document) => r.querySelector(s);
  const tok = location.hash.slice(1);
  const show = (id) => ["v-bad", "v-form", "v-done"].forEach((v) => ($("#" + v).hidden = v !== id)) || ($("#loading").hidden = true);
  const longDate = (d) => new Date(d + "T12:00:00Z").toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });
  async function api(path, body) {
    const res = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(out.error || "Something went wrong. Try again in a minute.");
    return out;
  }
  let info = null;

  // ---------- Language: English or Haitian Creole (Kreyòl ayisyen), saved with their details ----------
  const HT = {
    title: "Byenveni lakay ou", lede: "Kèk enfòmasyon anvan ou demenaje. Sa pran apeprè 3 minit. Nou sèvi ak yo pou kontra lwaye ou ak kont lwaye ou sou entènèt.",
    you: "Ou menm", fullLegal: "Non legal konplè", fullLegalPh: "Premye non ak siyati, jan li ekri sou kat idantite ou", dob: "Dat nesans", phone: "Telefòn", email: "Imèl:",
    who: "Ki lòt moun ki nan kontra lwaye sa a?", whoSub: "Tout moun ki gen 18 an oswa plis epi ki rete la dwe siyen kontra a. Mete timoun yo tou, pou nou konnen ki moun ki rete la. Si yon moun ap ko-siyen men li p ap rete la, mete l epi chwazi Ko-siyatè.",
    add: "Ajoute yon moun", em: "Moun pou nou rele an ka ijans", emSub: "Yon moun nou ka rele si nou pa ka jwenn ou. Pa yon moun ki rete avè ou.",
    name: "Non", rel: "Relasyon", relPh: "Manman, zanmi…", send: "Voye enfòmasyon mwen yo", sending: "N ap voye…",
    person: "Moun", remove: "Retire", fullName: "Non konplè", age: "Laj", signs: "L ap siyen kontra a?",
    roles: ["Wi, 18 an oswa plis", "Non, se yon timoun", "Ko-siyatè, li p ap rete la"],
    done: "Ou fini", change: "Chanje enfòmasyon mwen yo", moving: "W ap demenaje",
    thanks: (first, unit, when) => `Mèsi${first ? `, ${first}` : ""}. N ap kontakte ou pou kontra lwaye ou ak demenajman ou nan ${unit} ${when}. ${BRAND.phone ? `Kesyon? Rele ${BRAND.phone}.` : ""}`,
  };
  const ERR_HT = {
    "Enter your full legal name, first and last.": "Tape non legal konplè ou, premye non ak siyati.",
    "Enter your date of birth.": "Tape dat nesans ou.",
    "Enter your phone number.": "Tape nimewo telefòn ou.",
    "Add an emergency contact with a phone number.": "Mete yon moun pou nou rele an ka ijans, ak nimewo telefòn li.",
  };
  const EN = {};
  let lang = "en";
  const days = ["dimanch", "lendi", "madi", "mèkredi", "jedi", "vandredi", "samdi"], months = ["janvye", "fevriye", "mas", "avril", "me", "jen", "jiyè", "out", "septanm", "oktòb", "novanm", "desanm"];
  const dateHt = (d) => { const x = new Date(d + "T12:00:00Z"); return `${days[x.getUTCDay()]} ${x.getUTCDate()} ${months[x.getUTCMonth()]}`; };
  const when = (d) => (lang === "ht" ? dateHt(d) : longDate(d));
  // Text on the page, by selector: [selector, key, kind] (kind: text, placeholder).
  const SPOTS = [["#v-form h1", "title"], ["#v-form .wc-hero .lede", "lede"], [".wc-sec:nth-of-type(1) .wc-h", "you"], ["label:has(#f-name) > span", "fullLegal"],
    ["#f-name-hint", "fullLegalPh"], ["label:has(#f-dob) > span", "dob"], ["label:has(#f-phone) > span", "phone"], [".wc-note", "email", "lead"],
    [".wc-sec:nth-of-type(2) .wc-h", "who"], [".wc-sec:nth-of-type(2) .wc-sub", "whoSub"], ["#add-person", "add"], [".wc-sec:nth-of-type(3) .wc-h", "em"],
    [".wc-sec:nth-of-type(3) .wc-sub", "emSub"], ["label:has(#e-name) > span", "name"], ["label:has(#e-rel) > span", "rel"], ["#e-rel", "relPh", "placeholder"],
    ["label:has(#e-phone) > span", "phone"], ["#wc-go", "send"], ["#v-done h1", "done"], ["#edit", "change"]];
  function personText(f) {
    const t = lang === "ht";
    $(".wc-rm", f).textContent = t ? HT.remove : "Remove";
    $(".p-name", f).closest("label").querySelector("span").textContent = t ? HT.fullName : "Full name";
    $(".p-dob-wrap > span", f).textContent = t ? HT.dob : "Date of birth";
    $(".p-age-wrap > span", f).textContent = t ? HT.age : "Age";
    $(".p-role", f).closest("label").querySelector("span").textContent = t ? HT.signs : "Signs the lease?";
    [...$(".p-role", f).options].forEach((o, i) => { o.dataset.en = o.dataset.en || o.textContent; o.textContent = t ? HT.roles[i] : o.dataset.en; });
    $(".p-phone", f).closest("label").querySelector("span").textContent = t ? HT.phone : "Phone";
    $(".p-email", f).closest("label").querySelector("span").textContent = t ? "Imèl" : "Email";
  }
  function applyLang(l) {
    lang = l === "ht" ? "ht" : "en";
    document.documentElement.lang = lang;
    document.querySelectorAll(".wc-lang [data-lang]").forEach((b) => b.setAttribute("aria-checked", String(b.dataset.lang === lang)));
    for (const [sel, key, kind] of SPOTS) {
      const e = document.querySelector(sel); if (!e) continue;
      const id = sel + "|" + (kind || "");
      if (!(id in EN)) EN[id] = kind === "placeholder" ? e.placeholder : kind === "lead" ? e.firstChild.textContent : e.textContent;
      const txt = lang === "ht" ? HT[key] : EN[id];
      if (kind === "placeholder") e.placeholder = txt; else if (kind === "lead") e.firstChild.textContent = txt + " "; else e.textContent = txt;
    }
    [...people.children].forEach(personText); renumber();
    if (info) $("#wc-where").textContent = `${info.street} · ${info.unit} · ${lang === "ht" ? HT.moving : "Moving in"} ${when(info.move_in)}`;
  }
  document.querySelectorAll(".wc-lang [data-lang]").forEach((b) => b.addEventListener("click", () => applyLang(b.dataset.lang)));

  const people = $("#people");
  const renumber = () => [...people.children].forEach((f, i) => ($(".wc-person-h", f).textContent = `${lang === "ht" ? "Moun" : "Person"} ${i + 1}`));
  function addPerson(p = {}) {
    const f = $("#tpl-person").content.firstElementChild.cloneNode(true);
    $(".p-name", f).value = p.name || ""; $(".p-dob", f).value = p.dob || ""; $(".p-role", f).value = p.role || "on_lease";
    $(".p-phone", f).value = p.phone || ""; $(".p-email", f).value = p.email || ""; $(".p-age", f).value = p.age ?? "";
    const sync = () => { const kid = $(".p-role", f).value === "occupant"; $(".p-contact", f).hidden = kid; $(".p-dob-wrap", f).hidden = kid; $(".p-age-wrap", f).hidden = !kid; };
    $(".p-role", f).addEventListener("change", sync); sync();
    $(".wc-rm", f).addEventListener("click", () => { f.remove(); renumber(); });
    people.append(f); if (typeof personText === "function" && lang === "ht") personText(f); renumber();
    return f;
  }
  $("#add-person").addEventListener("click", () => $(".p-name", addPerson()).focus());

  function fill(d) {
    $("#f-name").value = d?.name || ""; $("#f-dob").value = d?.dob || ""; $("#f-phone").value = d?.phone || "";
    people.textContent = ""; (d?.people || []).forEach(addPerson);
    $("#e-name").value = d?.emergency?.name || ""; $("#e-rel").value = d?.emergency?.relationship || ""; $("#e-phone").value = d?.emergency?.phone || "";
  }
  function done() {
    const first = info.data?.name ? info.data.name.split(" ")[0] : "";
    $("#done-msg").textContent = lang === "ht" ? HT.thanks(first, info.unit, when(info.move_in)) : `Thanks${first ? `, ${first}` : ""}. We'll be in touch about your lease and moving in to ${info.unit} on ${longDate(info.move_in)}. ${BRAND.phone ? `Questions? Call ${BRAND.phone}.` : ""}`;
    show("v-done");
  }
  $("#edit").addEventListener("click", () => { fill(info.data); show("v-form"); window.scrollTo(0, 0); });

  $("#wc-form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const err = $("#wc-err"), go = $("#wc-go"); err.textContent = "";
    const body = {
      token: tok, name: $("#f-name").value, dob: $("#f-dob").value, phone: $("#f-phone").value,
      people: [...people.children].map((f) => ({ name: $(".p-name", f).value, role: $(".p-role", f).value,
        dob: $(".p-role", f).value === "occupant" ? "" : $(".p-dob", f).value, age: $(".p-role", f).value === "occupant" ? $(".p-age", f).value : "",
        phone: $(".p-role", f).value === "occupant" ? "" : $(".p-phone", f).value, email: $(".p-role", f).value === "occupant" ? "" : $(".p-email", f).value })),
      emergency: { name: $("#e-name").value, relationship: $("#e-rel").value, phone: $("#e-phone").value }, lang
    };
    go.disabled = true; go.textContent = lang === "ht" ? HT.sending : "Sending…";
    try { info = await api("/tapi/welcome/submit", body); done(); window.scrollTo(0, 0); }
    catch (ex) { err.textContent = lang === "ht" ? (ERR_HT[ex.message] || ex.message) : ex.message; }
    go.disabled = false; go.textContent = lang === "ht" ? HT.send : "Send my details";
  });

  (async () => {
    if (!/^[a-f0-9]{64}$/.test(tok)) { $("#bad-msg").textContent = `This link isn't complete. Open it again from your email, or contact ${BRAND.name}${BRAND.phone ? ` at ${BRAND.phone}` : ""}.`; show("v-bad"); return; }
    try { info = await api("/tapi/welcome/open", { token: tok }); }
    catch (e) { $("#bad-msg").textContent = e.message; show("v-bad"); return; }
    $("#f-email").textContent = info.email;
    applyLang(info.data?.lang || "en");
    if (info.status === "submitted") { done(); return; }
    fill(null); show("v-form");
  })();
})();

// Phone fields read 412-212-6677: formatted as you type a full US number and when you leave the field.
(function () {
  const isPhone = (el) => el && el.tagName === "INPUT" && (el.type === "tel" || /phone|mobile/i.test(el.id + " " + (el.name || "")));
  const fmt = (v) => { const d = String(v || "").replace(/\D/g, "").replace(/^1(?=\d{10}$)/, ""); return d.length === 10 ? `${d.slice(0, 3)}-${d.slice(3, 6)}-${d.slice(6)}` : null; };
  const fix = (el) => { const f = fmt(el.value); if (f && f !== el.value) el.value = f; };
  document.addEventListener("input", (e) => { if (isPhone(e.target) && e.inputType !== "deleteContentBackward") fix(e.target); });
  document.addEventListener("focusout", (e) => { if (isPhone(e.target)) fix(e.target); });
  const scan = () => document.querySelectorAll("input").forEach((el) => { if (isPhone(el) && document.activeElement !== el) fix(el); });
  document.addEventListener("focusin", scan); document.addEventListener("click", () => setTimeout(scan, 0), true);
  if (document.readyState !== "loading") setTimeout(scan, 0); else document.addEventListener("DOMContentLoaded", scan);
  setTimeout(scan, 800); setTimeout(scan, 2000);
})();
