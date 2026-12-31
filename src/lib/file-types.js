// Works out what an uploaded file really is from its first bytes, never from its name or the
// browser's claim. Only media and font types Studio uses are accepted; anything else (including
// SVG, which can carry scripts, and documents or programs) is refused.

const ascii = (b, start, text) => [...text].every((ch, i) => b[start + i] === ch.charCodeAt(0));
const bytesAt = (b, start, list) => list.every((v, i) => b[start + i] === v);

/**
 * Returns { mime, type, ext } or null when the file isn't an accepted type. `head` is a Uint8Array of
 * the first 64+ bytes. PDFs are accepted only with `allowDocuments` (signed consent forms).
 */
export function detectFileType(head, { allowDocuments = false } = {}) {
  const b = head;
  if (!b || b.length < 12) return null;
  if (ascii(b, 0, "%PDF-")) return allowDocuments ? { mime: "application/pdf", type: "other", ext: "pdf" } : null;
  if (bytesAt(b, 0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return { mime: "image/png", type: "image", ext: "png" };
  if (bytesAt(b, 0, [0xff, 0xd8, 0xff])) return { mime: "image/jpeg", type: "image", ext: "jpg" };
  if (ascii(b, 0, "GIF87a") || ascii(b, 0, "GIF89a")) return { mime: "image/gif", type: "image", ext: "gif" };
  if (ascii(b, 0, "RIFF") && ascii(b, 8, "WEBP")) return { mime: "image/webp", type: "image", ext: "webp" };
  if (ascii(b, 0, "RIFF") && ascii(b, 8, "WAVE")) return { mime: "audio/wav", type: "audio", ext: "wav" };
  if (ascii(b, 4, "ftyp")) {
    const brand = String.fromCharCode(...b.slice(8, 12));
    if (/^(avif|avis)$/.test(brand)) return { mime: "image/avif", type: "image", ext: "avif" };
    if (/^(heic|heix|mif1)$/.test(brand)) return null; // HEIC: browsers can't show it; ask for JPEG/PNG instead
    if (/^M4A /.test(brand)) return { mime: "audio/mp4", type: "audio", ext: "m4a" };
    if (brand === "qt  ") return { mime: "video/quicktime", type: "video", ext: "mov" };
    return { mime: "video/mp4", type: "video", ext: "mp4" };
  }
  if (bytesAt(b, 0, [0x1a, 0x45, 0xdf, 0xa3])) return { mime: "video/webm", type: "video", ext: "webm" };
  if (ascii(b, 0, "ID3") || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0)) return { mime: "audio/mpeg", type: "audio", ext: "mp3" };
  if (ascii(b, 0, "OggS")) return { mime: "audio/ogg", type: "audio", ext: "ogg" };
  if (ascii(b, 0, "fLaC")) return { mime: "audio/flac", type: "audio", ext: "flac" };
  if (ascii(b, 0, "wOF2")) return { mime: "font/woff2", type: "font", ext: "woff2" };
  if (ascii(b, 0, "wOFF")) return { mime: "font/woff", type: "font", ext: "woff" };
  if (ascii(b, 0, "OTTO")) return { mime: "font/otf", type: "font", ext: "otf" };
  if (bytesAt(b, 0, [0x00, 0x01, 0x00, 0x00])) return { mime: "font/ttf", type: "font", ext: "ttf" };
  return null;
}

export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
/** Abuse brake, not a plan limit: files people upload to one workspace in any rolling hour (generated images don't count). */
export const UPLOADS_PER_HOUR = 200;

/** Whether one more upload fits, given the workspace's recent assets (newest first, up to UPLOADS_PER_HOUR + 1). */
export function uploadRateBlocked(recent, now = Date.now()) {
  const since = now - 3600_000;
  const uploads = recent.filter((a) => a?.provenance?.source !== "generated" && Date.parse(a.created_date) >= since);
  return uploads.length >= UPLOADS_PER_HOUR;
}
export const EVIDENCE_ACCEPT_ATTR = "application/pdf,image/png,image/jpeg,image/webp";
export const ACCEPT_ATTR = "image/png,image/jpeg,image/gif,image/webp,image/avif,video/mp4,video/quicktime,video/webm,audio/mpeg,audio/wav,audio/ogg,audio/flac,audio/mp4,.m4a,.woff,.woff2,.ttf,.otf";

/** Hex SHA-256 of the bytes, used to spot duplicates within a workspace. */
export async function sha256Hex(buffer) {
  const digest = await crypto.subtle.digest("SHA-256", buffer);
  return [...new Uint8Array(digest)].map((x) => x.toString(16).padStart(2, "0")).join("");
}

/** A tidy display name: no folders, no control characters, at most 200 characters. */
export function cleanFileName(name) {
  const base = String(name ?? "").split(/[\\/]/).pop() ?? "";
  // eslint-disable-next-line no-control-regex
  const tidy = base.replace(/[\u0000-\u001f\u007f]/g, "").trim();
  return (tidy || "Untitled").slice(0, 200);
}

export function formatBytes(n) {
  if (n == null) return "—";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
}
