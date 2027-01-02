// Server functions for the ad builder. Every member can see a project's ads; owners, admins and editors
// can build them and download ad sheets. No provider is called and no credits are used. Before a sheet is
// downloaded, every check runs again here, including rights: an uploaded file needs a licence that allows
// commercial use, and a generated file showing a person needs their consent for advertising.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { logActivity } from "@/lib/activity.server";
import { AD_STYLES, adFingerprint, adText, findClaims, testimonialProblem } from "@/lib/ad-claims";
import { AD_LIMITS, AD_PLATFORMS, CTAS, adSheet, adSheetName, checkAdFor, platformSpec } from "@/lib/ad-specs";
import { adCheckOptions, adPresetsOf, bannedTermsOf, creativesOf } from "@/lib/ad-data.server";
import { claimProblem } from "@/lib/influencer-rules";
import { requireUser } from "@/lib/auth-middleware";
import { AccessError, CAN, getOwned, normalizeEmail, requireWorkspaceRole } from "@/lib/workspace.server";

const id = z.string().min(1).max(100);
// Brand approval (Section 25) is a sign-off on the ad, so editors, who build ads, can't approve their own.
const APPROVE_ROLES = ["owner", "admin", "reviewer"];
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
  style: z.enum(Object.keys(AD_STYLES)).default("social"),
  product_id: id.nullable().default(null),
  claim_ids: z.array(id).max(10).default([]),
  testimonial_ids: z.array(id).max(5).default([]),
});

const adView = (a) => ({
  id: a.id, name: a.name, platforms: a.platforms ?? [], primary_text: a.primary_text ?? "", headline: a.headline ?? "",
  long_headline: a.long_headline ?? "", description: a.description ?? "", business_name: a.business_name ?? "",
  cta: a.cta ?? null, destination_url: a.destination_url ?? "", asset_ids: a.asset_ids ?? [],
  style: a.style ?? "social", product_id: a.product_id ?? null, claim_ids: a.claim_ids ?? [], testimonial_ids: a.testimonial_ids ?? [],
  variant_group: a.variant_group ?? null, source: a.source ?? "manual",
  approval: a.approval?.at ? { at: a.approval.at, fingerprint: a.approval.fingerprint, reviewed_claims: a.approval.reviewed_claims ?? [], note: a.approval.note ?? "", current: a.approval.fingerprint === adFingerprint(a) } : null,
  created_by_email: a.created_by_email ?? null, updated_date: a.updated_date ?? a.created_date, last_exported_at: a.last_exported_at ?? null,
});

/** The project's ads, the files they can use, and the brand's banned words for the live checks. */
export const listAds = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, projectId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace, membership } = await requireWorkspaceRole(context, data.tenantId);
    const project = await getOwned(entities, "Project", data.projectId, workspace.id);
    const brandId = project.brand_id ?? null;
    const [ads, creatives, bannedTerms, products, claims, testimonials, presets] = await Promise.all([
      entities.Ad.filter({ tenant_id: workspace.id, project_id: project.id }, "-updated_date", AD_LIMITS.MAX_ADS),
      creativesOf(context, entities, workspace.id, project.id),
      bannedTermsOf(entities, workspace.id, project),
      brandId ? entities.Product.filter({ tenant_id: workspace.id, brand_id: brandId }, "name", 200) : [],
      brandId ? entities.ApprovedClaim.filter({ tenant_id: workspace.id, brand_id: brandId }, "-created_date", 200) : [],
      brandId ? entities.Testimonial.filter({ tenant_id: workspace.id, brand_id: brandId }, "-created_date", 200) : [],
      adPresetsOf(entities),
    ]);
    return {
      ads: ads.filter((a) => a.tenant_id === workspace.id).map(adView),
      creatives,
      bannedTerms,
      businessName: workspace.name ?? "",
      brandId,
      // Evidence the ad checks use, as the same records the server checks with.
      products: products.map((p) => ({ id: p.id, name: p.name, price: p.price ?? null, currency: p.currency ?? null, url: p.url ?? null })),
      claims: claims.map((c) => ({ id: c.id, brand_id: c.brand_id, claim_text: c.claim_text, evidence_asset_ids: c.evidence_asset_ids ?? [], approved_by: c.approved_by ? "yes" : null, expires_at: c.expires_at ?? null, usable: !claimProblem(c) })),
      testimonials: testimonials.map((t) => ({ id: t.id, quote: t.quote, attribution: t.attribution, product_id: t.product_id ?? null, status: t.status ?? "active", evidence_asset_id: t.evidence_asset_id ? "yes" : null, permission_confirmed_by: t.permission_confirmed_by ? "yes" : null, usable: !testimonialProblem(t) })),
      presets,
      canEdit: CAN.edit.includes(membership.role),
      canApprove: APPROVE_ROLES.includes(membership.role),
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
    // Evidence must be this workspace's, for this project's brand.
    const brandId = project.brand_id ?? null;
    const ownedFor = async (entity, ids, what) => {
      for (const x of ids) {
        const r = await getOwned(entities, entity, x, workspace.id);
        if (r.brand_id !== brandId) throw new AccessError(`That ${what} belongs to a different brand kit from this project's.`, 400);
      }
    };
    if (data.ad.product_id) await ownedFor("Product", [data.ad.product_id], "product");
    await ownedFor("ApprovedClaim", [...new Set(data.ad.claim_ids)], "claim");
    await ownedFor("Testimonial", [...new Set(data.ad.testimonial_ids)], "testimonial");
    const fields = { ...data.ad, asset_ids: assetIds, claim_ids: [...new Set(data.ad.claim_ids)], testimonial_ids: [...new Set(data.ad.testimonial_ids)], platforms: [...new Set(data.ad.platforms)], updated_by_email: email };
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
    const sending = await entities.AdPublish.filter({ tenant_id: workspace.id, ad_id: ad.id, status: "sending" }, "-created_date", 5);
    if (sending.length) {
      const where = { meta: "Meta", google: "Google Ads", tiktok: "TikTok" }[sending[0].platform ?? "meta"] ?? "an ad platform";
      throw new AccessError(`This ad is still being sent to ${where}. Delete it once sending has finished.`, 409);
    }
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
    const check = checkAdFor(data.platform, ad, chosen, await adCheckOptions(entities, workspace.id, project, ad));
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

/**
 * Brand approval of one exact version of an ad. The approver confirms they've reviewed any claim without
 * linked evidence; every other check (limits, files, rights, testimonials, the UGC label) must already
 * pass for every platform the ad is for. Any later change to the ad needs a new approval.
 */
export const approveAd = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({
    tenantId: id, adId: id,
    decision: z.enum(["approve", "withdraw"]),
    reviewedClaims: z.array(z.string().max(200)).max(20).default([]),
    note: z.string().trim().max(500).default(""),
  }))
  .handler(async ({ data, context }) => {
    const { entities, workspace, membership } = await requireWorkspaceRole(context, data.tenantId, APPROVE_ROLES);
    const ad = await getOwned(entities, "Ad", data.adId, workspace.id);
    const project = await getOwned(entities, "Project", ad.project_id, workspace.id);
    if (data.decision === "withdraw") {
      const updated = await entities.Ad.update(ad.id, { approval: null });
      await logActivity({ context, entities, tenantId: workspace.id, action: "ad.unapprove", target: { type: "ad", id: ad.id, name: ad.name }, detail: { project_id: project.id } });
      return { ad: adView(updated) };
    }
    if (!(ad.platforms ?? []).length) throw new AccessError("Choose at least one platform before approving.", 400);
    const opts = await adCheckOptions(entities, workspace.id, project, ad);
    const okClaims = opts.evidence.claims.filter((c) => c && !claimProblem(c));
    const flagged = findClaims(adText(ad), { claims: okClaims, product: opts.evidence.product }).map((c) => c.phrase);
    const reviewed = flagged.filter((p) => data.reviewedClaims.some((r) => r.toLowerCase() === p.toLowerCase()));
    const unreviewed = flagged.filter((p) => !reviewed.includes(p));
    if (unreviewed.length) {
      const e = Object.assign(new AccessError(`Review these claims first, or link evidence: ${unreviewed.map((p) => `"${p}"`).join(", ")}.`, 422), { code: "CLAIM_UNSUPPORTED" });
      throw e;
    }
    const approval = { by: membership.id, at: new Date().toISOString(), fingerprint: adFingerprint(ad), reviewed_claims: reviewed, note: data.note };
    const all = await creativesOf(context, entities, workspace.id, project.id);
    const byId = new Map(all.map((a) => [a.id, a]));
    const chosen = (ad.asset_ids ?? []).map((a) => byId.get(a)).filter(Boolean);
    const errors = ad.platforms.flatMap((p) => checkAdFor(p, { ...ad, approval }, chosen, opts).errors.map((x) => `${platformSpec(p, opts.presets).short}: ${x.message}`));
    if (errors.length) {
      const e = new AccessError(`Fix these first: ${[...new Set(errors)].join(" ")}`, 422);
      e.errors = errors;
      throw e;
    }
    const updated = await entities.Ad.update(ad.id, { approval });
    await logActivity({ context, entities, tenantId: workspace.id, action: "ad.approve", target: { type: "ad", id: ad.id, name: ad.name }, detail: { project_id: project.id, reviewed_claims: reviewed.length } });
    return { ad: adView(updated) };
  });
