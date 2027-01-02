// Image export (Section 16): download a generated image as PNG, JPEG or WebP at its generated size.
// The original file is handed over untouched when it's already in the chosen format; otherwise the
// browser re-encodes it. The helpers at the top are pure; convertImage() runs only in the browser.

export const EXPORT_FORMATS = {
  png: { label: "PNG", mime: "image/png", ext: "png" },
  jpeg: { label: "JPEG", mime: "image/jpeg", ext: "jpg", quality: 0.92 },
  webp: { label: "WebP", mime: "image/webp", ext: "webp", quality: 0.92 },
};

/** The largest image handed to the browser for export (it travels as base64, a third larger). */
export const EXPORT_MAX_BYTES = 15 * 1024 * 1024;

/** Browser only: turn the server's { mime, base64 } answer back into a Blob. */
export function blobFromBase64({ mime, base64 }) {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new Blob([bytes], { type: mime });
}

/** The file name for an export: the asset's name with the chosen format's extension. */
export function exportFileName(name, format) {
  const f = EXPORT_FORMATS[format];
  const base = String(name ?? "").replace(/\.[a-z0-9]{2,5}$/i, "").trim() || "image";
  return `${base}.${f.ext}`;
}

/** True when the original file can be handed over as it is. */
export const isSameFormat = (mime, format) => String(mime ?? "").toLowerCase() === EXPORT_FORMATS[format]?.mime;

/** The formats offered for an asset made by this model (none when the model has no image export). */
export const exportFormatsFor = (model) => (model?.capabilities?.exportFormats ?? []).filter((f) => Object.hasOwn(EXPORT_FORMATS, f));

/**
 * Browser only: re-encode an image Blob into the chosen format at its full size.
 * JPEG has no transparency, so transparent areas become white rather than black.
 * Rejects with a plain message when the browser can't write that format (some can't write WebP).
 */
export async function convertImage(blob, format) {
  const f = EXPORT_FORMATS[format];
  if (!f) throw new Error("Choose PNG, JPEG or WebP.");
  if (isSameFormat(blob.type, format)) return blob;
  const bitmap = await createImageBitmap(blob);
  try {
    const canvas = document.createElement("canvas");
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext("2d");
    if (format === "jpeg") {
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, canvas.width, canvas.height);
    }
    ctx.drawImage(bitmap, 0, 0);
    const out = await new Promise((resolve) => canvas.toBlob(resolve, f.mime, f.quality));
    // A browser that can't write the format silently returns a PNG instead.
    if (!out || out.type !== f.mime) throw new Error(`This browser can't save ${f.label} files. Choose another format, or try Chrome, Edge or Firefox.`);
    return out;
  } finally {
    bitmap.close?.();
  }
}

/** Browser only: save a Blob under a file name. */
export function saveBlob(blob, fileName) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
