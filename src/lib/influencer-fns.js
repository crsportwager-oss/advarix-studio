// Server functions for virtual influencers (Section 24). An influencer is built on a character (Section 23),
// so its images are made in the Create tab with that character and scored for identity drift there. This
// file holds the persona, the products it may feature, approved claims, the content calendar, approval and
// export. Nothing here publishes: an approved post is exported, with its AI disclosure, for the account owner
// to post (Section 26).
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { logActivity } from "@/lib/activity.server";
import { requireUser } from "@/lib/auth-middleware";
import { loadCharacter } from "@/lib/character.server";
import { addDisclosure, disclosureXmp } from "@/lib/disclosure-metadata";
import { EXPORT_MAX_BYTES } from "@/lib/image-export";
import { characterProblems } from "@/lib/identity-rules";
import {
  INFLUENCER_LIMITS, PLATFORMS, POST_KINDS, captionWithDisclosure, claimProblem, cleanInfluencer, cleanPost, disclosureLine,
  labelProblem, postChanged, postProblems, productProblems,
} from "@/lib/influencer-rules";
import { EVIDENCE_SOURCE, isEvidence, signedUrl, storeUpload } from "@/lib/uploads.server";
import { AccessError, CAN, getOwned, normalizeEmail, requireWorkspaceRole } from "@/lib/workspace.server";

const id = z.string().min(1).max(100);
const VIEW_ROLES = ["owner", "admin", "editor", "reviewer", "viewer"];
const REVIEW_ROLES = ["owner", "admin", "editor", "reviewer"];
// Approving a claim says the evidence supports it, so it's kept to owners and admins.
const CLAIM_ROLES = ["owner", "admin"];

const invalid = (message, code = "VALIDATION_FAILED") => Object.assign(new AccessError(message, 422), { code });
const blocked = (problems) => Object.assign(new AccessError(problems[0].message, 422), { code: problems[0].code, problems: problems.map((p) => p.message) });

/** Everything needed to judge a post: character, product, brand, claims and images with their identity checks. */
async function postContext(entities, workspace, influencer, post, cache = {}) {
  const who = cache.who ?? (await loadCharacter(entities, workspace, influencer.character_id).catch(() => null));
  cache.who = who;
  const product = post.kind === "product" ? (influencer.products ?? []).find((p) => p.id === post.product_id) ?? null : null;
  const owned = async (entity, recordId) => {
    if (!recordId) return null;
    const r = await entities[entity].get(recordId).catch(() => null);
    return r && r.tenant_id === workspace.id ? r : null;
  };
  const brand = product ? await owned("Brand", product.brand_id) : null;
  const evidence = product?.evidence_asset_id ? await owned("Asset", product.evidence_asset_id) : null;
  const claims = await Promise.all((post.claim_ids ?? []).map((c) => owned("ApprovedClaim", c)));
  const images = await Promise.all((post.asset_ids ?? []).map(async (a) => {
    const asset = await owned("Asset", a);
    const checks = asset ? await entities.IdentityCheck.filter({ tenant_id: workspace.id, asset_id: asset.id }, "-created_date", 1) : [];
    return { asset, check: checks[0] ?? null };
  }));
  const problems = postProblems({
    influencer, post, characterMissing: !who, characterProblems: who ? characterProblems(who) : [],
    product, brand, evidence: evidence && isEvidence(evidence) ? evidence : null, claims, images,
  });
  return { who, product, brand, claims, images, problems };
}

async function postView(context, entities, workspace, influencer, post, cache) {
  const ctx = await postContext(entities, workspace, influencer, post, cache);
  return {
    id: post.id, date: post.date ?? null, platform: post.platform, kind: post.kind, brief: post.brief ?? "", caption: post.caption ?? "",
    product_id: post.product_id ?? null, claim_ids: post.claim_ids ?? [], asset_ids: post.asset_ids ?? [],
    status: post.status ?? "draft", approved_at: post.approved_at ?? null,
    images: await Promise.all(ctx.images.map(async ({ asset, check }) => ({
      asset_id: asset?.id ?? null, name: asset?.name ?? "Missing image", url: asset ? await signedUrl(context, asset, 3600) : null,
      drift: check?.drift ?? null, check_state: check?.state ?? null,
    }))),
    export_caption: captionWithDisclosure(influencer, post, ctx.product, ctx.brand),
    problems: ctx.problems.map((p) => p.message),
  };
}

async function influencerView(context, entities, workspace, influencer) {
  const cache = {};
  const who = await loadCharacter(entities, workspace, influencer.character_id).catch(() => null);
  cache.who = who;
  const products = await Promise.all((influencer.products ?? []).map(async (p) => {
    const brand = p.brand_id ? await entities.Brand.get(p.brand_id).catch(() => null) : null;
    const evidence = p.evidence_asset_id ? await entities.Asset.get(p.evidence_asset_id).catch(() => null) : null;
    const okBrand = brand?.tenant_id === workspace.id ? brand : null;
    const okEvidence = evidence?.tenant_id === workspace.id && isEvidence(evidence) ? evidence : null;
    return {
      id: p.id, name: p.name, brand_id: p.brand_id ?? null, brand_name: okBrand?.name ?? null, owner_name: p.owner_name ?? "", relationship: p.relationship ?? "own",
      evidence_asset_id: okEvidence?.id ?? null, evidence_name: okEvidence?.name ?? null, authorized_at: p.authorized_at ?? null, expires_at: p.expires_at ?? null,
      problems: productProblems({ product: p, brand: okBrand, evidence: okEvidence }).map((x) => x.message),
    };
  }));
  return {
    id: influencer.id, name: influencer.name, character_id: influencer.character_id, character_name: who?.character?.name ?? null,
    character_problems: who ? characterProblems(who).map((p) => p.message) : ["This influencer's character was deleted."],
    real_person: Boolean(who?.character?.real_person), project_id: influencer.project_id,
    bio: influencer.bio ?? "", lifestyle: influencer.lifestyle ?? "", content_pillars: influencer.content_pillars ?? [],
    disclosure_label: influencer.disclosure_label, status: influencer.status, products,
    posts: await Promise.all((influencer.content_calendar ?? []).map((p) => postView(context, entities, workspace, influencer, p, cache))),
    updated_date: influencer.updated_date ?? influencer.created_date,
  };
}

/** The workspace's influencers, with the characters, projects, brands, claims and images they can use. */
export const getInfluencers = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace, membership } = await requireWorkspaceRole(context, data.tenantId, VIEW_ROLES);
    const [influencers, characters, projects, brands, claims, images] = await Promise.all([
      entities.VirtualInfluencer.filter({ tenant_id: workspace.id }, "-updated_date", 50),
      entities.Character.filter({ tenant_id: workspace.id, status: "active" }, "name", 100),
      entities.Project.filter({ tenant_id: workspace.id }, "-updated_date", 100),
      entities.Brand.filter({ tenant_id: workspace.id }, "name", 200),
      entities.ApprovedClaim.filter({ tenant_id: workspace.id }, "-created_date", 200),
      entities.Asset.filter({ tenant_id: workspace.id, type: "image", status: "ready" }, "-created_date", 200),
    ]);
    const charIds = new Set(influencers.map((i) => i.character_id));
    const made = images.filter((a) => charIds.has(a.provenance?.character_id)).slice(0, 120);
    return {
      influencers: await Promise.all(influencers.map((i) => influencerView(context, entities, workspace, i))),
      characters: characters.map((c) => ({ id: c.id, name: c.name, real_person: Boolean(c.real_person) })),
      projects: projects.filter((p) => p.status !== "archived").map((p) => ({ id: p.id, name: p.name })),
      brands: brands.map((b) => ({ id: b.id, name: b.name })),
      claims: claims.map((c) => ({ id: c.id, brand_id: c.brand_id, claim_text: c.claim_text, evidence: (c.evidence_asset_ids ?? []).length, expires_at: c.expires_at ?? null, usable: !claimProblem(c) })),
      images: await Promise.all(made.map(async (a) => ({ id: a.id, name: a.name, character_id: a.provenance.character_id, url: await signedUrl(context, a, 3600) }))),
      canEdit: CAN.edit.includes(membership.role),
      canReview: REVIEW_ROLES.includes(membership.role),
      canApproveClaims: CLAIM_ROLES.includes(membership.role),
    };
  });

/** Upload a document as evidence: a product owner's authorization, or a claim's support. Kept out of the library. */
export const uploadInfluencerEvidence = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator((form) => {
    if (!(form instanceof FormData)) throw new Error("Expected a file upload.");
    const file = form.get("file");
    if (!(file instanceof File)) throw new Error("No file was sent.");
    return { tenantId: id.parse(form.get("tenantId")), file };
  })
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.edit);
    const { asset } = await storeUpload(context, entities, workspace, data.file, { source: EVIDENCE_SOURCE, allowDocuments: true });
    return { evidenceAssetId: asset.id, name: asset.name };
  });

const productInput = z.object({
  id: id.optional(),
  name: z.string().trim().min(1).max(INFLUENCER_LIMITS.productName),
  brand_id: id,
  owner_name: z.string().trim().max(INFLUENCER_LIMITS.ownerName).default(""),
  relationship: z.enum(["own", "partner"]),
  evidence_asset_id: id.nullable().default(null),
  expires_at: z.string().datetime().nullable().default(null),
  confirmAuthorization: z.boolean().default(false),
});

/** Make or change an influencer: persona, disclosure wording and the products it's authorized to feature. */
export const saveInfluencer = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({
    tenantId: id,
    influencer: z.object({
      id: id.optional(),
      name: z.string().trim().min(1).max(INFLUENCER_LIMITS.name),
      character_id: id,
      project_id: id,
      bio: z.string().max(INFLUENCER_LIMITS.bio).default(""),
      lifestyle: z.string().max(INFLUENCER_LIMITS.lifestyle).default(""),
      content_pillars: z.array(z.string().max(INFLUENCER_LIMITS.pillar)).max(INFLUENCER_LIMITS.pillars).default([]),
      disclosure_label: z.string().max(INFLUENCER_LIMITS.label).default(""),
    }),
    products: z.array(productInput).max(INFLUENCER_LIMITS.products).default([]),
  }))
  .handler(async ({ data, context }) => {
    const { entities, workspace, membership } = await requireWorkspaceRole(context, data.tenantId, CAN.edit);
    const email = normalizeEmail(context.user.email);
    const before = data.influencer.id ? await getOwned(entities, "VirtualInfluencer", data.influencer.id, workspace.id) : null;
    const fields = cleanInfluencer(data.influencer);
    const label = labelProblem(fields.disclosure_label);
    if (label) throw invalid(label, "DISCLOSURE_REQUIRED");
    const character = await getOwned(entities, "Character", fields.character_id, workspace.id);
    if (character.status === "archived") throw invalid("That character is archived. Restore it in Characters, or choose another.");
    await getOwned(entities, "Project", fields.project_id, workspace.id);

    const previous = new Map((before?.products ?? []).map((p) => [p.id, p]));
    const now = new Date().toISOString();
    const products = [];
    for (const p of data.products) {
      await getOwned(entities, "Brand", p.brand_id, workspace.id);
      if (p.evidence_asset_id) {
        const ev = await getOwned(entities, "Asset", p.evidence_asset_id, workspace.id);
        if (!isEvidence(ev)) throw invalid("Attach the authorization as a document here, not from the asset library.");
      }
      if (p.relationship === "partner" && !p.evidence_asset_id) throw invalid(`Attach ${p.owner_name || "the owner"}'s written authorization for ${p.name}.`, "PRODUCT_UNAUTHORIZED");
      if (p.relationship === "partner" && !p.owner_name) throw invalid(`Say who owns ${p.name}.`);
      const kept = p.id ? previous.get(p.id) : null;
      // The authorization stays confirmed while the owner, relationship and document are unchanged.
      const same = kept && kept.owner_name === p.owner_name && kept.relationship === p.relationship && (kept.evidence_asset_id ?? null) === p.evidence_asset_id && kept.authorized_at;
      if (!same && !p.confirmAuthorization) throw invalid(`Confirm that ${p.owner_name || "the product's owner"} has authorized this influencer to feature ${p.name}.`, "PRODUCT_UNAUTHORIZED");
      products.push({
        id: kept?.id ?? crypto.randomUUID(), name: p.name, brand_id: p.brand_id, owner_name: p.owner_name, relationship: p.relationship,
        evidence_asset_id: p.evidence_asset_id, expires_at: p.expires_at,
        authorized_by: same ? kept.authorized_by : membership.id, authorized_at: same ? kept.authorized_at : now,
      });
    }
    // A post can't keep a product that was removed.
    const ids = new Set(products.map((p) => p.id));
    const calendar = (before?.content_calendar ?? []).map((post) => (post.product_id && !ids.has(post.product_id) ? { ...post, product_id: null, claim_ids: [], status: "draft", approved_by: null, approved_at: null } : post));
    const record = { ...fields, products, updated_by: email };
    const saved = before
      ? await entities.VirtualInfluencer.update(before.id, { ...record, content_calendar: calendar })
      : await entities.VirtualInfluencer.create({ tenant_id: workspace.id, status: "active", content_calendar: [], created_by: email, ...record });
    await logActivity({ context, entities, tenantId: workspace.id, action: before ? "influencer.edit" : "influencer.create", target: { type: "influencer", id: saved.id, name: saved.name }, detail: { products: products.length } });
    return { influencer: await influencerView(context, entities, workspace, saved) };
  });

/** Archive an influencer (no posts can be approved or exported) or restore it. */
export const setInfluencerArchived = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, influencerId: id, archived: z.boolean() }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.edit);
    const influencer = await getOwned(entities, "VirtualInfluencer", data.influencerId, workspace.id);
    await entities.VirtualInfluencer.update(influencer.id, { status: data.archived ? "archived" : "active", updated_by: normalizeEmail(context.user.email) });
    await logActivity({ context, entities, tenantId: workspace.id, action: data.archived ? "influencer.archive" : "influencer.restore", target: { type: "influencer", id: influencer.id, name: influencer.name }, detail: {} });
    return { ok: true };
  });

/** Plan a post, or change one. Changing an approved post sends it back to draft. */
export const savePost = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({
    tenantId: id, influencerId: id,
    post: z.object({
      id: id.optional(),
      date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().default(null),
      platform: z.enum(Object.keys(PLATFORMS)),
      kind: z.enum(Object.keys(POST_KINDS)),
      brief: z.string().max(INFLUENCER_LIMITS.brief).default(""),
      caption: z.string().max(INFLUENCER_LIMITS.caption).default(""),
      product_id: id.nullable().default(null),
      claim_ids: z.array(id).max(INFLUENCER_LIMITS.claimsPerPost).default([]),
      asset_ids: z.array(id).max(INFLUENCER_LIMITS.imagesPerPost).default([]),
    }),
  }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.edit);
    const influencer = await getOwned(entities, "VirtualInfluencer", data.influencerId, workspace.id);
    const calendar = influencer.content_calendar ?? [];
    const before = data.post.id ? calendar.find((p) => p.id === data.post.id) : null;
    if (data.post.id && !before) throw new AccessError("Not found.", 404);
    if (!before && calendar.length >= INFLUENCER_LIMITS.posts) throw invalid(`An influencer's calendar can hold up to ${INFLUENCER_LIMITS.posts} posts. Remove old ones first.`);
    const fields = cleanPost(data.post);
    if (fields.kind === "product") {
      const product = (influencer.products ?? []).find((p) => p.id === fields.product_id);
      if (!product) throw invalid("Choose one of the products this influencer is authorized to feature.", "PRODUCT_UNAUTHORIZED");
      for (const c of fields.claim_ids) {
        const claim = await getOwned(entities, "ApprovedClaim", c, workspace.id);
        if (claim.brand_id !== product.brand_id) throw invalid(`"${claim.claim_text}" is approved for a different brand.`, "CLAIM_UNSUPPORTED");
      }
    }
    for (const a of fields.asset_ids) {
      const asset = await getOwned(entities, "Asset", a, workspace.id);
      if (asset.provenance?.character_id !== influencer.character_id) throw invalid(`${asset.name} wasn't made with this influencer's character.`);
    }
    const changed = !before || postChanged(before, fields);
    const post = {
      ...(before ?? { id: crypto.randomUUID(), status: "draft" }), ...fields,
      ...(changed ? { status: "draft", approved_by: null, approved_at: null } : {}),
    };
    const next = before ? calendar.map((p) => (p.id === post.id ? post : p)) : [...calendar, post];
    const saved = await entities.VirtualInfluencer.update(influencer.id, { content_calendar: next, updated_by: normalizeEmail(context.user.email) });
    await logActivity({ context, entities, tenantId: workspace.id, action: "influencer.post_save", target: { type: "influencer", id: influencer.id, name: influencer.name }, detail: { post: post.id, kind: post.kind, date: post.date } });
    return { post: await postView(context, entities, workspace, saved, post, {}) };
  });

export const deletePost = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, influencerId: id, postId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.edit);
    const influencer = await getOwned(entities, "VirtualInfluencer", data.influencerId, workspace.id);
    const calendar = influencer.content_calendar ?? [];
    if (!calendar.some((p) => p.id === data.postId)) throw new AccessError("Not found.", 404);
    await entities.VirtualInfluencer.update(influencer.id, { content_calendar: calendar.filter((p) => p.id !== data.postId), updated_by: normalizeEmail(context.user.email) });
    await logActivity({ context, entities, tenantId: workspace.id, action: "influencer.post_delete", target: { type: "influencer", id: influencer.id, name: influencer.name }, detail: { post: data.postId } });
    return { ok: true };
  });

/**
 * Approve a post as ready to post by hand, or send it back to draft. Approval re-checks everything: the
 * character's rights and consent, the images' identity checks, the product's authorization, the claims'
 * evidence, fabricated endorsements and the disclosure. Approval doesn't publish anything.
 */
export const reviewPost = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, influencerId: id, postId: id, decision: z.enum(["approved", "draft"]) }))
  .handler(async ({ data, context }) => {
    const { entities, workspace, membership } = await requireWorkspaceRole(context, data.tenantId, REVIEW_ROLES);
    const influencer = await getOwned(entities, "VirtualInfluencer", data.influencerId, workspace.id);
    const calendar = influencer.content_calendar ?? [];
    const post = calendar.find((p) => p.id === data.postId);
    if (!post) throw new AccessError("Not found.", 404);
    if (data.decision === "approved") {
      const { problems } = await postContext(entities, workspace, influencer, post);
      if (problems.length) throw blocked(problems);
    }
    const next = { ...post, status: data.decision, approved_by: data.decision === "approved" ? membership.id : null, approved_at: data.decision === "approved" ? new Date().toISOString() : null };
    const saved = await entities.VirtualInfluencer.update(influencer.id, { content_calendar: calendar.map((p) => (p.id === post.id ? next : p)) });
    await logActivity({ context, entities, tenantId: workspace.id, action: data.decision === "approved" ? "influencer.post_approve" : "influencer.post_return", target: { type: "influencer", id: influencer.id, name: influencer.name }, detail: { post: post.id } });
    return { post: await postView(context, entities, workspace, saved, next, {}) };
  });

/**
 * One image of an approved post, with the AI disclosure written into the file (XMP: IPTC digital source
 * type "trained algorithmic media" and the disclosure text), and the caption with the disclosure first.
 */
export const exportInfluencerPost = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, influencerId: id, postId: id, assetId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, VIEW_ROLES);
    const influencer = await getOwned(entities, "VirtualInfluencer", data.influencerId, workspace.id);
    const post = (influencer.content_calendar ?? []).find((p) => p.id === data.postId);
    if (!post || !(post.asset_ids ?? []).includes(data.assetId)) throw new AccessError("Not found.", 404);
    if (post.status !== "approved") throw invalid("Approve the post before exporting it.");
    const ctx = await postContext(entities, workspace, influencer, post);
    if (ctx.problems.length) throw blocked(ctx.problems);
    const asset = ctx.images.find((i) => i.asset?.id === data.assetId).asset;
    if ((asset.size_bytes ?? 0) > EXPORT_MAX_BYTES) throw new AccessError(`This image is over ${EXPORT_MAX_BYTES / 1024 / 1024} MB, too large to export here.`, 413);
    const url = await signedUrl(context, asset, 300);
    const res = url ? await fetch(url, { signal: AbortSignal.timeout(60_000) }).catch(() => null) : null;
    if (!res?.ok) throw new AccessError("The file can't be opened right now. Please try again.", 503);
    const buf = new Uint8Array(await res.arrayBuffer());
    if (buf.byteLength > EXPORT_MAX_BYTES) throw new AccessError(`This image is over ${EXPORT_MAX_BYTES / 1024 / 1024} MB, too large to export here.`, 413);
    const disclosure = disclosureLine(influencer, ctx.product, ctx.brand);
    let out;
    try {
      out = addDisclosure(buf, disclosureXmp({ disclosure, title: `${influencer.name} · ${PLATFORMS[post.platform]}` }));
    } catch (e) {
      throw new AccessError(`${asset.name} can't carry the disclosure (${e.message}) Studio only exports influencer images as PNG or JPEG.`, 415);
    }
    let bin = "";
    for (let i = 0; i < out.bytes.length; i += 0x8000) bin += String.fromCharCode(...out.bytes.subarray(i, i + 0x8000));
    await logActivity({ context, entities, tenantId: workspace.id, action: "influencer.export", target: { type: "influencer", id: influencer.id, name: influencer.name }, detail: { post: post.id, asset: asset.id } });
    const base = String(asset.name ?? "image").replace(/\.[a-z0-9]{2,5}$/i, "");
    return { name: `${base}-disclosed.${out.ext}`, mime: out.mime, base64: btoa(bin), caption: captionWithDisclosure(influencer, post, ctx.product, ctx.brand), disclosure };
  });

/** Approve a claim for a brand, with evidence (Section 25). Only approved claims can be used in product posts. */
export const saveApprovedClaim = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({
    tenantId: id, brandId: id,
    claimText: z.string().trim().min(3).max(INFLUENCER_LIMITS.claimText),
    evidenceAssetIds: z.array(id).min(1).max(INFLUENCER_LIMITS.claimEvidence),
    expiresAt: z.string().datetime().nullable().default(null),
  }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CLAIM_ROLES);
    const brand = await getOwned(entities, "Brand", data.brandId, workspace.id);
    for (const a of data.evidenceAssetIds) {
      const ev = await getOwned(entities, "Asset", a, workspace.id);
      if (!isEvidence(ev) || ev.status !== "ready") throw invalid("Attach the evidence as a document here.");
    }
    if (data.expiresAt && Date.parse(data.expiresAt) <= Date.now()) throw invalid("The review date must be in the future.");
    const claim = await entities.ApprovedClaim.create({
      tenant_id: workspace.id, brand_id: brand.id, claim_text: data.claimText, evidence_asset_ids: data.evidenceAssetIds,
      approved_by: normalizeEmail(context.user.email), expires_at: data.expiresAt,
    });
    await logActivity({ context, entities, tenantId: workspace.id, action: "claim.approve", target: { type: "brand", id: brand.id, name: brand.name }, detail: { claim: claim.id } });
    return { claim: { id: claim.id, brand_id: brand.id, claim_text: claim.claim_text, evidence: data.evidenceAssetIds.length, expires_at: claim.expires_at ?? null, usable: true } };
  });

/** Withdraw a claim. Posts using it can't be approved or exported until the claim is replaced. */
export const withdrawApprovedClaim = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, claimId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CLAIM_ROLES);
    const claim = await getOwned(entities, "ApprovedClaim", data.claimId, workspace.id);
    await entities.ApprovedClaim.delete(claim.id);
    const brand = await entities.Brand.get(claim.brand_id).catch(() => null);
    await logActivity({ context, entities, tenantId: workspace.id, action: "claim.withdraw", target: { type: "brand", id: claim.brand_id, name: brand?.name ?? "a brand" }, detail: { claim: claim.id } });
    return { ok: true };
  });
