// The models Studio can run. Prices are not kept here: the credit ledger holds them (Section 15),
// and a model with no confirmed price there can't be estimated or run.
export const MODELS = [
  {
    id: "base44.generate-image",
    kind: "image",
    label: "Image",
    description: "Makes a PNG image from your description, optionally guided by up to 4 reference images.",
    unit: "image",
    unitLabel: "image",
    maxCount: 4,
    maxReferences: 4,
    // What the model can do (Section 16: controls appear only for what the selected model supports).
    // Base44's image call takes a description and reference images only: it has no shape, resolution
    // or seed setting, so those controls aren't shown for it.
    capabilities: { presets: true, ratios: false, resolution: false, seed: false, exportFormats: ["png", "jpeg", "webp"] },
    provider: "Base44 (Core.GenerateImage)",
    // Commercial-use terms for its outputs haven't been confirmed yet (docs/BLOCKERS.md), so outputs start with no licence.
    termsVerified: false,
    // Shown as "Available now" on the landing page (src/lib/formats.js; a test keeps them in step).
    launched: true,
  },
  {
    id: "runway.video",
    kind: "video",
    label: "Video",
    description: "Makes a short MP4 clip from your description, optionally starting from one of your images.",
    // Priced per second of video; a job's count is its length in seconds.
    unit: "second",
    unitLabel: "second",
    durations: [5, 10],
    maxCount: 10,
    maxReferences: 1,
    ratios: { landscape: "Landscape 16:9", portrait: "Portrait 9:16" },
    capabilities: { presets: false, ratios: true, resolution: false, seed: false, exportFormats: [] },
    provider: "Runway API",
    termsVerified: false,
    // Runs only once RUNWAY_API_KEY is set and the ledger has a price for it. Launched after the owner's
    // real test job on the live app (2027-01-01: a 5-second clip, charged the quoted 720 credits).
    launched: true,
    async: true,
  },
  {
    id: "elevenlabs.voice",
    kind: "voice",
    label: "Voice",
    description: "Reads your script aloud as an MP3 voice-over, in a voice you choose.",
    // Priced per 100 characters of script; the server works out a job's count from the script's length.
    unit: "100_characters",
    unitLabel: "100 characters",
    maxCount: 20,
    maxReferences: 0,
    capabilities: { presets: false, ratios: false, resolution: false, seed: false, exportFormats: [] },
    provider: "ElevenLabs API",
    termsVerified: false,
    // Runs only once ELEVENLABS_API_KEY is set and the ledger has a price for it. Launched after the owner's
    // real test on the live app (2027-01-01).
    launched: true,
  },
  {
    id: "elevenlabs.sfx",
    kind: "sfx",
    label: "Sound effect",
    description: "Makes a sound effect or ambience from a description, as an MP3 for the Audio tab.",
    // Priced per started second of sound.
    unit: "second",
    unitLabel: "second of sound",
    maxCount: 22,
    maxReferences: 0,
    capabilities: { presets: false, ratios: false, resolution: false, seed: false, exportFormats: [] },
    provider: "ElevenLabs API",
    termsVerified: false,
    // Uses ELEVENLABS_API_KEY, like voice. Needs a price; set launched after the owner's first real sound job.
    launched: false,
  },
  {
    id: "elevenlabs.music",
    kind: "music",
    label: "Music",
    description: "Makes original jingles, soundtracks, instrumentals and ambient tracks, each with a licence record.",
    // Priced per started second of music.
    unit: "second",
    unitLabel: "second of music",
    maxCount: 300,
    maxReferences: 0,
    capabilities: { presets: false, ratios: false, resolution: false, seed: false, exportFormats: [] },
    provider: "ElevenLabs API",
    // Runs only after an administrator confirms the plan's music terms (Admin › Music terms).
    termsVerified: false,
    // Uses ELEVENLABS_API_KEY. Needs a price and confirmed terms; set launched after the owner's first real track.
    launched: false,
  },
  {
    id: "elevenlabs.transcribe",
    kind: "transcription",
    label: "Transcription",
    description: "Transcribes a video or recording with who's speaking and how sure it is of each word.",
    // Priced per started minute of the recording.
    unit: "minute",
    unitLabel: "minute of recording",
    maxCount: 60,
    maxReferences: 0,
    capabilities: { presets: false, ratios: false, resolution: false, seed: false, exportFormats: [] },
    provider: "ElevenLabs API",
    termsVerified: false,
    // Uses ELEVENLABS_API_KEY. Needs a price; set launched after the owner's first real transcription.
    launched: false,
  },
  {
    id: "base44.translate",
    kind: "translation",
    label: "Translation",
    description: "Translates subtitles and dubbing scripts, keeping brand terms as written and flagging unsure lines.",
    // Priced per started 1,000 characters of original text.
    unit: "1000_characters",
    unitLabel: "1,000 characters",
    maxCount: 300,
    maxReferences: 0,
    capabilities: { presets: false, ratios: false, resolution: false, seed: false, exportFormats: [] },
    provider: "Base44 AI gateway (automatic model)",
    termsVerified: false,
    // Used in the Languages tab. Runs once the ledger has a price for it; set launched after a real job.
    launched: false,
  },
  {
    id: "base44.script",
    kind: "script",
    label: "Script",
    description: "Writes or revises a script as scenes and lines, in the format, tone, length and language you choose.",
    // Priced per started minute of script (a draft: its target length; a revision: its current length, if longer).
    unit: "script_minute",
    unitLabel: "minute of script",
    maxCount: 5,
    maxReferences: 0,
    capabilities: { presets: false, ratios: false, resolution: false, seed: false, exportFormats: [] },
    provider: "Base44 AI gateway (automatic model)",
    termsVerified: false,
    // Used in the Scripts tab, not the Create tab. Runs once the ledger has a price for it; set launched
    // after the owner's first real script job on the live app.
    launched: false,
  },  {
    id: "base44.identity-check",
    kind: "identity",
    label: "Identity check",
    description: "Compares an image made with a character against the character's reference images and scores how far it drifts.",
    // One check per image made with a character, corrections included.
    unit: "check",
    unitLabel: "identity check",
    maxCount: 16,
    maxReferences: 4,
    capabilities: { presets: false, ratios: false, resolution: false, seed: false, exportFormats: [] },
    provider: "Base44 AI gateway (automatic model, image input)",
    termsVerified: false,
    // Runs inside character image jobs, not on its own. Needs a price; set launched after the owner's
    // first real character job on the live app confirms the gateway reads images.
    launched: false,
  },
  {
    id: "base44.ad-copy",
    kind: "adcopy",
    label: "Ad copy",
    description: "Writes campaign variants of an ad from your product data, approved claims and real testimonials.",
    // One variant is one ad's headline, long headline, primary text and description.
    unit: "variant",
    unitLabel: "ad variant",
    maxCount: 5,
    maxReferences: 0,
    capabilities: { presets: false, ratios: false, resolution: false, seed: false, exportFormats: [] },
    provider: "Base44 AI gateway (automatic model)",
    termsVerified: false,
    // Used in the Ads tab. Needs a price; set launched after the owner's first real variant job.
    launched: false,
  },
  {
    id: "base44.viral-variants",
    kind: "viral",
    label: "Short-video variants",
    description: "Drafts variants of a vertical video idea, each with a hook, beats, captions and a hypothesis to test.",
    // One variant is one hook, beat plan, captions and hypothesis.
    unit: "variant",
    unitLabel: "video variant",
    maxCount: 4,
    maxReferences: 0,
    capabilities: { presets: false, ratios: false, resolution: false, seed: false, exportFormats: [] },
    provider: "Base44 AI gateway (automatic model)",
    termsVerified: false,
    // Used in the Shorts tab. Needs a price; set launched after the owner's first real variant job.
    launched: false,
  },

];

/** A voice job's size in units: its script length in hundreds of characters, rounded up. */
export const voiceUnits = (script) => Math.max(1, Math.ceil(String(script ?? "").trim().length / 100));

/** The job deadline (Section 34): video takes minutes, so it gets longer before the ledger stops it. */
export const jobDeadlineSeconds = (model) => (model?.kind === "video" ? 1800 : 900);

/** Models made from the Create tab (scripts have their own tab). */
export const CREATE_KINDS = new Set(["image", "video", "voice"]);

export const getModel = (id) => MODELS.find((m) => m.id === id) ?? null;

/** Whether a model supports a capability (see each model's capabilities). Unknown means no. */
export const supports = (model, capability) => Boolean(model?.capabilities?.[capability]);

// Job states (Appendix B) in plain words.
export const JOB_STATES = {
  estimated: "Waiting for approval",
  reserved: "Approved",
  queued: "Queued",
  running: "Generating",
  succeeded: "Done",
  partially_succeeded: "Partly done",
  failed_technical: "Failed, not charged",
  failed_policy: "Refused, not charged",
  cancelled: "Cancelled",
  reconciled: "Stopped and refunded",
};
export const FINAL_STATES = new Set(["succeeded", "partially_succeeded", "failed_technical", "failed_policy", "cancelled", "reconciled"]);

const STOPPED_MESSAGES = {
  PROVIDER_TIMEOUT: "This job took too long and was stopped. You weren't charged; try again.",
  POLICY_BLOCKED: "The image service refused this request under its content rules. You weren't charged.",
};

/** The changes to a Generation when the ledger reports a newer state for its job (null when nothing changed). */
export function syncFromJob(gen, job, now = new Date()) {
  if (!job || job.state === gen.state) return null;
  const change = { state: job.state, charged_credits: job.consumed_credits ?? 0 };
  if (FINAL_STATES.has(job.state)) {
    change.finished_at = now.toISOString();
    if (job.error_code && !gen.error_message) {
      change.error_code = job.error_code;
      change.error_message = STOPPED_MESSAGES[job.error_code] ?? (job.state === "failed_policy" ? STOPPED_MESSAGES.POLICY_BLOCKED : "This job couldn't finish. You weren't charged; try again.");
    }
  }
  return change;
}
