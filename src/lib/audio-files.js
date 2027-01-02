// Audio export files (Section 27): WAV (PCM, with a LIST/INFO chunk naming the sources and licences), MP3
// (with an ID3v2.4 tag carrying the same), and a ZIP holding the mix, the stems and rights.json. Plain
// JavaScript, so the browser and the tests share it. The MP3 encoder (LAME, LGPL) is passed in, so it's
// loaded only when someone exports.

const enc = new TextEncoder();

// --- WAV ------------------------------------------------------------------------------------------

function infoChunk(info) {
  const parts = [];
  for (const [id, value] of Object.entries(info)) {
    if (!value || !/^[A-Z]{4}$/.test(id)) continue;
    const text = enc.encode(`${String(value).slice(0, 4000)}\0`);
    const pad = text.length % 2;
    const sub = new Uint8Array(8 + text.length + pad);
    sub.set(enc.encode(id), 0);
    new DataView(sub.buffer).setUint32(4, text.length, true);
    sub.set(text, 8);
    parts.push(sub);
  }
  if (!parts.length) return new Uint8Array(0);
  const body = parts.reduce((n, p) => n + p.length, 4);
  const out = new Uint8Array(8 + body);
  out.set(enc.encode("LIST"), 0);
  new DataView(out.buffer).setUint32(4, body, true);
  out.set(enc.encode("INFO"), 8);
  let at = 12;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

/**
 * PCM WAV from float channels (-1..1), 24-bit by default. info: RIFF INFO fields, e.g.
 * { INAM: title, ICMT: rights summary, ICOP: copyright/credits, ISFT: software, ICRD: date }.
 */
export function encodeWav(channels, sampleRate, { bits = 24, info = {} } = {}) {
  const ch = channels.length;
  const frames = channels[0].length;
  const bytes = bits / 8;
  const list = infoChunk(info);
  const dataLen = frames * ch * bytes;
  const out = new Uint8Array(12 + 24 + list.length + 8 + dataLen + (dataLen % 2));
  const dv = new DataView(out.buffer);
  out.set(enc.encode("RIFF"), 0);
  dv.setUint32(4, out.length - 8, true);
  out.set(enc.encode("WAVEfmt "), 8);
  dv.setUint32(16, 16, true);
  dv.setUint16(20, 1, true);
  dv.setUint16(22, ch, true);
  dv.setUint32(24, sampleRate, true);
  dv.setUint32(28, sampleRate * ch * bytes, true);
  dv.setUint16(32, ch * bytes, true);
  dv.setUint16(34, bits, true);
  out.set(list, 36);
  let at = 36 + list.length;
  out.set(enc.encode("data"), at);
  dv.setUint32(at + 4, dataLen, true);
  at += 8;
  const max = 2 ** (bits - 1) - 1;
  for (let i = 0; i < frames; i++) {
    for (let c = 0; c < ch; c++) {
      const v = Math.round(Math.max(-1, Math.min(1, channels[c][i])) * max);
      if (bits === 16) dv.setInt16(at, v, true);
      else { dv.setUint8(at, v & 0xff); dv.setUint8(at + 1, (v >> 8) & 0xff); dv.setUint8(at + 2, (v >> 16) & 0xff); }
      at += bytes;
    }
  }
  return out;
}

/** Read a PCM WAV back: { sampleRate, bits, channels, info }. For tests and checks. */
export function parseWav(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const tag = (o) => String.fromCharCode(...bytes.subarray(o, o + 4));
  if (tag(0) !== "RIFF" || tag(8) !== "WAVE") throw new Error("Not a WAV file.");
  let at = 12, fmt = null;
  const info = {};
  let channels = null;
  while (at + 8 <= bytes.length) {
    const id = tag(at);
    const len = dv.getUint32(at + 4, true);
    const body = at + 8;
    if (id === "fmt ") fmt = { ch: dv.getUint16(body + 2, true), rate: dv.getUint32(body + 4, true), bits: dv.getUint16(body + 14, true) };
    if (id === "LIST" && tag(body) === "INFO") {
      let p = body + 4;
      while (p + 8 <= body + len) {
        const sid = tag(p), sl = dv.getUint32(p + 4, true);
        info[sid] = new TextDecoder().decode(bytes.subarray(p + 8, p + 8 + sl)).replace(/\0+$/, "");
        p += 8 + sl + (sl % 2);
      }
    }
    if (id === "data" && fmt) {
      const bps = fmt.bits / 8, frames = len / (bps * fmt.ch), max = 2 ** (fmt.bits - 1) - 1;
      channels = Array.from({ length: fmt.ch }, () => new Float32Array(frames));
      for (let i = 0; i < frames; i++) {
        for (let c = 0; c < fmt.ch; c++) {
          const o = body + (i * fmt.ch + c) * bps;
          let v = fmt.bits === 16 ? dv.getInt16(o, true) : (bytes[o] | (bytes[o + 1] << 8) | (bytes[o + 2] << 16));
          if (fmt.bits === 24 && v & 0x800000) v -= 0x1000000;
          channels[c][i] = v / max;
        }
      }
    }
    at = body + len + (len % 2);
  }
  return { sampleRate: fmt?.rate, bits: fmt?.bits, channels, info };
}

// --- MP3 ------------------------------------------------------------------------------------------

const synchsafe = (n) => [(n >> 21) & 0x7f, (n >> 14) & 0x7f, (n >> 7) & 0x7f, n & 0x7f];
/** An ID3v2.4 tag with UTF-8 text frames: TIT2 (title), TCOP (copyright), TSSE (software), COMM (rights). */
export function id3Tag({ title = "", copyright = "", software = "", comment = "" }) {
  const frames = [];
  const frame = (id, payload) => {
    const f = new Uint8Array(10 + payload.length);
    f.set(enc.encode(id), 0);
    f.set(synchsafe(payload.length), 4);
    f.set(payload, 10);
    frames.push(f);
  };
  const text = (s) => new Uint8Array([3, ...enc.encode(String(s).slice(0, 4000))]);
  if (title) frame("TIT2", text(title));
  if (copyright) frame("TCOP", text(copyright));
  if (software) frame("TSSE", text(software));
  if (comment) frame("COMM", new Uint8Array([3, ...enc.encode("eng"), 0, ...enc.encode(String(comment).slice(0, 8000))]));
  const size = frames.reduce((n, f) => n + f.length, 0);
  const out = new Uint8Array(10 + size);
  out.set([0x49, 0x44, 0x33, 4, 0, 0, ...synchsafe(size)], 0);
  let at = 10;
  for (const f of frames) { out.set(f, at); at += f.length; }
  return out;
}

/** MP3 (constant bit rate) from float channels, with an ID3 tag in front. Mp3Encoder is lamejs's. */
export function encodeMp3(channels, sampleRate, { Mp3Encoder, kbps = 192, tag = null }) {
  const toInt16 = (x) => { const y = new Int16Array(x.length); for (let i = 0; i < x.length; i++) y[i] = Math.max(-32768, Math.min(32767, Math.round(x[i] * 32767))); return y; };
  const L = toInt16(channels[0]);
  const R = toInt16(channels[1] ?? channels[0]);
  const e = new Mp3Encoder(2, sampleRate, kbps);
  const parts = [];
  const block = 1152 * 8;
  for (let i = 0; i < L.length; i += block) {
    const b = e.encodeBuffer(L.subarray(i, i + block), R.subarray(i, i + block));
    if (b.length) parts.push(new Uint8Array(b.buffer, b.byteOffset, b.length));
  }
  const f = e.flush();
  if (f.length) parts.push(new Uint8Array(f.buffer, f.byteOffset, f.length));
  const head = tag ? id3Tag(tag) : new Uint8Array(0);
  const out = new Uint8Array(head.length + parts.reduce((n, p) => n + p.length, 0));
  out.set(head, 0);
  let at = head.length;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

// --- ZIP ------------------------------------------------------------------------------------------

const CRC = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; }
  return t;
})();
export function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** A ZIP of files stored as they are (audio doesn't compress usefully), with UTF-8 names. */
export function zipFiles(files, date = new Date()) {
  const dosTime = ((date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1)) & 0xffff;
  const dosDate = (((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate()) & 0xffff;
  const locals = [];
  const central = [];
  let offset = 0;
  for (const f of files) {
    const name = enc.encode(f.name);
    const data = typeof f.data === "string" ? enc.encode(f.data) : f.data;
    const crc = crc32(data);
    const head = new Uint8Array(30 + name.length);
    const h = new DataView(head.buffer);
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x0800, true); h.setUint16(8, 0, true);
    h.setUint16(10, dosTime, true); h.setUint16(12, dosDate, true); h.setUint32(14, crc, true);
    h.setUint32(18, data.length, true); h.setUint32(22, data.length, true); h.setUint16(26, name.length, true);
    head.set(name, 30);
    locals.push(head, data);
    const c = new Uint8Array(46 + name.length);
    const d = new DataView(c.buffer);
    d.setUint32(0, 0x02014b50, true); d.setUint16(4, 20, true); d.setUint16(6, 20, true); d.setUint16(8, 0x0800, true);
    d.setUint16(12, dosTime, true); d.setUint16(14, dosDate, true); d.setUint32(16, crc, true);
    d.setUint32(20, data.length, true); d.setUint32(24, data.length, true); d.setUint16(28, name.length, true); d.setUint32(42, offset, true);
    c.set(name, 46);
    central.push(c);
    offset += head.length + data.length;
  }
  const cdSize = central.reduce((n, c) => n + c.length, 0);
  const end = new Uint8Array(22);
  const e = new DataView(end.buffer);
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true);
  e.setUint32(12, cdSize, true); e.setUint32(16, offset, true);
  const all = [...locals, ...central, end];
  const out = new Uint8Array(all.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of all) { out.set(p, at); at += p.length; }
  return out;
}

/** Read a stored ZIP back: [{ name, data, crcOk }]. For tests and checks. */
export function readZip(bytes) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = bytes.length - 22;
  while (end >= 0 && dv.getUint32(end, true) !== 0x06054b50) end--;
  const count = dv.getUint16(end + 10, true);
  let p = dv.getUint32(end + 16, true);
  const out = [];
  for (let i = 0; i < count; i++) {
    const crc = dv.getUint32(p + 16, true), size = dv.getUint32(p + 20, true), nl = dv.getUint16(p + 28, true), xl = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true), off = dv.getUint32(p + 42, true);
    const name = new TextDecoder().decode(bytes.subarray(p + 46, p + 46 + nl));
    const lnl = dv.getUint16(off + 26, true), lxl = dv.getUint16(off + 28, true);
    const data = bytes.subarray(off + 30 + lnl + lxl, off + 30 + lnl + lxl + size);
    out.push({ name, data, crcOk: crc32(data) === crc });
    p += 46 + nl + xl + cl;
  }
  return out;
}
