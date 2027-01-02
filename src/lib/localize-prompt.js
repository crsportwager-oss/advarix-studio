// Translation for the Languages tab (Section 29), on the Base44 AI gateway. Glossary terms reach the model
// as numbered placeholders (⟦1⟧) it must keep, so brand and product names can't be translated; each line
// comes back with the model's own confidence, and unsure lines are flagged for review.
import { LANGUAGES, protectTerms, translatedLine } from "./localize-rules.js";

export const TRANSLATE_MODEL = "base44.translate";
export const TRANSLATE_BATCH = 60;

/** Units for pricing: per started 1,000 characters of original text. */
export const translateUnits = (segments) => Math.max(1, Math.ceil(segments.reduce((n, s) => n + s.text.length, 0) / 1000));

/** The prompt, and the glossary placeholders used in each line (to restore them afterwards). */
export function buildTranslatePrompt({ segments, from, to, terms, voiceRules = "" }) {
  const protectedLines = segments.map((s) => ({ id: s.id, ...protectTerms(s.text, terms), seconds: Math.round((s.end - s.start) * 10) / 10 }));
  const system = [
    `You translate subtitles and dubbing scripts from ${LANGUAGES[from]?.label ?? from} to ${LANGUAGES[to]?.label ?? to} for a small business's videos.`,
    "Rules:",
    "- Keep every placeholder like ⟦1⟧ exactly as it is, once, where the term belongs in the sentence. They are brand and product names that must not be translated.",
    "- Keep numbers, prices and units correct. Don't add or remove claims.",
    "- Each line is shown for the seconds given: keep it about as short as the original so it can be read and spoken in that time.",
    "- Use natural, everyday wording for the audience, not word-for-word translation.",
    '- For each line, rate your confidence: "high", "medium" (wording may need checking) or "low" (meaning is unclear, a pun or idiom, or it depends on context you don\'t have), with a short note when not high.',
    voiceRules ? `- The brand's tone of voice: ${String(voiceRules).slice(0, 600)}` : null,
    'Answer with JSON only: {"lines":[{"id":"…","text":"…","confidence":"high|medium|low","note":"…"}]} with one entry per input line, in the same order.',
  ].filter(Boolean).join("\n");
  const user = JSON.stringify({ lines: protectedLines.map((l) => ({ id: l.id, seconds: l.seconds, text: l.text })) });
  return { system, user, placeholders: Object.fromEntries(protectedLines.map((l) => [l.id, l.terms])) };
}

/**
 * The model's answer as translated lines. A line the model left out is returned empty with low confidence,
 * so it's flagged rather than silently missing.
 */
export function parseTranslation(text, segments, placeholders) {
  const body = String(text ?? "").replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "").trim();
  const start = body.indexOf("{"), end = body.lastIndexOf("}");
  let data = null;
  try { data = JSON.parse(body.slice(start, end + 1)); } catch { data = null; }
  if (!data || !Array.isArray(data.lines)) throw Object.assign(new Error("The translation couldn't be read."), { kind: "technical" });
  const byId = new Map(data.lines.filter((l) => l && typeof l.id === "string").map((l) => [l.id, l]));
  return segments.map((s) => translatedLine(s, byId.get(s.id) ?? { text: "", confidence: "low", note: "The translator didn't return this line." }, placeholders[s.id] ?? []));
}
