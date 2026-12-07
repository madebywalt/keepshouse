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

  const people = $("#people");
  const renumber = () => [...people.children].forEach((f, i) => ($(".wc-person-h", f).textContent = `Person ${i + 1}`));
  function addPerson(p = {}) {
    const f = $("#tpl-person").content.firstElementChild.cloneNode(true);
    $(".p-name", f).value = p.name || ""; $(".p-dob", f).value = p.dob || ""; $(".p-role", f).value = p.role || "on_lease";
    $(".p-phone", f).value = p.phone || ""; $(".p-email", f).value = p.email || ""; $(".p-age", f).value = p.age ?? "";
    const sync = () => { const kid = $(".p-role", f).value === "occupant"; $(".p-contact", f).hidden = kid; $(".p-dob-wrap", f).hidden = kid; $(".p-age-wrap", f).hidden = !kid; };
    $(".p-role", f).addEventListener("change", sync); sync();
    $(".wc-rm", f).addEventListener("click", () => { f.remove(); renumber(); });
    people.append(f); renumber();
    return f;
  }
  $("#add-person").addEventListener("click", () => $(".p-name", addPerson()).focus());

  function fill(d) {
    $("#f-name").value = d?.name || ""; $("#f-dob").value = d?.dob || ""; $("#f-phone").value = d?.phone || "";
    people.textContent = ""; (d?.people || []).forEach(addPerson);
    $("#e-name").value = d?.emergency?.name || ""; $("#e-rel").value = d?.emergency?.relationship || ""; $("#e-phone").value = d?.emergency?.phone || "";
  }
  function done() {
    $("#done-msg").textContent = `Thanks${info.data?.name ? `, ${info.data.name.split(" ")[0]}` : ""}. We'll be in touch about your lease and moving in to ${info.unit} on ${longDate(info.move_in)}. Questions? Contact ${BRAND.name}${BRAND.phone ? ` at ${BRAND.phone}` : ""}.`;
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
      emergency: { name: $("#e-name").value, relationship: $("#e-rel").value, phone: $("#e-phone").value }
    };
    go.disabled = true; go.textContent = "Sending…";
    try { info = await api("/tapi/welcome/submit", body); done(); window.scrollTo(0, 0); }
    catch (ex) { err.textContent = ex.message; }
    go.disabled = false; go.textContent = "Send my details";
  });

  (async () => {
    if (!/^[a-f0-9]{64}$/.test(tok)) { $("#bad-msg").textContent = `This link isn't complete. Open it again from your email, or contact ${BRAND.name}${BRAND.phone ? ` at ${BRAND.phone}` : ""}.`; show("v-bad"); return; }
    try { info = await api("/tapi/welcome/open", { token: tok }); }
    catch (e) { $("#bad-msg").textContent = e.message; show("v-bad"); return; }
    $("#f-email").textContent = info.email;
    $("#wc-where").textContent = `${info.street} · ${info.unit} · Moving in ${longDate(info.move_in)}`;
    if (info.status === "submitted") { done(); return; }
    fill(null); show("v-form");
  })();
})();
