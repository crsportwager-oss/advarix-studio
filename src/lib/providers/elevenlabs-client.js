// ElevenLabs API client (voice). No server-only imports, so it's tested with a fake fetch; the key is passed
// in by elevenlabs-voice.server.js from Base44 Secrets. Only provider code calls a model (Section 11), and
// only for a job the ledger has reserved.
//
// From ElevenLabs' docs (January 2027): POST /v1/text-to-speech/{voice_id} with the xi-api-key header
// returns audio; output_format is a query parameter; eleven_multilingual_v2 is the documented default model;
// GET /v1/voices lists voices. VERIFY WITH A REAL KEY: the voices list's field names weren't confirmed.
import { detectFileType } from "@/lib/file-types";
import { tagFailure } from "@/lib/failures";
import { isSafeToRepeat, isTransient, withRetry } from "@/lib/retry";

export const ELEVEN = {
  base: "https://api.elevenlabs.io",
  model: "eleven_multilingual_v2",
  outputFormat: "mp3_44100_128",
  musicModel: "music_v1",
  transcribeModel: "scribe_v1",
  maxAudioBytes: 20 * 1024 * 1024,
  // Only stock voices: a cloned voice needs a consent check against the Rights records first.
  categories: new Set(["premade"]),
};

export class VoiceError extends Error {
  /** kind: "policy" when ElevenLabs refused the text, "technical" otherwise. */
  constructor(kind, message, status = 0) {
    super(message);
    this.name = "VoiceError";
    this.kind = kind;
    this.status = status;
  }
}

const REFUSED = /policy|moderation|violat|not allowed|prohibited|safety|bad_prompt|copyright|artist|lyrics/i;

/** The audio in a response, checked: not too large, not empty, and really audio. */
async function readAudio(res) {
  if (Number(res.headers.get("content-length") ?? 0) > ELEVEN.maxAudioBytes) throw tagFailure(new VoiceError("technical", "The audio is too large to save."), "other", true);
  const bytes = await res.arrayBuffer();
  if (bytes.byteLength > ELEVEN.maxAudioBytes) throw tagFailure(new VoiceError("technical", "The audio is too large to save."), "other", true);
  const kind = detectFileType(new Uint8Array(bytes, 0, Math.min(64, bytes.byteLength)));
  if (!bytes.byteLength) throw tagFailure(new VoiceError("technical", "The voice service returned an empty file."), "empty_output", true);
  if (!kind || kind.type !== "audio") throw tagFailure(new VoiceError("technical", "The voice service returned a file that isn't audio."), "corrupt_output", true);
  return { bytes, mime: kind.mime, ext: kind.ext };
}

export function elevenLabsClient({ apiKey, fetchFn = fetch, sleep, now } = {}) {
  if (!apiKey) throw new VoiceError("technical", "Voice isn't set up yet.");
  const retryOpts = (retryable) => ({ retryable, ...(sleep ? { sleep } : {}), ...(now ? { now } : {}) });
  const fail = async (res) => {
    const data = await res.json().catch(() => ({}));
    const d = data?.detail;
    const text = String((typeof d === "object" ? d?.message ?? d?.status : d) ?? data?.message ?? "");
    const refused = (res.status === 400 || res.status === 422) && (REFUSED.test(text) || REFUSED.test(String(d?.status ?? "")));
    return new VoiceError(refused ? "policy" : "technical", text.slice(0, 200) || `ElevenLabs answered ${res.status}`, res.status);
  };

  return {
    /** The account's stock voices: [{ id, name, description, preview_url }]. */
    async listVoices() {
      const data = await withRetry(async () => {
        const res = await fetchFn(`${ELEVEN.base}/v1/voices`, { headers: { "xi-api-key": apiKey }, signal: AbortSignal.timeout(10_000) });
        if (!res.ok) throw await fail(res);
        return res.json();
      }, retryOpts(isTransient));
      const labels = (v) => Object.values(v?.labels ?? {}).filter((x) => typeof x === "string").slice(0, 4).join(", ");
      return (Array.isArray(data?.voices) ? data.voices : [])
        .filter((v) => v?.voice_id && ELEVEN.categories.has(v.category))
        .map((v) => ({ id: String(v.voice_id), name: String(v.name ?? "Voice").slice(0, 60), description: labels(v), preview_url: /^https:\/\//.test(v.preview_url ?? "") ? v.preview_url : null }))
        .sort((a, b) => a.name.localeCompare(b.name));
    },

    /**
     * A sound effect or ambience from a description (Section 27); returns MP3 bytes. From ElevenLabs' docs
     * (January 2027): POST /v1/sound-generation with { text, duration_seconds, prompt_influence }.
     * VERIFY WITH A REAL KEY: the duration range (0.5 to 22 seconds assumed here).
     */
    async soundEffect({ text, seconds }) {
      const url = `${ELEVEN.base}/v1/sound-generation?output_format=${ELEVEN.outputFormat}`;
      const res = await withRetry(async () => {
        const r = await fetchFn(url, {
          method: "POST",
          headers: { "xi-api-key": apiKey, "Content-Type": "application/json", Accept: "audio/mpeg" },
          body: JSON.stringify({ text, duration_seconds: seconds, prompt_influence: 0.3 }),
          signal: AbortSignal.timeout(120_000),
        });
        if (!r.ok) throw await fail(r);
        return r;
      }, retryOpts((e) => e?.kind !== "policy" && isSafeToRepeat(e)));
      return readAudio(res);
    },

    /**
     * Music from a description (Section 28); returns MP3 bytes. From ElevenLabs' docs (January 2027):
     * POST /v1/music with { prompt, music_length_ms, model_id }. A prompt naming an artist or a song is
     * refused with a "bad_prompt" detail, read here as a policy refusal (nothing is charged).
     * VERIFY WITH A REAL KEY: the field names, the "music_v1" model id and the length range.
     */
    async compose({ prompt, seconds, instrumental }) {
      const url = `${ELEVEN.base}/v1/music?output_format=${ELEVEN.outputFormat}`;
      const res = await withRetry(async () => {
        const r = await fetchFn(url, {
          method: "POST",
          headers: { "xi-api-key": apiKey, "Content-Type": "application/json", Accept: "audio/mpeg" },
          body: JSON.stringify({ prompt, music_length_ms: Math.round(seconds * 1000), model_id: ELEVEN.musicModel, force_instrumental: instrumental }),
          signal: AbortSignal.timeout(300_000),
        });
        if (!r.ok) throw await fail(r);
        return r;
      }, retryOpts((e) => e?.kind !== "policy" && isSafeToRepeat(e)));
      return readAudio(res);
    },

    /**
     * A word-level transcript with speakers (Section 29). From ElevenLabs' docs (January 2027): a multipart
     * POST /v1/speech-to-text with model_id, source_url (an HTTPS link to the file), diarize and an optional
     * language_code; the answer has language_code and words [{ text, start, end, type, speaker_id, logprob }].
     * VERIFY WITH A REAL KEY: the "scribe_v1" model id, source_url (older docs say cloud_storage_url), and
     * that words carry logprob (without it every word reads as certain, so nothing is flagged for review).
     */
    async transcribe({ sourceUrl, language = null, speakers = true }) {
      const res = await withRetry(async () => {
        const form = new FormData();
        form.set("model_id", ELEVEN.transcribeModel);
        form.set("source_url", sourceUrl);
        form.set("diarize", speakers ? "true" : "false");
        form.set("tag_audio_events", "false");
        if (language) form.set("language_code", language);
        const r = await fetchFn(`${ELEVEN.base}/v1/speech-to-text`, { method: "POST", headers: { "xi-api-key": apiKey }, body: form, signal: AbortSignal.timeout(600_000) });
        if (!r.ok) throw await fail(r);
        return r;
      }, retryOpts((e) => e?.kind !== "policy" && isSafeToRepeat(e)));
      const data = await res.json().catch(() => null);
      if (!data || !Array.isArray(data.words)) throw tagFailure(new VoiceError("technical", "The transcription service returned nothing usable."), "empty_output");
      return {
        language: typeof data.language_code === "string" ? data.language_code.slice(0, 8) : null,
        words: data.words.slice(0, 50_000).map((w) => ({ text: String(w?.text ?? ""), start: Number(w?.start) || 0, end: Number(w?.end) || 0, type: w?.type ?? "word", speaker_id: w?.speaker_id ?? null, logprob: Number.isFinite(w?.logprob) ? w.logprob : null })),
      };
    },

    /**
     * An instant voice clone from a consented recording (Section 29, dubbing in the speaker's own voice);
     * returns its voice id. Multipart POST /v1/voices/add with name and files. Only called after the
     * speaker's consent for dubbing in their voice has been checked.
     */
    async addVoice({ name, bytes, mime, description = "" }) {
      const form = new FormData();
      form.set("name", String(name).slice(0, 80));
      form.set("description", String(description).slice(0, 400));
      form.set("files", new Blob([bytes], { type: mime }), "sample");
      const r = await fetchFn(`${ELEVEN.base}/v1/voices/add`, { method: "POST", headers: { "xi-api-key": apiKey }, body: form, signal: AbortSignal.timeout(120_000) });
      if (!r.ok) throw await fail(r);
      const data = await r.json().catch(() => ({}));
      if (!data?.voice_id) throw new VoiceError("technical", "The voice service didn't return a voice.");
      return { voiceId: String(data.voice_id), requiresVerification: data.requires_verification === true };
    },

    /** Delete a cloned voice (when consent ends, or on request). VERIFY WITH A REAL KEY: DELETE /v1/voices/{id}. */
    async deleteVoice(voiceId) {
      const r = await fetchFn(`${ELEVEN.base}/v1/voices/${encodeURIComponent(voiceId)}`, { method: "DELETE", headers: { "xi-api-key": apiKey }, signal: AbortSignal.timeout(30_000) });
      if (!r.ok && r.status !== 404) throw await fail(r);
      return { deleted: true };
    },

    /** Reads the text aloud; returns MP3 bytes. Repeated only when the request clearly wasn't carried out. */
    async speak({ voiceId, text }) {
      const url = `${ELEVEN.base}/v1/text-to-speech/${encodeURIComponent(voiceId)}?output_format=${ELEVEN.outputFormat}`;
      const res = await withRetry(async () => {
        const r = await fetchFn(url, {
          method: "POST",
          headers: { "xi-api-key": apiKey, "Content-Type": "application/json", Accept: "audio/mpeg" },
          body: JSON.stringify({ text, model_id: ELEVEN.model }),
          signal: AbortSignal.timeout(120_000),
        });
        if (!r.ok) throw await fail(r);
        return r;
      }, retryOpts((e) => e?.kind !== "policy" && isSafeToRepeat(e)));
      return readAudio(res);
    },
  };
}
