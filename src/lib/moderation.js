// What Studio does with a moderation answer (Section 30, v2.1). Pure, so it's tested directly; the client
// comes from moderation.server.js (or null when no key is set).
//  - Not set up: nothing is checked; Setup status shows it, and it must be set up before launch.
//  - Set up but not answering: nothing is stored or made unchecked. An upload is refused with "try again";
//    a generated image fails as a technical failure (the customer isn't charged; the provider's cost is
//    counted as Studio's).
//  - Flagged: refused. A generated image fails as a policy block, also never charged to the customer.
// Nothing about the image or the text is logged, only the categories.

export class ScreenError extends Error {
  /** kind "policy" (flagged) or "technical" (couldn't check); status is the HTTP status for an upload. */
  constructor(kind, message, { status, charged = false } = {}) {
    super(message);
    this.name = "ScreenError";
    this.kind = kind;
    this.status = status ?? (kind === "policy" ? 422 : 503);
    this.failure = kind === "policy" ? "policy_blocked" : "other";
    this.charged = charged;
  }
}

export const SCREEN_MESSAGES = {
  imageBlocked: "This image can't be used: the safety check flagged it as sexual content, which Studio doesn't store or make.",
  generatedBlocked: "The safety check flagged the image that was made as sexual content, so it was discarded.",
  imageUnchecked: "The safety check didn't answer, so the image wasn't saved. Try again in a moment.",
  generatedUnchecked: "The safety check didn't answer, so the image that was made wasn't kept.",
  tooLarge: "This image is too large for the safety check. Use one under 20 MB.",
  textBlocked: "Studio never makes sexual or suggestive content involving anyone under 18.",
  textUnchecked: "The safety check didn't answer. Try again in a moment; nothing was charged.",
};

/**
 * Checks an image before it's stored. Returns { checked } or throws a ScreenError.
 * @param {object} p
 * @param {object|null} p.client  moderation client, or null when not set up
 * @param {"generated"|string} p.source
 */
export async function screenImage({ client, bytes, mime, source, tenantId = null, log = console }) {
  if (!client) return { checked: false };
  const generated = source === "generated";
  let verdict;
  try {
    verdict = await client.checkImage({ bytes, mime });
  } catch (error) {
    if (error?.status === 413) throw new ScreenError("technical", generated ? SCREEN_MESSAGES.generatedUnchecked : SCREEN_MESSAGES.tooLarge, { status: 413, charged: generated });
    log.error("image moderation failed", error?.status ?? "", generated ? "generated" : "upload");
    throw new ScreenError("technical", generated ? SCREEN_MESSAGES.generatedUnchecked : SCREEN_MESSAGES.imageUnchecked, { charged: generated });
  }
  if (!verdict.blocked) return { checked: true };
  // Categories and workspace only: never the image or anything said about it.
  const csam = verdict.categories.some((c) => c.startsWith("likely-csam"));
  (csam ? log.error : log.warn)(csam ? "moderation: likely CSAM blocked" : "moderation: image blocked", tenantId ?? "", verdict.categories.join(","));
  throw new ScreenError("policy", generated ? SCREEN_MESSAGES.generatedBlocked : SCREEN_MESSAGES.imageBlocked, { charged: generated });
}

/** Checks request text before it's priced. Returns { checked, problems }; problems as in checkGenerationRequest. */
export async function screenText({ client, texts, log = console }) {
  const text = texts.filter(Boolean).join("\n").trim();
  if (!client || !text) return { checked: false, problems: [] };
  try {
    const verdict = await client.checkText(text);
    if (verdict.blocked) log.warn("moderation: request text blocked", verdict.categories.join(","));
    return { checked: true, problems: verdict.blocked ? [{ code: "POLICY_BLOCKED", message: SCREEN_MESSAGES.textBlocked }] : [] };
  } catch (error) {
    log.error("text moderation failed", error?.status ?? "");
    return { checked: false, problems: [{ code: "MODERATION_UNAVAILABLE", message: SCREEN_MESSAGES.textUnchecked }] };
  }
}
