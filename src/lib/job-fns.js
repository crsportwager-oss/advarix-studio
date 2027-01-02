// Server functions for the paid job flow (Sections 11–16, Appendix B):
//   estimate → the member approves the price → credits reserved → generate → charge for what succeeded.
// Every check runs on the server. The credit ledger holds the money and the job state; the Generation
// entity holds the inputs and outputs. Technical failures and provider refusals are never charged.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { logActivity } from "@/lib/activity.server";
import { requireUser } from "@/lib/auth-middleware";
import { brandStyleText, composePrompt } from "@/lib/brand-style";
import { checkGenerationRequest } from "@/lib/job-rules";
import { runAndSettle, runSingleAndSettle } from "@/lib/job-runner";
import { LedgerError, isLedgerOffline, ledger } from "@/lib/ledger.server";
import { getPreset } from "@/lib/image-presets";
import { CREATE_KINDS, FINAL_STATES, MODELS, getModel, jobDeadlineSeconds, syncFromJob, voiceUnits } from "@/lib/models";
import { ProviderError, generateImage } from "@/lib/providers/base44-image.server";
import { consentStatus, licenceStatus } from "@/lib/rights";
import { isEvidence, signedUrl, storeUpload } from "@/lib/uploads.server";
import { AccessError, CAN, getOwned, normalizeEmail, requireWorkspaceRole } from "@/lib/workspace.server";
import { ScreenError, screenText } from "@/lib/moderation";
import { finalRenderStillAllowed, panelRequest } from "@/lib/storyboard.server";
import { moderation } from "@/lib/moderation.server";

const id = z.string().min(1).max(100);
const VIEW_ROLES = ["owner", "admin", "editor", "reviewer", "viewer"];

/** The request can't go ahead: every problem in one plain message, with the first problem's code. */
function requestBlocked(problems) {
  return Object.assign(new AccessError(problems.map((p) => p.message).join(" "), 422), { code: problems[0]?.code });
}

/** Everything the rules need, loaded from the workspace's own records. */
async function loadRequestContext(entities, workspace, project, { referenceAssetIds = [], consentId = null }) {
  const brand = project.brand_id ? await entities.Brand.get(project.brand_id).catch(() => null) : null;
  const references = [];
  for (const assetId of referenceAssetIds) {
    const asset = await getOwned(entities, "Asset", assetId, workspace.id);
    if (isEvidence(asset) || asset.status === "deleted") throw new AccessError("Not found.", 404);
    const licence = asset.licence_id ? await entities.Licence.get(asset.licence_id).catch(() => null) : null;
    references.push({ asset, licence: licence?.tenant_id === workspace.id ? licence : null });
  }
  const consent = consentId ? await getOwned(entities, "ConsentRecord", consentId, workspace.id) : null;
  return { brand: brand?.tenant_id === workspace.id ? brand : null, references, person: consentId ? { consent } : null };
}

const view = (g) => ({
  id: g.id, project_id: g.project_id, model_id: g.model_id, prompt: g.prompt, brand_style: g.brand_style ?? "", count: g.count, state: g.state,
  preset_id: g.preset_id ?? null, preset_label: getPreset(g.preset_id)?.label ?? (g.preset_id ? "Retired preset" : null), preset_text: g.preset_text ?? "",
  reference_asset_ids: g.reference_asset_ids ?? [], consent_id: g.consent_id ?? null, output_asset_ids: g.output_asset_ids ?? [],
  estimated_credits: g.estimated_credits ?? null, charged_credits: g.charged_credits ?? null,
  error_message: g.error_message ?? null, requested_by: g.requested_by, approved_by: g.approved_by ?? null,
  created_date: g.created_date, finished_at: g.finished_at ?? null,
  kind: getModel(g.model_id)?.kind ?? "image", ratio: g.ratio ?? null, voice_name: g.voice_name ?? null,
  storyboard_id: g.storyboard_id ?? null, panel_id: g.panel_id ?? null, panel_stage: g.panel_stage ?? null, skip_approval: Boolean(g.skip_approval),
});

/** What can be made in this project, at what price, and with which references and consents. */
export const getCreateOptions = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, projectId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace, membership } = await requireWorkspaceRole(context, data.tenantId, VIEW_ROLES);
    const project = await getOwned(entities, "Project", data.projectId, workspace.id);
    const email = normalizeEmail(context.user.email);
    const now = Date.now();
    const { brand } = await loadRequestContext(entities, workspace, project, {});
    const { videoConfigured } = await import("@/lib/providers/runway-video.server");
    const { voiceClient, voiceConfigured } = await import("@/lib/providers/elevenlabs-voice.server");
    const on = { video: videoConfigured(), voice: voiceConfigured() };
    const offered = MODELS.filter((m) => CREATE_KINDS.has(m.kind) && (on[m.kind] ?? true));
    // The voices to choose from (stock voices only). If ElevenLabs doesn't answer, voice can't be chosen.
    const voices = on.voice ? await voiceClient().listVoices().catch(() => null) : null;

    let prices = [];
    let balance = null;
    let billing = "connected";
    try {
      [prices, balance] = await Promise.all([ledger.prices(offered.map((m) => m.id)), ledger.balance(workspace.id, email)]);
    } catch (error) {
      if (!isLedgerOffline(error)) throw error;
      billing = "offline";
    }

    const [assets, licences, consents] = await Promise.all([
      entities.Asset.filter({ tenant_id: workspace.id, project_id: project.id, type: "image", status: "ready" }, "-created_date", 200),
      entities.Licence.filter({ tenant_id: workspace.id }, "-created_date", 500),
      entities.ConsentRecord.filter({ tenant_id: workspace.id }, "-created_date", 500),
    ]);
    const licenceById = new Map(licences.map((l) => [l.id, l]));
    const references = await Promise.all(assets.filter((a) => !isEvidence(a)).slice(0, 60).map(async (a) => {
      const l = a.licence_id ? licenceById.get(a.licence_id) : null;
      const usable = Boolean(l && l.commercial_use && licenceStatus(l, now) !== "expired");
      return { id: a.id, name: a.name, preview_url: await signedUrl(context, a, 3600), usable };
    }));

    return {
      project: { id: project.id, name: project.name },
      brand: brand ? { name: brand.name, style: brandStyleText(brand) } : null,
      models: offered.map((m) => ({ ...m, credits_per_unit: prices.find((p) => p.provider_model_id === m.id)?.credits_per_unit ?? null })),
      balance,
      billing,
      references,
      consents: consents
        .filter((c) => consentStatus(c, now) === "active" && c.scope !== "voice" && (c.permitted_uses ?? []).includes("ai_likeness"))
        .map((c) => ({ id: c.id, subject_name: c.subject_name, expires_at: c.expires_at ?? null })),
      canRun: CAN.edit.includes(membership.role),
      voices,
    };
  });

/** Check the request and get a price. Nothing is charged until the member approves. */
export const estimateGeneration = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({
    tenantId: id,
    projectId: id,
    modelId: z.string().max(100),
    prompt: z.string().max(4000),
    count: z.number().int(),
    referenceAssetIds: z.array(id).max(10).default([]),
    consentId: id.nullable().default(null),
    useBrandStyle: z.boolean().default(true),
    presetId: z.string().max(40).nullable().default(null),
    ratio: z.enum(["landscape", "portrait"]).nullable().default(null),
    voiceId: z.string().max(100).nullable().default(null),
    // A storyboard panel's preview or final render: the server builds the request from the stored panel.
    panel: z.object({
      storyboardId: id,
      panelId: z.string().min(1).max(40),
      stage: z.enum(["preview", "final"]),
      skipApproval: z.boolean().default(false),
    }).nullable().default(null),
    idempotencyKey: z.string().uuid(),
  }))
  .handler(async ({ data: input, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, input.tenantId, CAN.edit);
    const project = await getOwned(entities, "Project", input.projectId, workspace.id);
    const existing = await entities.Generation.filter({ tenant_id: workspace.id, idempotency_key: input.idempotencyKey }, "-created_date", 1);
    if (existing[0]) return { generation: view(existing[0]) };
    let data = input;
    let link = {};
    if (input.panel) {
      const req = await panelRequest({ entities, workspace, project, ...input.panel });
      data = { ...input, modelId: req.modelId, prompt: req.prompt, count: req.count, ratio: req.ratio, referenceAssetIds: req.referenceAssetIds, consentId: null, presetId: null, voiceId: null };
      link = req.link;
    }

    const found = getModel(data.modelId);
    const model = found && CREATE_KINDS.has(found.kind) ? found : null;
    const refs = [...new Set(data.referenceAssetIds)];
    const ctx = await loadRequestContext(entities, workspace, project, { referenceAssetIds: refs, consentId: data.consentId });
    const isVoice = model?.kind === "voice";
    // The brand's image style describes pictures, so it isn't added to a voice-over script.
    const brandStyle = data.useBrandStyle && !isVoice ? brandStyleText(ctx.brand) : "";
    const ratio = model?.kind === "video" ? data.ratio : null;
    // The preset's text comes from the app's list, never from the browser.
    const presetText = data.presetId ? getPreset(data.presetId)?.text ?? "" : "";
    // A voice-over is priced from its script's length, worked out here, never taken from the browser.
    const count = isVoice ? voiceUnits(data.prompt) : data.count;
    let voice = null;
    if (isVoice && data.voiceId) {
      const { voiceClient } = await import("@/lib/providers/elevenlabs-voice.server");
      const voices = await voiceClient().listVoices().catch(() => { throw new AccessError("The voice service didn't answer. Try again in a moment.", 503); });
      voice = voices.find((v) => v.id === data.voiceId) ?? null;
      if (!voice) throw requestBlocked([{ code: "VALIDATION_FAILED", message: "That voice isn't available. Choose another." }]);
    }
    const problems = checkGenerationRequest({ model, prompt: data.prompt, count, brandStyle, presetId: data.presetId, presetText, ratio, voiceId: voice?.id ?? null, ...ctx });
    if (problems.length) throw requestBlocked(problems);
    // The moderation service reads the request too, before anything is priced (Section 30).
    const screened = await screenText({ client: moderation(), texts: [data.prompt, presetText, brandStyle].filter(Boolean) });
    if (screened.problems[0]?.code === "MODERATION_UNAVAILABLE") throw new AccessError(screened.problems[0].message, 503);
    if (screened.problems.length) throw requestBlocked(screened.problems);

    const email = normalizeEmail(context.user.email);
    const job = await ledger.estimate({
      tenantId: workspace.id, planId: workspace.plan_id ?? null, projectId: project.id, userId: email, channel: "ui", providerModelId: model.id,
      unitsWorstCase: count, unitsExpected: count, idempotencyKey: data.idempotencyKey, deadlineSeconds: jobDeadlineSeconds(model),
    });
    const generation = await entities.Generation.create({
      tenant_id: workspace.id, project_id: project.id, ledger_job_id: job.id, idempotency_key: data.idempotencyKey,
      model_id: model.id, prompt: data.prompt.trim(), brand_style: brandStyle, ...(data.presetId ? { preset_id: data.presetId, preset_text: presetText } : {}), count, ...(ratio ? { ratio } : {}), ...(voice ? { voice_id: voice.id, voice_name: voice.name } : {}), reference_asset_ids: refs, consent_id: data.consentId, ...link,
      state: job.state, estimated_credits: job.worst_case_credits, output_asset_ids: [], requested_by: email,
    });
    return { generation: view(generation), pricePerUnit: job.approved_credits_per_unit };
  });

/**
 * Approve the price and run. The checks run again first, in case consent was withdrawn or a licence
 * expired since the estimate. Credits are reserved before the provider is called; afterwards only
 * the images that were actually delivered are charged, and the rest is released.
 */
export const approveGeneration = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, generationId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.edit);
    const gen = await getOwned(entities, "Generation", data.generationId, workspace.id);
    if (gen.state !== "estimated") return { generation: view(gen) };
    const email = normalizeEmail(context.user.email);
    const model = getModel(gen.model_id);
    if (!CREATE_KINDS.has(model?.kind)) throw new AccessError("Approve this job in the project's Scripts tab.", 409);
    const project = await getOwned(entities, "Project", gen.project_id, workspace.id);
    const ctx = await loadRequestContext(entities, workspace, project, { referenceAssetIds: gen.reference_asset_ids ?? [], consentId: gen.consent_id ?? null });

    const problems = checkGenerationRequest({ model, prompt: gen.prompt, count: gen.count, brandStyle: gen.brand_style ?? "", presetId: gen.preset_id ?? null, presetText: gen.preset_text ?? "", ratio: gen.ratio ?? null, voiceId: gen.voice_id ?? null, ...ctx });
    // A storyboard panel's video may start only while the panel is approved and unchanged, unless the
    // member chose to skip approval for this render (Section 22).
    if (gen.panel_stage === "final") {
      const why = await finalRenderStillAllowed(entities, workspace, gen);
      if (why) problems.push({ code: "VALIDATION_FAILED", message: why });
    }
    if (problems.length) {
      const job = await ledger.cancel(gen.ledger_job_id, email).catch(() => null);
      await entities.Generation.update(gen.id, { state: job?.state ?? "cancelled", error_code: problems[0].code, error_message: problems.map((p) => p.message).join(" "), finished_at: new Date().toISOString() });
      throw requestBlocked(problems);
    }

    // Make sure the ledger enforces the project's current spending cap, then reserve and claim the job
    // so a second click can't start it twice.
    await ledger.setProjectCap(workspace.id, project.id, project.max_approved_spend ?? null);
    let job = await ledger.reserve(gen.ledger_job_id, email);
    try {
      job = await ledger.claimQueued(job.id);
    } catch (error) {
      if (error instanceof LedgerError && error.code === "INVALID_STATE_TRANSITION") {
        return { generation: view(await entities.Generation.get(gen.id)) };
      }
      throw error;
    }
    await entities.Generation.update(gen.id, { state: "queued", approved_by: email });
    await logActivity({ context, entities, tenantId: workspace.id, action: "generation.approve", target: { type: "project", id: project.id, name: project.name }, detail: { model: model.id, count: gen.count, worst_case_credits: job.worst_case_credits, ...(gen.panel_id ? { storyboard_panel: gen.panel_id, stage: gen.panel_stage, skipped_approval: Boolean(gen.skip_approval) } : {}) } });
    job = await ledger.running(job.id);
    await entities.Generation.update(gen.id, { state: "running" });

    const referenceUrls = (await Promise.all(ctx.references.map((r) => signedUrl(context, r.asset, 3600)))).filter(Boolean);
    if (model.kind === "voice") {
      const { voiceClient } = await import("@/lib/providers/elevenlabs-voice.server");
      const run = await runSingleAndSettle({
        job, units: gen.count, ledger, eventId: `generation:${gen.id}`,
        produce: async () => {
          const audio = await voiceClient().speak({ voiceId: gen.voice_id, text: gen.prompt });
          const name = `${gen.prompt.slice(0, 40).replace(/[^\p{L}\p{N} -]/gu, "").trim() || "Voice-over"}.${audio.ext}`;
          const { asset } = await storeUpload(context, entities, workspace, new File([audio.bytes], name, { type: audio.mime }), {
            projectId: project.id, source: "generated", tags: ["generated", "voice"],
            provenance: { job_id: job.id, generation_id: gen.id, provider: model.provider, model: model.id, voice: gen.voice_name ?? gen.voice_id, prompt: gen.prompt, consent_ids: [], reference_asset_ids: [] },
          });
          return asset.id;
        },
      });
      if (run.failures[0] && !run.failures[0].kind) console.error("voice-over failed", run.failures[0]?.message);
      const updated = await entities.Generation.update(gen.id, {
        state: run.job.state, output_asset_ids: run.outputs, charged_credits: run.job.consumed_credits,
        error_code: run.code, error_message: run.message, finished_at: new Date().toISOString(),
      });
      return { generation: view(updated) };
    }
    if (model.async) {
      // Video: hand the job to the provider and return; the job list and the background run finish it.
      const { videoClient } = await import("@/lib/providers/runway-video.server");
      const { startVideoJob } = await import("@/lib/video-runner");
      const started = await startVideoJob({
        job, ledger, client: videoClient(),
        input: { prompt: composePrompt(gen.prompt, gen.brand_style), imageUrl: referenceUrls[0] ?? null, seconds: gen.count, ratio: gen.ratio ?? "landscape" },
      });
      return { generation: view(await entities.Generation.update(gen.id, started)) };
    }
    const produce = async (i) => {
      const image = await generateImage(context, job, { prompt: composePrompt(gen.prompt, gen.preset_text, gen.brand_style), referenceUrls });
      const name = `${gen.prompt.slice(0, 40).replace(/[^\p{L}\p{N} -]/gu, "").trim() || "Generated image"} ${i + 1}.${image.ext}`;
      const { asset } = await storeUpload(context, entities, workspace, new File([image.bytes], name, { type: image.mime }), {
        projectId: project.id,
        source: "generated",
        tags: ["generated"],
        provenance: {
          job_id: job.id, generation_id: gen.id, provider: model.provider, model: model.id,
          prompt: gen.prompt, preset: gen.preset_id ?? null, consent_ids: gen.consent_id ? [gen.consent_id] : [], reference_asset_ids: gen.reference_asset_ids ?? [],
        },
      });
      return asset.id;
    };
    const run = await runAndSettle({ job, count: gen.count, produce, ledger, eventId: `generation:${gen.id}` });
    for (const f of run.failures) if (!(f instanceof ProviderError || f instanceof ScreenError)) console.error("generation output failed", f?.message);
    job = run.job;
    const { outputs, code, message } = run;

    const updated = await entities.Generation.update(gen.id, {
      state: job.state, output_asset_ids: outputs, charged_credits: job.consumed_credits,
      error_code: code, error_message: message, finished_at: new Date().toISOString(),
    });
    return { generation: view(updated) };
  });

/** Decline an estimate. Nothing was reserved, so nothing changes in the balance. */
export const cancelGeneration = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, generationId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.edit);
    const gen = await getOwned(entities, "Generation", data.generationId, workspace.id);
    if (gen.state !== "estimated") throw new AccessError("Only a job that hasn't been approved yet can be cancelled here.", 409);
    const job = await ledger.cancel(gen.ledger_job_id, normalizeEmail(context.user.email));
    const project = await entities.Project.get(gen.project_id).catch(() => null);
    await logActivity({ context, entities, tenantId: workspace.id, action: "generation.cancel", target: { type: "project", id: gen.project_id, name: project?.name }, detail: { model: gen.model_id, count: gen.count } });
    return { generation: view(await entities.Generation.update(gen.id, { state: job.state, finished_at: new Date().toISOString() })) };
  });

/** A project's generations, newest first, with state refreshed from the ledger for unfinished ones. */
export const listGenerations = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, projectId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, VIEW_ROLES);
    await getOwned(entities, "Project", data.projectId, workspace.id);
    const email = normalizeEmail(context.user.email);
    const rows = (await entities.Generation.filter({ tenant_id: workspace.id, project_id: data.projectId }, "-created_date", 80))
      .filter((g) => CREATE_KINDS.has(getModel(g.model_id)?.kind ?? "image")).slice(0, 50);

    const refreshed = await Promise.all(rows.map(async (g) => {
      if (FINAL_STATES.has(g.state) || g.state === "estimated") return g;
      if (g.state === "running" && g.provider_task_id && getModel(g.model_id)?.async) {
        const { advanceVideo } = await import("@/lib/video-jobs.server");
        const moved = await advanceVideo({ context, entities, ledger, gen: g }).catch(() => g);
        if (moved.state !== "running") return moved;
      }
      try {
        const job = await ledger.getJob(workspace.id, email, g.ledger_job_id);
        const change = syncFromJob(g, job);
        if (change && FINAL_STATES.has(change.state) && g.provider_task_id) {
          // The ledger ended the job (past its deadline): stop the provider's task so it isn't paid for.
          const { videoClient } = await import("@/lib/providers/runway-video.server");
          await Promise.resolve().then(() => videoClient().cancel(g.provider_task_id)).catch(() => {});
        }
        return change ? await entities.Generation.update(g.id, change) : g;
      } catch {
        return g;
      }
    }));

    const outputIds = [...new Set(refreshed.flatMap((g) => g.output_asset_ids ?? []))].slice(0, 120);
    const outputs = await Promise.all(outputIds.map(async (assetId) => {
      const a = await entities.Asset.get(assetId).catch(() => null);
      if (!a || a.tenant_id !== workspace.id || a.status === "deleted") return null;
      return { id: a.id, name: a.name, type: a.type, preview_url: await signedUrl(context, a, 3600) };
    }));
    return { generations: refreshed.map(view), outputs: outputs.filter(Boolean) };
  });
