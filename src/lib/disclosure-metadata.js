// Synthetic-content disclosure written into exported image files (Section 24). Pure byte handling, used
// in the browser at export time and tested directly.
//
// The disclosure is XMP metadata with the IPTC "digital source type" set to trainedAlgorithmicMedia, the
// standard marker for AI-generated images that platforms such as Meta and Google read, plus a plain
// description. PNG files carry it in an iTXt chunk, JPEG files in an APP1 segment. C2PA content
// credentials need a signing certificate, which Studio doesn't have yet, so they aren't written.

export const DIGITAL_SOURCE_TYPE = "http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia";
const XMP_PNG_KEYWORD = "XML:com.adobe.xmp";
const XMP_JPEG_NS = "http://ns.adobe.com/xap/1.0/\0";
const enc = new TextEncoder();
const dec = new TextDecoder();

const escapeXml = (s) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** The XMP packet: AI-generated source type, the disclosure as description, and who it's credited to. */
export function disclosureXmp({ disclosure, creator = "Advarix Studio", title = "" }) {
  return [
    '<?xpacket begin="\uFEFF" id="W5M0MpCehiHzreSzNTczkc9d"?>',
    '<x:xmpmeta xmlns:x="adobe:ns:meta/">',
    '<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">',
    '<rdf:Description rdf:about="" xmlns:Iptc4xmpExt="http://iptc.org/std/Iptc4xmpExt/2008-02-29/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:xmp="http://ns.adobe.com/xap/1.0/"',
    `  Iptc4xmpExt:DigitalSourceType="${DIGITAL_SOURCE_TYPE}" xmp:CreatorTool="${escapeXml(creator)}">`,
    `<dc:description><rdf:Alt><rdf:li xml:lang="x-default">${escapeXml(disclosure)}</rdf:li></rdf:Alt></dc:description>`,
    title ? `<dc:title><rdf:Alt><rdf:li xml:lang="x-default">${escapeXml(title)}</rdf:li></rdf:Alt></dc:title>` : "",
    "</rdf:Description>",
    "</rdf:RDF>",
    "</x:xmpmeta>",
    '<?xpacket end="w"?>',
  ].filter(Boolean).join("\n");
}

let crcTable = null;
function crc32(bytes) {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (const b of bytes) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
const u32 = (n) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255];
const concat = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
};

const PNG_SIG = [137, 80, 78, 71, 13, 10, 26, 10];
export const isPng = (b) => b.length > 8 && PNG_SIG.every((v, i) => b[i] === v);
export const isJpeg = (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8;

/** A PNG with the XMP in an iTXt chunk right after IHDR (any earlier XMP chunk is dropped). */
export function addPngXmp(bytes, xmp) {
  if (!isPng(bytes)) throw new Error("Not a PNG file.");
  const chunks = [];
  let at = 8;
  while (at + 8 <= bytes.length) {
    const len = ((bytes[at] << 24) | (bytes[at + 1] << 16) | (bytes[at + 2] << 8) | bytes[at + 3]) >>> 0;
    const type = dec.decode(bytes.subarray(at + 4, at + 8));
    const end = at + 12 + len;
    if (end > bytes.length) throw new Error("The PNG file is damaged.");
    const isXmp = type === "iTXt" && dec.decode(bytes.subarray(at + 8, at + 8 + XMP_PNG_KEYWORD.length)) === XMP_PNG_KEYWORD;
    if (!isXmp) chunks.push({ type, raw: bytes.subarray(at, end) });
    at = end;
    if (type === "IEND") break;
  }
  // iTXt: keyword, null, compression flag 0, method 0, empty language tag, null, empty translated keyword, null, text.
  const data = concat(enc.encode(XMP_PNG_KEYWORD), new Uint8Array([0, 0, 0, 0, 0]), enc.encode(xmp));
  const typeAndData = concat(enc.encode("iTXt"), data);
  const chunk = concat(new Uint8Array(u32(data.length)), typeAndData, new Uint8Array(u32(crc32(typeAndData))));
  const i = chunks.findIndex((c) => c.type === "IHDR");
  if (i !== 0) throw new Error("The PNG file is damaged.");
  return concat(new Uint8Array(PNG_SIG), chunks[0].raw, chunk, ...chunks.slice(1).map((c) => c.raw));
}

/** A JPEG with the XMP in an APP1 segment right after the start marker (any earlier XMP segment is dropped). */
export function addJpegXmp(bytes, xmp) {
  if (!isJpeg(bytes)) throw new Error("Not a JPEG file.");
  const payload = concat(enc.encode(XMP_JPEG_NS), enc.encode(xmp));
  if (payload.length + 2 > 0xffff) throw new Error("The disclosure is too long for a JPEG file.");
  const segment = concat(new Uint8Array([0xff, 0xe1, ((payload.length + 2) >> 8) & 255, (payload.length + 2) & 255]), payload);
  // Drop an existing XMP APP1 among the leading segments.
  const kept = [];
  let at = 2;
  while (at + 4 <= bytes.length && bytes[at] === 0xff && bytes[at + 1] >= 0xe0 && bytes[at + 1] <= 0xef) {
    const len = (bytes[at + 2] << 8) | bytes[at + 3];
    const seg = bytes.subarray(at, at + 2 + len);
    const isXmp = bytes[at + 1] === 0xe1 && dec.decode(seg.subarray(4, 4 + XMP_JPEG_NS.length)) === XMP_JPEG_NS;
    if (!isXmp) kept.push(seg);
    at += 2 + len;
  }
  return concat(new Uint8Array([0xff, 0xd8]), ...kept, segment, bytes.subarray(at));
}

/** The image with the disclosure written in, whichever of PNG or JPEG it is. */
export function addDisclosure(bytes, xmp) {
  if (isPng(bytes)) return { bytes: addPngXmp(bytes, xmp), mime: "image/png", ext: "png" };
  if (isJpeg(bytes)) return { bytes: addJpegXmp(bytes, xmp), mime: "image/jpeg", ext: "jpg" };
  throw new Error("Only PNG and JPEG files can carry the disclosure.");
}

/** The XMP text in a PNG or JPEG file, or null (for checks and tests). */
export function readXmp(bytes) {
  const text = dec.decode(bytes);
  const start = text.indexOf("<x:xmpmeta");
  const end = text.indexOf("</x:xmpmeta>");
  return start >= 0 && end > start ? text.slice(start, end + "</x:xmpmeta>".length) : null;
}
