// Server functions for the Languages tab (Section 29): a project video's transcript with speakers, its
// translations (brand terms kept as written, unsure lines flagged), corrections, dubbing in stock voices or,
// with the speaker's consent, in their own voice, and the checks before language versions are exported.
//
// Paid steps (transcription, translation, dubbing) are priced first and run only once approved, like every
// other job. Dubbing runs in batches the browser asks for one after another, under the one approved price.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { logActivity } from "@/lib/activity.server";
import { LOUDNESS_TARGETS } from "@/lib/audio-rules";
import { requireUser } from "@/lib/auth-middleware";
import { failureReport } from "@/lib/failures";
import { runSingleAndSettle } from "@/lib/job-runner";
import { LedgerError, isLedgerOffline, ledger } from "@/lib/ledger.server";
import { TRANSLATE_BATCH, TRANSLATE_MODEL, buildTranslatePrompt, parseTranslation, translateUnits } from "@/lib/localize-prompt";
import {
  LANGUAGES, LOCALIZE_LIMITS, cleanSegment, correctLine, dubPlan, glossaryTerms, needsReview, parseSubtitles, segmentsFromWords, sourceFlags, speakersFrom,
  variantStatus, voicePreservation,
} from "@/lib/localize-rules";
import { getModel, jobDeadlineSeconds } from "@/lib/models";
import { screenText } from "@/lib/moderation";
import { moderation } from "@/lib/moderation.server";
import { signedUrl, storeUpload } from "@/lib/uploads.server";
import { AccessError, CAN, getOwned, normalizeEmail, requireWorkspaceRole } from "@/lib/workspace.server";

const id = z.string().min(1).max(100);
const lang = z.enum(Object.keys(LANGUAGES));
const VIEW_ROLES = ["owner", "admin", "editor", "reviewer", "viewer"];
// Reviewers may correct lines; only editors and above change the project or spend credits.
const REVIEW_ROLES = ["owner", "admin", "editor", "reviewer"];
const TRANSCRIBE_MODEL = "elevenlabs.transcribe";
const VOICE_MODEL = "elevenlabs.voice";
const MAX_SAMPLE_BYTES = 10 * 1024 * 1024;
const invalid = (message, code = "VALIDATION_FAILED", status = 422) => Object.assign(new AccessError(message, status), { code });

const view = (l) => ({
  id: l.id, project_id: l.project_id, title: l.title, source_asset_id: l.source_asset_id ?? null, source_language: l.source_language ?? "en",
  speakers: l.speakers ?? [], segments: l.segments ?? [], variants: l.variants ?? {}, last_exported_at: l.last_exported_at ?? null, updated_date: l.updated_date ?? l.created_date,
});
const consentView = (c) => ({ id: c.id, subject_name: c.subject_name, scope: c.scope, permitted_uses: c.permitted_uses ?? [], granted_at: c.granted_at ?? null, expires_at: c.expires_at ?? null, withdrawn_at: c.withdrawn_at ?? null, evidence_asset_id: c.evidence_asset_id ? "yes" : null });
const jobView = (g) => ({ id: g.id, state: g.state, count: g.count, step: g.localize_request?.step ?? null, lang: g.localize_request?.lang ?? null, estimated_credits: g.estimated_credits ?? null, charged_credits: g.charged_credits ?? null, remaining: (g.localize_request?.segment_ids ?? []).length - (g.localize_request?.done_ids ?? []).length, error_message: g.error_message ?? null });

async function priceOf(model) {
  try { return (await ledger.prices([model]))[0]?.credits_per_unit ?? null; } catch (error) { if (!isLedgerOffline(error)) throw error; return null; }
}
async function brandOf(entities, workspace, project) {
  if (!project.brand_id) return null;
  return entities.Brand.get(project.brand_id).then((b) => (b?.tenant_id === workspace.id ? b : null)).catch(() => null);
}
async function voiceConsents(entities, workspace) {
  return (await entities.ConsentRecord.filter({ tenant_id: workspace.id }, "-created_date", 500)).filter((c) => c.scope === "voice" || c.scope === "both");
}
async function loadLoc(entities, workspace, locId) {
  const loc = await getOwned(entities, "Localization", locId, workspace.id);
  const project = await getOwned(entities, "Project", loc.project_id, workspace.id);
  return { loc, v: view(loc), project };
}
const sourceSeconds = (v, asset) => Math.max(asset?.duration_seconds ?? 0, ...(v.segments ?? []).map((s) => s.end), 1);

/** The project's language versions, the media they can use, brand terms, voices, consents and prices. */
export const getLocalizations = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, projectId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace, membership } = await requireWorkspaceRole(context, data.tenantId, VIEW_ROLES);
    const project = await getOwned(entities, "Project", data.projectId, workspace.id);
    const [locs, media, brand, consents] = await Promise.all([
      entities.Localization.filter({ tenant_id: workspace.id, project_id: project.id }, "-updated_date", 20),
      entities.Asset.filter({ tenant_id: workspace.id, project_id: project.id, status: "ready" }, "-created_date", 300),
      brandOf(entities, workspace, project),
      voiceConsents(entities, workspace),
    ]);
    const { voiceClient, voiceConfigured } = await import("@/lib/providers/elevenlabs-voice.server");
    const voices = voiceConfigured() ? await voiceClient().listVoices().catch(() => []) : [];
    const [transcribe, translate, voice] = await Promise.all([priceOf(TRANSCRIBE_MODEL), priceOf(TRANSLATE_MODEL), priceOf(VOICE_MODEL)]);
    const clipIds = new Set(locs.flatMap((l) => Object.values(l.variants ?? {}).flatMap((x) => Object.values(x?.dub?.clips ?? {}).map((c) => c.asset_id))));
    return {
      localizations: locs.map(view),
      media: media.filter((a) => (a.type === "video" || a.type === "audio") && !clipIds.has(a.id) && !(a.tags ?? []).includes("dub")).map((a) => ({ id: a.id, name: a.name, type: a.type, duration_seconds: a.duration_seconds ?? null })),
      glossary: glossaryTerms(brand), brandName: brand?.name ?? null,
      consents: consents.map(consentView),
      voices,
      languages: LANGUAGES,
      status: { configured: voiceConfigured(), prices: { transcribe, translate, dub: voice } },
      canEdit: CAN.edit.includes(membership.role), canReview: REVIEW_ROLES.includes(membership.role),
    };
  });

/** Start or rename language versions for one of the project's videos or recordings. */
export const saveLocalization = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, projectId: id, locId: id.nullable().default(null), title: z.string().trim().min(1).max(LOCALIZE_LIMITS.title), sourceAssetId: id.nullable().default(null), sourceLanguage: lang }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.edit);
    const project = await getOwned(entities, "Project", data.projectId, workspace.id);
    if (data.sourceAssetId) {
      const a = await getOwned(entities, "Asset", data.sourceAssetId, workspace.id);
      if (a.project_id !== project.id || !["video", "audio"].includes(a.type)) throw invalid("Choose a video or recording from this project.");
    }
    const email = normalizeEmail(context.user.email);
    const fields = { title: data.title, source_asset_id: data.sourceAssetId, source_language: data.sourceLanguage, updated_by: email };
    let saved;
    if (data.locId) {
      const { loc } = await loadLoc(entities, workspace, data.locId);
      if (loc.source_asset_id && data.sourceAssetId !== loc.source_asset_id && (loc.segments ?? []).length) throw invalid("This already has a transcript of another file. Start new language versions for a different file.", "VALIDATION_FAILED", 409);
      saved = await entities.Localization.update(loc.id, fields);
    } else {
      saved = await entities.Localization.create({ tenant_id: workspace.id, project_id: project.id, ...fields, speakers: [], segments: [], variants: {}, created_by: email });
    }
    await logActivity({ context, entities, tenantId: workspace.id, action: "localize.save", target: { type: "project", id: project.id, name: project.name }, detail: { localization: saved.id, source_language: data.sourceLanguage } });
    return { localization: view(saved) };
  });

export const deleteLocalization = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, locId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.edit);
    const { loc, project } = await loadLoc(entities, workspace, data.locId);
    await Promise.all((loc.speakers ?? []).filter((s) => s.preserved_voice_id).map((s) => deletePreserved(s.preserved_voice_id)));
    await entities.Localization.delete(loc.id);
    await logActivity({ context, entities, tenantId: workspace.id, action: "localize.save", target: { type: "project", id: project.id, name: project.name }, detail: { deleted: loc.id } });
    return { ok: true };
  });

/**
 * Import subtitles (SRT or VTT) made elsewhere: as the transcript (no lang), or as a language's lines,
 * matched to the transcript's lines by time. Imported text is a person's work, so it isn't flagged unsure.
 */
export const importSubtitles = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, locId: id, lang: lang.nullable().default(null), text: z.string().min(1).max(400_000), replace: z.boolean().default(false) }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.edit);
    const { loc, v } = await loadLoc(entities, workspace, data.locId);
    const cues = parseSubtitles(data.text);
    if (!cues.length) throw invalid("No subtitles were found in that file. Use an .srt or .vtt file.");
    const email = normalizeEmail(context.user.email);
    if (!data.lang) {
      if (Object.keys(v.variants).length && !data.replace) throw invalid("This already has translations. Replacing the transcript removes them; confirm to go ahead.", "CONFIRM_REQUIRED", 409);
      const segments = cues.map((c) => ({ ...c, reviewed: true, reviewed_by: email }));
      const saved = await entities.Localization.update(loc.id, { segments, speakers: speakersFrom(segments, v.speakers), variants: data.replace ? {} : v.variants, updated_by: email });
      return { localization: view(saved), imported: segments.length };
    }
    if (!v.segments.length) throw invalid("Add the transcript first, then import its translations.");
    const lines = v.segments.map((s) => {
      const best = cues.map((c) => ({ c, overlap: Math.min(c.end, s.end) - Math.max(c.start, s.start) })).sort((a, b) => b.overlap - a.overlap)[0];
      return best && best.overlap > 0 ? { id: s.id, text: best.c.text, confidence: "high", note: null, missing_terms: [], source_text: s.text, reviewed: true, edited: true, reviewed_by: email, reviewed_at: new Date().toISOString() } : null;
    }).filter(Boolean);
    const variants = { ...v.variants, [data.lang]: { ...(v.variants[data.lang] ?? { added_at: new Date().toISOString() }), lines } };
    const saved = await entities.Localization.update(loc.id, { variants, updated_by: email });
    return { localization: view(saved), imported: lines.length };
  });

/** Edit or confirm transcript lines and name the speakers. A confirmed or edited line is marked reviewed. */
export const saveTranscript = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({
    tenantId: id, locId: id,
    segments: z.array(z.object({ id: z.string().min(1).max(40), text: z.string().max(LOCALIZE_LIMITS.text * 2).optional(), start: z.number().min(0).max(LOCALIZE_LIMITS.maxSeconds).optional(), end: z.number().min(0).max(LOCALIZE_LIMITS.maxSeconds).optional(), speaker: z.string().min(1).max(40).optional(), confirm: z.boolean().default(false) })).max(LOCALIZE_LIMITS.segments).default([]),
    speakers: z.array(z.object({ id: z.string().min(1).max(40), name: z.string().trim().min(1).max(LOCALIZE_LIMITS.speakerName), consent_id: id.nullable().default(null) })).max(LOCALIZE_LIMITS.speakers).optional(),
  }))
  .handler(async ({ data, context }) => {
    const { entities, workspace, membership } = await requireWorkspaceRole(context, data.tenantId, REVIEW_ROLES);
    const { loc, v, project } = await loadLoc(entities, workspace, data.locId);
    const email = normalizeEmail(context.user.email);
    const at = new Date().toISOString();
    const edits = new Map(data.segments.map((s) => [s.id, s]));
    const segments = v.segments.map((s) => {
      const e = edits.get(s.id);
      if (!e) return s;
      const next = cleanSegment({ ...s, ...(e.text != null ? { text: e.text } : {}), ...(e.start != null ? { start: e.start } : {}), ...(e.end != null ? { end: e.end } : {}), ...(e.speaker ? { speaker: e.speaker } : {}) });
      return { ...next, reviewed: true, reviewed_by: email, reviewed_at: at, edited: next.text !== s.text || Boolean(s.edited) };
    });
    let speakers = v.speakers;
    if (data.speakers) {
      if (!CAN.edit.includes(membership.role)) throw new AccessError("Only editors can name speakers and link their consent.", 403);
      const consents = await voiceConsents(entities, workspace);
      speakers = await Promise.all(v.speakers.map(async (s) => {
        const e = data.speakers.find((x) => x.id === s.id);
        if (!e) return s;
        if (e.consent_id && !consents.some((c) => c.id === e.consent_id)) throw invalid(`${e.name}: that isn't a voice consent recorded in this workspace.`);
        // A new consent link ends any voice preserved under the old one.
        const changed = (e.consent_id ?? null) !== (s.consent_id ?? null);
        if (changed && s.preserved_voice_id) await deletePreserved(s.preserved_voice_id);
        return { ...s, name: e.name, consent_id: e.consent_id, ...(changed ? { preserved_voice_id: null, preserved_at: null } : {}) };
      }));
    }
    const saved = await entities.Localization.update(loc.id, { segments, speakers, updated_by: email });
    if (data.segments.some((s) => s.text != null)) await logActivity({ context, entities, tenantId: workspace.id, action: "localize.correct", target: { type: "project", id: project.id, name: project.name }, detail: { language: v.source_language, lines: data.segments.length } });
    return { localization: view(saved) };
  });

export const setLanguages = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, locId: id, add: z.array(lang).max(LOCALIZE_LIMITS.languages).default([]), remove: z.array(lang).max(LOCALIZE_LIMITS.languages).default([]) }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.edit);
    const { loc, v } = await loadLoc(entities, workspace, data.locId);
    const variants = { ...v.variants };
    for (const l of data.remove) delete variants[l];
    for (const l of data.add) if (l !== v.source_language && !variants[l]) variants[l] = { lines: [], dub: { voices: {}, clips: {} }, added_at: new Date().toISOString() };
    if (Object.keys(variants).length > LOCALIZE_LIMITS.languages) throw invalid(`Up to ${LOCALIZE_LIMITS.languages} languages.`);
    const saved = await entities.Localization.update(loc.id, { variants, updated_by: normalizeEmail(context.user.email) });
    return { localization: view(saved) };
  });

/** Correct (new text) or confirm (no text) translated lines. The line is marked reviewed by this person. */
export const correctLines = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, locId: id, lang, lines: z.array(z.object({ id: z.string().min(1).max(40), text: z.string().max(LOCALIZE_LIMITS.text * 2).nullable().default(null) })).min(1).max(LOCALIZE_LIMITS.segments) }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, REVIEW_ROLES);
    const { loc, v, project } = await loadLoc(entities, workspace, data.locId);
    const variant = v.variants[data.lang];
    if (!variant) throw invalid("That language hasn't been added.");
    const email = normalizeEmail(context.user.email);
    const bySeg = new Map(v.segments.map((s) => [s.id, s]));
    const texts = data.lines.map((l) => l.text).filter(Boolean);
    if (texts.length) {
      const screened = await screenText({ client: moderation(), texts });
      if (screened.problems[0]?.code === "MODERATION_UNAVAILABLE") throw new AccessError(screened.problems[0].message, 503);
      if (screened.problems.length) throw invalid(screened.problems.map((p) => p.message).join(" "), screened.problems[0].code);
    }
    const edits = new Map(data.lines.map((l) => [l.id, l]));
    const existing = new Map((variant.lines ?? []).map((l) => [l.id, l]));
    const lines = v.segments.filter((s) => existing.has(s.id) || edits.get(s.id)?.text).map((s) => {
      const e = edits.get(s.id);
      const line = existing.get(s.id) ?? { id: s.id, text: "", confidence: "high", note: null, missing_terms: [], source_text: s.text, reviewed: false, edited: false };
      return e ? correctLine(line, { text: e.text, by: email }, bySeg.get(s.id)) : line;
    });
    const saved = await entities.Localization.update(loc.id, { variants: { ...v.variants, [data.lang]: { ...variant, lines } }, updated_by: email });
    await logActivity({ context, entities, tenantId: workspace.id, action: "localize.correct", target: { type: "project", id: project.id, name: project.name }, detail: { language: data.lang, corrected: data.lines.filter((l) => l.text != null).length, confirmed: data.lines.filter((l) => l.text == null).length } });
    return { localization: view(saved) };
  });

/** Choose each speaker's dubbing voice for a language: a stock voice, or their own (preserved, with consent). */
export const setDubVoices = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, locId: id, lang, voices: z.record(z.string().min(1).max(40), z.object({ type: z.enum(["stock", "preserved"]), voice_id: z.string().max(80).nullable().default(null), name: z.string().max(80).default("") })) }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.edit);
    const { loc, v } = await loadLoc(entities, workspace, data.locId);
    const variant = v.variants[data.lang];
    if (!variant) throw invalid("That language hasn't been added.");
    if (!LANGUAGES[data.lang].dub) throw invalid(`${LANGUAGES[data.lang].label} can't be dubbed yet: the voice model doesn't speak it. It gets subtitles.`);
    const consents = await voiceConsents(entities, workspace);
    const voices = {};
    for (const [sid, choice] of Object.entries(data.voices)) {
      const speaker = v.speakers.find((s) => s.id === sid);
      if (!speaker) continue;
      if (choice.type === "preserved") {
        const ok = voicePreservation(speaker, consents.find((c) => c.id === speaker.consent_id));
        if (!ok.ok) throw invalid(`${speaker.name}: ${ok.reason}`, "CONSENT_REQUIRED");
        if (!speaker.preserved_voice_id) throw invalid(`${speaker.name}'s voice hasn't been preserved yet.`);
        voices[sid] = { type: "preserved", voice_id: null, name: `${speaker.name} (own voice)` };
      } else {
        if (!choice.voice_id || !/^[A-Za-z0-9]{8,40}$/.test(choice.voice_id)) throw invalid(`Choose a voice for ${speaker.name}.`);
        voices[sid] = { type: "stock", voice_id: choice.voice_id, name: choice.name.slice(0, 80) || "Stock voice" };
      }
    }
    const saved = await entities.Localization.update(loc.id, { variants: { ...v.variants, [data.lang]: { ...variant, dub: { ...(variant.dub ?? {}), voices, clips: variant.dub?.clips ?? {} } } }, updated_by: normalizeEmail(context.user.email) });
    return { localization: view(saved) };
  });

// --- Voice preservation (dubbing in the speaker's own voice) ----------------------------------------------

async function deletePreserved(voiceId) {
  const { voiceClient, voiceConfigured } = await import("@/lib/providers/elevenlabs-voice.server");
  if (!voiceConfigured()) return;
  await voiceClient().deleteVoice(voiceId).catch((e) => console.error("couldn't delete a preserved voice", e?.status ?? "", String(e?.message ?? "").slice(0, 120)));
}

/**
 * Preserve a speaker's voice for dubbing, from a recording of them in this project. Only with their active
 * consent to be dubbed in their voice (scope voice, use "dubbing", signed document). The voice is made at
 * ElevenLabs and used only for this project's dubbing; it's deleted there when consent ends or on request.
 */
export const preserveVoice = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, locId: id, speakerId: z.string().min(1).max(40), sampleAssetId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.edit);
    const { loc, v, project } = await loadLoc(entities, workspace, data.locId);
    const speaker = v.speakers.find((s) => s.id === data.speakerId);
    if (!speaker) throw new AccessError("Not found.", 404);
    const consents = await voiceConsents(entities, workspace);
    const ok = voicePreservation(speaker, consents.find((c) => c.id === speaker.consent_id));
    if (!ok.ok) throw invalid(ok.reason, "CONSENT_REQUIRED");
    const sample = await getOwned(entities, "Asset", data.sampleAssetId, workspace.id);
    if (sample.project_id !== project.id || !["audio", "video"].includes(sample.type)) throw invalid("Choose a recording of this speaker from this project.");
    if ((sample.size_bytes ?? 0) > MAX_SAMPLE_BYTES) throw invalid("Use a recording under 10 MB: a minute or two of the speaker alone is enough.");
    const { voiceClient, voiceConfigured } = await import("@/lib/providers/elevenlabs-voice.server");
    if (!voiceConfigured()) throw invalid("Dubbing isn't set up yet: it uses the ElevenLabs key, which isn't set.", "PROVIDER_NOT_CONFIGURED");
    const url = await signedUrl(context, sample, 600);
    const res = url ? await fetch(url, { signal: AbortSignal.timeout(60_000) }).catch(() => null) : null;
    if (!res?.ok) throw new AccessError("The recording couldn't be read. Try again.", 502);
    const bytes = await res.arrayBuffer();
    if (bytes.byteLength > MAX_SAMPLE_BYTES) throw invalid("Use a recording under 10 MB.");
    if (speaker.preserved_voice_id) await deletePreserved(speaker.preserved_voice_id);
    const made = await voiceClient().addVoice({ name: `${speaker.name} · ${workspace.id.slice(-6)}`, bytes, mime: sample.mime_type ?? "audio/mpeg", description: `Dubbing for project ${project.id}, consent ${speaker.consent_id}` });
    const speakers = v.speakers.map((s) => (s.id === speaker.id ? { ...s, preserved_voice_id: made.voiceId, preserved_at: new Date().toISOString(), preserved_from: sample.id } : s));
    const saved = await entities.Localization.update(loc.id, { speakers, updated_by: normalizeEmail(context.user.email) });
    await logActivity({ context, entities, tenantId: workspace.id, action: "localize.voice_preserve", target: { type: "project", id: project.id, name: project.name }, detail: { speaker: speaker.name, consent_id: speaker.consent_id, sample: sample.id } });
    return { localization: view(saved), requiresVerification: made.requiresVerification };
  });

export const removePreservedVoice = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, locId: id, speakerId: z.string().min(1).max(40) }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.edit);
    const { loc, v, project } = await loadLoc(entities, workspace, data.locId);
    const speaker = v.speakers.find((s) => s.id === data.speakerId);
    if (!speaker?.preserved_voice_id) return { localization: v };
    await deletePreserved(speaker.preserved_voice_id);
    const variants = Object.fromEntries(Object.entries(v.variants).map(([l, x]) => {
      const voices = { ...(x.dub?.voices ?? {}) };
      if (voices[speaker.id]?.type === "preserved") delete voices[speaker.id];
      return [l, { ...x, dub: { ...(x.dub ?? {}), voices } }];
    }));
    const saved = await entities.Localization.update(loc.id, { speakers: v.speakers.map((s) => (s.id === speaker.id ? { ...s, preserved_voice_id: null, preserved_at: null } : s)), variants, updated_by: normalizeEmail(context.user.email) });
    await logActivity({ context, entities, tenantId: workspace.id, action: "localize.voice_remove", target: { type: "project", id: project.id, name: project.name }, detail: { speaker: speaker.name } });
    return { localization: view(saved) };
  });

// --- Paid steps: transcribe, translate, dub ------------------------------------------------------------

/**
 * Price one step. transcribe: per started minute of the file. translate: per 1,000 characters of the lines
 * not yet translated (or changed since). dub: per 100 characters of the lines without a current clip.
 */
export const estimateLocalize = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, locId: id, step: z.enum(["transcribe", "translate", "dub"]), lang: lang.nullable().default(null), idempotencyKey: z.string().uuid() }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.edit);
    const { loc, v, project } = await loadLoc(entities, workspace, data.locId);
    const existing = await entities.Generation.filter({ tenant_id: workspace.id, idempotency_key: data.idempotencyKey }, "-created_date", 1);
    if (existing[0]) return { job: jobView(existing[0]) };
    const { voiceConfigured } = await import("@/lib/providers/elevenlabs-voice.server");
    let modelId, units, segmentIds = [];
    if (data.step === "transcribe") {
      if (!voiceConfigured()) throw invalid("Transcription isn't set up yet: it uses the ElevenLabs key, which isn't set.", "PROVIDER_NOT_CONFIGURED");
      if (!v.source_asset_id) throw invalid("Choose the video or recording first.");
      const asset = await getOwned(entities, "Asset", v.source_asset_id, workspace.id);
      if (!asset.duration_seconds) throw invalid("The file's length isn't known, so it can't be priced. Upload it again, or import subtitles instead.");
      if (Object.keys(v.variants).length) throw invalid("This already has translations. Start new language versions to transcribe again.", "VALIDATION_FAILED", 409);
      modelId = TRANSCRIBE_MODEL;
      units = Math.ceil(asset.duration_seconds / 60);
      if (units > getModel(modelId).maxCount) throw invalid(`Recordings up to ${getModel(modelId).maxCount} minutes.`);
    } else {
      if (!data.lang || !v.variants[data.lang]) throw invalid("Add the language first.");
      if (!v.segments.length) throw invalid("Transcribe the file, or import its subtitles, first.");
      if (v.segments.some((s) => needsReview(sourceFlags(s), s))) throw invalid("Review the flagged lines of the transcript first, so mistakes aren't translated.", "REVIEW_REQUIRED");
      if (data.step === "translate") {
        const lines = new Map((v.variants[data.lang].lines ?? []).map((l) => [l.id, l]));
        const todo = v.segments.filter((s) => s.text && (!lines.get(s.id)?.text || (!lines.get(s.id).edited && lines.get(s.id).source_text !== s.text)));
        if (!todo.length) throw invalid("Every line is already translated.");
        modelId = TRANSLATE_MODEL;
        units = translateUnits(todo);
        segmentIds = todo.map((s) => s.id);
      } else {
        if (!voiceConfigured()) throw invalid("Dubbing isn't set up yet: it uses the ElevenLabs key, which isn't set.", "PROVIDER_NOT_CONFIGURED");
        if (!LANGUAGES[data.lang].dub) throw invalid(`${LANGUAGES[data.lang].label} can't be dubbed yet: the voice model doesn't speak it.`);
        const st = variantStatus(v, data.lang);
        if (!st.subtitlesReady) throw invalid("Finish and review the translation first: dubbing reads the reviewed lines.", "REVIEW_REQUIRED");
        const plan = dubPlan(v, data.lang);
        if (!plan.todo.length) throw invalid("Every line is already dubbed.");
        const voices = v.variants[data.lang].dub?.voices ?? {};
        const missing = [...new Set(plan.todo.map((t) => t.speaker))].filter((sid) => !voices[sid]);
        if (missing.length) throw invalid(`Choose a voice for ${missing.map((sid) => v.speakers.find((s) => s.id === sid)?.name ?? sid).join(", ")}.`);
        modelId = VOICE_MODEL;
        units = Math.max(1, Math.ceil(plan.characters / 100));
        segmentIds = plan.todo.map((t) => t.id);
      }
    }
    const price = await priceOf(modelId);
    if (price == null) throw invalid(`${getModel(modelId).label} has no price yet, so it can't run. An admin sets it in Admin › Model prices.`, "PRICE_MISSING");
    const email = normalizeEmail(context.user.email);
    const job = await ledger.estimate({
      tenantId: workspace.id, planId: workspace.plan_id ?? null, projectId: project.id, userId: email, channel: "ui", providerModelId: modelId,
      unitsWorstCase: units, unitsExpected: units, idempotencyKey: data.idempotencyKey, deadlineSeconds: jobDeadlineSeconds(getModel(modelId)),
    });
    const gen = await entities.Generation.create({
      tenant_id: workspace.id, project_id: project.id, ledger_job_id: job.id, idempotency_key: data.idempotencyKey, model_id: modelId,
      prompt: `${data.step} ${loc.title}${data.lang ? ` → ${data.lang}` : ""}`.slice(0, 200), count: units, state: job.state, estimated_credits: job.worst_case_credits,
      output_asset_ids: [], requested_by: email, localize_request: { localization_id: loc.id, step: data.step, lang: data.lang, segment_ids: segmentIds, done_ids: [], characters_done: 0 },
    });
    return { job: jobView(gen) };
  });

async function startJob(entities, workspace, project, gen, email) {
  await ledger.setProjectCap(workspace.id, project.id, project.max_approved_spend ?? null);
  let job = await ledger.reserve(gen.ledger_job_id, email);
  try {
    job = await ledger.claimQueued(job.id);
  } catch (error) {
    if (error instanceof LedgerError && error.code === "INVALID_STATE_TRANSITION") return null;
    throw error;
  }
  await entities.Generation.update(gen.id, { state: "queued", approved_by: email });
  job = await ledger.running(job.id);
  await entities.Generation.update(gen.id, { state: "running" });
  return job;
}

/**
 * Approve a priced step and run it. Transcription and translation finish here; dubbing starts here and the
 * browser then calls continueDub until every line has its clip.
 */
export const approveLocalize = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, generationId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.edit);
    const gen = await getOwned(entities, "Generation", data.generationId, workspace.id);
    const req = gen.localize_request;
    if (!req?.localization_id) throw new AccessError("Not found.", 404);
    if (gen.state !== "estimated") return { job: jobView(gen) };
    const { loc, v, project } = await loadLoc(entities, workspace, req.localization_id);
    const email = normalizeEmail(context.user.email);
    if (req.step === "dub") await checkDubVoices(entities, workspace, v, req.lang, req.segment_ids);
    const job = await startJob(entities, workspace, project, gen, email);
    if (!job) return { job: jobView(await entities.Generation.get(gen.id)) };
    if (req.step === "dub") return { job: jobView(await entities.Generation.get(gen.id)) };

    const run = await runSingleAndSettle({
      job, units: gen.count, ledger, eventId: `generation:${gen.id}`,
      produce: async () => {
        if (req.step === "transcribe") {
          const asset = await getOwned(entities, "Asset", v.source_asset_id, workspace.id);
          const url = await signedUrl(context, asset, 3600);
          const { voiceClient } = await import("@/lib/providers/elevenlabs-voice.server");
          const t = await voiceClient().transcribe({ sourceUrl: url, language: v.source_language });
          const segments = segmentsFromWords(t.words);
          if (!segments.length) throw Object.assign(new Error("No speech was found in the file."), { kind: "technical" });
          await entities.Localization.update(loc.id, { segments, speakers: speakersFrom(segments, v.speakers), updated_by: email });
          return loc.id;
        }
        // Translate, in batches, with the brand glossary protected.
        const brand = await brandOf(entities, workspace, project);
        const terms = glossaryTerms(brand);
        const todo = v.segments.filter((s) => req.segment_ids.includes(s.id));
        const { translateLines } = await import("@/lib/providers/base44-translate.server");
        const out = [];
        for (let i = 0; i < todo.length; i += TRANSLATE_BATCH) {
          const batch = todo.slice(i, i + TRANSLATE_BATCH);
          const prompt = buildTranslatePrompt({ segments: batch, from: v.source_language, to: req.lang, terms, voiceRules: brand?.voice_rules ?? "" });
          out.push(...parseTranslation(await translateLines(context, job, prompt), batch, prompt.placeholders));
        }
        const screened = await screenText({ client: moderation(), texts: out.map((l) => l.text).filter(Boolean) });
        if (screened.problems.length && screened.problems[0].code !== "MODERATION_UNAVAILABLE") throw Object.assign(new Error("The translation didn't pass the text safety check."), { kind: "policy" });
        const fresh = await entities.Localization.get(loc.id);
        const variant = fresh.variants?.[req.lang] ?? { lines: [] };
        const merged = new Map((variant.lines ?? []).map((l) => [l.id, l]));
        for (const l of out) merged.set(l.id, l);
        const lines = (fresh.segments ?? []).map((s) => merged.get(s.id)).filter(Boolean);
        await entities.Localization.update(loc.id, { variants: { ...fresh.variants, [req.lang]: { ...variant, lines } }, updated_by: email });
        return loc.id;
      },
    });
    const updated = await entities.Generation.update(gen.id, { state: run.job.state, charged_credits: run.job.consumed_credits, error_code: run.code, error_message: run.message, finished_at: new Date().toISOString() });
    if (!run.code) await logActivity({ context, entities, tenantId: workspace.id, action: req.step === "transcribe" ? "localize.transcribe" : "localize.translate", target: { type: "project", id: project.id, name: project.name }, detail: { language: req.lang ?? v.source_language, credits: run.job.consumed_credits } });
    return { job: jobView(updated), localization: view(await entities.Localization.get(loc.id)) };
  });

/** Every speaker in these lines has a usable voice; a preserved voice needs consent that still holds. */
async function checkDubVoices(entities, workspace, v, lng, segmentIds) {
  const voices = v.variants[lng]?.dub?.voices ?? {};
  const consents = await voiceConsents(entities, workspace);
  const speakers = [...new Set(v.segments.filter((s) => segmentIds.includes(s.id)).map((s) => s.speaker))];
  for (const sid of speakers) {
    const sp = v.speakers.find((s) => s.id === sid);
    const choice = voices[sid];
    if (!choice) throw invalid(`Choose a voice for ${sp?.name ?? sid}.`);
    if (choice.type === "preserved") {
      const ok = voicePreservation(sp, consents.find((c) => c.id === sp?.consent_id));
      if (!ok.ok) {
        // Consent no longer holds: the preserved voice is deleted, and nothing is dubbed in it.
        if (sp?.preserved_voice_id) await deletePreserved(sp.preserved_voice_id);
        throw invalid(`${sp?.name ?? "A speaker"} can't be dubbed in their own voice any more: ${ok.reason} Their preserved voice was deleted; choose a stock voice.`, "CONSENT_REQUIRED");
      }
      if (!sp.preserved_voice_id) throw invalid(`${sp.name}'s voice hasn't been preserved.`);
    }
  }
  return { voices, consents };
}

/** Dub the next few lines of an approved dubbing job; when the last is done, charge for what was read. */
export const continueDub = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, generationId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.edit);
    const gen = await getOwned(entities, "Generation", data.generationId, workspace.id);
    const req = gen.localize_request;
    if (req?.step !== "dub") throw new AccessError("Not found.", 404);
    if (gen.state !== "running") return { job: jobView(gen) };
    const { loc, v, project } = await loadLoc(entities, workspace, req.localization_id);
    const email = normalizeEmail(context.user.email);
    const job = { id: gen.ledger_job_id };
    const settle = async (kind, detail) => {
      const units = Math.ceil((gen.localize_request.characters_done ?? 0) / 100);
      const event = { providerEventId: `generation:${gen.id}` };
      let settled;
      if (kind === "complete") settled = await ledger.complete(job.id, { ...event, unitsUsed: Math.min(gen.count, Math.max(1, units)), actorId: "system:worker" });
      else if (units > 0) settled = await ledger.partial(job.id, { ...event, unitsSucceeded: Math.min(gen.count, units), failedChargedUnits: 0, actorId: "system:worker" });
      else settled = kind === "policy"
        ? await ledger.failPolicy(job.id, { errorCode: "POLICY_BLOCKED", detail, actorId: "system:moderation", ...failureReport([]), failureKind: "policy_blocked" })
        : await ledger.failTechnical(job.id, { errorCode: kind === "consent" ? "CONSENT_REQUIRED" : "PROVIDER_UNAVAILABLE", detail, actorId: "system:worker", ...failureReport([]) });
      return entities.Generation.update(gen.id, { state: settled.state, charged_credits: settled.consumed_credits, error_message: kind === "complete" ? null : `${detail} ${units > 0 ? "You were charged only for the lines dubbed." : "You weren't charged."}`, finished_at: new Date().toISOString() });
    };
    let voices;
    try {
      ({ voices } = await checkDubVoices(entities, workspace, v, req.lang, req.segment_ids));
    } catch (error) {
      return { job: jobView(await settle("consent", error.message)), localization: view(await entities.Localization.get(loc.id)) };
    }
    const lines = new Map((v.variants[req.lang].lines ?? []).map((l) => [l.id, l]));
    const next = req.segment_ids.filter((sid) => !req.done_ids.includes(sid)).slice(0, LOCALIZE_LIMITS.dubBatch);
    const { voiceClient } = await import("@/lib/providers/elevenlabs-voice.server");
    const client = voiceClient();
    const clips = { ...(v.variants[req.lang].dub?.clips ?? {}) };
    const done = [...req.done_ids];
    let chars = req.characters_done ?? 0;
    let failure = null;
    for (const sid of next) {
      const seg = v.segments.find((s) => s.id === sid);
      const text = lines.get(sid)?.text;
      if (!seg || !text) { done.push(sid); continue; }
      const choice = voices[seg.speaker];
      const voiceId = choice.type === "preserved" ? v.speakers.find((s) => s.id === seg.speaker).preserved_voice_id : choice.voice_id;
      try {
        const audio = await client.speak({ voiceId, text });
        const { asset } = await storeUpload(context, entities, workspace, new File([audio.bytes], `${loc.title.slice(0, 30)}-${req.lang}-${sid}.${audio.ext}`, { type: audio.mime }), {
          projectId: project.id, source: "generated", tags: ["generated", "voice", "dub", req.lang],
          provenance: { job_id: gen.ledger_job_id, generation_id: gen.id, provider: "ElevenLabs API", model: VOICE_MODEL, voice: choice.type === "preserved" ? `${choice.name}` : choice.name, prompt: text, consent_ids: choice.type === "preserved" ? [v.speakers.find((s) => s.id === seg.speaker).consent_id] : [], localization_id: loc.id, segment_id: sid, language: req.lang, reference_asset_ids: [] },
        });
        clips[sid] = { asset_id: asset.id, text, seconds: null };
        done.push(sid);
        chars += text.length;
      } catch (error) {
        failure = error;
        break;
      }
    }
    const fresh = await entities.Localization.get(loc.id);
    const fv = fresh.variants?.[req.lang] ?? v.variants[req.lang];
    await entities.Localization.update(loc.id, { variants: { ...fresh.variants, [req.lang]: { ...fv, dub: { ...(fv.dub ?? {}), clips } } }, updated_by: email });
    const updatedReq = { ...req, done_ids: done, characters_done: chars };
    let updated = await entities.Generation.update(gen.id, { localize_request: updatedReq, output_asset_ids: [...new Set([...(gen.output_asset_ids ?? []), ...next.map((sid) => clips[sid]?.asset_id).filter(Boolean)])] });
    gen.localize_request = updatedReq;
    if (failure) updated = await settle(failure.kind === "policy" ? "policy" : "technical", failure.kind ? failure.message : "The voice service didn't respond properly.");
    else if (done.length >= req.segment_ids.length) {
      updated = await settle("complete");
      await logActivity({ context, entities, tenantId: workspace.id, action: "localize.dub", target: { type: "project", id: project.id, name: project.name }, detail: { language: req.lang, lines: done.length, credits: updated.charged_credits } });
    }
    return { job: jobView(updated), localization: view(await entities.Localization.get(loc.id)) };
  });

/**
 * Check language versions for export and hand the browser what it needs: every chosen language must be
 * fully translated with nothing waiting for review. Returns links to the dubbed clips (and the original).
 */
export const prepareLanguageExport = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, locId: id, langs: z.array(lang).min(1).max(LOCALIZE_LIMITS.languages), keepOriginal: z.boolean().default(false) }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, VIEW_ROLES);
    const { loc, v, project } = await loadLoc(entities, workspace, data.locId);
    const terms = glossaryTerms(await brandOf(entities, workspace, project));
    const problems = [];
    for (const l of data.langs) {
      const st = variantStatus(v, l, terms);
      if (!v.variants[l]) problems.push(`${LANGUAGES[l].label} hasn't been added.`);
      else if (!st.subtitlesReady) problems.push(`${st.label}: ${st.translated < st.total ? `${st.total - st.translated} lines aren't translated` : `${st.waiting + st.sourceWaiting} flagged lines are waiting for review`}.`);
    }
    if (problems.length) throw invalid(`Not ready to export: ${problems.join(" ")}`, "REVIEW_REQUIRED");
    const source = v.source_asset_id ? await entities.Asset.get(v.source_asset_id).catch(() => null) : null;
    const ids = new Set(data.langs.flatMap((l) => Object.values(v.variants[l]?.dub?.clips ?? {}).map((c) => c.asset_id)));
    const assets = ids.size ? (await entities.Asset.filter({ tenant_id: workspace.id, project_id: project.id, type: "audio" }, "-created_date", 1000)).filter((a) => ids.has(a.id)) : [];
    const urls = Object.fromEntries(await Promise.all(assets.map(async (a) => [a.id, await signedUrl(context, a, 3600)])));
    if (data.keepOriginal && source?.tenant_id === workspace.id) urls.original = await signedUrl(context, source, 3600);
    const at = new Date().toISOString();
    await entities.Localization.update(loc.id, { last_exported_at: at });
    await logActivity({ context, entities, tenantId: workspace.id, action: "localize.export", target: { type: "project", id: project.id, name: project.name }, detail: { languages: data.langs } });
    return { urls, seconds: sourceSeconds(v, source), terms, target: { id: "social_video", ...LOUDNESS_TARGETS.social_video }, at, workspaceName: workspace.name ?? "", exportedBy: normalizeEmail(context.user.email) };
  });

/** Links to the original and its dubbed clips, for previewing and burning in subtitles in the browser. */
export const getLocalizationMedia = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, locId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, VIEW_ROLES);
    const { v } = await loadLoc(entities, workspace, data.locId);
    const source = v.source_asset_id ? await getOwned(entities, "Asset", v.source_asset_id, workspace.id).catch(() => null) : null;
    return { source: source ? { url: await signedUrl(context, source, 3600), type: source.type, mime: source.mime_type ?? null, width: source.width ?? null, height: source.height ?? null } : null };
  });
