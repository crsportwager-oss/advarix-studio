// Server-only: store an uploaded file privately and record it as an Asset. Used by the asset
// library and by consent documents. The caller has already checked the workspace role.
import { MAX_UPLOAD_BYTES, UPLOADS_PER_HOUR, cleanFileName, detectFileType, sha256Hex, uploadRateBlocked } from "@/lib/file-types";
import { AccessError, normalizeEmail } from "@/lib/workspace.server";
import { ScreenError, screenImage } from "@/lib/moderation";
import { moderation } from "@/lib/moderation.server";

export const EVIDENCE_SOURCE = "consent_evidence";

/** Consent documents hold personal data: they never appear in the library and only owners and admins open them. */
export const isEvidence = (asset) => asset?.provenance?.source === EVIDENCE_SOURCE;

/** A short-lived link to a private file, or null if the storage service can't make one right now. */
export async function signedUrl(context, asset, seconds) {
  if (!asset?.storage_key) return null;
  try {
    const { signed_url } = await context.getBase44().asServiceRole.integrations.Core.CreateFileSignedUrl({ file_uri: asset.storage_key, expires_in: seconds });
    return signed_url;
  } catch (error) {
    console.error("signed url failed", error?.status ?? error?.message);
    return null;
  }
}

/**
 * Checks the file (real type from its bytes, size), skips exact duplicates in the workspace,
 * stores it privately and creates the Asset. Returns { asset, duplicate }.
 */
export async function storeUpload(context, entities, workspace, file, { projectId = null, dims = {}, source = "upload", allowDocuments = false, provenance = {}, tags = [], maxBytes = MAX_UPLOAD_BYTES } = {}) {
  const name = cleanFileName(file.name);
  if (file.size === 0) throw new AccessError(`"${name}" is empty.`, 400);
  if (file.size > maxBytes) throw new AccessError(`"${name}" is larger than ${Math.round(maxBytes / 1024 / 1024)} MB.`, 413);

  const buffer = await file.arrayBuffer();
  const kind = detectFileType(new Uint8Array(buffer, 0, Math.min(64, buffer.byteLength)), { allowDocuments });
  if (!kind) {
    throw new AccessError(allowDocuments ? `"${name}" must be a PDF or a photo (JPEG, PNG or WebP).` : `"${name}" isn't a supported image, video, audio or font file.`, 415);
  }

  const checksum = await sha256Hex(buffer);
  const sameFile = await entities.Asset.filter({ tenant_id: workspace.id, checksum, status: "ready" }, "-created_date", 5);
  const existing = sameFile.find((a) => (source === EVIDENCE_SOURCE) === isEvidence(a));
  if (existing) return { asset: existing, duplicate: true };

  if (source !== "generated") {
    const since = new Date(Date.now() - 3600_000).toISOString();
    const recent = await entities.Asset.filter({ tenant_id: workspace.id, created_date: { $gte: since } }, "-created_date", UPLOADS_PER_HOUR * 2);
    if (uploadRateBlocked(recent)) throw new AccessError(`This workspace has uploaded ${UPLOADS_PER_HOUR} files in the last hour. Wait a little and try again.`, 429);
  }
  // The safety check (Section 30): images are checked before anything is stored. A generated image that
  // fails keeps its ScreenError, so the job is settled as a policy block or a technical failure.
  if (kind.type === "image") {
    try {
      await screenImage({ client: moderation(), bytes: buffer, mime: kind.mime, source, tenantId: workspace.id });
    } catch (error) {
      if (error instanceof ScreenError && source !== "generated") throw new AccessError(`"${name}": ${error.message}`, error.status);
      throw error;
    }
  }
  const stored = new File([buffer], `${checksum.slice(0, 16)}.${kind.ext}`, { type: kind.mime });
  const { file_uri } = await context.getBase44().asServiceRole.integrations.Core.UploadPrivateFile({ file: stored });
  const visual = kind.type === "image" || kind.type === "video";
  const timed = kind.type === "video" || kind.type === "audio";
  const asset = await entities.Asset.create({
    tenant_id: workspace.id,
    project_id: projectId,
    name,
    type: kind.type,
    storage_key: file_uri,
    mime_type: kind.mime,
    size_bytes: file.size,
    checksum,
    width: visual ? (dims.width ?? null) : null,
    height: visual ? (dims.height ?? null) : null,
    duration_seconds: timed ? (dims.duration_seconds ?? null) : null,
    // No malware scanner is connected yet (docs/BLOCKERS.md); only checked file types are accepted.
    status: "ready",
    tags,
    favourite: false,
    // The background run has no signed-in user: it passes uploaded_by (who approved the job).
    provenance: { ...provenance, source, uploaded_by: provenance.uploaded_by ?? normalizeEmail(context.user?.email ?? "") },
  });
  return { asset, duplicate: false };
}
