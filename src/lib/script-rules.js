// Script studio (Section 21). Pure rules shared by the server and the Scripts tab, tested directly:
// what a script is made of, how long it runs, what it costs, how locked lines are protected, and how
// two versions compare.
//
// A script is stored as scenes, each with an ordered list of lines (never one block of text), so each
// line can later link to its shot and its audio. Scene and line ids stay the same from version to
// version, which is what ties a scene back to its lines and a line back to where it came from.
// Locked lines (approved dialogue) can't be changed by the AI or by an edit until someone unlocks them.
import { findBannedTerms } from "@/lib/brand-check";

export const SCRIPT_FORMATS = {
  video_ad: { label: "Video ad", hint: "Scenes with what we see and what's said, ready to shoot or generate." },
  voice_over: { label: "Voice-over", hint: "Narration only, to be read by a voice." },
  dialogue: { label: "Dialogue scene", hint: "Characters talking, with stage directions." },
  shot_list: { label: "Shot list", hint: "The shots to film or generate, in order." },
  outline: { label: "Outline", hint: "The beats of the story, before it's written out." },
  ad_copy: { label: "Ad copy", hint: "Headlines, body text and calls to action for social and display ads." },
};

export const LINE_KINDS = {
  narration: { label: "Narration", spoken: true },
  dialogue: { label: "Dialogue", spoken: true },
  action: { label: "Action", spoken: false },
  shot: { label: "Shot", spoken: false },
  on_screen: { label: "On-screen text", spoken: false },
};

// Approximate speaking rates for a clear commercial read. Character-based languages count characters.
// Configuration, not code: adjust here if real recordings show a different pace.
export const LANGUAGES = {
  en: { label: "English", perMinute: 150, unit: "words" },
  fr: { label: "French", perMinute: 150, unit: "words" },
  es: { label: "Spanish", perMinute: 160, unit: "words" },
  pt: { label: "Portuguese", perMinute: 150, unit: "words" },
  de: { label: "German", perMinute: 130, unit: "words" },
  it: { label: "Italian", perMinute: 150, unit: "words" },
  nl: { label: "Dutch", perMinute: 140, unit: "words" },
  zh: { label: "Chinese (Mandarin)", perMinute: 240, unit: "characters" },
  ja: { label: "Japanese", perMinute: 300, unit: "characters" },
};

export const TARGET_SECONDS = [15, 30, 60, 90, 120, 180, 300];
export const SCRIPT_LIMITS = { title: 120, audience: 300, tone: 120, notes: 2000, instructions: 1000, scenes: 40, linesPerScene: 40, line: 1000, speaker: 60, heading: 160, description: 600 };

/** Price units for a job: one per started minute of script. A revision is priced on its current length, if longer. */
export const scriptUnits = (seconds) => Math.max(1, Math.ceil(Number(seconds || 0) / 60));

const CJK = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/g;

/** How many words (or characters, for Chinese and Japanese) the spoken lines hold. */
export function spokenCount(scenes, language = "en") {
  const unit = LANGUAGES[language]?.unit ?? "words";
  let n = 0;
  for (const line of allLines(scenes)) {
    if (!LINE_KINDS[line.kind]?.spoken) continue;
    const text = String(line.text ?? "");
    n += unit === "characters" ? (text.match(CJK) ?? []).length + wordsIn(text.replace(CJK, " ")) : wordsIn(text);
  }
  return n;
}
const wordsIn = (text) => (String(text).trim().match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) ?? []).length;

/** Estimated spoken time in whole seconds, from the spoken lines and the language's speaking rate. */
export function estimateSeconds(scenes, language = "en") {
  const rate = LANGUAGES[language]?.perMinute ?? LANGUAGES.en.perMinute;
  return Math.round((spokenCount(scenes, language) / rate) * 60);
}

export const allLines = (scenes) => (scenes ?? []).flatMap((s) => s.lines ?? []);

/** The spoken lines as plain text, for pasting into a voice-over. */
export const spokenText = (scenes) => allLines(scenes).filter((l) => LINE_KINDS[l.kind]?.spoken).map((l) => l.text.trim()).filter(Boolean).join("\n\n");

/** Checks before a draft or revision is priced. */
export function checkScriptRequest({ request, instructions = "", brand = null, mode = "draft" }) {
  const problems = [];
  const add = (code, message) => problems.push({ code, message });
  if (!SCRIPT_FORMATS[request?.format]) add("VALIDATION_FAILED", "Choose what kind of script to write.");
  if (!LANGUAGES[request?.language]) add("VALIDATION_FAILED", "Choose a language.");
  if (!TARGET_SECONDS.includes(request?.target_seconds)) add("VALIDATION_FAILED", "Choose a length.");
  if (mode === "draft" && String(request?.notes ?? "").trim().length < 10 && !request?.use_brief) add("VALIDATION_FAILED", "Say what the script is about, or use the project brief.");
  if (mode === "revise" && String(instructions).trim().length < 3) add("VALIDATION_FAILED", "Say what to change.");
  const banned = findBannedTerms([request?.title, request?.audience, request?.tone, request?.notes, instructions].map((t) => String(t ?? "")), brand?.banned_terms);
  if (banned.length) add("POLICY_BLOCKED", `The brand kit "${brand.name}" doesn't allow: ${banned.join(", ")}.`);
  return problems;
}

/** Lines using a word the brand kit bans: [{ lineId, terms }]. Shown as warnings on the script. */
export function bannedLineFlags(scenes, brand) {
  if (!brand?.banned_terms?.length) return [];
  return allLines(scenes).map((l) => ({ lineId: l.id, terms: findBannedTerms([l.text, l.speaker ?? ""], brand.banned_terms) })).filter((f) => f.terms.length);
}

// ───────────────────────── reading the AI's reply ─────────────────────────

/** The JSON object in a model reply, which may be wrapped in a code fence or a sentence. Null if none. */
export function extractJson(text) {
  const s = String(text ?? "");
  const fenced = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const body = fenced ? fenced[1] : s;
  const start = body.indexOf("{");
  const end = body.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(body.slice(start, end + 1));
  } catch {
    return null;
  }
}

const clip = (v, n) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n);
const newId = (prefix) => `${prefix}${crypto.randomUUID().replace(/-/g, "").slice(0, 10)}`;

/**
 * Turns scenes from the AI or the editor into clean stored scenes. Keeps a scene's or line's id when it's
 * one the previous version had (and not used twice), so traceability survives revisions; anything
 * else gets a new id. Unknown line kinds become action, empty lines are dropped, lengths are capped.
 * Returns null when nothing usable is left.
 */
export function normalizeScenes(raw, previous = [], makeId = newId) {
  if (!Array.isArray(raw)) return null;
  const knownScenes = new Set((previous ?? []).map((s) => s.id));
  const knownLines = new Set(allLines(previous).map((l) => l.id));
  const used = new Set();
  const keep = (id, known, prefix) => {
    let out = typeof id === "string" && known.has(id) && !used.has(id) ? id : null;
    // A fresh id never reuses one the previous version had, so it can't be mistaken for an old line.
    while (!out || (out !== id && (used.has(out) || knownScenes.has(out) || knownLines.has(out)))) out = makeId(prefix);
    used.add(out);
    return out;
  };
  const scenes = raw.slice(0, SCRIPT_LIMITS.scenes).map((s) => {
    const lines = (Array.isArray(s?.lines) ? s.lines : []).slice(0, SCRIPT_LIMITS.linesPerScene).map((l) => {
      const text = String(l?.text ?? "").trim().slice(0, SCRIPT_LIMITS.line);
      if (!text) return null;
      const kind = Object.hasOwn(LINE_KINDS, l?.kind) ? l.kind : "action";
      const speaker = kind === "dialogue" ? clip(l?.speaker, SCRIPT_LIMITS.speaker) : "";
      return { id: keep(l?.id, knownLines, "l"), kind, speaker, text };
    }).filter(Boolean);
    return { id: keep(s?.id, knownScenes, "s"), heading: clip(s?.heading, SCRIPT_LIMITS.heading), description: clip(s?.description, SCRIPT_LIMITS.description), lines };
  }).filter((s) => s.lines.length || s.heading);
  return scenes.length ? scenes : null;
}

// ───────────────────────────── locked lines ─────────────────────────────

const lineIndex = (scenes) => {
  const at = new Map();
  (scenes ?? []).forEach((s, si) => s.lines.forEach((l, li) => at.set(l.id, { scene: s, si, li, line: l })));
  return at;
};
const sameLine = (a, b) => a && b && a.text === b.text && a.kind === b.kind && (a.speaker ?? "") === (b.speaker ?? "");

/** Locked lines the proposed scenes change or remove: [{ lineId, reason: "changed" | "removed" }]. */
export function lockedChanges(proposed, locks) {
  const at = lineIndex(proposed);
  return (locks ?? []).flatMap((lock) => {
    const found = at.get(lock.line_id);
    if (!found) return [{ lineId: lock.line_id, reason: "removed" }];
    return sameLine(found.line, lock) ? [] : [{ lineId: lock.line_id, reason: "changed" }];
  });
}

/**
 * The AI's revision with every locked line put back exactly as it was locked. A changed locked line
 * gets its locked wording back; a removed one returns to its scene at its old place, or, if the AI
 * dropped the whole scene, in a copy of that scene holding only its locked lines.
 * Returns { scenes, refused: [{ lineId, reason }] }: the AI's changes to locked lines are refused.
 */
export function enforceLocks(proposed, previous, locks) {
  const refused = lockedChanges(proposed, locks);
  if (!refused.length) return { scenes: proposed, refused };
  const scenes = proposed.map((s) => ({ ...s, lines: [...s.lines] }));
  const prevAt = lineIndex(previous);
  for (const { lineId, reason } of refused) {
    const lock = locks.find((l) => l.line_id === lineId);
    const restored = { id: lineId, kind: lock.kind, speaker: lock.speaker ?? "", text: lock.text };
    if (reason === "changed") {
      for (const s of scenes) s.lines = s.lines.map((l) => (l.id === lineId ? restored : l));
      continue;
    }
    const was = prevAt.get(lineId);
    let home = scenes.find((s) => s.id === (was?.scene.id ?? lock.scene_id));
    if (!home) {
      const source = was?.scene ?? { id: lock.scene_id ?? newId("s"), heading: "", description: "" };
      home = { id: source.id, heading: source.heading, description: source.description, lines: [] };
      scenes.splice(Math.min(was?.si ?? scenes.length, scenes.length), 0, home);
    }
    home.lines.splice(Math.min(was?.li ?? home.lines.length, home.lines.length), 0, restored);
  }
  return { scenes, refused };
}

/**
 * A lock record for a line, holding the wording it's locked to. Who locked it is in the activity log,
 * not here, so deleting a person's account also clears it.
 */
export const lockFor = (scenes, lineId, now = new Date()) => {
  const found = lineIndex(scenes).get(lineId);
  return found ? { line_id: lineId, scene_id: found.scene.id, kind: found.line.kind, speaker: found.line.speaker ?? "", text: found.line.text, locked_at: now.toISOString() } : null;
};

// ───────────────────────────── comparing versions ─────────────────────────────

/**
 * Line-by-line comparison of two versions, matched by line id. Each scene of the newer version (and
 * scenes only the older one had) with its lines marked same, changed (with the old wording), added
 * or removed. Also counts each kind of change.
 */
export function diffVersions(older, newer) {
  const oldAt = lineIndex(older);
  const newIds = new Set(allLines(newer).map((l) => l.id));
  const counts = { same: 0, changed: 0, added: 0, removed: 0 };
  const rows = (newer ?? []).map((s) => {
    const lines = s.lines.map((l) => {
      const was = oldAt.get(l.id)?.line;
      const status = !was ? "added" : sameLine(was, l) ? "same" : "changed";
      counts[status]++;
      return { status, line: l, before: status === "changed" ? was : null };
    });
    // Lines this scene had before that are gone from the whole newer version.
    const oldScene = (older ?? []).find((o) => o.id === s.id);
    for (const gone of oldScene?.lines.filter((l) => !newIds.has(l.id)) ?? []) {
      counts.removed++;
      lines.push({ status: "removed", line: gone, before: null });
    }
    return { scene: s, lines };
  });
  for (const s of (older ?? []).filter((o) => !(newer ?? []).some((n) => n.id === o.id))) {
    const lines = s.lines.filter((l) => !newIds.has(l.id)).map((l) => ({ status: "removed", line: l, before: null }));
    counts.removed += lines.length;
    rows.push({ scene: s, lines, removedScene: true });
  }
  return { rows, counts };
}

// ───────────────────────────── the AI's instructions ─────────────────────────────

const REPLY_SHAPE = `Reply with JSON only, no other text, in exactly this shape:
{"title": "short title", "scenes": [{"id": "keep the id if the scene already exists, else omit", "heading": "short scene heading", "description": "one sentence on the setting", "lines": [{"id": "keep the id if the line already exists, else omit", "kind": "narration | dialogue | action | shot | on_screen", "speaker": "character name, for dialogue only", "text": "the line"}]}]}
Line kinds: narration is voice-over; dialogue is a character speaking (give the speaker); action is what we see; shot is a camera direction; on_screen is text shown on screen (for ad copy: headlines, body text, calls to action).`;

/**
 * The system prompt and user message for a draft or a revision. Only the member's own inputs, their
 * brand kit, their project brief and their script are included.
 */
export function buildScriptPrompt({ mode, request, brand = null, brief = null, previous = null, locks = [], instructions = "" }) {
  const fmt = SCRIPT_FORMATS[request.format];
  const lang = LANGUAGES[request.language];
  const words = Math.round((lang.perMinute * request.target_seconds) / 60);
  const system = [
    "You are a professional scriptwriter for advertising and short video. You write clear, natural, speakable lines that fit the requested length.",
    `Write in ${lang.label}. Format: ${fmt.label} (${fmt.hint})`,
    `Target length: ${request.target_seconds} seconds, about ${words} spoken ${lang.unit} in total across narration and dialogue. Don't go far over.`,
    "Make no health, medical, financial or legal claims unless the member's notes state them. Don't invent prices, discounts, statistics, awards or testimonials.",
    brand ? `Brand: ${brand.name}.` : "",
    brand?.voice_rules ? `Brand voice: ${clip(brand.voice_rules, 800)}` : "",
    brand?.banned_terms?.length ? `Never use these words: ${brand.banned_terms.slice(0, 50).join(", ")}.` : "",
    brand?.required_disclaimers?.length ? `Include these disclaimers as on_screen lines: ${brand.required_disclaimers.slice(0, 5).map((d) => `"${clip(d, 200)}"`).join("; ")}.` : "",
    REPLY_SHAPE,
  ].filter(Boolean).join("\n\n");

  const facts = [
    request.title ? `Working title: ${request.title}` : "",
    request.audience ? `Audience: ${request.audience}` : "",
    request.tone ? `Tone: ${request.tone}` : "",
    request.notes ? `What it's about:\n${request.notes}` : "",
    brief ? `Project brief:\n${[brief.goal && `Goal: ${clip(brief.goal, 600)}`, brief.audience && `Audience: ${clip(brief.audience, 300)}`, brief.style && `Style: ${clip(brief.style, 300)}`].filter(Boolean).join("\n")}` : "",
  ].filter(Boolean).join("\n\n");

  if (mode === "draft") return { system, user: `Write the script.\n\n${facts}` };

  const locked = new Set(locks.map((l) => l.line_id));
  const current = JSON.stringify({ scenes: previous.map((s) => ({ ...s, lines: s.lines.map((l) => (locked.has(l.id) ? { ...l, locked: true } : l)) })) });
  return {
    system,
    user: `Revise this script.\n\nWhat to change:\n${instructions}\n\n${facts}\n\nCurrent script (JSON):\n${current}\n\nKeep the ids of scenes and lines you keep or edit; omit ids only for new ones. Lines marked "locked": true are approved: copy them exactly, unchanged, in place. Return the whole script.`,
  };
}
