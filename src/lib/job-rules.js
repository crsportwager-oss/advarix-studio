// Checks run before a generation is estimated, and again just before it is charged (consent can be
// withdrawn and licences can expire in between). Pure functions, so they're tested directly.
import { findBannedTerms } from "@/lib/brand-check";
import { contentSafetyProblems } from "@/lib/content-safety";
import { checkCommercialUse, checkConsent } from "@/lib/rights";
import { getPreset } from "@/lib/image-presets";
import { supports, voiceUnits } from "@/lib/models";

export const PROMPT_MIN = 3;
export const PROMPT_MAX = 2000;

/**
 * @returns {{code: string, message: string}[]} empty when the request may go ahead.
 * references: [{ asset, licence }], person: null or { consent } when a real person will be shown.
 */
export function checkGenerationRequest({ model, prompt, count, brand, brandStyle = "", presetId = null, presetText = "", references = [], person = null, ratio = null, voiceId = null }, now = Date.now()) {
  const problems = [];
  const add = (code, message) => problems.push({ code, message });
  const text = String(prompt ?? "").trim();

  if (!model) return [{ code: "VALIDATION_FAILED", message: "Choose what to make." }];
  if (text.length < PROMPT_MIN) add("VALIDATION_FAILED", "Describe what you want to make.");
  if (text.length > PROMPT_MAX) add("VALIDATION_FAILED", `Keep the description under ${PROMPT_MAX} characters.`);
  if (model.kind === "voice") {
    if (!voiceId) add("VALIDATION_FAILED", "Choose a voice.");
    if (count !== voiceUnits(text)) add("VALIDATION_FAILED", "The script's length and its price don't match. Get a new price.");
    if (references.length) add("VALIDATION_FAILED", "Voice-overs don't use reference images.");
    if (person) add("VALIDATION_FAILED", "Voice-overs use stock voices only, so they don't need a person's consent.");
  } else if (model.durations) {
    if (!model.durations.includes(count)) add("VALIDATION_FAILED", `Choose a length of ${model.durations.join(" or ")} seconds.`);
    if (!Object.hasOwn(model.ratios ?? {}, ratio ?? "")) add("VALIDATION_FAILED", "Choose landscape or portrait.");
    if (references.length > model.maxReferences) add("VALIDATION_FAILED", "Use at most one image to start the video from.");
  } else {
    if (!Number.isInteger(count) || count < 1 || count > model.maxCount) add("VALIDATION_FAILED", `You can make 1 to ${model.maxCount} at a time.`);
    if (references.length > model.maxReferences) add("VALIDATION_FAILED", `Use up to ${model.maxReferences} reference images.`);
  }

  if (presetId) {
    const preset = getPreset(presetId);
    if (!supports(model, "presets")) add("VALIDATION_FAILED", `Presets aren't available for ${model.label.toLowerCase()}.`);
    else if (!preset || preset.text !== presetText) add("VALIDATION_FAILED", "That preset isn't available any more. Choose another, or none.");
  } else if (presetText) add("VALIDATION_FAILED", "Choose a preset from the list.");

  // What's added to the description (preset, brand style) counts towards the model's limit.
  const added = [[presetText, "preset"], [brandStyle, "brand style"]].filter(([t]) => t);
  const addedLength = added.reduce((n, [t]) => n + t.length + 2, 0);
  if (added.length && text.length + addedLength > PROMPT_MAX && text.length <= PROMPT_MAX) {
    add("VALIDATION_FAILED", `With the ${added.map(([, name]) => name).join(" and ")} added, keep the description under ${PROMPT_MAX - addedLength} characters.`);
  }
  problems.push(...contentSafetyProblems({ texts: [text, presetText, brandStyle].filter(Boolean), realPerson: Boolean(person) || references.length > 0 }));
  const banned = findBannedTerms([text, presetText, brandStyle], brand?.banned_terms);
  if (banned.length) add("POLICY_BLOCKED", `The brand kit "${brand.name}" doesn't allow: ${banned.join(", ")}.`);

  for (const { asset, licence } of references) {
    if (asset.type !== "image" || asset.status !== "ready") {
      add("VALIDATION_FAILED", `"${asset.name}" can't be used as a reference; only ready images can.`);
      continue;
    }
    const rights = checkCommercialUse(asset, licence, now);
    if (!rights.ok) add(rights.code, `"${asset.name}": ${rights.reason}`);
  }

  if (person) {
    const c = checkConsent(person.consent, { use: "ai_likeness", kind: "likeness" }, now);
    if (!c.ok) add(c.code, c.reason);
  }
  return problems;
}
