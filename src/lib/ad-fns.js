// Server functions for the ad builder. Every member can see a project's ads; owners, admins and editors
// can build them and download ad sheets. No provider is called and no credits are used. Before a sheet is
// downloaded, every check runs again here, including rights: an uploaded file needs a licence that allows
// commercial use, and a generated file showing a person needs their consent for advertising.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { logActivity } from "@/lib/activity.server";
import { AD_LIMITS, AD_PLATFORMS, CTAS, adSheet, adSheetName, checkAdFor, creativeRights } from "@/lib/ad-specs";
import { requireUser } from "@/lib/auth-middleware";
import { isEvidence, signedUrl } from "@/lib/uploads.server";
import { AccessError, CAN, getOwned, normalizeEmail, requireWorkspaceRole } from "@/lib/workspace.server";

const id = z.string().min(1).max(100);
const PREVIEW_SECONDS = 3600;
// Links in a downloaded ad sheet: long enough to upload the files the same day.
const SHEET_LINK_SECONDS = 24 * 3600;

const text = (max) => z.string().max(max).default("");
const adInput = z.object({
  name: z.string().trim().min(1, "Give the ad a name.").max(AD_LIMITS.NAME),
  platforms: z.array(z.enum(Object.keys(AD_PLATFORMS))).max(3).default([]),
  primary_text: text(AD_LIMITS.PRIMARY),
  headline: text(AD_LIMITS.HEADLINE),
  long_headline: text(AD_LIMITS.LONG_HEADLINE),
  description: text(AD_LIMITS.DESCRIPTION),
  business_name: text(AD_LIMITS.BUSINESS),
  cta: z.enum(Object.keys(CTAS)).nullable().default(null),
  destination_url: text(AD_LIMITS.URL),
  asset_ids: z.array(id).max(AD_LIMITS.MAX_CREATIVES).default([]),
});

const adView = (a) => ({
  id: a.id, name: a.name, platforms: a.platforms ?? [], primary_text: a.primary_text ?? "", headline: a.headline ?? "",
  long_headline: a.long_headline ?? "", description: a.description ?? "", business_name: a.business_name ?? "",
  cta: a.cta ?? null, destination_url: a.destination_url ?? "", asset_ids: a.asset_ids ?? [],
  created_by_email: a.created_by_email ?? null, updated_date: a.updated_date ?? a.created_date, last_exported_at: a.last_exported_at ?? null,
});

/** Whether each asset may be used in an ad: { ok } or { ok: false, reason }. */
async function rightsFor(entities, workspaceId, assets, now = Date.now()) {
  const [licences, consents] = await Promise.all([
    entities.Licence.filter({ tenant_id: workspaceId }, "-created_date", 500),
    entities.ConsentRecord.filter({ tenant_id: workspaceId }, "-created_date", 500),
  ]);
  const licenceById = new Map(licences.filter((l) => l.tenant_id === workspaceId).map((l) => [l.id, l]));
  const consentById = new Map(consents.filter((c) => c.tenant_id === workspaceId).map((c) => [c.id, c]));
  return new Map(assets.map((a) => [a.id, creativeRights(a, { licence: a.licence_id ? licenceById.get(a.licence_id) ?? null : null, consentById }, now)]));
}

/** A project's images and videos that can go in an ad, with their size, rights and a preview link. */
async function creativesOf(context, entities, workspaceId, projectId, linkSeconds = PREVIEW_SECONDS) {
  const assets = (await entities.Asset.filter({ tenant_id: workspaceId, project_id: projectId }, "-created_date", 500))
    .filter((a) => a.tenant_id === workspaceId && !a.deleted_at && !isEvidence(a) && a.status === "ready" && (a.type === "image" || a.type === "video"));
  const [rights, links] = await Promise.all([
    rightsFor(entities, workspaceId, assets),
    Promise.all(assets.map((a) => signedUrl(context, a, linkSeconds).catch(() => null))),
  ]);
  return assets.map((a, i) => ({
    id: a.id, name: a.name, type: a.type, width: a.width ?? null, height: a.height ?? null,
    duration_seconds: a.duration_seconds ?? null, size_bytes: a.size_bytes ?? null,
    generated: Boolean(a.provenance?.job_id), rights: rights.get(a.id), preview_url: links[i],
  }));
}

const bannedTermsOf = async (entities, workspaceId, project) => {
  if (!project.brand_id) return [];
  const brand = await entities.Brand.get(project.brand_id).catch(() => null);
  return brand?.tenant_id === workspaceId ? brand.banned_terms ?? [] : [];
};

/** The project's ads, the files they can use, and the brand's banned words for the live checks. */
export const listAds = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, projectId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace, membership } = await requireWorkspaceRole(context, data.tenantId);
    const project = await getOwned(entities, "Project", data.projectId, workspace.id);
    const [ads, creatives, bannedTerms] = await Promise.all([
      entities.Ad.filter({ tenant_id: workspace.id, project_id: project.id }, "-updated_date", AD_LIMITS.MAX_ADS),
      creativesOf(context, entities, workspace.id, project.id),
      bannedTermsOf(entities, workspace.id, project),
    ]);
    return {
      ads: ads.filter((a) => a.tenant_id === workspace.id).map(adView),
      creatives,
      bannedTerms,
      businessName: workspace.name ?? "",
      canEdit: CAN.edit.includes(membership.role),
    };
  });

/** Create or update an ad. Saving is allowed with problems outstanding; the download checks everything. */
export const saveAd = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, projectId: id, adId: id.nullable().default(null), ad: adInput }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.edit);
    const project = await getOwned(entities, "Project", data.projectId, workspace.id);
    const email = normalizeEmail(context.user.email);
    const assetIds = [...new Set(data.ad.asset_ids)];
    if (assetIds.length) {
      const usable = new Set((await creativesOf(context, entities, workspace.id, project.id)).map((a) => a.id));
      if (assetIds.some((a) => !usable.has(a))) throw new AccessError("One of the chosen files isn't a ready image or video in this project.", 400);
    }
    const fields = { ...data.ad, asset_ids: assetIds, platforms: [...new Set(data.ad.platforms)], updated_by_email: email };
    let ad;
    if (data.adId) {
      const existing = await getOwned(entities, "Ad", data.adId, workspace.id);
      if (existing.project_id !== project.id) throw new AccessError("That ad isn't part of this project.", 404);
      ad = await entities.Ad.update(existing.id, fields);
    } else {
      const count = (await entities.Ad.filter({ tenant_id: workspace.id, project_id: project.id }, "-created_date", AD_LIMITS.MAX_ADS)).length;
      if (count >= AD_LIMITS.MAX_ADS) throw new AccessError(`A project can have up to ${AD_LIMITS.MAX_ADS} ads. Delete one first.`, 400);
      ad = await entities.Ad.create({ tenant_id: workspace.id, project_id: project.id, created_by_email: email, ...fields });
    }
    await logActivity({ context, entities, tenantId: workspace.id, action: "ad.save", target: { type: "ad", id: ad.id, name: ad.name }, detail: { project_id: project.id } });
    return { ad: adView(ad) };
  });

export const deleteAd = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, adId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.edit);
    const ad = await getOwned(entities, "Ad", data.adId, workspace.id);
    await entities.Ad.delete(ad.id);
    await logActivity({ context, entities, tenantId: workspace.id, action: "ad.delete", target: { type: "ad", id: ad.id, name: ad.name }, detail: { project_id: ad.project_id } });
    return { ok: true };
  });

/**
 * The ad sheet for one platform, as CSV. Refused with the reasons while any check fails, so a sheet
 * never carries text over a platform's limit, a file that doesn't fit, or a file without the rights.
 */
export const downloadAdSheet = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, adId: id, platform: z.enum(Object.keys(AD_PLATFORMS)) }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.edit);
    const ad = await getOwned(entities, "Ad", data.adId, workspace.id);
    const project = await getOwned(entities, "Project", ad.project_id, workspace.id);
    if (!(ad.platforms ?? []).includes(data.platform)) throw new AccessError(`This ad isn't set up for ${AD_PLATFORMS[data.platform].short}.`, 400);
    const all = await creativesOf(context, entities, workspace.id, project.id, SHEET_LINK_SECONDS);
    const byId = new Map(all.map((a) => [a.id, a]));
    const chosen = (ad.asset_ids ?? []).map((a) => byId.get(a)).filter(Boolean);
    const missing = (ad.asset_ids ?? []).length - chosen.length;
    const check = checkAdFor(data.platform, ad, chosen, { bannedTerms: await bannedTermsOf(entities, workspace.id, project) });
    const errors = [...(missing ? [{ field: "creatives", message: `${missing} chosen file${missing === 1 ? " is" : "s are"} no longer available. Choose again.` }] : []), ...check.errors];
    if (errors.length) {
      const e = new AccessError(`Fix these first: ${errors.map((x) => x.message).join(" ")}`, 400);
      e.errors = errors;
      throw e;
    }
    const csv = adSheet(data.platform, ad, chosen.map((a) => ({ ...a, download_url: a.preview_url })), check);
    await entities.Ad.update(ad.id, { last_exported_at: new Date().toISOString() });
    await logActivity({ context, entities, tenantId: workspace.id, action: "ad.export", target: { type: "ad", id: ad.id, name: ad.name }, detail: { project_id: project.id, platform: data.platform } });
    return { filename: adSheetName(data.platform, ad), csv };
  });
