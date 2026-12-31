// Server functions for briefs, the asset library and collections. Same rules as server-fns.js:
// sign-in required, input validated, workspace role checked, every record confirmed to belong
// to the workspace before the service role touches it.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireUser } from "@/lib/auth-middleware";
import { findBannedTerms } from "@/lib/brand-check";
import { MAX_UPLOAD_BYTES, cleanFileName, detectFileType, sha256Hex } from "@/lib/file-types";
import { AccessError, CAN, getOwned, normalizeEmail, requireWorkspaceRole } from "@/lib/workspace.server";

const id = z.string().min(1).max(100);
const APPROVERS = ["owner", "admin", "reviewer"];
const PREVIEW_SECONDS = 3600;
const DOWNLOAD_SECONDS = 300;

const pick = (record, fields) => Object.fromEntries(fields.map((f) => [f, record[f] ?? null]));
const core = (context) => context.getBase44().asServiceRole.integrations.Core;

// ───────────────────────────── briefs ─────────────────────────────

export const BRIEF_FORMATS = ["image", "video", "audio", "music", "ad", "social_post", "short_film", "translation"];
const BRIEF_FIELDS = ["id", "project_id", "version", "goal", "audience", "formats", "duration_seconds", "style", "deliverables", "checkpoints", "approved_by", "approved_at", "created_date", "updated_date"];

async function brandRules(entities, project) {
  if (!project.brand_id) return null;
  const brand = await entities.Brand.get(project.brand_id).catch(() => null);
  if (!brand || brand.tenant_id !== project.tenant_id) return null;
  return { name: brand.name, banned_terms: brand.banned_terms ?? [], required_disclaimers: brand.required_disclaimers ?? [] };
}

const briefTexts = (b) => [b.goal, b.audience, b.style, ...(b.deliverables ?? []).map((d) => d.notes)];

/** All versions of a project's brief, newest first, plus the brand rules it is checked against. */
export const getBriefs = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, projectId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace, membership } = await requireWorkspaceRole(context, data.tenantId);
    const project = await getOwned(entities, "Project", data.projectId, workspace.id);
    const [briefs, brand] = await Promise.all([
      entities.Brief.filter({ tenant_id: workspace.id, project_id: project.id }, "-version", 50),
      brandRules(entities, project),
    ]);
    const latest = briefs[0];
    return {
      briefs: briefs.map((b) => pick(b, BRIEF_FIELDS)),
      brand,
      warnings: latest && brand ? findBannedTerms(briefTexts(latest), brand.banned_terms) : [],
      canEdit: CAN.edit.includes(membership.role),
      canApprove: APPROVERS.includes(membership.role),
    };
  });

const deliverable = z.object({
  format: z.enum(BRIEF_FORMATS),
  quantity: z.number().int().min(1).max(100),
  aspect_ratio: z.enum(["1:1", "4:5", "9:16", "16:9", "any"]).default("any"),
  notes: z.string().trim().max(500).default(""),
});

const briefInput = z.object({
  goal: z.string().trim().min(1, "Describe the goal.").max(2000),
  audience: z.string().trim().max(1000).default(""),
  formats: z.array(z.enum(BRIEF_FORMATS)).max(BRIEF_FORMATS.length).default([]),
  duration_seconds: z.number().int().min(1).max(7200).nullable().default(null),
  style: z.string().trim().max(2000).default(""),
  deliverables: z.array(deliverable).max(30).default([]),
  checkpoints: z.array(z.string().trim().min(1).max(80)).max(10).default([]),
});

/**
 * Saves the brief. A draft (unapproved) latest version is updated in place; once a version is
 * approved it is never changed, and saving creates the next version, which needs approval again.
 */
export const saveBrief = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, projectId: id, expectedVersion: z.number().int().min(0), brief: briefInput }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.edit);
    const project = await getOwned(entities, "Project", data.projectId, workspace.id);
    const [latest] = await entities.Brief.filter({ tenant_id: workspace.id, project_id: project.id }, "-version", 1);
    const currentVersion = latest?.version ?? 0;
    if (currentVersion !== data.expectedVersion) {
      throw new AccessError("Someone else changed this brief while you were editing. Reload to see their version.", 409);
    }
    let saved;
    if (latest && !latest.approved_at) {
      saved = await entities.Brief.update(latest.id, data.brief);
    } else {
      saved = await entities.Brief.create({
        tenant_id: workspace.id,
        project_id: project.id,
        version: currentVersion + 1,
        ...data.brief,
        approved_by: null,
        approved_at: null,
      });
    }
    const brand = await brandRules(entities, project);
    return { id: saved.id, version: saved.version ?? currentVersion + 1, warnings: brand ? findBannedTerms(briefTexts(data.brief), brand.banned_terms) : [] };
  });

/** Approve the latest draft. Approved versions are locked. */
export const approveBrief = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, briefId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, APPROVERS);
    const brief = await getOwned(entities, "Brief", data.briefId, workspace.id);
    if (brief.approved_at) throw new AccessError("This version is already approved.", 409);
    const [latest] = await entities.Brief.filter({ tenant_id: workspace.id, project_id: brief.project_id }, "-version", 1);
    if (latest?.id !== brief.id) throw new AccessError("Only the newest version can be approved.", 409);
    await entities.Brief.update(brief.id, { approved_by: normalizeEmail(context.user.email), approved_at: new Date().toISOString() });
    return { ok: true };
  });

// ───────────────────────────── assets ─────────────────────────────

const ASSET_FIELDS = ["id", "project_id", "name", "type", "mime_type", "size_bytes", "width", "height", "duration_seconds", "status", "tags", "favourite", "provenance", "licence_id", "created_date"];
const ASSET_TYPES = ["image", "video", "audio", "text", "font", "other"];

/** A short-lived link to a private file, or null if the storage service can't make one right now. */
async function signedUrl(context, asset, seconds) {
  if (!asset.storage_key) return null;
  try {
    const { signed_url } = await core(context).CreateFileSignedUrl({ file_uri: asset.storage_key, expires_in: seconds });
    return signed_url;
  } catch (error) {
    console.error("signed url failed", error?.status ?? error?.message);
    return null;
  }
}

/** The library: newest first, with filters. Images and videos come with preview links valid for an hour. */
export const listAssets = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .validator(
    z.object({
      tenantId: id,
      projectId: id.optional(),
      collectionId: id.optional(),
      type: z.enum(ASSET_TYPES).optional(),
      favourites: z.boolean().default(false),
      search: z.string().trim().max(100).default(""),
    }),
  )
  .handler(async ({ data, context }) => {
    const { entities, workspace, membership } = await requireWorkspaceRole(context, data.tenantId);
    const query = { tenant_id: workspace.id, status: "ready" };
    if (data.projectId) query.project_id = (await getOwned(entities, "Project", data.projectId, workspace.id)).id;
    if (data.type) query.type = data.type;
    if (data.favourites) query.favourite = true;

    const [rows, collections, projects] = await Promise.all([
      entities.Asset.filter(query, "-created_date", 500),
      entities.Collection.filter({ tenant_id: workspace.id }, "name", 200),
      entities.Project.filter({ tenant_id: workspace.id }, "name", 200),
    ]);
    let assets = rows;
    if (data.collectionId) {
      const collection = collections.find((c) => c.id === data.collectionId);
      if (!collection) throw new AccessError("Collection not found.", 404);
      const inCollection = new Set(collection.asset_ids ?? []);
      assets = assets.filter((a) => inCollection.has(a.id));
    }
    if (data.search) {
      const q = data.search.toLowerCase();
      assets = assets.filter((a) => a.name?.toLowerCase().includes(q) || (a.tags ?? []).some((t) => t.toLowerCase().includes(q)));
    }
    const total = assets.length;
    assets = assets.slice(0, 60);
    const previews = await Promise.all(assets.map((a) => (a.type === "image" || a.type === "video" ? signedUrl(context, a, PREVIEW_SECONDS) : null)));
    return {
      assets: assets.map((a, i) => ({ ...pick(a, ASSET_FIELDS), preview_url: previews[i] })),
      total,
      collections: collections.map((c) => ({ id: c.id, name: c.name, asset_ids: c.asset_ids ?? [] })),
      projects: projects.filter((p) => p.status !== "archived").map((p) => ({ id: p.id, name: p.name })),
      canEdit: CAN.edit.includes(membership.role),
    };
  });

const formString = (form, key) => {
  const v = form.get(key);
  return typeof v === "string" && v !== "" ? v : undefined;
};
const formNumber = (form, key) => {
  const v = Number(formString(form, key));
  return Number.isFinite(v) && v > 0 ? v : undefined;
};
const uploadFields = z.object({
  tenantId: id,
  projectId: id.optional(),
  width: z.number().int().max(100_000).optional(),
  height: z.number().int().max(100_000).optional(),
  duration_seconds: z.number().max(86_400).optional(),
});

/**
 * Upload one file (multipart form). The server checks the real file type from its bytes, refuses
 * duplicates within the workspace, stores the file privately and records the asset.
 */
export const uploadAsset = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator((form) => {
    if (!(form instanceof FormData)) throw new Error("Expected a file upload.");
    const file = form.get("file");
    if (!(file instanceof File)) throw new Error("No file was sent.");
    const fields = uploadFields.parse({
      tenantId: formString(form, "tenantId"),
      projectId: formString(form, "projectId"),
      width: formNumber(form, "width") && Math.round(formNumber(form, "width")),
      height: formNumber(form, "height") && Math.round(formNumber(form, "height")),
      duration_seconds: formNumber(form, "duration_seconds"),
    });
    return { ...fields, file };
  })
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.edit);
    if (data.projectId) await getOwned(entities, "Project", data.projectId, workspace.id);
    const { file } = data;
    const name = cleanFileName(file.name);
    if (file.size === 0) throw new AccessError(`"${name}" is empty.`, 400);
    if (file.size > MAX_UPLOAD_BYTES) throw new AccessError(`"${name}" is larger than ${MAX_UPLOAD_BYTES / 1024 / 1024} MB.`, 413);

    const buffer = await file.arrayBuffer();
    const kind = detectFileType(new Uint8Array(buffer, 0, Math.min(64, buffer.byteLength)));
    if (!kind) throw new AccessError(`"${name}" isn't a supported image, video, audio or font file.`, 415);

    const checksum = await sha256Hex(buffer);
    const [existing] = await entities.Asset.filter({ tenant_id: workspace.id, checksum, status: "ready" }, "-created_date", 1);
    if (existing) return { id: existing.id, duplicate: true, name: existing.name };

    const email = normalizeEmail(context.user.email);
    const stored = new File([buffer], `${checksum.slice(0, 16)}.${kind.ext}`, { type: kind.mime });
    const { file_uri } = await core(context).UploadPrivateFile({ file: stored });
    const asset = await entities.Asset.create({
      tenant_id: workspace.id,
      project_id: data.projectId ?? null,
      name,
      type: kind.type,
      storage_key: file_uri,
      mime_type: kind.mime,
      size_bytes: file.size,
      checksum,
      width: kind.type === "image" || kind.type === "video" ? (data.width ?? null) : null,
      height: kind.type === "image" || kind.type === "video" ? (data.height ?? null) : null,
      duration_seconds: kind.type === "video" || kind.type === "audio" ? (data.duration_seconds ?? null) : null,
      // No malware scanner is connected yet (docs/BLOCKERS.md); only checked media and font types are accepted.
      status: "ready",
      tags: [],
      favourite: false,
      provenance: { source: "upload", uploaded_by: email },
    });
    return { id: asset.id, duplicate: false, name };
  });

const tag = z.string().trim().min(1).max(40);

export const updateAsset = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(
    z.object({
      tenantId: id,
      assetId: id,
      changes: z
        .object({
          name: z.string().trim().min(1).max(200),
          tags: z.array(tag).max(30),
          favourite: z.boolean(),
          project_id: id.nullable(),
        })
        .partial(),
    }),
  )
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.edit);
    const asset = await getOwned(entities, "Asset", data.assetId, workspace.id);
    if (asset.status !== "ready") throw new AccessError("Not found.", 404);
    if (data.changes.project_id) await getOwned(entities, "Project", data.changes.project_id, workspace.id);
    const changes = { ...data.changes };
    if (changes.tags) changes.tags = [...new Set(changes.tags.map((t) => t.toLowerCase()))];
    await entities.Asset.update(asset.id, changes);
    return { ok: true };
  });

/** Moves an asset to the bin: hidden everywhere and removed from collections. The stored file is kept for now. */
export const deleteAsset = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, assetId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.edit);
    const asset = await getOwned(entities, "Asset", data.assetId, workspace.id);
    await entities.Asset.update(asset.id, { status: "deleted", deleted_at: new Date().toISOString() });
    const collections = await entities.Collection.filter({ tenant_id: workspace.id }, "name", 200);
    await Promise.all(
      collections
        .filter((c) => (c.asset_ids ?? []).includes(asset.id))
        .map((c) => entities.Collection.update(c.id, { asset_ids: c.asset_ids.filter((x) => x !== asset.id) })),
    );
    return { ok: true };
  });

/** A download link that works for five minutes. Every member can download. */
export const getAssetLink = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, assetId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId);
    const asset = await getOwned(entities, "Asset", data.assetId, workspace.id);
    if (asset.status !== "ready") throw new AccessError("Not found.", 404);
    const url = await signedUrl(context, asset, DOWNLOAD_SECONDS);
    if (!url) throw new AccessError("The file can't be opened right now. Please try again.", 503);
    return { url, expires_in: DOWNLOAD_SECONDS };
  });

// ───────────────────────────── collections ─────────────────────────────

export const createCollection = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, name: z.string().trim().min(1).max(80) }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.edit);
    const existing = await entities.Collection.filter({ tenant_id: workspace.id }, "name", 201);
    if (existing.length >= 200) throw new AccessError("A workspace can have up to 200 collections.");
    if (existing.some((c) => c.name.toLowerCase() === data.name.toLowerCase())) throw new AccessError("A collection with this name already exists.", 409);
    const c = await entities.Collection.create({ tenant_id: workspace.id, name: data.name, asset_ids: [] });
    return { id: c.id };
  });

export const deleteCollection = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, collectionId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.edit);
    await getOwned(entities, "Collection", data.collectionId, workspace.id);
    await entities.Collection.delete(data.collectionId);
    return { ok: true };
  });

/** Add an asset to or remove it from a collection. Deleting a collection never deletes its assets. */
export const setInCollection = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, collectionId: id, assetId: id, included: z.boolean() }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.edit);
    const collection = await getOwned(entities, "Collection", data.collectionId, workspace.id);
    const asset = await getOwned(entities, "Asset", data.assetId, workspace.id);
    const ids = new Set(collection.asset_ids ?? []);
    if (data.included) {
      if (ids.size >= 1000) throw new AccessError("A collection can hold up to 1,000 assets.");
      ids.add(asset.id);
    } else ids.delete(asset.id);
    await entities.Collection.update(collection.id, { asset_ids: [...ids] });
    return { ok: true };
  });
