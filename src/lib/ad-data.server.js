// Server-only data for the ad builder: a project's usable images and videos (with rights and short-lived
// links) and the brand kit's banned words. Shared by the ad and Meta server functions.
import { creativeRights } from "@/lib/ad-specs";
import { isEvidence, signedUrl } from "@/lib/uploads.server";

const PREVIEW_SECONDS = 3600;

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
export async function creativesOf(context, entities, workspaceId, projectId, linkSeconds = PREVIEW_SECONDS) {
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

export const bannedTermsOf = async (entities, workspaceId, project) => {
  if (!project.brand_id) return [];
  const brand = await entities.Brand.get(project.brand_id).catch(() => null);
  return brand?.tenant_id === workspaceId ? brand.banned_terms ?? [] : [];
};


export const AD_PRESETS_KEY = "ad_presets";

/** Staff-edited export presets (Admin › Ad presets), applied over the built-in platform figures. */
export async function adPresetsOf(entities) {
  const [row] = await entities.PlatformSetting.filter({ key: AD_PRESETS_KEY }, "-updated_date", 1).catch(() => []);
  return row?.value ?? {};
}

/**
 * Everything the ad checks need beyond the ad itself (Section 25): banned words, the linked approved
 * claims, testimonials and product (only this workspace's), the project's brand, and the export presets.
 */
export async function adCheckOptions(entities, workspaceId, project, ad) {
  const own = async (entity, id) => {
    if (!id) return null;
    const r = await entities[entity].get(id).catch(() => null);
    return r && r.tenant_id === workspaceId ? r : null;
  };
  const [bannedTerms, claims, testimonials, product, presets] = await Promise.all([
    bannedTermsOf(entities, workspaceId, project),
    Promise.all((ad.claim_ids ?? []).map((id) => own("ApprovedClaim", id))),
    Promise.all((ad.testimonial_ids ?? []).map((id) => own("Testimonial", id))),
    own("Product", ad.product_id),
    adPresetsOf(entities),
  ]);
  return { bannedTerms, presets, evidence: { claims, testimonials, product, brandId: project.brand_id ?? null } };
}
