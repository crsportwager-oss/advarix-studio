// Server functions for the Music tab (Section 28): original jingles, soundtracks, instrumentals and ambient
// tracks made with ElevenLabs, each with a Licence record from the terms an administrator confirmed for the
// account's plan, which the member can download. Requests that copy a song or imitate a named artist's
// voice are refused before anything is priced, and again before the job runs.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { logActivity } from "@/lib/activity.server";
import { requireUser } from "@/lib/auth-middleware";
import { runSingleAndSettle } from "@/lib/job-runner";
import { LedgerError, isLedgerOffline, ledger } from "@/lib/ledger.server";
import { getModel, jobDeadlineSeconds } from "@/lib/models";
import { screenText } from "@/lib/moderation";
import { moderation } from "@/lib/moderation.server";
import {
  INSTRUMENTS, MOODS, MUSIC_EXCLUDED, MUSIC_KINDS, MUSIC_LIMITS, MUSIC_MODEL, MUSIC_TERMS_READ, MUSIC_TERMS_SOURCES, MUSIC_USES,
  buildMusicPrompt, cleanMusicRequest, cleanMusicTerms, musicLicence, musicLicenceRecord, musicLicenceText, musicRequestProblems,
} from "@/lib/music-rules";
import { adminAudit, requireStaff } from "@/lib/staff.server";
import { signedUrl, storeUpload } from "@/lib/uploads.server";
import { AccessError, CAN, getOwned, normalizeEmail, requireWorkspaceRole } from "@/lib/workspace.server";

export const MUSIC_TERMS_KEY = "music_terms";
const id = z.string().min(1).max(100);
const VIEW_ROLES = ["owner", "admin", "editor", "reviewer", "viewer"];
const blocked = (problems, status = 422) => Object.assign(new AccessError(problems.map((p) => p.message).join(" "), status), { code: problems[0]?.code });

export async function musicTermsOf(entities) {
  const [row] = await entities.PlatformSetting.filter({ key: MUSIC_TERMS_KEY }, "-updated_date", 1).catch(() => []);
  return cleanMusicTerms(row?.value);
}

const requestInput = z.object({
  kind: z.enum(Object.keys(MUSIC_KINDS)),
  title: z.string().max(MUSIC_LIMITS.title * 2).default(""),
  moods: z.array(z.enum(MOODS)).max(3).default([]),
  bpm: z.number().int().min(MUSIC_LIMITS.bpm[0]).max(MUSIC_LIMITS.bpm[1]).nullable().default(null),
  instruments: z.array(z.string().trim().min(1).max(MUSIC_LIMITS.instrument)).max(MUSIC_LIMITS.instruments).default([]),
  description: z.string().max(MUSIC_LIMITS.description * 2).default(""),
  seconds: z.number().min(MUSIC_LIMITS.seconds[0]).max(MUSIC_LIMITS.seconds[1]),
  vocals: z.boolean().default(false),
  lyrics: z.string().max(MUSIC_LIMITS.lyrics * 2).default(""),
  lyrics_confirmed: z.boolean().default(false),
});

const jobView = (g) => ({ id: g.id, state: g.state, count: g.count, estimated_credits: g.estimated_credits ?? null, charged_credits: g.charged_credits ?? null, output_asset_ids: g.output_asset_ids ?? [], error_code: g.error_code ?? null, error_message: g.error_message ?? null });
const trackView = (a, licence) => ({
  id: a.id, name: a.name, duration_seconds: a.duration_seconds ?? null, created_date: a.created_date, checksum: a.checksum ?? null,
  request: a.provenance?.music_request ?? null,
  licence: licence ? { id: licence.id, name: licence.name, commercial_use: Boolean(licence.commercial_use), attribution_required: Boolean(licence.attribution_required), attribution_text: licence.attribution_text ?? null, territory: licence.territory ?? null } : null,
});

/** The project's music, whether music can be made now (key, price, confirmed terms), and the controls. */
export const getMusic = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, projectId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace, membership } = await requireWorkspaceRole(context, data.tenantId, VIEW_ROLES);
    const project = await getOwned(entities, "Project", data.projectId, workspace.id);
    const audio = await entities.Asset.filter({ tenant_id: workspace.id, project_id: project.id, type: "audio", status: "ready" }, "-created_date", 200);
    const tracks = audio.filter((a) => a.provenance?.model === MUSIC_MODEL);
    const licenceIds = [...new Set(tracks.map((t) => t.licence_id).filter(Boolean))];
    const licences = licenceIds.length ? (await entities.Licence.filter({ tenant_id: workspace.id }, "-created_date", 500)).filter((l) => licenceIds.includes(l.id)) : [];
    const { voiceConfigured } = await import("@/lib/providers/elevenlabs-voice.server");
    let price = null;
    try { price = (await ledger.prices([MUSIC_MODEL]))[0]?.credits_per_unit ?? null; } catch (error) { if (!isLedgerOffline(error)) throw error; }
    const terms = await musicTermsOf(entities);
    const urls = Object.fromEntries(await Promise.all(tracks.slice(0, 30).map(async (t) => [t.id, await signedUrl(context, t, 3600)])));
    return {
      tracks: tracks.map((t) => ({ ...trackView(t, licences.find((l) => l.id === t.licence_id)), url: urls[t.id] ?? null })),
      status: { configured: voiceConfigured(), creditsPerSecond: price, termsConfirmed: Boolean(terms), available: voiceConfigured() && price != null && Boolean(terms) },
      terms: terms ? { plan: terms.plan, permitted_uses: terms.permitted_uses.map((u) => MUSIC_USES[u]), excluded_uses: terms.excluded_uses.map((u) => MUSIC_EXCLUDED[u]), attribution_text: terms.attribution_text, terms_url: terms.terms_url } : null,
      canEdit: CAN.edit.includes(membership.role),
    };
  });

async function checkRequest(req) {
  const problems = musicRequestProblems(req);
  if (problems.length) throw blocked(problems);
  const screened = await screenText({ client: moderation(), texts: [req.title, req.description, req.vocals ? req.lyrics : ""].filter(Boolean) });
  if (screened.problems[0]?.code === "MODERATION_UNAVAILABLE") throw new AccessError(screened.problems[0].message, 503);
  if (screened.problems.length) throw blocked(screened.problems);
}

/** Price a track (per started second). Refused first if it copies a song or a named artist's voice. */
export const estimateMusic = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, projectId: id, request: requestInput, idempotencyKey: z.string().uuid() }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.edit);
    const project = await getOwned(entities, "Project", data.projectId, workspace.id);
    const existing = await entities.Generation.filter({ tenant_id: workspace.id, idempotency_key: data.idempotencyKey }, "-created_date", 1);
    if (existing[0]) return { job: jobView(existing[0]) };
    const req = cleanMusicRequest(data.request);
    await checkRequest(req);
    const { voiceConfigured } = await import("@/lib/providers/elevenlabs-voice.server");
    if (!voiceConfigured()) throw blocked([{ code: "PROVIDER_NOT_CONFIGURED", message: "Music isn't set up yet: it uses the ElevenLabs key, which isn't set." }]);
    if (!(await musicTermsOf(entities))) throw blocked([{ code: "TERMS_UNCONFIRMED", message: "Music can't be made until an administrator confirms the music provider's commercial terms for this account's plan (Admin › Music terms)." }]);
    let price = null;
    try { price = (await ledger.prices([MUSIC_MODEL]))[0]?.credits_per_unit ?? null; } catch (error) { if (!isLedgerOffline(error)) throw error; }
    if (price == null) throw blocked([{ code: "PRICE_MISSING", message: "Music has no price yet, so it can't run. An admin sets it in Admin › Model prices." }]);
    const email = normalizeEmail(context.user.email);
    const job = await ledger.estimate({
      tenantId: workspace.id, planId: workspace.plan_id ?? null, projectId: project.id, userId: email, channel: "ui", providerModelId: MUSIC_MODEL,
      unitsWorstCase: req.seconds, unitsExpected: req.seconds, idempotencyKey: data.idempotencyKey, deadlineSeconds: jobDeadlineSeconds(getModel(MUSIC_MODEL)),
    });
    const gen = await entities.Generation.create({
      tenant_id: workspace.id, project_id: project.id, ledger_job_id: job.id, idempotency_key: data.idempotencyKey, model_id: MUSIC_MODEL,
      prompt: buildMusicPrompt(req), count: req.seconds, state: job.state, estimated_credits: job.worst_case_credits, output_asset_ids: [], requested_by: email,
      music_request: req,
    });
    return { job: jobView(gen) };
  });

/**
 * Approve the price and make the track. Checked again first (the request, and that the terms are still
 * confirmed). The track is saved to the project with its own Licence record from those terms.
 */
export const approveMusic = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, generationId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.edit);
    const gen = await getOwned(entities, "Generation", data.generationId, workspace.id);
    if (gen.model_id !== MUSIC_MODEL) throw new AccessError("Not found.", 404);
    if (gen.state !== "estimated") return { job: jobView(gen) };
    const req = cleanMusicRequest(gen.music_request);
    await checkRequest(req);
    const terms = await musicTermsOf(entities);
    if (!terms) throw blocked([{ code: "TERMS_UNCONFIRMED", message: "The music terms are no longer confirmed, so nothing was made or charged. An administrator confirms them in Admin › Music terms." }]);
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
    const model = getModel(MUSIC_MODEL);
    const { voiceClient } = await import("@/lib/providers/elevenlabs-voice.server");
    const run = await runSingleAndSettle({
      job, units: gen.count, ledger, eventId: `generation:${gen.id}`,
      produce: async () => {
        const audio = await voiceClient().compose({ prompt: gen.prompt, seconds: req.seconds, instrumental: !req.vocals });
        const licence = await entities.Licence.create({ tenant_id: workspace.id, ...musicLicence({ terms, title: req.title, jobId: job.id }) });
        const name = `${req.title.replace(/[^\p{L}\p{N} -]/gu, "").trim() || "Music"}.${audio.ext}`;
        const { asset } = await storeUpload(context, entities, workspace, new File([audio.bytes], name, { type: audio.mime }), {
          projectId: project.id, source: "generated", tags: ["generated", "music", req.kind],
          provenance: { job_id: job.id, generation_id: gen.id, provider: model.provider, model: model.id, prompt: gen.prompt, music_request: req, consent_ids: [], reference_asset_ids: [] },
        });
        await entities.Asset.update(asset.id, { licence_id: licence.id });
        return asset.id;
      },
    });
    const updated = await entities.Generation.update(gen.id, {
      state: run.job.state, output_asset_ids: run.outputs, charged_credits: run.job.consumed_credits, error_code: run.code, error_message: run.message, finished_at: new Date().toISOString(),
    });
    if (run.outputs.length) await logActivity({ context, entities, tenantId: workspace.id, action: "music.generate", target: { type: "project", id: project.id, name: project.name }, detail: { kind: req.kind, seconds: req.seconds, credits: run.job.consumed_credits } });
    return { job: jobView(updated) };
  });

/** A track's licence record, as JSON and plain text, for download. Logged. */
export const getMusicLicence = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, assetId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, VIEW_ROLES);
    const asset = await getOwned(entities, "Asset", data.assetId, workspace.id);
    if (asset.type !== "audio" || asset.provenance?.model !== MUSIC_MODEL) throw new AccessError("Not found.", 404);
    const licence = asset.licence_id ? await getOwned(entities, "Licence", asset.licence_id, workspace.id).catch(() => null) : null;
    const generation = asset.provenance?.generation_id ? await entities.Generation.get(asset.provenance.generation_id).catch(() => null) : null;
    const record = musicLicenceRecord({ asset, licence, generation: generation?.tenant_id === workspace.id ? generation : { music_request: asset.provenance?.music_request }, workspaceName: workspace.name ?? "", issuedAt: new Date().toISOString() });
    await logActivity({ context, entities, tenantId: workspace.id, action: "music.licence_download", target: { type: "asset", id: asset.id, name: asset.name }, detail: { licence_id: licence?.id ?? null } });
    const base = asset.name.replace(/\.[a-z0-9]+$/i, "").replace(/[^\p{L}\p{N}_-]+/gu, "-").slice(0, 60) || "track";
    return { filename: `${base}-licence`, json: record, text: musicLicenceText(record) };
  });

// --- Admin › Music terms -----------------------------------------------------------------------------

export const getMusicTerms = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .validator(z.object({}).default({}))
  .handler(async ({ context }) => {
    const { entities } = await requireStaff(context, "admin.only");
    const [row] = await entities.PlatformSetting.filter({ key: MUSIC_TERMS_KEY }, "-updated_date", 1);
    return { terms: cleanMusicTerms(row?.value), read: MUSIC_TERMS_READ, sources: MUSIC_TERMS_SOURCES, uses: MUSIC_USES, excluded: MUSIC_EXCLUDED, instruments: INSTRUMENTS };
  });

/** Record (or withdraw) the administrator's confirmation of the plan's music terms. */
export const saveMusicTerms = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({
    withdraw: z.boolean().default(false),
    terms: z.object({
      plan: z.string().trim().min(2).max(80),
      terms_url: z.string().trim().url().max(300).startsWith("https://"),
      terms_version: z.string().trim().max(120).default(""),
      commercial_use: z.literal(true),
      permitted_uses: z.array(z.enum(Object.keys(MUSIC_USES))).min(1),
      allowed_exclusions: z.array(z.enum(Object.keys(MUSIC_EXCLUDED))).default([]),
      attribution_required: z.boolean().default(false),
      attribution_text: z.string().trim().max(200).default(""),
      territory: z.string().trim().max(80).default("Worldwide"),
      notes: z.string().trim().max(600).default(""),
    }).optional(),
  }))
  .handler(async ({ data, context }) => {
    const staff = await requireStaff(context, "admin.only");
    const { entities } = staff;
    const [row] = await entities.PlatformSetting.filter({ key: MUSIC_TERMS_KEY }, "-updated_date", 1);
    const value = data.withdraw || !data.terms ? {} : { ...data.terms, confirmed_by: staff.email, confirmed_at: new Date().toISOString() };
    const terms = data.withdraw ? null : cleanMusicTerms(value);
    if (!data.withdraw && !terms) throw blocked([{ code: "VALIDATION_FAILED", message: "The confirmation needs the plan, the terms page and at least one permitted use." }]);
    if (row) await entities.PlatformSetting.update(row.id, { value, updated_by: staff.email });
    else await entities.PlatformSetting.create({ key: MUSIC_TERMS_KEY, value, updated_by: staff.email });
    await adminAudit(staff, data.withdraw ? "music_terms.withdraw" : "music_terms.confirm", MUSIC_TERMS_KEY, { terms });
    return { terms };
  });
