// Server functions for the AI copywriter (Section 25): write campaign variants of an ad from authorized
// product data. A paid job like the script studio's: priced first, nothing charged until approved, charged
// only when usable variants came back and passed the safety check. Each variant is saved as a draft ad that
// still has to pass the claim and testimonial checks and get brand approval before it's exported or sent.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { logActivity } from "@/lib/activity.server";
import { AD_STYLES, testimonialProblem } from "@/lib/ad-claims";
import { ADCOPY_LIMITS, ADCOPY_MODEL, adCopyRequestProblems, buildAdCopyPrompt, parseVariants, usedEvidence } from "@/lib/ad-copy";
import { AD_LIMITS, AD_PLATFORMS, CTAS } from "@/lib/ad-specs";
import { requireUser } from "@/lib/auth-middleware";
import { claimProblem } from "@/lib/influencer-rules";
import { runSingleAndSettle } from "@/lib/job-runner";
import { LedgerError, isLedgerOffline, ledger } from "@/lib/ledger.server";
import { getModel, jobDeadlineSeconds } from "@/lib/models";
import { screenText } from "@/lib/moderation";
import { moderation } from "@/lib/moderation.server";
import { writeAdCopy } from "@/lib/providers/base44-adcopy.server";
import { ProviderError } from "@/lib/providers/base44-image.server";
import { AccessError, CAN, getOwned, normalizeEmail, requireWorkspaceRole } from "@/lib/workspace.server";

const id = z.string().min(1).max(100);
const blocked = (problems) => Object.assign(new AccessError(problems.map((p) => p.message).join(" "), 422), { code: problems[0]?.code });

const jobView = (g) => ({
  id: g.id, state: g.state, count: g.count, estimated_credits: g.estimated_credits ?? null, charged_credits: g.charged_credits ?? null,
  ad_ids: g.ad_ids ?? [], error_message: g.error_message ?? null, created_date: g.created_date,
});

/** The product, brand, and the usable claims and testimonials a request names, all from this workspace. */
async function loadRequest(entities, workspace, project, req) {
  const own = async (entity, rid) => {
    if (!rid) return null;
    const r = await entities[entity].get(rid).catch(() => null);
    return r && r.tenant_id === workspace.id ? r : null;
  };
  const brand = await own("Brand", project.brand_id);
  const product = await own("Product", req.product_id);
  const claims = (await Promise.all((req.claim_ids ?? []).map((c) => own("ApprovedClaim", c)))).filter((c) => c && !claimProblem(c) && c.brand_id === project.brand_id);
  const testimonials = (await Promise.all((req.testimonial_ids ?? []).map((t) => own("Testimonial", t)))).filter((t) => t && !testimonialProblem(t) && t.brand_id === project.brand_id);
  return { brand, product: product && product.brand_id === project.brand_id ? product : null, claims, testimonials };
}

const requestSchema = z.object({
  product_id: id,
  style: z.enum(Object.keys(AD_STYLES)),
  count: z.number().int().min(1).max(ADCOPY_LIMITS.variants),
  platforms: z.array(z.enum(Object.keys(AD_PLATFORMS))).max(3).default([]),
  cta: z.enum(Object.keys(CTAS)).nullable().default(null),
  claim_ids: z.array(id).max(10).default([]),
  testimonial_ids: z.array(id).max(5).default([]),
  instructions: z.string().trim().max(ADCOPY_LIMITS.instructions).default(""),
});

/**
 * Check a request and price it. A request for testimonials with none chosen (or fewer than asked for) is
 * refused here, before any price, with a message sending the member to record the real ones.
 */
export const estimateAdVariants = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, projectId: id, request: requestSchema, idempotencyKey: z.string().uuid() }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.edit);
    const project = await getOwned(entities, "Project", data.projectId, workspace.id);
    const existing = await entities.Generation.filter({ tenant_id: workspace.id, idempotency_key: data.idempotencyKey }, "-created_date", 1);
    if (existing[0]) return { job: jobView(existing[0]) };
    const req = data.request;
    if (!project.brand_id) throw blocked([{ code: "VALIDATION_FAILED", message: "Give this project a brand kit first: its products, claims and testimonials are kept with the brand." }]);
    const loaded = await loadRequest(entities, workspace, project, req);
    const problems = adCopyRequestProblems({ product: loaded.product, count: req.count, instructions: req.instructions, testimonials: loaded.testimonials, style: req.style });
    if (problems.length) throw blocked(problems);
    const screened = await screenText({ client: moderation(), texts: [req.instructions, loaded.product.name, loaded.product.description].filter(Boolean) });
    if (screened.problems[0]?.code === "MODERATION_UNAVAILABLE") throw new AccessError(screened.problems[0].message, 503);
    if (screened.problems.length) throw blocked(screened.problems);
    let price = null;
    try {
      price = (await ledger.prices([ADCOPY_MODEL]))[0]?.credits_per_unit ?? null;
    } catch (error) {
      if (!isLedgerOffline(error)) throw error;
    }
    if (price == null) throw blocked([{ code: "PRICE_MISSING", message: "The AI copywriter has no price yet, so it can't run. An admin sets it in Admin › Model prices." }]);
    const email = normalizeEmail(context.user.email);
    const job = await ledger.estimate({
      tenantId: workspace.id, planId: workspace.plan_id ?? null, projectId: project.id, userId: email, channel: "ui", providerModelId: ADCOPY_MODEL,
      unitsWorstCase: req.count, unitsExpected: req.count, idempotencyKey: data.idempotencyKey, deadlineSeconds: jobDeadlineSeconds(getModel(ADCOPY_MODEL)),
    });
    const gen = await entities.Generation.create({
      tenant_id: workspace.id, project_id: project.id, ledger_job_id: job.id, idempotency_key: data.idempotencyKey, model_id: ADCOPY_MODEL,
      prompt: (req.instructions || `Ad variants for ${loaded.product.name}`).slice(0, 2000), count: req.count, state: job.state,
      estimated_credits: job.worst_case_credits, output_asset_ids: [], requested_by: email,
      ad_request: { ...req, claim_ids: loaded.claims.map((c) => c.id), testimonial_ids: loaded.testimonials.map((t) => t.id) },
    });
    return { job: jobView(gen) };
  });

/** Approve the price and write. Charged for the variants saved; each is a draft ad needing brand approval. */
export const approveAdVariants = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, generationId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.edit);
    const gen = await getOwned(entities, "Generation", data.generationId, workspace.id);
    if (gen.model_id !== ADCOPY_MODEL) throw new AccessError("Not found.", 404);
    if (gen.state !== "estimated") return { job: jobView(gen) };
    const email = normalizeEmail(context.user.email);
    const project = await getOwned(entities, "Project", gen.project_id, workspace.id);
    const req = gen.ad_request ?? {};
    const loaded = await loadRequest(entities, workspace, project, req);
    const problems = adCopyRequestProblems({ product: loaded.product, count: gen.count, instructions: req.instructions, testimonials: loaded.testimonials, style: req.style });
    if (loaded.testimonials.length < (req.testimonial_ids ?? []).length) problems.push({ code: "TESTIMONIAL_UNSUPPORTED", message: "A chosen testimonial was withdrawn since you got the price. Get a new price." });
    const existingAds = await entities.Ad.filter({ tenant_id: workspace.id, project_id: project.id }, "-created_date", AD_LIMITS.MAX_ADS);
    if (existingAds.length + gen.count > AD_LIMITS.MAX_ADS) problems.push({ code: "VALIDATION_FAILED", message: `A project can have up to ${AD_LIMITS.MAX_ADS} ads. Delete some first.` });
    if (problems.length) {
      const job = await ledger.cancel(gen.ledger_job_id, email).catch(() => null);
      await entities.Generation.update(gen.id, { state: job?.state ?? "cancelled", error_code: problems[0].code, error_message: problems.map((p) => p.message).join(" "), finished_at: new Date().toISOString() });
      throw blocked(problems);
    }

    await ledger.setProjectCap(workspace.id, project.id, project.max_approved_spend ?? null);
    let job = await ledger.reserve(gen.ledger_job_id, email);
    try {
      job = await ledger.claimQueued(job.id);
    } catch (error) {
      if (error instanceof LedgerError && error.code === "INVALID_STATE_TRANSITION") return { job: jobView(await entities.Generation.get(gen.id)) };
      throw error;
    }
    await entities.Generation.update(gen.id, { state: "queued", approved_by: email });
    job = await ledger.running(job.id);
    await entities.Generation.update(gen.id, { state: "running" });

    const group = crypto.randomUUID();
    const run = await runSingleAndSettle({
      job, units: gen.count, ledger, eventId: `generation:${gen.id}`,
      produce: async () => {
        const prompt = buildAdCopyPrompt({ ...loaded, style: req.style, count: gen.count, instructions: req.instructions, platforms: req.platforms });
        const variants = parseVariants(await writeAdCopy(context, job, prompt), gen.count);
        if (!variants) throw Object.assign(new ProviderError("technical", "The copywriter didn't return usable ads."), { failure: "corrupt_output", charged: true });
        const screened = await screenText({ client: moderation(), texts: variants.flatMap((v) => [v.headline, v.long_headline, v.primary_text, v.description]) });
        if (screened.problems[0]?.code === "MODERATION_UNAVAILABLE") throw Object.assign(new ProviderError("technical", screened.problems[0].message), { charged: true });
        if (screened.problems.length) throw Object.assign(new ProviderError("policy", "What was written didn't pass the safety check, so it wasn't saved."), { charged: true });
        const ids = [];
        for (const v of variants) {
          const ad = await entities.Ad.create({
            tenant_id: workspace.id, project_id: project.id, name: v.name, platforms: req.platforms ?? [], primary_text: v.primary_text, headline: v.headline,
            long_headline: v.long_headline, description: v.description, business_name: (workspace.name ?? "").slice(0, AD_LIMITS.BUSINESS), cta: req.cta ?? null,
            destination_url: loaded.product.url ?? "", asset_ids: [], style: req.style, product_id: loaded.product.id, ...usedEvidence(v, loaded),
            variant_group: group, source: "ai", created_by_email: email, updated_by_email: email,
          });
          ids.push(ad.id);
        }
        return { ids };
      },
      unitsOf: (out) => out.ids.length,
    });
    const out = run.outputs[0];
    const updated = await entities.Generation.update(gen.id, {
      state: run.job.state, charged_credits: run.job.consumed_credits, error_code: run.code, error_message: run.message, finished_at: new Date().toISOString(), ad_ids: out?.ids ?? [],
    });
    if (out) await logActivity({ context, entities, tenantId: workspace.id, action: "ad.write_variants", target: { type: "project", id: project.id, name: project.name }, detail: { variants: out.ids.length, credits: run.job.consumed_credits } });
    return { job: jobView(updated) };
  });
