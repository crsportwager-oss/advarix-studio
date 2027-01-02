// Multilingual production (Section 29). Pure rules shared by the server and the Languages tab, tested
// directly: transcripts as timed segments with speakers and confidence, subtitles (SRT and VTT, in and
// out), the brand glossary kept untranslated, what's flagged for review in a transcript or translation,
// who may be dubbed in their own voice, and what a language variant needs before it's exported.
import { CONSENT_USES, checkConsent } from "./rights.js";

// Languages Studio offers. `dub` marks the languages the voice model speaks (ElevenLabs Multilingual v2,
// 29 languages); the others get subtitles only, said so plainly.
export const LANGUAGES = {
  en: { label: "English", dub: true }, fr: { label: "French", dub: true }, es: { label: "Spanish", dub: true },
  pt: { label: "Portuguese", dub: true }, de: { label: "German", dub: true }, it: { label: "Italian", dub: true },
  nl: { label: "Dutch", dub: true }, pl: { label: "Polish", dub: true }, sv: { label: "Swedish", dub: true },
  da: { label: "Danish", dub: true }, fi: { label: "Finnish", dub: true }, cs: { label: "Czech", dub: true },
  sk: { label: "Slovak", dub: true }, ro: { label: "Romanian", dub: true }, bg: { label: "Bulgarian", dub: true },
  hr: { label: "Croatian", dub: true }, el: { label: "Greek", dub: true }, tr: { label: "Turkish", dub: true },
  ru: { label: "Russian", dub: true }, uk: { label: "Ukrainian", dub: true }, ar: { label: "Arabic", dub: true },
  hi: { label: "Hindi", dub: true }, ta: { label: "Tamil", dub: true }, id: { label: "Indonesian", dub: true },
  ms: { label: "Malay", dub: true }, fil: { label: "Filipino", dub: true }, zh: { label: "Chinese", dub: true },
  ja: { label: "Japanese", dub: true }, ko: { label: "Korean", dub: true },
  sw: { label: "Swahili", dub: false }, yo: { label: "Yoruba", dub: false }, ha: { label: "Hausa", dub: false },
  ig: { label: "Igbo", dub: false }, am: { label: "Amharic", dub: false }, zu: { label: "Zulu", dub: false },
  so: { label: "Somali", dub: false }, tw: { label: "Twi", dub: false }, ht: { label: "Haitian Creole", dub: false },
};

export const LOCALIZE_LIMITS = {
  segments: 600, text: 400, speakers: 12, languages: 12, speakerName: 80, title: 120, maxSeconds: 60 * 60,
  // Subtitles: 2 lines of up to 42 characters, at most 17 characters a second (common broadcast practice).
  lineChars: 42, lines: 2, readingCps: 17, minSegment: 0.7, maxSegment: 7,
  dubBatch: 8,
};
// Below these, a word or segment is highlighted for review.
export const CONFIDENCE = { word: 0.5, segment: 0.8 };

const clip = (s, n) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, n);
const r3 = (n) => Math.round(n * 1000) / 1000;
const uid = () => crypto.randomUUID().slice(0, 8);

// --- Segments from a transcript ---------------------------------------------------------------------

/**
 * Segments from a word-level transcript ({ text, start, end, speaker_id, logprob, type }). A segment
 * breaks at a change of speaker, a pause, the end of a sentence once it's long enough, or the subtitle
 * length limit. Confidence is the words' mean probability; the least sure words are kept for highlighting.
 */
export function segmentsFromWords(words, { makeId = uid, pause = 0.7 } = {}) {
  const out = [];
  let cur = null;
  const maxChars = LOCALIZE_LIMITS.lineChars * LOCALIZE_LIMITS.lines;
  const close = () => {
    if (!cur || !cur.words.length) return;
    const probs = cur.words.map((w) => w.p);
    const text = cur.words.map((w) => w.text).join(" ").replace(/\s+([,.!?;:…])/g, "$1").trim();
    out.push({
      id: makeId(), start: r3(cur.words[0].start), end: r3(cur.words[cur.words.length - 1].end), speaker: cur.speaker, text,
      confidence: Math.round((probs.reduce((a, b) => a + b, 0) / probs.length) * 100) / 100,
      unsure: cur.words.filter((w) => w.p < CONFIDENCE.word).map((w) => w.text).slice(0, 10),
      reviewed: false,
    });
    cur = null;
  };
  for (const w of words ?? []) {
    if (w.type && w.type !== "word") continue;
    const text = String(w.text ?? "").trim();
    if (!text) continue;
    const p = Number.isFinite(w.logprob) ? Math.exp(Math.min(0, w.logprob)) : 1;
    const speaker = w.speaker_id ? String(w.speaker_id).slice(0, 40) : "speaker_0";
    if (cur) {
      const last = cur.words[cur.words.length - 1];
      const length = cur.words.reduce((n, x) => n + x.text.length + 1, 0) + text.length;
      const sentenceEnd = /[.!?…]$/.test(last.text) && last.end - cur.words[0].start >= 1.5;
      if (speaker !== cur.speaker || w.start - last.end > pause || length > maxChars || w.end - cur.words[0].start > LOCALIZE_LIMITS.maxSegment || sentenceEnd) close();
    }
    if (!cur) cur = { speaker, words: [] };
    cur.words.push({ text, start: Number(w.start) || 0, end: Number(w.end) || Number(w.start) || 0, p });
  }
  close();
  return out.slice(0, LOCALIZE_LIMITS.segments);
}

/** A segment as stored: bounded times and text. */
export function cleanSegment(s, makeId = uid) {
  const start = Math.max(0, Math.min(LOCALIZE_LIMITS.maxSeconds, Number(s?.start) || 0));
  let end = Math.max(0, Math.min(LOCALIZE_LIMITS.maxSeconds, Number(s?.end) || 0));
  if (end <= start) end = start + 1;
  return {
    id: typeof s?.id === "string" && /^[A-Za-z0-9_-]{1,40}$/.test(s.id) ? s.id : makeId(),
    start: r3(start), end: r3(end),
    speaker: typeof s?.speaker === "string" && s.speaker ? s.speaker.slice(0, 40) : "speaker_0",
    text: clip(s?.text, LOCALIZE_LIMITS.text),
    confidence: Number.isFinite(s?.confidence) ? Math.max(0, Math.min(1, s.confidence)) : 1,
    unsure: Array.isArray(s?.unsure) ? s.unsure.map((w) => clip(w, 40)).filter(Boolean).slice(0, 10) : [],
    reviewed: s?.reviewed === true,
  };
}

/** Speakers found in the segments, keeping any names and consents already set. */
export function speakersFrom(segments, existing = []) {
  const ids = [...new Set(segments.map((s) => s.speaker))].slice(0, LOCALIZE_LIMITS.speakers);
  return ids.map((sid, i) => {
    const had = existing.find((x) => x.id === sid);
    return { id: sid, name: had?.name ?? `Speaker ${i + 1}`, consent_id: had?.consent_id ?? null, preserved_voice_id: had?.preserved_voice_id ?? null, preserved_at: had?.preserved_at ?? null };
  });
}

// --- Subtitles ----------------------------------------------------------------------------------------

const stamp = (t, sep) => {
  const ms = Math.round(t * 1000);
  const h = Math.floor(ms / 3_600_000), m = Math.floor((ms % 3_600_000) / 60_000), s = Math.floor((ms % 60_000) / 1000), x = ms % 1000;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}${sep}${String(x).padStart(3, "0")}`;
};
/**
 * A caption's lines: at most `lines` of about `width` characters, broken at spaces and balanced. Terms in
 * `keep` (the brand glossary) are never split across two lines.
 */
export function wrapCaption(text, width = LOCALIZE_LIMITS.lineChars, lines = LOCALIZE_LIMITS.lines, keep = []) {
  const t = clip(text, 1000);
  if (t.length <= width) return [t];
  const GLUE = "\u0000";
  let glued = t;
  for (const term of keep) if (term.includes(" ")) glued = glued.replace(new RegExp(esc(term), "giu"), (m) => m.replace(/ /g, GLUE));
  const words = glued.split(" ").map((w) => w.split(GLUE).join(" "));
  if (lines === 2) {
    // The break nearest the middle that keeps both lines within the width, if there is one.
    let best = null;
    for (let i = 1; i < words.length; i++) {
      const a = words.slice(0, i).join(" "), b = words.slice(i).join(" ");
      const score = Math.max(a.length, b.length);
      if (!best || score < best.score) best = { score, lines: [a, b] };
    }
    if (best && best.score <= width) return best.lines;
  }
  const out = [];
  let line = "";
  for (const w of words) {
    if (line && (line + " " + w).length > width) { out.push(line); line = w; } else line = line ? `${line} ${w}` : w;
  }
  if (line) out.push(line);
  return out;
}
const wrap = (text, terms) => wrapCaption(text, LOCALIZE_LIMITS.lineChars, LOCALIZE_LIMITS.lines, terms).join("\n");
export function toSrt(segments, { terms = [] } = {}) {
  return segments.filter((s) => s.text).map((s, i) => `${i + 1}\n${stamp(s.start, ",")} --> ${stamp(s.end, ",")}\n${wrap(s.text, terms)}\n`).join("\n");
}
export function toVtt(segments, { language, terms = [] } = {}) {
  const head = `WEBVTT${language ? `\nLanguage: ${language}` : ""}\n\n`;
  return head + segments.filter((s) => s.text).map((s, i) => `${i + 1}\n${stamp(s.start, ".")} --> ${stamp(s.end, ".")}\n${wrap(s.text, terms)}\n`).join("\n");
}
const parseStamp = (v) => {
  const m = /^(?:(\d{1,2}):)?(\d{1,2}):(\d{2})[.,](\d{1,3})$/.exec(v.trim());
  if (!m) return null;
  return (Number(m[1] ?? 0) * 3600) + Number(m[2]) * 60 + Number(m[3]) + Number(m[4].padEnd(3, "0")) / 1000;
};
/** Segments from SRT or VTT text (cue settings, styling and notes are ignored). */
export function parseSubtitles(text, { makeId = uid } = {}) {
  const blocks = String(text ?? "").replace(/^\uFEFF/, "").replace(/\r/g, "").split(/\n{2,}/);
  const out = [];
  for (const block of blocks) {
    const lines = block.split("\n").filter((l) => l.trim() !== "");
    const at = lines.findIndex((l) => l.includes("-->"));
    if (at < 0) continue;
    const [a, b] = lines[at].split("-->");
    const start = parseStamp(a), end = parseStamp(String(b).trim().split(/\s+/)[0]);
    if (start == null || end == null || end <= start) continue;
    const body = lines.slice(at + 1).join(" ").replace(/<[^>]+>/g, "").replace(/^-\s*/, "").trim();
    const voice = /^<v\s+([^>]+)>/.exec(lines.slice(at + 1).join(" "));
    if (!body) continue;
    out.push(cleanSegment({ id: makeId(), start, end, text: body, speaker: voice ? clip(voice[1], 40).toLowerCase().replace(/\s+/g, "_") : "speaker_0", confidence: 1, reviewed: true }, makeId));
    if (out.length >= LOCALIZE_LIMITS.segments) break;
  }
  return out;
}

// --- Glossary: brand terms kept as written --------------------------------------------------------------

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Glossary terms from the brand kit, longest first (so "Golden Touch Shea" wins over "Golden Touch"). */
export const glossaryTerms = (brand) => [...new Set((brand?.glossary ?? []).map((g) => clip(typeof g === "string" ? g : g?.term, 80)).filter(Boolean))].sort((a, b) => b.length - a.length);

/** Replace glossary terms with numbered placeholders the translator must keep, e.g. ⟦1⟧. */
export function protectTerms(text, terms) {
  const used = [];
  let out = String(text ?? "");
  for (const term of terms) {
    const re = new RegExp(`(?<![\\p{L}\\p{N}])${esc(term)}(?![\\p{L}\\p{N}])`, "giu");
    if (!re.test(out)) continue;
    const n = used.length + 1;
    used.push(term);
    out = out.replace(re, `⟦${n}⟧`);
  }
  return { text: out, terms: used };
}
/** Put the terms back; any placeholder the translation lost is reported. */
export function restoreTerms(text, terms) {
  let out = String(text ?? "");
  const missing = [];
  terms.forEach((term, i) => {
    const ph = `⟦${i + 1}⟧`;
    if (!out.includes(ph)) missing.push(term);
    out = out.split(ph).join(term);
  });
  // A placeholder number that doesn't exist is dropped rather than shown.
  out = out.replace(/⟦\d+⟧/g, "").replace(/\s{2,}/g, " ").trim();
  return { text: out, missing };
}

// --- What's flagged for review ----------------------------------------------------------------------------

const FLAG_TEXT = {
  low_confidence: "The transcription isn't sure of this line.",
  unsure_words: (w) => `Check ${w.length === 1 ? "this word" : "these words"}: ${w.join(", ")}.`,
  translator_unsure: (note) => `The translation is uncertain${note ? `: ${note}` : "."}`,
  glossary_missing: (t) => `Keep ${t.map((x) => `"${x}"`).join(", ")} as written: the translation lost ${t.length === 1 ? "it" : "them"}.`,
  glossary_changed: (t) => `"${t}" is a brand term: it must stay exactly as written.`,
  numbers: (n) => `The original has ${n.join(", ")}, which the translation doesn't.`,
  too_fast: (cps) => `Too much to read in the time: ${cps} characters a second (aim for ${LOCALIZE_LIMITS.readingCps} or fewer). Shorten it or lengthen the segment.`,
  too_long: (n) => `Longer than two subtitle lines (${n} characters over).`,
  empty: "This line has no text.",
  source_changed: "The original line changed after this was translated.",
  dub_too_long: (s) => `The dubbed line runs ${s} s past its slot. Shorten the line, or it will overlap the next one.`,
};
const numbersIn = (t) => (String(t).match(/\d+(?:[.,]\d+)?/g) ?? []).map((n) => n.replace(",", "."));

/** A transcript line's flags. */
export function sourceFlags(seg) {
  const flags = [];
  if (!seg.text) flags.push({ code: "empty", message: FLAG_TEXT.empty });
  if (seg.confidence < CONFIDENCE.segment) flags.push({ code: "low_confidence", message: FLAG_TEXT.low_confidence });
  if (seg.unsure?.length) flags.push({ code: "unsure_words", message: FLAG_TEXT.unsure_words(seg.unsure) });
  return flags;
}
/** A translated line's flags, against its original and the brand glossary. */
export function translationFlags(line, source, terms = []) {
  const flags = [];
  if (!line?.text) return [{ code: "empty", message: FLAG_TEXT.empty }];
  if (line.confidence === "low" || line.confidence === "medium") flags.push({ code: "translator_unsure", message: FLAG_TEXT.translator_unsure(line.note) });
  if (line.missing_terms?.length) flags.push({ code: "glossary_missing", message: FLAG_TEXT.glossary_missing(line.missing_terms) });
  for (const term of terms) {
    const inSource = new RegExp(`(?<![\\p{L}\\p{N}])${esc(term)}(?![\\p{L}\\p{N}])`, "iu").test(source?.text ?? "");
    const exact = new RegExp(`(?<![\\p{L}\\p{N}])${esc(term)}(?![\\p{L}\\p{N}])`, "u").test(line.text);
    if (inSource && !exact && !line.missing_terms?.includes(term)) flags.push({ code: "glossary_changed", message: FLAG_TEXT.glossary_changed(term) });
  }
  const missingNumbers = numbersIn(source?.text ?? "").filter((n) => !numbersIn(line.text).includes(n));
  if (missingNumbers.length) flags.push({ code: "numbers", message: FLAG_TEXT.numbers(missingNumbers) });
  const secs = Math.max(0.1, (source?.end ?? 0) - (source?.start ?? 0));
  const cps = Math.round(line.text.length / secs);
  if (cps > LOCALIZE_LIMITS.readingCps + 3) flags.push({ code: "too_fast", message: FLAG_TEXT.too_fast(cps) });
  const over = line.text.length - LOCALIZE_LIMITS.lineChars * LOCALIZE_LIMITS.lines;
  if (over > 0) flags.push({ code: "too_long", message: FLAG_TEXT.too_long(over) });
  if (line.source_text != null && source && line.source_text !== source.text) flags.push({ code: "source_changed", message: FLAG_TEXT.source_changed });
  return flags;
}
/** Is a line waiting for review: flagged and not yet corrected or confirmed by a person? */
export const needsReview = (flags, line) => flags.length > 0 && !line?.reviewed;

/**
 * A person's correction of one line: the new text (or the same text, to confirm it), marked reviewed, with
 * the original text it was checked against (so a later change to the original flags it again).
 */
export function correctLine(line, { text, by, at = new Date().toISOString() }, source) {
  const t = text == null ? line.text : clip(text, LOCALIZE_LIMITS.text);
  return { ...line, text: t, reviewed: true, reviewed_by: by ?? null, reviewed_at: at, edited: t !== line.text || Boolean(line.edited), source_text: source?.text ?? line.source_text ?? null, confidence: t !== line.text ? "high" : line.confidence };
}

/** A translated line from the translator's answer, with the glossary restored and the original noted. */
export function translatedLine(source, answer, terms) {
  const { text, missing } = restoreTerms(answer?.text ?? "", terms);
  return {
    id: source.id, text: clip(text, LOCALIZE_LIMITS.text), confidence: ["high", "medium", "low"].includes(answer?.confidence) ? answer.confidence : "low",
    note: clip(answer?.note, 200) || null, missing_terms: missing, source_text: source.text, reviewed: false, edited: false,
  };
}

// --- A language variant's state ------------------------------------------------------------------------

/**
 * Where a language stands: lines translated, flagged, waiting for review; whether its subtitles and dub
 * are ready. Export needs every line translated and none waiting for review.
 */
export function variantStatus(loc, lang, terms = []) {
  const v = loc.variants?.[lang] ?? { lines: [] };
  const byId = new Map((v.lines ?? []).map((l) => [l.id, l]));
  let translated = 0, flagged = 0, waiting = 0;
  const flagsById = {};
  for (const s of loc.segments ?? []) {
    const line = byId.get(s.id);
    if (!line?.text) continue;
    translated++;
    const flags = translationFlags(line, s, terms);
    flagsById[s.id] = flags;
    if (flags.length) flagged++;
    if (needsReview(flags, line)) waiting++;
  }
  const total = (loc.segments ?? []).filter((s) => s.text).length;
  const dubbable = Boolean(LANGUAGES[lang]?.dub);
  const clips = v.dub?.clips ?? {};
  const dubbed = (loc.segments ?? []).filter((s) => s.text && clips[s.id]?.asset_id && clips[s.id]?.text === byId.get(s.id)?.text).length;
  const sourceWaiting = (loc.segments ?? []).filter((s) => needsReview(sourceFlags(s), s)).length;
  return {
    lang, label: LANGUAGES[lang]?.label ?? lang, total, translated, flagged, waiting, flagsById, sourceWaiting,
    subtitlesReady: total > 0 && translated === total && waiting === 0 && sourceWaiting === 0,
    dubbable, dubbed, dubReady: dubbable && total > 0 && dubbed === total,
  };
}

// --- Dubbing and voice preservation ---------------------------------------------------------------------

/**
 * May this speaker be dubbed in their own voice? Only with their consent for dubbing in their voice
 * (Section 44): scope voice (or likeness and voice), use "dubbing", active, with the signed document.
 */
export function voicePreservation(speaker, consent, now = Date.now()) {
  if (!speaker?.consent_id || !consent || consent.id !== speaker.consent_id) return { ok: false, reason: `Link ${speaker?.name ?? "the speaker"}'s consent to be dubbed in their voice (in Rights) first.` };
  const c = checkConsent(consent, { use: "dubbing", kind: "voice" }, now);
  if (!c.ok) return { ok: false, reason: c.reason };
  return { ok: true, reason: null, use: CONSENT_USES.dubbing };
}

/** The characters a dub would read, and which lines still need a clip (new, or changed since). */
export function dubPlan(loc, lang) {
  const v = loc.variants?.[lang] ?? { lines: [] };
  const clips = v.dub?.clips ?? {};
  const lines = new Map((v.lines ?? []).map((l) => [l.id, l]));
  const todo = (loc.segments ?? []).filter((s) => s.text && lines.get(s.id)?.text && !(clips[s.id]?.asset_id && clips[s.id]?.text === lines.get(s.id).text));
  const characters = todo.reduce((n, s) => n + lines.get(s.id).text.length, 0);
  return { todo: todo.map((s) => ({ id: s.id, speaker: s.speaker, text: lines.get(s.id).text })), characters };
}

/** A dubbed line that runs past the start of the next line is flagged (it isn't sped up). */
export function dubOverruns(loc, lang, durationOf) {
  const segs = (loc.segments ?? []).filter((s) => s.text);
  const clips = loc.variants?.[lang]?.dub?.clips ?? {};
  const out = {};
  segs.forEach((s, i) => {
    const d = durationOf(clips[s.id]?.asset_id);
    if (!d) return;
    const limit = (segs[i + 1]?.start ?? Infinity) - s.start;
    const over = Math.round((d - limit) * 10) / 10;
    if (over > 0.2) out[s.id] = { code: "dub_too_long", message: FLAG_TEXT.dub_too_long(over) };
  });
  return out;
}

/** The dub track's timeline for the audio engine: each clip at its line's start. */
export function dubTracks(loc, lang) {
  const clips = loc.variants?.[lang]?.dub?.clips ?? {};
  return (loc.segments ?? []).filter((s) => clips[s.id]?.asset_id).map((s) => ({
    id: `dub-${s.id}`, asset_id: clips[s.id].asset_id, name: s.id, kind: "dialogue", start: s.start, trim_in: 0, trim_out: null,
    gain_db: 0, pan: 0, fade_in: 0, fade_out: 0.02, mute: false, solo: false, cleanup: false,
  }));
}

/** The translated segments of a language, in subtitle form. */
export function variantSegments(loc, lang) {
  const lines = new Map((loc.variants?.[lang]?.lines ?? []).map((l) => [l.id, l]));
  return (loc.segments ?? []).filter((s) => lines.get(s.id)?.text).map((s) => ({ ...s, text: lines.get(s.id).text }));
}

/** The caption on screen at time t, for burning in. */
export const captionAt = (segments, t) => segments.find((s) => t >= s.start && t < s.end) ?? null;
