// Server functions for the Products page (Section 25): authorized product data, real testimonials and the
// product-page import. Approved claims are saved with saveApprovedClaim / withdrawApprovedClaim in
// src/lib/influencer-fns.js, and evidence files are uploaded with uploadInfluencerEvidence there.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { logActivity } from "@/lib/activity.server";
import { testimonialProblem } from "@/lib/ad-claims";
import { requireUser } from "@/lib/auth-middleware";
import { claimProblem } from "@/lib/influencer-rules";
import { UnsafeUrlError, fetchPublicPage, readProductPage } from "@/lib/safe-fetch";
import { isEvidence } from "@/lib/uploads.server";
import { AccessError, CAN, getOwned, normalizeEmail, requireWorkspaceRole } from "@/lib/workspace.server";

const id = z.string().min(1).max(100);
const VIEW_ROLES = ["owner", "admin", "editor", "reviewer", "viewer"];
const CLAIM_ROLES = ["owner", "admin"];
export const PRODUCT_LIMITS = { name: 120, description: 1000, features: 10, feature: 120, quote: 600, attribution: 80, source: 80, products: 200, testimonials: 300 };
const invalid = (message, code = "VALIDATION_FAILED") => Object.assign(new AccessError(message, 422), { code });

const productView = (p) => ({
  id: p.id, brand_id: p.brand_id, name: p.name, description: p.description ?? "", features: p.features ?? [], price: p.price ?? null, currency: p.currency ?? null,
  url: p.url ?? null, source: p.source ?? "manual", imported_at: p.imported_at ?? null, site_authorized_at: p.site_authorized_at ?? null,
});
const testimonialView = (t) => ({
  id: t.id, brand_id: t.brand_id, product_id: t.product_id ?? null, quote: t.quote, attribution: t.attribution, source: t.source ?? "",
  status: t.status ?? "active", permission_confirmed_at: t.permission_confirmed_at ?? null, problem: testimonialProblem(t),
});

/** The workspace's products, testimonials and approved claims, by brand kit. */
export const getProducts = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace, membership } = await requireWorkspaceRole(context, data.tenantId, VIEW_ROLES);
    const [brands, products, testimonials, claims] = await Promise.all([
      entities.Brand.filter({ tenant_id: workspace.id }, "name", 200),
      entities.Product.filter({ tenant_id: workspace.id }, "name", PRODUCT_LIMITS.products),
      entities.Testimonial.filter({ tenant_id: workspace.id }, "-created_date", PRODUCT_LIMITS.testimonials),
      entities.ApprovedClaim.filter({ tenant_id: workspace.id }, "-created_date", 200),
    ]);
    return {
      brands: brands.map((b) => ({ id: b.id, name: b.name })),
      products: products.map(productView),
      testimonials: testimonials.map(testimonialView),
      claims: claims.map((c) => ({ id: c.id, brand_id: c.brand_id, claim_text: c.claim_text, evidence: (c.evidence_asset_ids ?? []).length, expires_at: c.expires_at ?? null, problem: claimProblem(c) })),
      canEdit: CAN.edit.includes(membership.role),
      canApproveClaims: CLAIM_ROLES.includes(membership.role),
    };
  });

/**
 * Read a product page the workspace owns or may use, and return what it says about the product for the
 * member to check before saving. Nothing is saved. The member must confirm the site is theirs or that
 * they're authorized to use it; the page is fetched with SSRF protection (src/lib/safe-fetch.js).
 */
export const importProductPage = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, url: z.string().trim().min(8).max(2000), confirmAuthorized: z.literal(true) }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.edit);
    let page;
    try {
      page = await fetchPublicPage(data.url);
    } catch (error) {
      if (error instanceof UnsafeUrlError) throw invalid(error.message, "URL_REFUSED");
      throw new AccessError("The page couldn't be read. Check the address and try again.", 502);
    }
    const product = readProductPage(page.html, page.url);
    await logActivity({ context, entities, tenantId: workspace.id, action: "product.import", target: { type: "product", id: "import", name: new URL(page.url).hostname }, detail: { found_price: product.price != null } });
    return { product };
  });

/** Save a product. Imported facts are saved as the member checked them, with their site confirmation. */
export const saveProduct = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({
    tenantId: id,
    product: z.object({
      id: id.optional(),
      brand_id: id,
      name: z.string().trim().min(1).max(PRODUCT_LIMITS.name),
      description: z.string().max(PRODUCT_LIMITS.description).default(""),
      features: z.array(z.string().trim().max(PRODUCT_LIMITS.feature)).max(PRODUCT_LIMITS.features).default([]),
      price: z.number().min(0).max(1e7).nullable().default(null),
      currency: z.string().regex(/^[A-Z]{3}$/).nullable().default(null),
      url: z.string().trim().max(2000).nullable().default(null),
      source: z.enum(["manual", "website"]).default("manual"),
      confirmAuthorized: z.boolean().default(false),
    }),
  }))
  .handler(async ({ data, context }) => {
    const { entities, workspace, membership } = await requireWorkspaceRole(context, data.tenantId, CAN.edit);
    const email = normalizeEmail(context.user.email);
    const p = data.product;
    await getOwned(entities, "Brand", p.brand_id, workspace.id);
    const before = p.id ? await getOwned(entities, "Product", p.id, workspace.id) : null;
    if (!before && (await entities.Product.filter({ tenant_id: workspace.id }, "-created_date", PRODUCT_LIMITS.products)).length >= PRODUCT_LIMITS.products) throw invalid(`A workspace can have up to ${PRODUCT_LIMITS.products} products.`);
    if (p.url && !/^https:\/\/[^\s]+$/.test(p.url)) throw invalid("The product page must be an https:// address.");
    const imported = p.source === "website";
    const sameSite = before?.site_authorized_at && before.url === p.url;
    if (imported && !sameSite && !p.confirmAuthorized) throw invalid("Confirm the workspace owns this website or is authorized to use it.", "SITE_UNAUTHORIZED");
    const now = new Date().toISOString();
    const record = {
      brand_id: p.brand_id, name: p.name, description: p.description.trim(), features: p.features.filter(Boolean), price: p.price, currency: p.price != null ? p.currency : null,
      url: p.url, source: p.source, updated_by: email,
      ...(imported && !sameSite ? { imported_at: now, site_authorized_by: membership.id, site_authorized_at: now } : {}),
    };
    const saved = before ? await entities.Product.update(before.id, record) : await entities.Product.create({ tenant_id: workspace.id, created_by: email, ...record });
    await logActivity({ context, entities, tenantId: workspace.id, action: "product.save", target: { type: "product", id: saved.id, name: saved.name }, detail: { source: p.source } });
    return { product: productView(saved) };
  });

export const deleteProduct = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, productId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.edit);
    const product = await getOwned(entities, "Product", data.productId, workspace.id);
    const used = await entities.Ad.filter({ tenant_id: workspace.id, product_id: product.id }, "-created_date", 1);
    if (used.length) throw Object.assign(new AccessError("An ad uses this product. Change that ad first.", 409), { code: "CONFLICT" });
    await entities.Product.delete(product.id);
    await logActivity({ context, entities, tenantId: workspace.id, action: "product.delete", target: { type: "product", id: product.id, name: product.name }, detail: {} });
    return { ok: true };
  });

/**
 * Record a real customer's testimonial: their exact words, how they agreed to be named, evidence, and the
 * member's confirmation that the customer gave permission to use it in ads. Testimonials aren't edited:
 * a changed quote is a new testimonial.
 */
export const recordTestimonial = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({
    tenantId: id, brandId: id, productId: id.nullable().default(null),
    quote: z.string().trim().min(3).max(PRODUCT_LIMITS.quote),
    attribution: z.string().trim().min(1).max(PRODUCT_LIMITS.attribution),
    source: z.string().trim().max(PRODUCT_LIMITS.source).default(""),
    evidenceAssetId: id,
    confirmPermission: z.literal(true),
  }))
  .handler(async ({ data, context }) => {
    const { entities, workspace, membership } = await requireWorkspaceRole(context, data.tenantId, CAN.edit);
    const brand = await getOwned(entities, "Brand", data.brandId, workspace.id);
    if (data.productId) {
      const product = await getOwned(entities, "Product", data.productId, workspace.id);
      if (product.brand_id !== brand.id) throw invalid("That product belongs to a different brand kit.");
    }
    const evidence = await getOwned(entities, "Asset", data.evidenceAssetId, workspace.id);
    if (!isEvidence(evidence) || evidence.status !== "ready") throw invalid("Attach the evidence (a screenshot or the customer's message) here.");
    const t = await entities.Testimonial.create({
      tenant_id: workspace.id, brand_id: brand.id, product_id: data.productId, quote: data.quote.replace(/^["“]|["”]$/g, "").trim(), attribution: data.attribution, source: data.source,
      evidence_asset_id: evidence.id, permission_confirmed_by: membership.id, permission_confirmed_at: new Date().toISOString(), status: "active", created_by: normalizeEmail(context.user.email),
    });
    await logActivity({ context, entities, tenantId: workspace.id, action: "testimonial.record", target: { type: "brand", id: brand.id, name: brand.name }, detail: { testimonial: t.id } });
    return { testimonial: testimonialView(t) };
  });

/** Withdraw a testimonial (the customer took back permission, or it's out of date). Ads using it fail their checks. */
export const withdrawTestimonial = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, testimonialId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.edit);
    const t = await getOwned(entities, "Testimonial", data.testimonialId, workspace.id);
    await entities.Testimonial.update(t.id, { status: "withdrawn" });
    const brand = await entities.Brand.get(t.brand_id).catch(() => null);
    await logActivity({ context, entities, tenantId: workspace.id, action: "testimonial.withdraw", target: { type: "brand", id: t.brand_id, name: brand?.name ?? "a brand" }, detail: { testimonial: t.id } });
    return { ok: true };
  });
