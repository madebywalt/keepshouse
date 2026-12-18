// Door notices: a printable PDF (US Letter, one page per unit) that a landlord slides under each tenant's door.
// Each page carries a code and QR code unique to that unit. The tenant scans it, lands on /join on the rent portal,
// types their email, and gets a sign-in link. If the email matches one already on file for that unit, the link goes
// out at once; otherwise the request waits for staff to approve it on the Rent portal page.
// Codes last 60 days. Printing again replaces the unit's earlier codes.
import qrcode from "./vendor/qrcode.js";
import { BRAND } from "./brand.js";
import { sha256, portalOrigin, addPortalTenant, inviteTenant } from "./portal.js";

const CODE_DAYS = 60, MAX_TRIES = 20;
const ALPHA = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no 0/O, 1/I
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const iso = (d = new Date()) => d.toISOString().replace(/\.\d{3}Z$/, "Z");
const fail = (msg, status = 400) => Object.assign(new Error(msg), { public: msg, status });
const newCode = () => [...crypto.getRandomValues(new Uint8Array(8))].map((b) => ALPHA[b & 31]).join("");
const pretty = (c) => `${c.slice(0, 4)}-${c.slice(4)}`;
export const cleanCode = (v) => String(v || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);
const unitLabel = (u) => (/^(unit|suite|apt|apartment|#)/i.test(u) ? u : `unit ${u}`);

// ---------- The door notice words. {placeholders} are filled per unit. ----------
const WORDS = {
  greeting: "Hello {tenant},",
  headline: "Pay your rent online.",
  why: ["{company} now has an online portal for {building}, {unit}.", "Pay rent, ask for repairs and see what you owe, from your phone or computer.", "Paying from your bank account is free."],
  how: "How to start",
  steps: [
    "Point your phone's camera at the square picture below, then tap the link. Or go to {portal} and type this code: {code}",
    "Type in your email address.",
    "Open the email we send you and tap the link. You're in. No email? Check your junk folder.",
  ],
  phone: "No smartphone or computer? Call {phone} and we'll help.",
  nophone: "No smartphone or computer? Ask {company} and we'll help.",
  footer: "From {company} · Questions? Call {phone} · This code is just for {building}, {unit}. Please keep it private.",
  footerNoPhone: "From {company} · This code is just for {building}, {unit}. Please keep it private.",
};
// Haitian Creole (Kreyòl ayisyen), for tenants who chose it. Only Latin-1 letters (è, ò), which the PDF font has.
const WORDS_HT = {
  greeting: "Bonjou {tenant},",
  headline: "Peye lwaye ou sou entènèt.", headSize: 35, tight: true,
  why: ["{company} gen yon pòtal sou entènèt kounye a pou {building}, {unit}.", "Peye lwaye, mande reparasyon epi wè konbyen ou dwe, sou telefòn oswa òdinatè ou.", "Lè ou peye ak kont bank ou, li gratis."],
  how: "Kijan pou kòmanse",
  steps: [
    "Mete kamera telefòn ou sou kòd QR ki anba a, epi peze lyen an. Oswa ale sou {portal} epi tape kòd sa a: {code}",
    "Tape adrès imèl ou.",
    "Louvri imèl nou voye ba ou a epi peze lyen an. Epi ou konekte. Pa wè imèl la? Gade nan dosye spam (junk) ou.",
  ],
  phone: "Ou pa gen telefòn entelijan oswa òdinatè? Rele {phone}, n ap ede ou.",
  nophone: "Ou pa gen telefòn entelijan oswa òdinatè? Mande {company}, n ap ede ou.",
  footer: "Soti nan {company} · Kesyon? Rele {phone} · Kòd sa a se pou {building}, {unit} sèlman. Pa bay lòt moun li.",
  footerNoPhone: "Soti nan {company} · Kòd sa a se pou {building}, {unit} sèlman. Pa bay lòt moun li.",
};
const wordsFor = (lang) => (lang === "ht" ? WORDS_HT : WORDS);
const fill = (s, v) => s.replace(/\{(\w+)\}/g, (_, k) => (v[k] ?? ""));

// ---------- A small PDF writer: Helvetica and Helvetica-Bold (WinAnsi), text and filled rectangles ----------
const W = {"Helvetica":[278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584,556,556,556,556,556,556,1000,556,556,556,556,556,556,556,556,556,556,556,222,222,333,333,350,556,1000,556,556,556,556,556,556,556,556,278,333,556,556,556,556,260,556,333,737,370,556,584,333,737,333,400,584,333,333,333,556,537,278,333,333,365,556,834,834,834,611,667,667,667,667,667,667,1000,722,667,667,667,667,278,278,278,278,722,722,778,778,778,778,778,584,778,722,722,722,722,667,667,611,556,556,556,556,556,556,889,500,556,556,556,556,278,278,278,278,556,556,556,556,556,556,556,584,611,556,556,556,556,500,556,500],"Helvetica-Bold":[278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584,556,556,556,556,556,556,1000,556,556,556,556,556,556,556,556,556,556,556,278,278,500,500,350,556,1000,556,556,556,556,556,556,556,556,278,333,556,556,556,556,280,556,333,737,370,556,584,333,737,333,400,584,333,333,333,611,556,278,333,333,365,556,834,834,834,611,722,722,722,722,722,722,1000,722,667,667,667,667,278,278,278,278,722,722,778,778,778,778,778,584,778,722,722,722,722,667,667,611,556,556,556,556,556,556,889,556,556,556,556,556,278,278,278,278,611,611,611,611,611,611,611,584,611,611,611,611,611,556,611,556]};
const SPECIAL = { "…": 0x85, "‘": 0x91, "’": 0x92, "“": 0x93, "”": 0x94, "•": 0x95, "–": 0x96, "—": 0x97, "·": 0xb7 };
function winAnsi(s) {
  const out = [];
  for (const ch of String(s).normalize("NFC")) {
    const c = ch.codePointAt(0);
    if (SPECIAL[ch]) out.push(SPECIAL[ch]);
    else if ((c >= 32 && c < 127) || (c >= 160 && c < 256)) out.push(c);
    else if (c === 9 || c === 10) out.push(32);
    else out.push(63); // "?"
  }
  return out;
}
const width = (s, font, size) => winAnsi(s).reduce((a, c) => a + (W[font][c - 32] ?? 556), 0) * size / 1000;
const pdfStr = (s) => "(" + winAnsi(s).map((c) => (c === 40 || c === 41 || c === 92 ? "\\" + String.fromCharCode(c) : c < 128 ? String.fromCharCode(c) : "\\" + c.toString(8).padStart(3, "0"))).join("") + ")";
function wrap(text, font, size, maxW) {
  const lines = []; let line = "";
  for (const word of String(text).split(/\s+/).filter(Boolean)) {
    const next = line ? `${line} ${word}` : word;
    if (width(next, font, size) <= maxW || !line) line = next; else { lines.push(line); line = word; }
  }
  if (line) lines.push(line);
  return lines;
}
const FONT = { r: "Helvetica", b: "Helvetica-Bold" };
const num = (n) => (Math.round(n * 100) / 100).toString();

class Page {
  constructor() { this.ops = []; }
  color(hex) { const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255); this.ops.push(`${num(r)} ${num(g)} ${num(b)} rg`); return this; }
  text(x, y, s, f = "r", size = 12) { this.ops.push(`BT /${f === "b" ? "F2" : "F1"} ${num(size)} Tf ${num(x)} ${num(y)} Td ${pdfStr(s)} Tj ET`); return this; }
  // Runs of [text, bold?] on one line.
  runs(x, y, parts, size) { let cx = x; for (const [s, b] of parts) { this.text(cx, y, s, b ? "b" : "r", size); cx += width(s, FONT[b ? "b" : "r"], size); } return this; }
  rect(x, y, w, h) { this.ops.push(`${num(x)} ${num(y)} ${num(w)} ${num(h)} re f`); return this; }
  line(x1, y1, x2, y2, w = 0.75) { this.ops.push(`${num(w)} w ${num(x1)} ${num(y1)} m ${num(x2)} ${num(y2)} l S`); return this; }
  stroke(hex) { const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255); this.ops.push(`${num(r)} ${num(g)} ${num(b)} RG`); return this; }
}

async function deflate(bytes) {
  if (typeof CompressionStream === "undefined") return null;
  const cs = new CompressionStream("deflate");
  const out = new Response(new Blob([bytes]).stream().pipeThrough(cs));
  return new Uint8Array(await out.arrayBuffer());
}
async function buildPdf(pages, title) {
  const enc = new TextEncoder(), chunks = [], offsets = [];
  let len = 0;
  const push = (b) => { const u = typeof b === "string" ? enc.encode(b) : b; chunks.push(u); len += u.length; };
  push("%PDF-1.4\n%\xE2\xE3\xCF\xD3\n");
  const objs = []; // [id, body(Uint8Array|string)]
  const n = pages.length, first = 5;
  objs.push([1, "<< /Type /Catalog /Pages 2 0 R >>"]);
  objs.push([2, `<< /Type /Pages /Count ${n} /Kids [${pages.map((_, i) => `${first + i * 2} 0 R`).join(" ")}] >>`]);
  objs.push([3, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>"]);
  objs.push([4, "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>"]);
  for (let i = 0; i < n; i++) {
    const pid = first + i * 2, cid = pid + 1;
    objs.push([pid, `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${cid} 0 R >>`]);
    const raw = enc.encode(pages[i].ops.join("\n"));
    const z = await deflate(raw);
    objs.push([cid, z ? { dict: `<< /Length ${z.length} /Filter /FlateDecode >>`, data: z } : { dict: `<< /Length ${raw.length} >>`, data: raw }]);
  }
  const infoId = first + n * 2;
  objs.push([infoId, `<< /Title ${pdfStr(title)} /Producer (Keeps House) >>`]);
  objs.sort((a, b) => a[0] - b[0]);
  for (const [id, body] of objs) {
    offsets[id] = len;
    if (typeof body === "string") push(`${id} 0 obj\n${body}\nendobj\n`);
    else { push(`${id} 0 obj\n${body.dict}\nstream\n`); push(body.data); push("\nendstream\nendobj\n"); }
  }
  const xref = len, total = infoId + 1;
  let x = `xref\n0 ${total}\n0000000000 65535 f \n`;
  for (let i = 1; i < total; i++) x += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  push(x + `trailer\n<< /Size ${total} /Root 1 0 R /Info ${infoId} 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
  const out = new Uint8Array(len); let o = 0;
  for (const c of chunks) { out.set(c, o); o += c.length; }
  return out;
}

// ---------- One notice page ----------
const INK = "#111614", MUTE = "#5B625E", GREEN = "#1F7A4D", LINE = "#D9DCD8";
function noticePage(v, link, WORDS) {
  const p = new Page(), L = 60, R = 552, TW = R - L;
  let y = 726;
  // Header: company name, and the building and unit on the right.
  p.color(INK).text(L, y, v.company, "b", 13);
  const where = `${v.building} · ${v.unitCap}`;
  p.color(MUTE).text(R - width(where, FONT.r, 11), y + 1, where, "r", 11);
  p.stroke(LINE).line(L, y - 14, R, y - 14);
  y -= 58;
  p.color(INK).text(L, y, fill(WORDS.greeting, v), "r", 16);
  y -= 46;
  p.color(INK).text(L, y, WORDS.headline, "b", WORDS.headSize || 38);
  y -= 34;
  for (const s of WORDS.why) for (const ln of wrap(fill(s, v), FONT.r, 14, TW)) { p.color(INK).text(L, y, ln, "r", 14); y -= 20; }
  y -= WORDS.tight ? 8 : 18;   // Creole runs longer: take the room here so the QR code prints as large as on the English notice
  p.color(INK).text(L, y, WORDS.how, "b", 18);
  y -= 28;
  // Steps, with the portal address and code in bold.
  WORDS.steps.forEach((s, i) => {
    const n = `${i + 1}.`;
    p.color(GREEN).text(L, y, n, "b", 14);
    const tokens = fill(s, { ...v, portal: "\u0001" + v.portal + "\u0002", code: "\u0001" + v.code + "\u0002" }).split(/(\u0001[^\u0002]*\u0002)/).filter(Boolean)
      .flatMap((t) => (t[0] === "\u0001" ? [[t.slice(1, -1), true]] : t.split(/(\s+)/).filter((w) => w.trim()).map((w) => [w, false])));
    // Lay the words out, wrapping at the text width.
    let x = L + 22, lineY = y; const max = R;
    for (const [word, bold] of tokens) {
      const f = bold ? FONT.b : FONT.r, w = width(word, f, 14), sp = width(" ", FONT.r, 14);
      if (x + w > max && x > L + 22) { x = L + 22; lineY -= 20; }
      p.color(INK).text(x, lineY, word, bold ? "b" : "r", 14);
      x += w + sp;
    }
    y = lineY - 26;
  });
  // The QR code, centred, with the code under it.
  const qr = qrcode(0, "M"); qr.addData(link); qr.make();
  const n = qr.getModuleCount(), size = Math.max(130, Math.min(176, y - 10 - (WORDS.tight ? 180 : 190))), m = size / n, qx = (612 - size) / 2, qy = y - 10 - size;
  p.color(INK);
  for (let r = 0; r < n; r++) {
    let c = 0;
    while (c < n) {
      if (!qr.isDark(r, c)) { c++; continue; }
      let e = c; while (e + 1 < n && qr.isDark(r, e + 1)) e++;
      p.rect(qx + c * m, qy + size - (r + 1) * m, (e - c + 1) * m + 0.05, m + 0.05);
      c = e + 1;
    }
  }
  const codeTxt = v.code, cw = width(codeTxt, FONT.b, 22);
  p.color(INK).text((612 - cw) / 2, qy - 28, codeTxt, "b", 22);
  const sub = v.portal, sw = width(sub, FONT.r, 12);
  p.color(MUTE).text((612 - sw) / 2, qy - 45, sub, "r", 12);
  // No smartphone, then the footer.
  const help = fill(v.phone ? WORDS.phone : WORDS.nophone, v);
  let hy = 116;
  for (const ln of wrap(help, FONT.b, 13, TW)) { p.color(INK).text((612 - width(ln, FONT.b, 13)) / 2, hy, ln, "b", 13); hy -= 18; }
  p.stroke(LINE).line(L, 78, R, 78);
  let fy = 62;
  for (const ln of wrap(fill(v.phone ? WORDS.footer : WORDS.footerNoPhone, v), FONT.r, 9.5, TW)) { p.color(MUTE).text(L, fy, ln, "r", 9.5); fy -= 13; }
  return p;
}

// ---------- Staff: make the PDF ----------
export async function doorNotices(env, url, by) {
  const b = String(url.searchParams.get("b") || "").trim(), all = url.searchParams.get("all") === "1";
  const { results } = await env.DB.prepare(
    `SELECT t.property, t.unit, t.tenant, (SELECT l.lang FROM leases l WHERE l.property = t.property AND l.unit = t.unit) AS lang FROM tenants t WHERE t.tenant <> '' AND (? = '' OR t.property = ?)
       AND (? = 1 OR NOT EXISTS (SELECT 1 FROM portal_tenants p WHERE p.property = t.property AND p.unit = t.unit AND p.active = 1 AND p.last_login_at IS NOT NULL))
     ORDER BY t.property, t.unit`).bind(b, b, all ? 1 : 0).all();
  if (!results.length) {
    const any = await env.DB.prepare(`SELECT COUNT(*) AS n FROM tenants WHERE tenant <> '' AND (? = '' OR property = ?)`).bind(b, b).first();
    throw fail(!any.n ? "No tenants on the rent roll for that building." : "Every tenant in that building has already signed in. Tick Include tenants who already signed in to print them anyway.", 404);
  }
  if (results.length > 300) throw fail("That's more than 300 notices. Pick one building at a time.");
  const origin = portalOrigin(env), portal = origin.replace(/^https?:\/\//, "") + "/join";
  const now = new Date(), expires = iso(new Date(now.getTime() + CODE_DAYS * 864e5));
  const pages = [], stmts = [];
  for (const r of results) {
    const code = newCode();
    stmts.push(env.DB.prepare(`DELETE FROM door_codes WHERE property = ? AND unit = ?`).bind(r.property, r.unit));
    stmts.push(env.DB.prepare(`INSERT INTO door_codes (code_hash, property, unit, created_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)`)
      .bind(await sha256(code), r.property, r.unit, by || "", iso(now), expires));
    const unit = unitLabel(r.unit);
    const v = { tenant: r.tenant, company: BRAND.name, building: r.property, unit: unit.replace(/^\w+/, (w) => w.toLowerCase()), unitCap: unit[0].toUpperCase() + unit.slice(1),
      phone: BRAND.phone, portal, code: pretty(code) };
    // Each notice in the tenant's own language (Tenants > their page > Language); English when none is set.
    const ht = r.lang === "ht";
    pages.push(noticePage(v, `${origin}/join${ht ? "?l=ht" : ""}#${code}`, wordsFor(r.lang)));
  }
  for (let i = 0; i < stmts.length; i += 90) await env.DB.batch(stmts.slice(i, i + 90));
  const pdf = await buildPdf(pages, `Door notices · ${b || "all buildings"}`);
  const name = `door-notices-${(b || "all").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}.pdf`;
  return new Response(pdf, { headers: { "content-type": "application/pdf", "content-disposition": `attachment; filename="${name}"`, "cache-control": "no-store" } });
}

// ---------- Staff: requests waiting for approval ----------
export async function joinRequests(env) {
  const { results } = await env.DB.prepare(`SELECT id, property, unit, name, email, created_at FROM join_requests WHERE status = 'pending' ORDER BY created_at`).all();
  return { requests: results };
}
export async function decideJoin(env, id, b, by) {
  const r = await env.DB.prepare(`SELECT * FROM join_requests WHERE id = ? AND status = 'pending'`).bind(id).first();
  if (!r) throw fail("That request was already handled.", 404);
  const approve = b.action === "approve";
  if (approve) {
    const have = await env.DB.prepare(`SELECT id, active, property, unit FROM portal_tenants WHERE email = ?`).bind(r.email).first();
    if (have && (have.property !== r.property || have.unit !== r.unit)) throw fail(`That email already has an account for ${have.property}, ${have.unit}. Decline this one, or change that account first.`, 409);
    if (have) { if (!have.active) throw fail("That email has an account that's turned off. Turn it back on from the list first."); await inviteTenant(env, have.id); }
    else await addPortalTenant(env, { email: r.email, property: r.property, unit: r.unit, name: r.name }, by, true);
  }
  await env.DB.prepare(`UPDATE join_requests SET status = ?, decided_by = ?, decided_at = ? WHERE id = ?`).bind(approve ? "approved" : "declined", by || "", iso(), id).run();
  return { ok: true };
}

// ---------- Tenant side (/join on the rent portal; the code is the key) ----------
async function codeRow(env, code) {
  const c = cleanCode(code);
  if (c.length !== 8) throw fail("Check the code. It's 8 letters and numbers, like ABCD-2345.");
  const row = await env.DB.prepare(`SELECT * FROM door_codes WHERE code_hash = ?`).bind(await sha256(c)).first();
  if (!row) throw fail(`That code isn't valid. Check it, or ask ${BRAND.name} for a new one${BRAND.phone ? ` at ${BRAND.phone}` : ""}.`, 404);
  if (row.expires_at < iso()) throw fail(`That code has expired. Ask ${BRAND.name} for a new one${BRAND.phone ? ` at ${BRAND.phone}` : ""}.`, 410);
  return row;
}
export async function joinOpen(env, b) {
  const row = await codeRow(env, b.code);
  return { company: BRAND.name, building: row.property, unit: row.unit };
}
export async function joinSubmit(env, b) {
  const row = await codeRow(env, b.code);
  if (row.tries >= MAX_TRIES) throw fail(`This code has been used too many times. Ask ${BRAND.name} for help${BRAND.phone ? ` at ${BRAND.phone}` : ""}.`, 429);
  await env.DB.prepare(`UPDATE door_codes SET tries = tries + 1 WHERE code_hash = ?`).bind(row.code_hash).run();
  const email = String(b.email || "").trim().toLowerCase(), name = String(b.name || "").replace(/\s+/g, " ").trim().slice(0, 120);
  if (!EMAIL.test(email) || email.length > 200) throw fail("Enter your email address.");
  const { property, unit } = row;
  const acct = await env.DB.prepare(`SELECT id, property, unit, active FROM portal_tenants WHERE email = ?`).bind(email).first();
  const onFile = await env.DB.prepare(
    `SELECT 1 FROM household WHERE property = ?1 AND unit = ?2 AND lower(email) = ?3
     UNION SELECT 1 FROM tenant_emails WHERE property = ?1 AND unit = ?2 AND lower(to_email) = ?3
     UNION SELECT 1 FROM onboarding WHERE property = ?1 AND unit = ?2 AND lower(email) = ?3 LIMIT 1`).bind(property, unit, email).first();
  const same = acct && acct.property === property && acct.unit === unit;
  if (acct && acct.active && same) await inviteTenant(env, acct.id);
  else if (!acct && onFile) await addPortalTenant(env, { email, property, unit, name }, "door notice", true);
  else {
    const dup = await env.DB.prepare(`SELECT id FROM join_requests WHERE property = ? AND unit = ? AND email = ? AND status = 'pending'`).bind(property, unit, email).first();
    if (!dup) {
      const open = await env.DB.prepare(`SELECT COUNT(*) AS n FROM join_requests WHERE property = ? AND unit = ? AND status = 'pending'`).bind(property, unit).first();
      if (open.n >= 5) throw fail(`There are already several requests for this unit. ${BRAND.name} will be in touch.`, 429);
      await env.DB.prepare(`INSERT INTO join_requests (id, property, unit, name, email, created_at) VALUES (?, ?, ?, ?, ?, ?)`)
        .bind(`J-${crypto.randomUUID().slice(0, 8).toUpperCase()}`, property, unit, name, email, iso()).run();
    }
  }
  // The same answer either way, so the form can't be used to check which emails are on file.
  return { ok: true };
}
