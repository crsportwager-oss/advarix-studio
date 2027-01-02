// Server functions for the Audio tab (Section 27): mixes and their tracks, each track's rights record, the
// export (checked here, rendered in the browser), and sound effects and ambience made with ElevenLabs.
//
// The rights record is worked out here from the workspace's own files, licences and consents, stored on
// each track when the mix is saved, and worked out again before every export: an export is refused while
// any audible track's rights don't hold.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { logActivity } from "@/lib/activity.server";
import { AUDIO_LIMITS, LOUDNESS_TARGETS, MIX_USES, TARGET_BOUNDS, TRACK_KINDS, audibleTracks, cleanTargetChange, cleanTrack, loudnessTargets, mixProblems, mixSeconds, trackRights } from "@/lib/audio-rules";
import { requireUser } from "@/lib/auth-middleware";
import { runSingleAndSettle } from "@/lib/job-runner";
import { LedgerError, isLedgerOffline, ledger } from "@/lib/ledger.server";
import { getModel, jobDeadlineSeconds } from "@/lib/models";
import { screenText } from "@/lib/moderation";
import { moderation } from "@/lib/moderation.server";
import { adminAudit, requireStaff } from "@/lib/staff.server";
import { signedUrl, storeUpload } from "@/lib/uploads.server";
import { AccessError, CAN, getOwned, normalizeEmail, requireWorkspaceRole } from "@/lib/workspace.server";

export const LOUDNESS_KEY = "loudness_targets";
export const SFX_MODEL = "elevenlabs.sfx";
const id = z.string().min(1).max(100);
const VIEW_ROLES = ["owner", "admin", "editor", "reviewer", "viewer"];
const invalid = (message, code = "VALIDATION_FAILED") => Object.assign(new AccessError(message, 422), { code });

export async function loudnessOf(entities) {
  const [row] = await entities.PlatformSetting.filter({ key: LOUDNESS_KEY }, "-updated_date", 1).catch(() => []);
  return loudnessTargets(row?.value ?? {});
}

const mixView = (m) => ({
  id: m.id, title: m.title, use: m.use ?? "advertising", target_id: m.target_id ?? "social_video", reference_asset_id: m.reference_asset_id ?? null,
  length_seconds: m.length_seconds ?? null, tracks: (m.tracks ?? []).map((t) => cleanTrack(t)), last_exported_at: m.last_exported_at ?? null,
  export_count: m.export_count ?? 0, updated_date: m.updated_date ?? m.created_date,
});
const licenceView = (l) => ({ id: l.id, type: l.type ?? null, commercial_use: Boolean(l.commercial_use), attribution_required: Boolean(l.attribution_required), attribution_text: l.attribution_text ?? null, expires_at: l.expires_at ?? null });
const consentView = (c) => ({ id: c.id, subject_name: c.subject_name, scope: c.scope, permitted_uses: c.permitted_uses ?? [], granted_at: c.granted_at ?? null, expires_at: c.expires_at ?? null, withdrawn_at: c.withdrawn_at ?? null, evidence_asset_id: c.evidence_asset_id ? "yes" : null });
const assetView = (a) => ({ id: a.id, name: a.name, type: a.type, duration_seconds: a.duration_seconds ?? null, licence_id: a.licence_id ?? null, checksum: a.checksum ?? null, provenance: a.provenance ? { job_id: a.provenance.job_id ?? null, provider: a.provenance.provider ?? null, model: a.provenance.model ?? null, voice: a.provenance.voice ?? null, consent_ids: a.provenance.consent_ids ?? [] } : null, tags: a.tags ?? [], created_date: a.created_date });

/** The workspace's files, licences and voice consents a project's mixes can use. */
async function library(entities, workspace, project) {
  const [audio, videos, licences, consents] = await Promise.all([
    entities.Asset.filter({ tenant_id: workspace.id, project_id: project.id, type: "audio", status: "ready" }, "-created_date", 200),
    entities.Asset.filter({ tenant_id: workspace.id, project_id: project.id, type: "video", status: "ready" }, "-created_date", 100),
    entities.Licence.filter({ tenant_id: workspace.id }, "-created_date", 500),
    entities.ConsentRecord.filter({ tenant_id: workspace.id }, "-created_date", 500),
  ]);
  return { audio, videos, licences, consents: consents.filter((c) => c.scope === "voice" || c.scope === "both") };
}

/** Each track's rights record, from the library. */
function rightsFor(tracks, lib, use, now = Date.now()) {
  const out = {};
  for (const t of tracks) {
    const asset = lib.audio.find((a) => a.id === t.asset_id) ?? null;
    const licence = asset?.licence_id ? lib.licences.find((l) => l.id === asset.licence_id) ?? null : null;
    const consentId = t.consent_id ?? asset?.provenance?.consent_ids?.[0] ?? null;
    const consent = consentId ? lib.consents.find((c) => c.id === consentId) ?? null : null;
    out[t.id] = trackRights(t, asset, { licence, consent, use, now });
  }
  return out;
}

/** The project's mixes, the audio and video they can use, and the licences and consents behind them. */
export const getAudioMixes = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, projectId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace, membership } = await requireWorkspaceRole(context, data.tenantId, VIEW_ROLES);
    const project = await getOwned(entities, "Project", data.projectId, workspace.id);
    const [mixes, lib, targets] = await Promise.all([
      entities.AudioMix.filter({ tenant_id: workspace.id, project_id: project.id }, "-updated_date", AUDIO_LIMITS.mixes),
      library(entities, workspace, project),
      loudnessOf(entities),
    ]);
    const { voiceConfigured } = await import("@/lib/providers/elevenlabs-voice.server");
    let sfxPrice = null;
    try { sfxPrice = (await ledger.prices([SFX_MODEL]))[0]?.credits_per_unit ?? null; } catch (error) { if (!isLedgerOffline(error)) throw error; }
    return {
      mixes: mixes.map(mixView),
      audio: lib.audio.map(assetView),
      videos: lib.videos.map((v) => ({ id: v.id, name: v.name, duration_seconds: v.duration_seconds ?? null })),
      licences: lib.licences.map(licenceView),
      consents: lib.consents.map(consentView),
      targets,
      sound: { available: voiceConfigured() && sfxPrice != null, configured: voiceConfigured(), creditsPerSecond: sfxPrice },
      canEdit: CAN.edit.includes(membership.role),
    };
  });

const trackInput = z.object({
  id: z.string().min(1).max(40).optional(),
  asset_id: id,
  name: z.string().max(AUDIO_LIMITS.name * 2).default(""),
  kind: z.enum(Object.keys(TRACK_KINDS)),
  start: z.number().min(0).max(AUDIO_LIMITS.maxSeconds),
  trim_in: z.number().min(0).max(AUDIO_LIMITS.maxSeconds).default(0),
  trim_out: z.number().min(0).max(AUDIO_LIMITS.maxSeconds).nullable().default(null),
  gain_db: z.number().min(AUDIO_LIMITS.gainDb[0]).max(AUDIO_LIMITS.gainDb[1]).default(0),
  pan: z.number().min(-1).max(1).default(0),
  fade_in: z.number().min(0).max(AUDIO_LIMITS.fadeMax).default(0),
  fade_out: z.number().min(0).max(AUDIO_LIMITS.fadeMax).default(0),
  mute: z.boolean().default(false),
  solo: z.boolean().default(false),
  cleanup: z.boolean().default(false),
  consent_id: id.nullable().default(null),
});

/** Create or save a mix. Each track's rights record is worked out and stored with it. */
export const saveAudioMix = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({
    tenantId: id, projectId: id, mixId: id.nullable().default(null),
    mix: z.object({ title: z.string().trim().min(1).max(AUDIO_LIMITS.title), use: z.enum(Object.keys(MIX_USES)), target_id: z.enum(Object.keys(LOUDNESS_TARGETS)), reference_asset_id: id.nullable().default(null), tracks: z.array(trackInput).max(AUDIO_LIMITS.tracks) }),
  }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.edit);
    const project = await getOwned(entities, "Project", data.projectId, workspace.id);
    const lib = await library(entities, workspace, project);
    const tracks = data.mix.tracks.map((t) => cleanTrack(t));
    for (const t of tracks) {
      if (!lib.audio.some((a) => a.id === t.asset_id)) throw invalid(`${t.name}: that audio file isn't in this project.`);
      if (t.consent_id && !lib.consents.some((c) => c.id === t.consent_id)) throw invalid(`${t.name}: that consent isn't a voice consent recorded in this workspace.`);
    }
    let length = null;
    if (data.mix.reference_asset_id) {
      const video = lib.videos.find((v) => v.id === data.mix.reference_asset_id);
      if (!video) throw invalid("That video isn't in this project.");
      length = video.duration_seconds ?? null;
    }
    const rights = rightsFor(tracks, lib, data.mix.use);
    const stored = tracks.map((t) => ({ ...t, rights: rights[t.id] }));
    const email = normalizeEmail(context.user.email);
    const fields = { title: data.mix.title, use: data.mix.use, target_id: data.mix.target_id, reference_asset_id: data.mix.reference_asset_id, length_seconds: length, tracks: stored, updated_by: email };
    let saved;
    if (data.mixId) {
      const mix = await getOwned(entities, "AudioMix", data.mixId, workspace.id);
      if (mix.project_id !== project.id) throw new AccessError("Not found.", 404);
      saved = await entities.AudioMix.update(mix.id, fields);
    } else {
      const existing = await entities.AudioMix.filter({ tenant_id: workspace.id, project_id: project.id }, "-created_date", AUDIO_LIMITS.mixes);
      if (existing.length >= AUDIO_LIMITS.mixes) throw invalid(`A project can have up to ${AUDIO_LIMITS.mixes} mixes.`);
      saved = await entities.AudioMix.create({ tenant_id: workspace.id, project_id: project.id, ...fields, export_count: 0, created_by: email });
    }
    await logActivity({ context, entities, tenantId: workspace.id, action: "audio.save", target: { type: "audio_mix", id: saved.id, name: saved.title }, detail: { project_id: project.id, tracks: tracks.length } });
    return { mix: mixView(saved) };
  });

export const deleteAudioMix = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, mixId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.edit);
    const mix = await getOwned(entities, "AudioMix", data.mixId, workspace.id);
    await entities.AudioMix.delete(mix.id);
    await logActivity({ context, entities, tenantId: workspace.id, action: "audio.delete", target: { type: "audio_mix", id: mix.id, name: mix.title } });
    return { ok: true };
  });

async function loadMix(entities, workspace, mixId) {
  const mix = await getOwned(entities, "AudioMix", mixId, workspace.id);
  const project = await getOwned(entities, "Project", mix.project_id, workspace.id);
  return { mix, view: mixView(mix), project, lib: await library(entities, workspace, project) };
}
async function urlsFor(context, lib, tracks, referenceId) {
  const urls = {};
  for (const assetId of new Set(tracks.map((t) => t.asset_id))) {
    const a = lib.audio.find((x) => x.id === assetId);
    if (a) urls[assetId] = await signedUrl(context, a, 3600);
  }
  const video = referenceId ? lib.videos.find((v) => v.id === referenceId) : null;
  return { urls, referenceUrl: video ? await signedUrl(context, video, 3600) : null };
}

/** Links to a mix's audio (and its video) for previewing in the browser. Nothing is exported. */
export const getAudioSources = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, mixId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, VIEW_ROLES);
    const { view, lib } = await loadMix(entities, workspace, data.mixId);
    return urlsFor(context, lib, audibleTracks(view.tracks), view.reference_asset_id);
  });

/**
 * Check a mix for export and hand the browser what it needs to render it: every audible track's rights
 * (worked out again now, and stored), the loudness target, the length and links to the files. Refused
 * while any audible track's rights don't hold.
 */
export const prepareAudioExport = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, mixId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.edit);
    const { mix, view, lib } = await loadMix(entities, workspace, data.mixId);
    const rights = rightsFor(view.tracks, lib, view.use);
    const durationOf = (assetId) => lib.audio.find((a) => a.id === assetId)?.duration_seconds ?? 0;
    const { errors } = mixProblems(view, { rightsOf: (t) => rights[t.id], durationOf });
    const at = new Date().toISOString();
    await entities.AudioMix.update(mix.id, { tracks: view.tracks.map((t) => ({ ...t, rights: rights[t.id] })) });
    if (errors.length) throw invalid(`Fix these first: ${errors.map((e) => e.message).join(" ")}`, errors[0].code);
    const targets = await loudnessOf(entities);
    const target = { id: view.target_id, ...targets[view.target_id] };
    const seconds = mixSeconds(view, durationOf);
    const email = normalizeEmail(context.user.email);
    await entities.AudioMix.update(mix.id, { last_exported_at: at, export_count: (mix.export_count ?? 0) + 1 });
    await logActivity({ context, entities, tenantId: workspace.id, action: "audio.export", target: { type: "audio_mix", id: mix.id, name: mix.title }, detail: { tracks: audibleTracks(view.tracks).length, target: view.target_id, seconds } });
    const links = await urlsFor(context, lib, audibleTracks(view.tracks), null);
    const audible = new Set(audibleTracks(view.tracks).map((t) => t.id));
    return { rights: Object.fromEntries(Object.entries(rights).filter(([k]) => audible.has(k))), target, seconds, urls: links.urls, workspaceName: workspace.name ?? "", exportedBy: email, at };
  });

// --- Sound effects and ambience --------------------------------------------------------------------

const jobView = (g) => ({ id: g.id, state: g.state, count: g.count, estimated_credits: g.estimated_credits ?? null, charged_credits: g.charged_credits ?? null, output_asset_ids: g.output_asset_ids ?? [], error_message: g.error_message ?? null });
const blocked = (problems) => Object.assign(new AccessError(problems.map((p) => p.message).join(" "), 422), { code: problems[0]?.code });

/** Price a sound effect or ambience (per started second). Nothing is charged until it's approved. */
export const estimateSound = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({
    tenantId: id, projectId: id, kind: z.enum(["sfx", "ambience"]), prompt: z.string().trim().min(3).max(AUDIO_LIMITS.sfxPrompt),
    seconds: z.number().min(AUDIO_LIMITS.sfxSeconds[0]).max(AUDIO_LIMITS.sfxSeconds[1]), idempotencyKey: z.string().uuid(),
  }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.edit);
    const project = await getOwned(entities, "Project", data.projectId, workspace.id);
    const existing = await entities.Generation.filter({ tenant_id: workspace.id, idempotency_key: data.idempotencyKey }, "-created_date", 1);
    if (existing[0]) return { job: jobView(existing[0]) };
    const { voiceConfigured } = await import("@/lib/providers/elevenlabs-voice.server");
    if (!voiceConfigured()) throw blocked([{ code: "PROVIDER_NOT_CONFIGURED", message: "Sound effects aren't set up yet: they use the ElevenLabs key, which isn't set." }]);
    const screened = await screenText({ client: moderation(), texts: [data.prompt] });
    if (screened.problems[0]?.code === "MODERATION_UNAVAILABLE") throw new AccessError(screened.problems[0].message, 503);
    if (screened.problems.length) throw blocked(screened.problems);
    let price = null;
    try { price = (await ledger.prices([SFX_MODEL]))[0]?.credits_per_unit ?? null; } catch (error) { if (!isLedgerOffline(error)) throw error; }
    if (price == null) throw blocked([{ code: "PRICE_MISSING", message: "Sound effects have no price yet, so they can't run. An admin sets it in Admin › Model prices." }]);
    const count = Math.ceil(data.seconds);
    const email = normalizeEmail(context.user.email);
    const job = await ledger.estimate({
      tenantId: workspace.id, planId: workspace.plan_id ?? null, projectId: project.id, userId: email, channel: "ui", providerModelId: SFX_MODEL,
      unitsWorstCase: count, unitsExpected: count, idempotencyKey: data.idempotencyKey, deadlineSeconds: jobDeadlineSeconds(getModel(SFX_MODEL)),
    });
    const gen = await entities.Generation.create({
      tenant_id: workspace.id, project_id: project.id, ledger_job_id: job.id, idempotency_key: data.idempotencyKey, model_id: SFX_MODEL,
      prompt: data.prompt, count, state: job.state, estimated_credits: job.worst_case_credits, output_asset_ids: [], requested_by: email,
      sound_request: { kind: data.kind, seconds: data.seconds },
    });
    return { job: jobView(gen) };
  });

/** Approve the price and make the sound. It's saved to the project's files, ready to add as a track. */
export const approveSound = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, generationId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.edit);
    const gen = await getOwned(entities, "Generation", data.generationId, workspace.id);
    if (gen.model_id !== SFX_MODEL) throw new AccessError("Not found.", 404);
    if (gen.state !== "estimated") return { job: jobView(gen) };
    const project = await getOwned(entities, "Project", gen.project_id, workspace.id);
    const email = normalizeEmail(context.user.email);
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
    const model = getModel(SFX_MODEL);
    const req = gen.sound_request ?? { kind: "sfx", seconds: gen.count };
    const { voiceClient } = await import("@/lib/providers/elevenlabs-voice.server");
    const run = await runSingleAndSettle({
      job, units: gen.count, ledger, eventId: `generation:${gen.id}`,
      produce: async () => {
        const audio = await voiceClient().soundEffect({ text: gen.prompt, seconds: req.seconds });
        const name = `${gen.prompt.slice(0, 40).replace(/[^\p{L}\p{N} -]/gu, "").trim() || "Sound"}.${audio.ext}`;
        const { asset } = await storeUpload(context, entities, workspace, new File([audio.bytes], name, { type: audio.mime }), {
          projectId: project.id, source: "generated", tags: ["generated", req.kind],
          provenance: { job_id: job.id, generation_id: gen.id, provider: model.provider, model: model.id, prompt: gen.prompt, consent_ids: [], reference_asset_ids: [] },
        });
        return asset.id;
      },
    });
    const updated = await entities.Generation.update(gen.id, {
      state: run.job.state, output_asset_ids: run.outputs, charged_credits: run.job.consumed_credits, error_code: run.code, error_message: run.message, finished_at: new Date().toISOString(),
    });
    if (run.outputs.length) await logActivity({ context, entities, tenantId: workspace.id, action: "audio.generate_sound", target: { type: "project", id: project.id, name: project.name }, detail: { kind: req.kind, seconds: req.seconds, credits: run.job.consumed_credits } });
    return { job: jobView(updated) };
  });


// --- Loudness targets (Admin › Loudness targets) ---------------------------------------------------

export const getLoudnessTargets = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .validator(z.object({}).default({}))
  .handler(async ({ context }) => {
    const { entities } = await requireStaff(context, "admin.only");
    const targets = await loudnessOf(entities);
    return { targets: Object.entries(targets).filter(([k]) => k !== "none").map(([k, t]) => ({ id: k, ...t, default_lufs: LOUDNESS_TARGETS[k].lufs, default_true_peak: LOUDNESS_TARGETS[k].truePeak })) };
  });

/** Change one channel's target (bounded by cleanTargetChange), or put it back to the built-in figure. */
export const saveLoudnessTarget = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({
    target: z.enum(Object.keys(LOUDNESS_TARGETS).filter((k) => k !== "none")),
    reset: z.boolean().default(false),
    lufs: z.number().finite().optional(),
    truePeak: z.number().finite().optional(),
    source: z.string().trim().url().max(300).startsWith("https://").optional(),
  }))
  .handler(async ({ data, context }) => {
    const staff = await requireStaff(context, "admin.only");
    const { entities } = staff;
    const [row] = await entities.PlatformSetting.filter({ key: LOUDNESS_KEY }, "-updated_date", 1);
    const value = { ...(row?.value ?? {}) };
    if (data.reset) delete value[data.target];
    else {
      const cleaned = cleanTargetChange(data);
      if (!cleaned) throw invalid(`Loudness must be between ${TARGET_BOUNDS.lufs[0]} and ${TARGET_BOUNDS.lufs[1]} LUFS, and the true-peak ceiling between ${TARGET_BOUNDS.truePeak[0]} and ${TARGET_BOUNDS.truePeak[1]} dBTP.`);
      value[data.target] = cleaned;
    }
    if (row) await entities.PlatformSetting.update(row.id, { value, updated_by: staff.email });
    else await entities.PlatformSetting.create({ key: LOUDNESS_KEY, value, updated_by: staff.email });
    await adminAudit(staff, data.reset ? "loudness.reset" : "loudness.save", data.target, { target: value[data.target] ?? null });
    return { target: { id: data.target, ...loudnessTargets(value)[data.target] } };
  });
