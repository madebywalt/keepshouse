// Keeps House: onboarding a new tenant. the manager enters the tenant's email, the apartment, the move-in date and rent;
// the tenant gets a link and fills in their name, date of birth, phone, the others living with them and an
// emergency contact. the manager reviews it on the Tenants page and moves them in from it (moves.js).
import { sendEmail, emailHtml, sha256, randomToken, portalOrigin, validDob } from "./portal.js";
import { BRAND, foot, callOr } from "./brand.js";

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const LINK_DAYS = 14;
const fail = (msg, status = 400) => Object.assign(new Error(msg), { public: msg, status });
const iso = (d = new Date()) => d.toISOString().replace(/\.\d{3}Z$/, "Z");
const rid = () => [...crypto.getRandomValues(new Uint8Array(4))].map((b) => b.toString(16).padStart(2, "0")).join("").toUpperCase();
const str = (v, n = 120) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n);
const street = (p) => String(p).replace(/\s+-\s+COM$/i, "");
const longDate = (d) => new Date(d + "T12:00:00Z").toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" });
const ROLES = ["on_lease", "occupant", "cosigner"];

// Tenant-facing words (Tenant Care reviews).
export const WELCOME = (row, link) => {
  const where = `${row.unit} at ${street(row.property)}`;
  const lines = ["Hi,", `Welcome to ${BRAND.name}. Before you move in to ${where} on ${longDate(row.move_in)}, please fill in a short form: your full name, date of birth, phone, anyone who will live with you, and an emergency contact. It takes about 3 minutes.`,
    `The link works for ${LINK_DAYS} days.`];
  const after = [`We'll use this for your lease and to set up your online rent account. Questions? Reply to this email${callOr()}.`];
  return { subject: `Welcome to ${BRAND.name}: a few details before you move in`,
    text: `${lines.join("\n\n")}\n\nFill in my details: ${link}\n\n${after.join("\n\n")}\n\n${foot()}`,
    html: emailHtml(lines, "Fill in my details", link, after) };
};

export async function onboardingList(env) {
  const { results } = await env.DB.prepare(
    `SELECT id, email, property, unit, move_in, rent_cents, status, data, sent_at, expires_at, submitted_at FROM onboarding
      WHERE status IN ('sent', 'submitted') ORDER BY sent_at DESC LIMIT 100`).all();
  const now = iso();
  return results.map((r) => ({ ...r, data: r.data ? JSON.parse(r.data) : null, expired: r.status === "sent" && r.expires_at < now }));
}

async function mail(env, row, url) {
  const tok = randomToken();
  const expires = iso(new Date(Date.now() + LINK_DAYS * 864e5));
  await env.DB.prepare(`UPDATE onboarding SET token_hash = ?, expires_at = ?, sent_at = ? WHERE id = ?`).bind(await sha256(tok), expires, iso(), row.id).run();
  const link = `${portalOrigin(env)}/welcome#${tok}`;
  const r = await sendEmail(env, { to: row.email, ...WELCOME(row, link) });
  return { sent: !!r.sent, ...(r.dev ? { dev_link: link } : {}) };
}

// POST /api/onboarding {email, property, unit, move_in, rent}
export async function startOnboarding(env, b, by) {
  const email = str(b.email, 200).toLowerCase(), property = str(b.property), unit = str(b.unit), moveIn = str(b.move_in, 10);
  if (!EMAIL.test(email)) throw fail("Enter the tenant's email.");
  if (!DATE.test(moveIn)) throw fail("Enter the move-in date.");
  const known = await env.DB.prepare(`SELECT 1 FROM units WHERE property = ? AND unit = ?`).bind(property, unit).first();
  if (!known) throw fail("Pick a unit or suite.");
  const cur = await env.DB.prepare(`SELECT tenant FROM tenants WHERE property = ? AND unit = ?`).bind(property, unit).first();
  if (cur) throw fail(`${cur.tenant} still lives there. Move them out first.`);
  let rent = null;
  if (b.rent !== "" && b.rent != null) {
    rent = Math.round(Number(String(b.rent).replace(/[$,\s]/g, "")) * 100);
    if (!Number.isFinite(rent) || rent < 0 || rent > 10_000_000) throw fail("Check the monthly rent.");
  }
  const open = await env.DB.prepare(`SELECT id FROM onboarding WHERE property = ? AND unit = ? AND status IN ('sent', 'submitted')`).bind(property, unit).first();
  if (open) throw fail("A welcome link is already out for this space. Resend or cancel it first.");
  const row = { id: `OB-${rid()}`, email, property, unit, move_in: moveIn };
  await env.DB.prepare(`INSERT INTO onboarding (id, email, property, unit, move_in, rent_cents, sent_by, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`)
    .bind(row.id, email, property, unit, moveIn, rent, by, iso()).run();
  return { id: row.id, ...(await mail(env, row)) };
}

export async function resendOnboarding(env, id, by) {
  const row = await env.DB.prepare(`SELECT * FROM onboarding WHERE id = ? AND status IN ('sent', 'submitted')`).bind(id).first();
  if (!row) throw fail("That welcome link is closed.", 404);
  return { id, ...(await mail(env, row)) };
}

export async function cancelOnboarding(env, id, by) {
  const r = await env.DB.prepare(`UPDATE onboarding SET status = 'cancelled', token_hash = NULL, closed_at = ?, closed_by = ? WHERE id = ? AND status IN ('sent', 'submitted')`)
    .bind(iso(), by, id).run();
  if (!r.meta.changes) throw fail("That welcome link is already closed.", 404);
  return { ok: true };
}

// Moving in from a filled-in form: save each person's details and the emergency contact, then close the link.
export async function finishOnboarding(env, id, property, unit, by) {
  const row = await env.DB.prepare(`SELECT * FROM onboarding WHERE id = ? AND property = ? AND unit = ? AND status IN ('sent', 'submitted')`).bind(id, property, unit).first();
  if (!row) return false;
  const d = row.data ? JSON.parse(row.data) : null;
  const stmts = [env.DB.prepare(`UPDATE onboarding SET status = 'moved_in', token_hash = NULL, closed_at = ?, closed_by = ? WHERE id = ?`).bind(iso(), by, id)];
  if (d) {
    for (const p of d.people || []) {
      stmts.push(env.DB.prepare(`INSERT INTO household (property, unit, name, role, email, phone, dob, notes, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT (property, unit, name) DO UPDATE SET role = excluded.role, email = excluded.email, phone = excluded.phone, dob = excluded.dob, notes = excluded.notes,
          updated_by = excluded.updated_by, updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')`).bind(property, unit, p.name, p.role, p.email || null, p.phone || null, p.dob || null,
            p.age != null ? `Age ${p.age} (${new Date(row.submitted_at || Date.now()).toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "America/New_York" })})` : "", `tenant:${row.email}`));
    }
    if (d.emergency?.name) {
      stmts.push(env.DB.prepare(`DELETE FROM household WHERE property = ? AND unit = ? AND role = 'emergency'`).bind(property, unit));
      stmts.push(env.DB.prepare(`INSERT INTO household (property, unit, name, role, phone, notes, updated_by) VALUES (?, ?, ?, 'emergency', ?, ?, ?)
        ON CONFLICT (property, unit, name) DO UPDATE SET role = 'emergency', phone = excluded.phone, notes = excluded.notes, updated_by = excluded.updated_by,
          updated_at = strftime('%Y-%m-%dT%H:%M:%SZ', 'now')`).bind(property, unit, d.emergency.name, d.emergency.phone || null, d.emergency.relationship || "", `tenant:${row.email}`));
    }
  }
  // Their language, chosen on the welcome form (door notices and future messages use it).
  if (d && ["en", "ht"].includes(d.lang)) stmts.push(env.DB.prepare(`UPDATE leases SET lang = ? WHERE property = ? AND unit = ?`).bind(d.lang, property, unit));
  await env.DB.batch(stmts);
  return true;
}

// ---------- The tenant's side (pay.example.com/welcome#token; no account needed) ----------
async function byToken(env, tok) {
  if (!/^[a-f0-9]{64}$/.test(String(tok || ""))) throw fail(`That link isn't valid. Ask ${BRAND.name} for a new one.`, 401);
  const row = await env.DB.prepare(`SELECT * FROM onboarding WHERE token_hash = ?`).bind(await sha256(tok)).first();
  if (!row || row.status === "cancelled") throw fail(`That link isn't valid anymore. Ask ${BRAND.name} for a new one.`, 401);
  if (row.status === "moved_in") throw fail("You're all set: you've moved in. Sign in to your rent account to update your details.", 410);
  if (row.expires_at < iso()) throw fail(`That link has expired. Ask ${BRAND.name} for a new one.`, 401);
  return row;
}
const view = (row) => ({ street: street(row.property), unit: row.unit, move_in: row.move_in, email: row.email, status: row.status,
  data: row.data ? JSON.parse(row.data) : null });

export async function welcomeOpen(env, b) { return view(await byToken(env, b.token)); }

export async function welcomeSubmit(env, b) {
  const row = await byToken(env, b.token);
  const name = str(b.name);
  if (name.split(" ").length < 2) throw fail("Enter your full legal name, first and last.");
  const dob = str(b.dob, 10);
  if (!validDob(dob)) throw fail("Enter your date of birth.");
  const phone = str(b.phone, 40);
  if (phone.replace(/\D/g, "").length < 10) throw fail("Enter your phone number.");
  const people = (Array.isArray(b.people) ? b.people : []).slice(0, 8).map((p, i) => {
    const n = str(p.name);
    if (!n) return null;
    const role = ROLES.includes(p.role) ? p.role : "occupant";
    // Children: age only, no date of birth or contact details (Tenant Care: hold less about kids).
    if (role === "occupant") {
      const age = String(p.age ?? "").trim() === "" ? null : Number(p.age);
      if (age != null && !(Number.isInteger(age) && age >= 0 && age <= 17)) throw fail(`Check the age for ${n}.`);
      return { name: n, role, age, dob: null, phone: null, email: null };
    }
    const out = { name: n, role, dob: str(p.dob, 10) || null, phone: str(p.phone, 40) || null, email: str(p.email, 200).toLowerCase() || null };
    if (out.dob && !validDob(out.dob)) throw fail(`Check the date of birth for ${n}.`);
    if (out.email && !EMAIL.test(out.email)) throw fail(`Check the email for ${n}.`);
    return out;
  }).filter(Boolean);
  const em = { name: str(b.emergency?.name), relationship: str(b.emergency?.relationship, 60), phone: str(b.emergency?.phone, 40) };
  if (!em.name || em.phone.replace(/\D/g, "").length < 10) throw fail("Add an emergency contact with a phone number.");
  const lang = ["en", "ht"].includes(b.lang) ? b.lang : "en";
  const data = { name, dob, phone, people, emergency: em, lang };
  const first = row.status === "sent";
  await env.DB.prepare(`UPDATE onboarding SET data = ?, status = 'submitted', submitted_at = ? WHERE id = ?`).bind(JSON.stringify(data), iso(), row.id).run();
  const to = String(env.ALERT_EMAIL || env.MAIL_REPLY_TO || "").split(",").map((x) => x.trim()).filter(Boolean);
  if (to.length) {
    const text = `${street(row.property)} · ${row.unit}: the new tenant ${first ? "filled in" : "updated"} their welcome form. Review it and move them in on the Tenants page in Keeps House.`;
    await sendEmail(env, { to, subject: `Welcome form ${first ? "filled in" : "updated"}: ${street(row.property)} · ${row.unit}`, text,
      html: `<p style="font:15px/1.5 -apple-system,Segoe UI,Helvetica,Arial,sans-serif">${text.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]))}</p>` })
      .catch((e) => console.log("welcome alert", e.message));
  }
  return view({ ...row, status: "submitted", data: JSON.stringify(data) });
}
