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
import { identitySummary, loadCharacter } from "@/lib/character.server";
import { CHECK_MODEL, characterProblems, characterPrompt, correctivePrompt, identitySettings, modelLockProblem, worstCaseAttempts } from "@/lib/identity-rules";
import { runCharacterJob } from "@/lib/identity-runner";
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
  // With a character, the price includes the identity checks (their own ledger job).
  estimated_credits: g.estimated_credits == null ? null : g.estimated_credits + (g.check_estimated_credits ?? 0),
  charged_credits: g.charged_credits == null ? null : g.charged_credits + (g.check_charged_credits ?? 0),
  character_id: g.character_id ?? null, identity_summary: g.identity_summary ?? null,
  identity: g.character_id ? { threshold: g.identity_threshold, maxCorrections: g.identity_max_corrections, imageCredits: g.estimated_credits ?? null, checkCredits: g.check_estimated_credits ?? null } : null,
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
      [prices, balance] = await Promise.all([ledger.prices([...offered.map((m) => m.id), CHECK_MODEL]), ledger.balance(workspace.id, email)]);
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
      // Characters (Section 23), with what would stop each being used, and the project's identity settings.
      characters: await Promise.all((await entities.Character.filter({ tenant_id: workspace.id, status: "active" }, "name", 100)).map(async (c) => ({
        id: c.id, name: c.name, locked_model_id: c.locked_model_id ?? null, references: (c.references ?? []).length,
        problems: characterProblems(await loadCharacter(entities, workspace, c.id)).map((p) => p.message),
      }))),
      identity: { ...identitySettings(project), checkPrice: prices.find((p) => p.provider_model_id === CHECK_MODEL)?.credits_per_unit ?? null },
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
    // Make the images with a character (Section 23): its references and profile go with the request,
    // and every image is scored for identity drift and corrected within the approved credits.
    characterId: id.nullable().default(null),
    confirmModelChange: z.boolean().default(false),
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
      data = { ...input, modelId: req.modelId, prompt: req.prompt, count: req.count, ratio: req.ratio, referenceAssetIds: req.referenceAssetIds, consentId: null, presetId: null, voiceId: null, characterId: req.characterId ?? null };
      link = req.link;
    }

    const found = getModel(data.modelId);
    const model = found && CREATE_KINDS.has(found.kind) ? found : null;
    // A character's reference images go first, then the member's own, within the model's limit.
    const who = data.characterId ? await loadCharacter(entities, workspace, data.characterId) : null;
    const characterRefs = who ? who.references.filter((r) => r.asset).map((r) => r.asset.id) : [];
    // With a character, its references come first and the member's are dropped past the model's limit.
    const refs = [...new Set([...characterRefs, ...data.referenceAssetIds])].slice(0, who ? (found?.maxReferences ?? 4) : undefined);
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
    const identity = who ? identitySettings(project) : null;
    let checkPrice = null;
    if (who) {
      if (model && model.kind !== "image") problems.push({ code: "VALIDATION_FAILED", message: "Characters can be used for images only, for now." });
      problems.push(...characterProblems(who));
      const locked = model && modelLockProblem(who.character, model.id, data.confirmModelChange);
      if (locked) problems.push(locked);
      // The identity check needs a price before a character can be used.
      checkPrice = (await ledger.prices([CHECK_MODEL]).catch(() => []))[0]?.credits_per_unit ?? null;
      if (checkPrice == null) problems.push({ code: "VALIDATION_FAILED", message: "Identity checks aren't switched on yet, so characters can't be used. An admin sets their price in Admin › Model prices." });
    }
    if (problems.length) throw requestBlocked(problems);
    // The moderation service reads the request too, before anything is priced (Section 30).
    const screened = await screenText({ client: moderation(), texts: [data.prompt, presetText, brandStyle, who ? characterPrompt(who.character) : ""].filter(Boolean) });
    if (screened.problems[0]?.code === "MODERATION_UNAVAILABLE") throw new AccessError(screened.problems[0].message, 503);
    if (screened.problems.length) throw requestBlocked(screened.problems);

    const email = normalizeEmail(context.user.email);
    // With a character, the worst case is every image with all its corrections, each checked; the
    // expected case is one try per image. Both are reserved on approval, and only what's used is charged.
    const worst = identity ? worstCaseAttempts(count, identity.maxCorrections) : count;
    const job = await ledger.estimate({
      tenantId: workspace.id, planId: workspace.plan_id ?? null, projectId: project.id, userId: email, channel: "ui", providerModelId: model.id,
      unitsWorstCase: worst, unitsExpected: count, idempotencyKey: data.idempotencyKey, deadlineSeconds: jobDeadlineSeconds(model),
    });
    const checkJob = identity ? await ledger.estimate({
      tenantId: workspace.id, planId: workspace.plan_id ?? null, projectId: project.id, userId: email, channel: "ui", providerModelId: CHECK_MODEL,
      unitsWorstCase: worst, unitsExpected: count, idempotencyKey: `${data.idempotencyKey}:identity`, deadlineSeconds: jobDeadlineSeconds(model),
    }) : null;
    const generation = await entities.Generation.create({
      tenant_id: workspace.id, project_id: project.id, ledger_job_id: job.id, idempotency_key: data.idempotencyKey,
      model_id: model.id, prompt: data.prompt.trim(), brand_style: brandStyle, ...(data.presetId ? { preset_id: data.presetId, preset_text: presetText } : {}), count, ...(ratio ? { ratio } : {}), ...(voice ? { voice_id: voice.id, voice_name: voice.name } : {}), reference_asset_ids: refs, consent_id: data.consentId, ...link,
      ...(identity ? {
        character_id: who.character.id, check_job_id: checkJob.id, check_estimated_credits: checkJob.worst_case_credits,
        identity_threshold: identity.threshold, identity_max_corrections: identity.maxCorrections, confirm_model_change: data.confirmModelChange,
      } : {}),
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
    // The character's rights, consent and model are checked again: consent can be withdrawn meanwhile.
    const who = gen.character_id ? await loadCharacter(entities, workspace, gen.character_id).catch(() => null) : null;
    if (gen.character_id) {
      if (!who) problems.push({ code: "VALIDATION_FAILED", message: "That character was deleted." });
      else {
        problems.push(...characterProblems(who));
        const locked = modelLockProblem(who.character, model.id, Boolean(gen.confirm_model_change));
        if (locked) problems.push(locked);
      }
    }
    if (problems.length) {
      if (gen.check_job_id) await ledger.cancel(gen.check_job_id, email).catch(() => null);
      const job = await ledger.cancel(gen.ledger_job_id, email).catch(() => null);
      await entities.Generation.update(gen.id, { state: job?.state ?? "cancelled", error_code: problems[0].code, error_message: problems.map((p) => p.message).join(" "), finished_at: new Date().toISOString() });
      throw requestBlocked(problems);
    }

    // Make sure the ledger enforces the project's current spending cap, then reserve and claim the job
    // so a second click can't start it twice.
    await ledger.setProjectCap(workspace.id, project.id, project.max_approved_spend ?? null);
    // With a character, the identity checks are reserved first; if the images then can't be reserved,
    // the checks are released again.
    let checkJob = gen.check_job_id ? await ledger.reserve(gen.check_job_id, email) : null;
    let job;
    try {
      job = await ledger.reserve(gen.ledger_job_id, email);
    } catch (error) {
      if (checkJob) await ledger.cancel(checkJob.id, email).catch(() => null);
      throw error;
    }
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
    if (who) {
      try {
        checkJob = await ledger.running((await ledger.claimQueued(checkJob.id)).id);
      } catch (error) {
        // Nothing was made: the images aren't charged, and the checks are released.
        const failed = await ledger.failTechnical(job.id, { errorCode: "PROVIDER_UNAVAILABLE", detail: "The identity check couldn't start.", actorId: "system:worker" });
        await ledger.cancel(checkJob.id, email).catch(() => null);
        await entities.Generation.update(gen.id, { state: failed.state, error_code: "PROVIDER_UNAVAILABLE", error_message: "The identity check couldn't start. You were not charged.", finished_at: new Date().toISOString() });
        throw error;
      }
      const { scoreIdentity } = await import("@/lib/providers/base44-identity.server");
      const character = who.character;
      const base = composePrompt(`${characterPrompt(character)} ${gen.prompt}`, gen.preset_text, gen.brand_style);
      const refUrls = (await Promise.all(who.references.filter((r) => r.asset).map((r) => signedUrl(context, r.asset, 3600)))).filter(Boolean);
      const assets = new Map();
      const run = await runCharacterJob({
        imageJob: job, checkJob, count: gen.count, maxCorrections: gen.identity_max_corrections ?? 0, threshold: gen.identity_threshold ?? 30, ledger, eventId: `generation:${gen.id}`,
        generate: async (i, attempt, last) => {
          const prompt = attempt === 0 ? base : correctivePrompt(base, character, last?.differences, attempt);
          const image = await generateImage(context, job, { prompt, referenceUrls });
          const name = `${character.name} ${i + 1}${attempt ? ` correction ${attempt}` : ""}.${image.ext}`.replace(/[^\p{L}\p{N} .-]/gu, "");
          const { asset } = await storeUpload(context, entities, workspace, new File([image.bytes], name, { type: image.mime }), {
            projectId: project.id, source: "generated", tags: ["generated", "character", ...(attempt ? ["identity-correction"] : [])],
            provenance: {
              job_id: job.id, generation_id: gen.id, provider: model.provider, model: model.id, prompt, preset: gen.preset_id ?? null, character_id: character.id,
              consent_ids: [gen.consent_id, character.real_person ? character.consent_record_id : null].filter(Boolean), reference_asset_ids: gen.reference_asset_ids ?? [],
            },
          });
          assets.set(asset.id, asset);
          return asset.id;
        },
        score: async (assetId, i, attempt) => {
          const imageUrl = await signedUrl(context, assets.get(assetId), 3600);
          return scoreIdentity(context, checkJob, { character, referenceUrls: refUrls, imageUrl, callId: `${i}-${attempt}` });
        },
      });
      for (const f of run.failures ?? []) if (!(f instanceof ProviderError || f instanceof ScreenError)) console.error("character image failed", f?.message);
      // Every image made gets its drift score stored (Section 23: stored per output).
      for (const c of run.checks) {
        await entities.IdentityCheck.create({
          tenant_id: workspace.id, project_id: project.id, character_id: character.id, generation_id: gen.id, asset_id: c.asset_id,
          output: c.output, attempt: c.attempt, ...(c.drift == null ? {} : { drift: c.drift }), threshold: gen.identity_threshold, differences: c.differences, state: c.state,
        });
      }
      if (run.images > 0 && character.locked_model_id !== model.id) await entities.Character.update(character.id, { locked_model_id: model.id });
      const summary = identitySummary(run.checks);
      await logActivity({ context, entities, tenantId: workspace.id, action: "character.identity_checked", target: { type: "character", id: character.id, name: character.name }, detail: { generation: gen.id, images: run.images, ...summary } });
      const updated = await entities.Generation.update(gen.id, {
        state: run.imageJob.state, output_asset_ids: run.outputs, charged_credits: run.imageJob.consumed_credits, check_charged_credits: run.checkJob.consumed_credits ?? 0,
        identity_summary: summary, error_code: run.code, error_message: run.message, finished_at: new Date().toISOString(),
      });
      return { generation: view(updated) };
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
    if (gen.check_job_id) await ledger.cancel(gen.check_job_id, normalizeEmail(context.user.email)).catch(() => null);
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
