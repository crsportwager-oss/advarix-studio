// Audio studio (Section 27). Pure rules shared by the server and the Audio tab, tested directly: what a
// mix and its tracks are, the loudness targets each channel expects, and each track's rights record.
//
// A mix is a timeline of tracks (speech, narration, dialogue, music, sound effects, ambience), each an
// audio file from the project placed at a start time, trimmed, with gain, pan and fades. Every track
// stores where its audio came from (uploaded or generated), the provider and model that made it, the
// licence it's used under and, for a real person's voice, their consent record. The server checks these
// again before every export, and the export carries them: a rights.json for the whole mix, and each WAV
// and MP3 names its own sources and licences in its metadata.
import { checkCommercialUse, checkConsent, consentStatus } from "./rights.js";

export const TRACK_KINDS = {
  narration: { label: "Narration", voice: true },
  dialogue: { label: "Dialogue", voice: true },
  speech: { label: "Speech", voice: true },
  music: { label: "Music", voice: false },
  sfx: { label: "Sound effect", voice: false },
  ambience: { label: "Ambience", voice: false },
};

// What the finished audio will be used for; a real person's voice needs their consent for that use.
export const MIX_USES = { advertising: "Advertising and paid ads", social_media: "Social media posts", website: "Website and e-commerce", internal: "Internal use only" };

// Loudness targets by channel (integrated loudness in LUFS, and the true-peak ceiling in dBTP), from each
// channel's published delivery spec. Configuration: admins can change them in Admin › Loudness targets.
export const LOUDNESS_TARGETS = {
  social_video: { label: "Social video (TikTok, Reels, Shorts)", lufs: -14, truePeak: -1, source: "Common delivery target for social platforms, which normalize playback to about -14 LUFS" },
  streaming: { label: "Music streaming (Spotify, YouTube)", lufs: -14, truePeak: -1, source: "https://support.spotify.com/artists/article/loudness-normalization/" },
  apple_music: { label: "Apple Music", lufs: -16, truePeak: -1, source: "Apple Digital Masters guidance" },
  podcast: { label: "Podcasts (Apple Podcasts)", lufs: -16, truePeak: -1, source: "https://podcasters.apple.com/support/893-audio-requirements" },
  broadcast_ebu: { label: "Broadcast, Europe (EBU R 128)", lufs: -23, truePeak: -1, source: "https://tech.ebu.ch/publications/r128" },
  broadcast_atsc: { label: "Broadcast, North America (ATSC A/85)", lufs: -24, truePeak: -2, source: "https://www.atsc.org/atsc-documents/a85-techniques-for-establishing-and-maintaining-audio-loudness-for-digital-television/" },
  none: { label: "Don't normalize", lufs: null, truePeak: null, source: null },
};
export const TARGET_BOUNDS = { lufs: [-31, -5], truePeak: [-9, 0] };

export const AUDIO_LIMITS = {
  mixes: 50, title: 120, tracks: 16, name: 80, maxSeconds: 20 * 60, gainDb: [-60, 12], fadeMax: 30, sampleRate: 48_000,
  sfxPrompt: 300, sfxSeconds: [0.5, 22],
};

const clip = (s, n) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, n);
const num = (v, lo, hi, dflt) => (Number.isFinite(Number(v)) && v !== null && v !== "" ? Math.min(hi, Math.max(lo, Number(v))) : dflt);
const round3 = (n) => Math.round(n * 1000) / 1000;

/** Loudness targets with any admin changes, each bounded; unknown or out-of-range values keep the default. */
export function loudnessTargets(saved = {}) {
  const out = {};
  for (const [id, t] of Object.entries(LOUDNESS_TARGETS)) {
    const s = saved?.[id] ?? {};
    const inRange = (v, [lo, hi]) => Number.isFinite(v) && v >= lo && v <= hi;
    out[id] = id === "none" ? { ...t } : {
      ...t,
      lufs: inRange(s.lufs, TARGET_BOUNDS.lufs) ? s.lufs : t.lufs,
      truePeak: inRange(s.truePeak, TARGET_BOUNDS.truePeak) ? s.truePeak : t.truePeak,
      source: typeof s.source === "string" && /^https:\/\/\S{4,300}$/.test(s.source) ? s.source : t.source,
      changed: inRange(s.lufs, TARGET_BOUNDS.lufs) || inRange(s.truePeak, TARGET_BOUNDS.truePeak),
    };
  }
  return out;
}
/** A saved change to one target, bounded. Returns null when nothing valid was given. */
export function cleanTargetChange(raw) {
  const inRange = (v, [lo, hi]) => Number.isFinite(v) && v >= lo && v <= hi;
  const lufs = inRange(raw?.lufs, TARGET_BOUNDS.lufs) ? Math.round(raw.lufs * 10) / 10 : null;
  const truePeak = inRange(raw?.truePeak, TARGET_BOUNDS.truePeak) ? Math.round(raw.truePeak * 10) / 10 : null;
  if (lufs == null && truePeak == null) return null;
  return { ...(lufs != null ? { lufs } : {}), ...(truePeak != null ? { truePeak } : {}), ...(typeof raw?.source === "string" && /^https:\/\/\S{4,300}$/.test(raw.source) ? { source: raw.source } : {}) };
}

/** A track as stored: bounded, with its rights snapshot kept as given (the server sets it). */
export function cleanTrack(input, makeId = () => crypto.randomUUID().slice(0, 8)) {
  const trimIn = num(input?.trim_in, 0, AUDIO_LIMITS.maxSeconds, 0);
  const trimOut = input?.trim_out == null || input.trim_out === "" ? null : num(input.trim_out, 0, AUDIO_LIMITS.maxSeconds, null);
  return {
    id: typeof input?.id === "string" && /^[A-Za-z0-9_-]{1,40}$/.test(input.id) ? input.id : makeId(),
    asset_id: typeof input?.asset_id === "string" ? input.asset_id.slice(0, 100) : null,
    name: clip(input?.name, AUDIO_LIMITS.name) || "Track",
    kind: Object.hasOwn(TRACK_KINDS, input?.kind) ? input.kind : "narration",
    start: round3(num(input?.start, 0, AUDIO_LIMITS.maxSeconds, 0)),
    trim_in: round3(trimIn),
    trim_out: trimOut != null && trimOut > trimIn ? round3(trimOut) : null,
    gain_db: Math.round(num(input?.gain_db, ...AUDIO_LIMITS.gainDb, 0) * 10) / 10,
    pan: Math.round(num(input?.pan, -1, 1, 0) * 100) / 100,
    fade_in: round3(num(input?.fade_in, 0, AUDIO_LIMITS.fadeMax, 0)),
    fade_out: round3(num(input?.fade_out, 0, AUDIO_LIMITS.fadeMax, 0)),
    mute: input?.mute === true,
    solo: input?.solo === true,
    cleanup: input?.cleanup === true,
    consent_id: typeof input?.consent_id === "string" && input.consent_id ? input.consent_id.slice(0, 100) : null,
    rights: input?.rights && typeof input.rights === "object" ? input.rights : null,
  };
}

/** How long a track plays, given its file's duration. */
export function trackSeconds(track, assetSeconds) {
  const end = track.trim_out ?? assetSeconds ?? 0;
  return Math.max(0, end - track.trim_in);
}
/** Tracks that sound in the mix: the soloed ones if any are soloed, otherwise all that aren't muted. */
export function audibleTracks(tracks) {
  const solo = tracks.some((t) => t.solo);
  return tracks.filter((t) => (solo ? t.solo : !t.mute));
}
/** The mix's length: the reference video's, or to the end of the last audible track. */
export function mixSeconds(mix, durationOf) {
  if (mix.length_seconds) return mix.length_seconds;
  return Math.min(AUDIO_LIMITS.maxSeconds, audibleTracks(mix.tracks ?? []).reduce((n, t) => Math.max(n, t.start + trackSeconds(t, durationOf(t.asset_id))), 0));
}

/**
 * A track's rights record, from its file and the workspace's licences and consents:
 * { source, provider, model, licence, consent, ok, reason, attribution }.
 * Uploaded audio needs a licence that allows commercial use. A real person's voice (an uploaded recording
 * of speech, narration or dialogue) also needs their voice consent for the mix's use. Generated audio names
 * the provider and model; a stock voice needs no consent.
 */
export function trackRights(track, asset, { licence = null, consent = null, use = "advertising", now = Date.now() } = {}) {
  const base = { asset_id: track.asset_id, checked_at: new Date(now).toISOString() };
  if (!asset) return { ...base, source: null, provider: null, model: null, licence: null, consent: null, ok: false, reason: "The audio file is missing from this workspace." };
  const generated = Boolean(asset.provenance?.job_id);
  const record = {
    ...base,
    file: asset.name ?? null,
    checksum: asset.checksum ?? null,
    source: generated ? "generated" : "upload",
    provider: generated ? asset.provenance?.provider ?? null : null,
    model: generated ? asset.provenance?.model ?? null : null,
    voice: generated ? asset.provenance?.voice ?? null : null,
    licence: licence ? { id: licence.id, type: licence.type ?? null, commercial_use: Boolean(licence.commercial_use), expires_at: licence.expires_at ?? null, attribution: licence.attribution_required ? licence.attribution_text || "Attribution required" : null } : null,
    consent: consent ? { id: consent.id, subject: consent.subject_name, scope: consent.scope, status: consentStatus(consent, now), uses: consent.permitted_uses ?? [] } : null,
    attribution: null,
    ok: true,
    reason: null,
  };
  const fail = (reason) => ({ ...record, ok: false, reason });
  if (asset.type !== "audio") return fail(`"${asset.name}" isn't an audio file.`);
  if (!generated) {
    const r = checkCommercialUse(asset, licence, now);
    if (!r.ok) return fail(r.reason);
    record.attribution = r.attribution;
  }
  for (const cid of asset.provenance?.consent_ids ?? []) {
    if (!consent || consent.id !== cid) return fail("A consent this audio was made with isn't recorded here.");
  }
  if (!generated && TRACK_KINDS[track.kind]?.voice) {
    if (!track.consent_id || !consent) return fail("This is a recording of someone's voice. Link their voice consent (in Rights) before it's used.");
    const c = checkConsent(consent, { use, kind: "voice" }, now);
    if (!c.ok) return fail(c.reason);
  } else if (consent) {
    const c = checkConsent(consent, { use, kind: "voice" }, now);
    if (!c.ok) return fail(c.reason);
  }
  return record;
}

/** What stops a mix being exported. `rightsOf(track)` is the live rights record. */
export function mixProblems(mix, { rightsOf, durationOf }) {
  const errors = [];
  const warnings = [];
  const tracks = mix.tracks ?? [];
  const audible = audibleTracks(tracks);
  if (!audible.length) errors.push({ code: "VALIDATION_FAILED", message: "Add at least one track that isn't muted." });
  for (const t of audible) {
    const r = rightsOf(t);
    if (!r?.ok) errors.push({ code: "RIGHTS_UNVERIFIED", track_id: t.id, message: `${t.name}: ${r?.reason ?? "Its rights haven't been checked."}` });
    const secs = trackSeconds(t, durationOf(t.asset_id));
    if (!secs) warnings.push({ track_id: t.id, message: `${t.name} is silent: its trim leaves nothing to play.` });
    if (t.fade_in + t.fade_out > secs && secs) warnings.push({ track_id: t.id, message: `${t.name}: its fades are longer than the track.` });
    if (mix.length_seconds && t.start >= mix.length_seconds) warnings.push({ track_id: t.id, message: `${t.name} starts after the end of the video it's synced to.` });
  }
  const length = mixSeconds(mix, durationOf);
  if (length > AUDIO_LIMITS.maxSeconds) errors.push({ code: "VALIDATION_FAILED", message: `A mix can be up to ${AUDIO_LIMITS.maxSeconds / 60} minutes.` });
  const muted = tracks.length - audible.length;
  if (muted) warnings.push({ message: `${muted} muted track${muted === 1 ? " isn't" : "s aren't"} in the mix or the stems.` });
  return { errors, warnings, ready: errors.length === 0 };
}

const safeName = (s) => String(s).replace(/[^\p{L}\p{N} _-]+/gu, "").trim().replace(/\s+/g, "-").slice(0, 60) || "track";
/** File names inside the export: mix.wav, stems/01-Narration.wav… */
export const stemName = (track, index, ext) => `stems/${String(index + 1).padStart(2, "0")}-${safeName(track.name)}.${ext}`;
export const exportBaseName = (mix) => safeName(mix.title || "mix");

/** One line per track for a file's metadata: where it came from and what it's used under. */
export function rightsLine(track, r) {
  const origin = r.source === "generated" ? `generated by ${r.provider ?? "a provider"}${r.model ? ` (${r.model})` : ""}${r.voice ? `, voice ${r.voice}` : ""}` : "uploaded";
  const lic = r.licence ? `licence ${r.licence.id}${r.licence.type ? ` (${r.licence.type})` : ""}` : r.source === "generated" ? "provider's terms" : "no licence";
  const con = r.consent ? `; consent ${r.consent.id} from ${r.consent.subject}` : "";
  return `${track.name} [${TRACK_KINDS[track.kind].label}]: ${origin}; ${lic}${con}${r.attribution ? `; credit: ${r.attribution}` : ""}`;
}

/** The rights record for the whole export (rights.json): the mix, each track, its file and its rights. */
export function rightsManifest({ mix, workspaceName, exportedBy, at, target, loudness, rights, files }) {
  return {
    format: "advarix-audio-rights/1",
    mix: { id: mix.id, title: mix.title, use: mix.use, exported_at: at, exported_by: exportedBy, workspace: workspaceName, length_seconds: loudness?.seconds ?? null },
    loudness: target?.lufs == null ? { target: "none" } : { target: target.id, target_lufs: target.lufs, true_peak_ceiling_dbtp: target.truePeak, measured_lufs: loudness?.measured ?? null, gain_db: loudness?.gainDb ?? null, final_lufs: loudness?.finalLufs ?? null, final_true_peak_dbtp: loudness?.finalTruePeak ?? null, held_back_by_peak: Boolean(loudness?.heldBack) },
    files: files.mix,
    tracks: audibleTracks(mix.tracks).map((t) => ({
      id: t.id, name: t.name, kind: t.kind, start: t.start, trim_in: t.trim_in, trim_out: t.trim_out, gain_db: t.gain_db, pan: t.pan,
      stems: files.stems[t.id] ?? [], rights: rights[t.id],
    })),
    credits: [...new Set(audibleTracks(mix.tracks).map((t) => rights[t.id]?.attribution).filter(Boolean))],
  };
}
