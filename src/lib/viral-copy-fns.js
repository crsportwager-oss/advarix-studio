// Server functions for the short-video variant writer (Section 26). A paid job like the ad copywriter's:
// priced first, nothing charged until approved, charged only for the variants saved. Each variant comes
// with a hypothesis and is checked like a hand-made one; any that promise reach are dropped.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { logActivity } from "@/lib/activity.server";
import { requireUser } from "@/lib/auth-middleware";
import { runSingleAndSettle } from "@/lib/job-runner";
import { LedgerError, isLedgerOffline, ledger } from "@/lib/ledger.server";
import { getModel, jobDeadlineSeconds } from "@/lib/models";
import { screenText } from "@/lib/moderation";
import { moderation } from "@/lib/moderation.server";
import { ProviderError } from "@/lib/providers/base44-image.server";
import { writeViralVariants } from "@/lib/providers/base44-viral.server";
import { VIRAL_COPY_LIMITS, VIRAL_MODEL, buildViralPrompt, parseViralVariants, viralRequestProblems } from "@/lib/viral-copy";
import { RESULT_FIELDS, VIRAL_LIMITS, cleanVariant, recommendations, variantTexts } from "@/lib/viral-rules";
import { AccessError, CAN, getOwned, normalizeEmail, requireWorkspaceRole } from "@/lib/workspace.server";

const id = z.string().min(1).max(100);
const blocked = (problems) => Object.assign(new AccessError(problems.map((p) => p.message).join(" "), 422), { code: problems[0]?.code });

const jobView = (g) => ({
  id: g.id, state: g.state, count: g.count, estimated_credits: g.estimated_credits ?? null, charged_credits: g.charged_credits ?? null,
  variant_ids: g.variant_ids ?? [], error_message: g.error_message ?? null, created_date: g.created_date,
});

async function workspaceLearning(entities, workspace) {
  const [tests, results] = await Promise.all([
    entities.ViralTest.filter({ tenant_id: workspace.id }, "-updated_date", 500),
    entities.PerformanceResult.filter({ tenant_id: workspace.id }, "-created_date", 2000),
  ]);
  const rows = results.map((r) => ({ test_id: r.test_id, variant_id: r.variant_id, ...Object.fromEntries(Object.keys(RESULT_FIELDS).map((k) => [k, r[k] ?? null])) }));
  return recommendations(tests.map((t) => ({ ...t, variants: (t.variants ?? []).map((v) => cleanVariant(v)) })), rows);
}
const brandOf = async (entities, workspace, project) => {
  if (!project.brand_id) return null;
  const b = await entities.Brand.get(project.brand_id).catch(() => null);
  return b?.tenant_id === workspace.id ? b : null;
};

/** Check a request and price it. Asking for a promise of reach is refused before any price. */
export const estimateViralVariants = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, testId: id, count: z.number().int().min(1).max(VIRAL_COPY_LIMITS.variants), instructions: z.string().trim().max(VIRAL_COPY_LIMITS.instructions).default(""), idempotencyKey: z.string().uuid() }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.edit);
    const test = await getOwned(entities, "ViralTest", data.testId, workspace.id);
    const existing = await entities.Generation.filter({ tenant_id: workspace.id, idempotency_key: data.idempotencyKey }, "-created_date", 1);
    if (existing[0]) return { job: jobView(existing[0]) };
    const problems = viralRequestProblems({ test, count: data.count, instructions: data.instructions });
    if (problems.length) throw blocked(problems);
    const screened = await screenText({ client: moderation(), texts: [data.instructions, test.idea].filter(Boolean) });
    if (screened.problems[0]?.code === "MODERATION_UNAVAILABLE") throw new AccessError(screened.problems[0].message, 503);
    if (screened.problems.length) throw blocked(screened.problems);
    let price = null;
    try {
      price = (await ledger.prices([VIRAL_MODEL]))[0]?.credits_per_unit ?? null;
    } catch (error) {
      if (!isLedgerOffline(error)) throw error;
    }
    if (price == null) throw blocked([{ code: "PRICE_MISSING", message: "The variant writer has no price yet, so it can't run. An admin sets it in Admin › Model prices." }]);
    const email = normalizeEmail(context.user.email);
    const job = await ledger.estimate({
      tenantId: workspace.id, planId: workspace.plan_id ?? null, projectId: test.project_id, userId: email, channel: "ui", providerModelId: VIRAL_MODEL,
      unitsWorstCase: data.count, unitsExpected: data.count, idempotencyKey: data.idempotencyKey, deadlineSeconds: jobDeadlineSeconds(getModel(VIRAL_MODEL)),
    });
    const gen = await entities.Generation.create({
      tenant_id: workspace.id, project_id: test.project_id, ledger_job_id: job.id, idempotency_key: data.idempotencyKey, model_id: VIRAL_MODEL,
      prompt: (data.instructions || `Variants for ${test.title}`).slice(0, 2000), count: data.count, state: job.state,
      estimated_credits: job.worst_case_credits, output_asset_ids: [], requested_by: email,
      viral_request: { test_id: test.id, count: data.count, instructions: data.instructions },
    });
    return { job: jobView(gen) };
  });

/** Approve the price and write. Charged for the variants saved to the test. */
export const approveViralVariants = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, generationId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.edit);
    const gen = await getOwned(entities, "Generation", data.generationId, workspace.id);
    if (gen.model_id !== VIRAL_MODEL) throw new AccessError("Not found.", 404);
    if (gen.state !== "estimated") return { job: jobView(gen) };
    const email = normalizeEmail(context.user.email);
    const req = gen.viral_request ?? {};
    const test = await getOwned(entities, "ViralTest", req.test_id, workspace.id);
    const project = await getOwned(entities, "Project", test.project_id, workspace.id);
    const problems = viralRequestProblems({ test, count: gen.count, instructions: req.instructions });
    if (problems.length) {
      const job = await ledger.cancel(gen.ledger_job_id, email).catch(() => null);
      await entities.Generation.update(gen.id, { state: job?.state ?? "cancelled", error_code: problems[0].code, error_message: problems.map((p) => p.message).join(" "), finished_at: new Date().toISOString() });
      throw blocked(problems);
    }
    const [brand, recs] = await Promise.all([brandOf(entities, workspace, project), workspaceLearning(entities, workspace)]);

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

    const run = await runSingleAndSettle({
      job, units: gen.count, ledger, eventId: `generation:${gen.id}`,
      produce: async () => {
        const prompt = buildViralPrompt({ test: { ...test, variants: (test.variants ?? []).map((v) => cleanVariant(v)) }, brand, count: gen.count, instructions: req.instructions, recs });
        const variants = parseViralVariants(await writeViralVariants(context, job, prompt), gen.count);
        if (!variants) throw Object.assign(new ProviderError("technical", "The writer didn't return usable variants."), { failure: "corrupt_output", charged: true });
        const screened = await screenText({ client: moderation(), texts: variants.flatMap(variantTexts) });
        if (screened.problems[0]?.code === "MODERATION_UNAVAILABLE") throw Object.assign(new ProviderError("technical", screened.problems[0].message), { charged: true });
        if (screened.problems.length) throw Object.assign(new ProviderError("policy", "What was written didn't pass the safety check, so it wasn't saved."), { charged: true });
        const fresh = await entities.ViralTest.get(test.id);
        const room = Math.max(0, VIRAL_LIMITS.variants - (fresh.variants ?? []).length);
        const keep = variants.slice(0, room);
        if (!keep.length) throw Object.assign(new ProviderError("technical", "The test is full, so nothing was added."), { charged: false });
        await entities.ViralTest.update(test.id, { variants: [...(fresh.variants ?? []), ...keep], updated_by: email });
        return { ids: keep.map((v) => v.id) };
      },
      unitsOf: (out) => out.ids.length,
    });
    const out = run.outputs[0];
    const updated = await entities.Generation.update(gen.id, {
      state: run.job.state, charged_credits: run.job.consumed_credits, error_code: run.code, error_message: run.message, finished_at: new Date().toISOString(), variant_ids: out?.ids ?? [],
    });
    if (out) await logActivity({ context, entities, tenantId: workspace.id, action: "viral.write_variants", target: { type: "viral_test", id: test.id, name: test.title }, detail: { variants: out.ids.length, credits: run.job.consumed_credits } });
    return { job: jobView(updated) };
  });
