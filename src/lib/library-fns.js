// Server functions for briefs, the asset library and collections. Same rules as server-fns.js:
// sign-in required, input validated, workspace role checked, every record confirmed to belong
// to the workspace before the service role touches it.
import { createServerFn } from "@tanstack/react-start";
import { logActivity } from "@/lib/activity.server";
import { z } from "zod";
import { requireUser } from "@/lib/auth-middleware";
import { findBannedTerms } from "@/lib/brand-check";
import { detectFileType } from "@/lib/file-types";
import { EXPORT_MAX_BYTES } from "@/lib/image-export";
import { isEvidence, signedUrl, storeUpload } from "@/lib/uploads.server";
import { AccessError, CAN, getOwned, normalizeEmail, requireWorkspaceRole } from "@/lib/workspace.server";

const id = z.string().min(1).max(100);
const APPROVERS = ["owner", "admin", "reviewer"];
const PREVIEW_SECONDS = 3600;
const DOWNLOAD_SECONDS = 300;

const pick = (record, fields) => Object.fromEntries(fields.map((f) => [f, record[f] ?? null]));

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
    await logActivity({ context, entities, tenantId: workspace.id, action: "brief.save", target: { type: "project", id: project.id, name: project.name }, detail: { version: saved.version ?? currentVersion + 1 } });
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
    const project = await entities.Project.get(brief.project_id).catch(() => null);
    await logActivity({ context, entities, tenantId: workspace.id, action: "brief.approve", target: { type: "project", id: brief.project_id, name: project?.name }, detail: { version: brief.version } });
    return { ok: true };
  });

// ───────────────────────────── assets ─────────────────────────────

const ASSET_FIELDS = ["id", "project_id", "name", "type", "mime_type", "size_bytes", "width", "height", "duration_seconds", "status", "tags", "favourite", "provenance", "licence_id", "created_date"];
const ASSET_TYPES = ["image", "video", "audio", "text", "font", "other"];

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

    const [rows, collections, projects, licences] = await Promise.all([
      entities.Asset.filter(query, "-created_date", 500),
      entities.Collection.filter({ tenant_id: workspace.id }, "name", 200),
      entities.Project.filter({ tenant_id: workspace.id }, "name", 200),
      entities.Licence.filter({ tenant_id: workspace.id }, "name", 500),
    ]);
    let assets = rows.filter((a) => !isEvidence(a));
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
      licences: licences.map((l) => ({ id: l.id, name: l.name || l.type, type: l.type, commercial_use: !!l.commercial_use, attribution_required: !!l.attribution_required, attribution_text: l.attribution_text ?? null, expires_at: l.expires_at ?? null })),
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
    const { asset, duplicate } = await storeUpload(context, entities, workspace, data.file, {
      projectId: data.projectId ?? null,
      dims: { width: data.width, height: data.height, duration_seconds: data.duration_seconds },
    });
    if (!duplicate) await logActivity({ context, entities, tenantId: workspace.id, action: "asset.upload", target: { type: "asset", id: asset.id, name: asset.name }, detail: { type: asset.type, size_bytes: asset.size_bytes } });
    return { id: asset.id, duplicate, name: asset.name };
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
          licence_id: id.nullable(),
        })
        .partial(),
    }),
  )
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.edit);
    const asset = await getOwned(entities, "Asset", data.assetId, workspace.id);
    if (asset.status !== "ready" || isEvidence(asset)) throw new AccessError("Not found.", 404);
    if (data.changes.licence_id) await getOwned(entities, "Licence", data.changes.licence_id, workspace.id);
    if (data.changes.project_id) await getOwned(entities, "Project", data.changes.project_id, workspace.id);
    const changes = { ...data.changes };
    if (changes.tags) changes.tags = [...new Set(changes.tags.map((t) => t.toLowerCase()))];
    await entities.Asset.update(asset.id, changes);
    const changed = Object.keys(changes).filter((k) => k !== "favourite" && JSON.stringify(changes[k]) !== JSON.stringify(asset[k] ?? null));
    if (changed.length) await logActivity({ context, entities, tenantId: workspace.id, action: "asset.update", target: { type: "asset", id: asset.id, name: changes.name ?? asset.name }, detail: { changed: changed.join(", ") } });
    return { ok: true };
  });

/** Moves an asset to the bin: hidden everywhere and removed from collections. The stored file is kept for now. */
export const deleteAsset = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, assetId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.edit);
    const asset = await getOwned(entities, "Asset", data.assetId, workspace.id);
    if (isEvidence(asset)) throw new AccessError("Consent documents are kept with their consent record and can't be deleted here.", 409);
    await entities.Asset.update(asset.id, { status: "deleted", deleted_at: new Date().toISOString() });
    const collections = await entities.Collection.filter({ tenant_id: workspace.id }, "name", 200);
    await Promise.all(
      collections
        .filter((c) => (c.asset_ids ?? []).includes(asset.id))
        .map((c) => entities.Collection.update(c.id, { asset_ids: c.asset_ids.filter((x) => x !== asset.id) })),
    );
    await logActivity({ context, entities, tenantId: workspace.id, action: "asset.delete", target: { type: "asset", id: asset.id, name: asset.name } });
    return { ok: true };
  });

/** A download link that works for five minutes. Every member can download. */
export const getAssetLink = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, assetId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId);
    const asset = await getOwned(entities, "Asset", data.assetId, workspace.id);
    if (asset.status !== "ready" || isEvidence(asset)) throw new AccessError("Not found.", 404);
    const url = await signedUrl(context, asset, DOWNLOAD_SECONDS);
    if (!url) throw new AccessError("The file can't be opened right now. Please try again.", 503);
    return { url, expires_in: DOWNLOAD_SECONDS };
  });

/**
 * An image's bytes, for saving as PNG, JPEG or WebP in the browser (Section 16). Read through the
 * server so the browser never depends on the storage host allowing cross-site reads. Every member can
 * download, as with getAssetLink. Images only, and at most EXPORT_MAX_BYTES.
 */
export const getImageForExport = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, assetId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId);
    const asset = await getOwned(entities, "Asset", data.assetId, workspace.id);
    if (asset.status !== "ready" || isEvidence(asset) || asset.type !== "image") throw new AccessError("Not found.", 404);
    const tooBig = new AccessError(`This image is over ${EXPORT_MAX_BYTES / 1024 / 1024} MB, so it can only be downloaded as it is, from the asset library.`, 413);
    if ((asset.size_bytes ?? 0) > EXPORT_MAX_BYTES) throw tooBig;
    const url = await signedUrl(context, asset, DOWNLOAD_SECONDS);
    const res = url ? await fetch(url, { signal: AbortSignal.timeout(60_000) }).catch(() => null) : null;
    if (!res?.ok) throw new AccessError("The file can't be opened right now. Please try again.", 503);
    const buf = await res.arrayBuffer();
    if (buf.byteLength > EXPORT_MAX_BYTES) throw tooBig;
    const kind = detectFileType(new Uint8Array(buf, 0, Math.min(64, buf.byteLength)));
    if (kind?.type !== "image") throw new AccessError("This file isn't an image.", 415);
    const bytes = new Uint8Array(buf);
    let bin = "";
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return { name: asset.name, mime: kind.mime, base64: btoa(bin) };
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
    await logActivity({ context, entities, tenantId: workspace.id, action: "collection.create", target: { type: "collection", id: c.id, name: c.name } });
    return { id: c.id };
  });

export const deleteCollection = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, collectionId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.edit);
    const collection = await getOwned(entities, "Collection", data.collectionId, workspace.id);
    await entities.Collection.delete(data.collectionId);
    await logActivity({ context, entities, tenantId: workspace.id, action: "collection.delete", target: { type: "collection", id: collection.id, name: collection.name } });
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
    if (isEvidence(asset)) throw new AccessError("Not found.", 404);
    const ids = new Set(collection.asset_ids ?? []);
    if (data.included) {
      if (ids.size >= 1000) throw new AccessError("A collection can hold up to 1,000 assets.");
      ids.add(asset.id);
    } else ids.delete(asset.id);
    await entities.Collection.update(collection.id, { asset_ids: [...ids] });
    return { ok: true };
  });
