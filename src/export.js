// "Download your data": every table as a CSV in one zip (stored, no compression), built in the worker.
// Left out on purpose: sign-in sessions and codes, door codes, and file/photo bytes (rows say a file was there).
const SKIP = new Set(["staff_sessions", "owner_sessions", "portal_tokens", "app_codes", "door_codes"]);
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = (b) => { let c = 0xFFFFFFFF; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
function zip(files) {
  const enc = new TextEncoder(), parts = [], dir = []; let off = 0;
  const d = new Date(), dt = ((d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1)) & 0xFFFF, dd = (((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()) & 0xFFFF;
  for (const f of files) {
    const name = enc.encode(f.name), data = enc.encode(f.text), crc = crc32(data);
    const h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(8, 0, true);
    h.setUint16(10, dt, true); h.setUint16(12, dd, true); h.setUint32(14, crc, true); h.setUint32(18, data.length, true); h.setUint32(22, data.length, true);
    h.setUint16(26, name.length, true); h.setUint16(28, 0, true);
    parts.push(new Uint8Array(h.buffer), name, data);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint16(10, 0, true);
    c.setUint16(12, dt, true); c.setUint16(14, dd, true); c.setUint32(16, crc, true); c.setUint32(20, data.length, true); c.setUint32(24, data.length, true);
    c.setUint16(28, name.length, true); c.setUint32(42, off, true);
    dir.push(new Uint8Array(c.buffer), name);
    off += 30 + name.length + data.length;
  }
  const size = dir.reduce((s, x) => s + x.length, 0), e = new DataView(new ArrayBuffer(22));
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, size, true); e.setUint32(16, off, true);
  return new Blob([...parts, ...dir, new Uint8Array(e.buffer)], { type: "application/zip" });
}
const cell = (v) => {
  if (v == null) return "";
  if (v instanceof ArrayBuffer || ArrayBuffer.isView(v) || Array.isArray(v)) return "[file not included]";
  const s = String(v); return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export async function exportZip(env, by) {
  const { results: tabs } = await env.DB.prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name NOT LIKE 'd1_%' ORDER BY name`).all();
  const files = [], counts = [];
  for (const { name } of tabs) {
    if (SKIP.has(name)) continue;
    const { results: cols } = await env.DB.prepare(`PRAGMA table_info("${name.replace(/"/g, "")}")`).all();
    const keys = cols.map((c) => c.name);
    const { results: rows } = await env.DB.prepare(`SELECT * FROM "${name.replace(/"/g, "")}"`).all();
    const lines = [keys.map(cell).join(",")];
    for (const r of rows) lines.push(keys.map((k) => cell(name === "app_settings" && /secret|key|token/i.test(String(r.key)) && k === "value" ? "[hidden]" : r[k])).join(","));
    files.push({ name: `${name}.csv`, text: "\uFEFF" + lines.join("\r\n") + "\r\n" }); counts.push(`${name}.csv  ${rows.length} rows`);
  }
  const day = new Date().toISOString().slice(0, 10);
  files.unshift({ name: "README.txt", text: `Keeps House data export\r\nMade ${new Date().toISOString()} by ${by}\r\n\r\nOne CSV per table; open any of them in Excel, Numbers or Google Sheets.\r\n\r\n${counts.join("\r\n")}\r\n\r\nNot included: sign-in sessions and codes, door codes, and the bytes of photos and files (their rows are included).\r\n` });
  return { blob: zip(files), name: `keeps-house-data-${day}.zip` };
}
