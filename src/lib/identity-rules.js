// Character identity (Section 23). Pure rules shared by the server, the Characters page and the Create
// tab, tested directly.
//
// A character is a reusable profile: authorised reference images, appearance, wardrobe, expressions,
// poses, a voice and a personality. When an image is made with a character, its references and profile
// go with the request, and every image made is compared with the references by the identity check,
// which scores how far it drifts from them (0 = same person and look, 100 = someone else). An image over
// the project's drift limit is remade with the differences named, up to the project's maximum number of
// corrections, all within the credits approved up front; if it still drifts, it's set aside for a
// person to review. Consistency is helped, never promised: the check is a model's judgement.
import { checkConsent, licenceStatus } from "@/lib/rights";

export const CHARACTER_LIMITS = { name: 80, appearance: 800, wardrobe: 400, expressions: 300, poses: 300, personality: 600, references: 4, minReferences: 1 };
export const CHARACTER_TEXT_FIELDS = ["name", "appearance", "wardrobe", "expressions", "poses", "personality"];
// The drift limit (highest drift that passes) and corrections per image, set per project.
export const IDENTITY_DEFAULTS = { threshold: 30, maxCorrections: 2 };
export const IDENTITY_BOUNDS = { threshold: [5, 80], maxCorrections: [0, 3] };
export const CHECK_MODEL = "base44.identity-check";

/** What the product says about consistency, everywhere it comes up (never "perfect" or "guaranteed"). */
export const CONSISTENCY_NOTE =
  "Consistent characters, with honest limits: each image is compared with the character's references and scored for drift. Images over the limit are remade a set number of times, then left for you to review. The score is a model's judgement, and a face or outfit can still change between images.";

const clip = (v, n) => String(v ?? "").replace(/[ \t]+/g, " ").trim().slice(0, n);
const clamp = (n, [lo, hi]) => Math.min(hi, Math.max(lo, Math.round(n)));

/** The project's identity settings, with defaults and bounds applied. */
export function identitySettings(project) {
  return {
    threshold: Number.isFinite(project?.identity_threshold) ? clamp(project.identity_threshold, IDENTITY_BOUNDS.threshold) : IDENTITY_DEFAULTS.threshold,
    maxCorrections: Number.isFinite(project?.identity_max_corrections) ? clamp(project.identity_max_corrections, IDENTITY_BOUNDS.maxCorrections) : IDENTITY_DEFAULTS.maxCorrections,
  };
}

/** The most images (and identity checks) a request can use: every image and all its corrections. */
export const worstCaseAttempts = (count, maxCorrections) => count * (1 + maxCorrections);

/**
 * Problems with a character before it's used, as { code, message }:
 * each reference must be a ready image with a licence allowing commercial use and its rights confirmed
 * by a member; a character based on a real person needs their active consent to AI likeness.
 * `references` is [{ asset, licence, confirmed }], `consent` the linked ConsentRecord or null.
 */
export function characterProblems({ character, references, consent }, now = Date.now()) {
  const problems = [];
  const add = (code, message) => problems.push({ code, message });
  if (!character || character.status === "archived") { add("VALIDATION_FAILED", "That character is archived."); return problems; }
  if (references.length < CHARACTER_LIMITS.minReferences) add("VALIDATION_FAILED", `Add at least one reference image to ${character.name}.`);
  for (const { asset, licence, confirmed } of references) {
    const name = asset?.name ?? "A reference image";
    if (!asset || asset.status !== "ready" || asset.type !== "image") { add("VALIDATION_FAILED", `${name} isn't a ready image any more.`); continue; }
    if (!licence || !licence.commercial_use || licenceStatus(licence, now) === "expired") add("RIGHTS_UNVERIFIED", `${name} needs a current licence that allows commercial use.`);
    if (!confirmed) add("RIGHTS_UNVERIFIED", `Confirm you have the rights to use ${name} for ${character.name}.`);
  }
  if (character.real_person) {
    const c = checkConsent(consent, { use: "ai_likeness", kind: "likeness" }, now);
    if (!c.ok) add(c.code, c.reason);
  }
  return problems;
}

/** The character's profile as it's added to an image description. Personality and voice aren't drawn. */
export function characterPrompt(character) {
  const parts = [
    `Character "${character.name}", matching the reference images exactly: same face, build, skin tone and hair.`,
    character.appearance && `Appearance: ${character.appearance}.`,
    character.wardrobe && `Wardrobe: ${character.wardrobe}.`,
    character.expressions && `Expression: ${character.expressions}.`,
    character.poses && `Pose: ${character.poses}.`,
  ].filter(Boolean);
  return parts.join(" ").replace(/\.\./g, ".");
}

/** The description for a corrective attempt: the original, plus what to fix from the last check. */
export function correctivePrompt(prompt, character, differences, attempt) {
  const fix = (differences ?? []).slice(0, 5).map((d) => clip(d, 160)).filter(Boolean);
  return [
    prompt,
    `Correction ${attempt}: keep ${character.name} identical to the reference images.`,
    fix.length ? `Fix these differences: ${fix.join("; ")}.` : "",
  ].filter(Boolean).join(" ").slice(0, 4000);
}

/** The instructions for the identity check. */
export function identityCheckPrompt(character) {
  return [
    "You compare a generated image with reference images of one character and judge identity drift.",
    `The character is "${character.name}".${character.appearance ? ` Appearance: ${character.appearance}.` : ""}${character.wardrobe ? ` Wardrobe: ${character.wardrobe}.` : ""}`,
    "The first images are the references; the last image is the generated one.",
    "Score drift from 0 to 100: 0 = clearly the same person with the same defining features, 30 = the same person with noticeable differences, 60 = could be someone else, 100 = a different person or the character isn't in the image.",
    "Judge face, skin tone, hair, build and, if a wardrobe is given, clothing. Ignore pose, framing, lighting and background.",
    'Reply with JSON only: {"contains_character": true|false, "drift": <0-100>, "differences": ["short description", ...]} with at most 5 differences.',
  ].join("\n");
}

/** The identity check's reply, read defensively: { contains_character, drift, differences } or null. */
export function parseIdentityReply(text) {
  const s = String(text ?? "");
  const start = s.indexOf("{");
  const end = s.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  let data;
  try {
    data = JSON.parse(s.slice(start, end + 1));
  } catch {
    return null;
  }
  const raw = Number(data?.drift);
  if (!Number.isFinite(raw)) return null;
  const contains = data.contains_character !== false;
  const differences = (Array.isArray(data.differences) ? data.differences : []).filter((d) => typeof d === "string").map((d) => clip(d, 160)).filter(Boolean).slice(0, 5);
  return {
    contains_character: contains,
    drift: contains ? clamp(raw, [0, 100]) : 100,
    differences: contains ? differences : ["The character isn't in the image.", ...differences].slice(0, 5),
  };
}

/** "passed" when the drift is at or under the limit, else "drifted". */
export const driftVerdict = (drift, threshold) => (drift <= threshold ? "passed" : "drifted");

/**
 * Continuity rule (Section 9): once a character has been made with a model, it stays with that model
 * unless the member approves a change. Returns a problem or null.
 */
export function modelLockProblem(character, modelId, confirmChange = false) {
  if (!character?.locked_model_id || character.locked_model_id === modelId || confirmChange) return null;
  return { code: "MODEL_LOCKED", message: `${character.name} has been made with another model so far. Confirm the change of model to go on; the new model may draw them differently.` };
}

/** Review states of an identity check and what they mean to a member. */
export const CHECK_STATES = {
  passed: "Within the drift limit",
  review: "Needs review: still over the limit after the last correction",
  unscored: "Needs review: the identity check couldn't score it",
  superseded: "Replaced by a correction",
  approved: "Approved by a person",
  rejected: "Rejected by a person",
};
export const needsReview = (state) => state === "review" || state === "unscored";

/** A clean character from the editor, keeping the stored fields the editor doesn't send. */
export function cleanCharacter(input) {
  const c = {};
  for (const f of CHARACTER_TEXT_FIELDS) c[f] = f === "name" ? clip(input?.[f], CHARACTER_LIMITS[f]) : String(input?.[f] ?? "").trim().slice(0, CHARACTER_LIMITS[f]);
  c.real_person = Boolean(input?.real_person);
  c.consent_record_id = c.real_person && typeof input?.consent_record_id === "string" ? input.consent_record_id : null;
  c.voice_id = typeof input?.voice_id === "string" && input.voice_id ? input.voice_id.slice(0, 100) : null;
  return c;
}
