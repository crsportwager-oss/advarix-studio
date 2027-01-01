// OpenAI's moderation endpoint, used to check images (and request text) before Studio stores or makes
// anything (pricing document Section 30, v2.1). No server-only imports, so it's tested with a fake fetch;
// the key is passed in by moderation.server.js, which reads it from Base44 Secrets. Moderation has no
// charge of its own, so it isn't a ledger job.
//
// Request and response shapes are from OpenAI's official JavaScript library, openai 7.83.0
// (resources/moderations.d.ts), January 2027:
//  - POST https://api.openai.com/v1/moderations, Authorization: Bearer <key>
//  - body { model, input: [{ type: "text", text } | { type: "image_url", image_url: { url } }] }; the url
//    may be a data URL holding the base64 image
//  - results[0]: { flagged, categories, category_scores, category_applied_input_types }
//  - omni-moderation-latest reads images for sexual, self-harm and violence; "sexual/minors" is text only
//  - omni-moderation-csam-latest (only for organizations OpenAI has approved) reads one image and answers
//    "likely-csam" and "likely-csam/gen-ai"
// VERIFY WITH A REAL KEY before launch: OpenAI's documentation pages couldn't be reached from the build
// environment, so size limits and data handling terms weren't read there (docs/PROVIDERS.md).
import { isTransient, withRetry } from "@/lib/retry";

export const MODERATION = {
  url: "https://api.openai.com/v1/moderations",
  model: "omni-moderation-latest",
  csamModel: "omni-moderation-csam-latest",
  maxImageBytes: 20 * 1024 * 1024, // the guide's image limit as quoted in search results; checked again with a real key
  timeoutMs: 20_000,
};

/**
 * Categories that block. Images: anything flagged sexual, because an image check can't tell an adult from a
 * minor and Studio can't confirm a real person agreed (Section 30). Text: sexual content involving minors.
 */
export const BLOCKING = {
  image: ["sexual"],
  text: ["sexual/minors"],
  csam: ["likely-csam", "likely-csam/gen-ai"],
};

export class ModerationError extends Error {
  constructor(message, status = 0) {
    super(message);
    this.name = "ModerationError";
    this.status = status;
  }
}

/** Base64 of bytes, in chunks so large images don't overflow the call stack. */
export function toBase64(bytes) {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let binary = "";
  for (let i = 0; i < view.length; i += 0x8000) binary += String.fromCharCode(...view.subarray(i, i + 0x8000));
  return btoa(binary);
}

/** The blocking categories a result flagged, in order. */
export function blockedCategories(result, names) {
  return names.filter((name) => result?.categories?.[name] === true);
}

/**
 * @param {object} p
 * @param {string} p.apiKey
 * @param {boolean} [p.csam]  also run the CSAM image model (only once OpenAI has approved the organization)
 */
export function moderationClient({ apiKey, csam = false, fetchFn = fetch, sleep, now } = {}) {
  if (!apiKey) throw new ModerationError("Moderation isn't set up.");
  const retryOpts = { retryable: isTransient, ...(sleep ? { sleep } : {}), ...(now ? { now } : {}) };

  async function call(model, input) {
    return withRetry(async () => {
      const res = await fetchFn(MODERATION.url, {
        method: "POST",
        headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({ model, input }),
        signal: AbortSignal.timeout(MODERATION.timeoutMs),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new ModerationError(`moderation ${res.status}`, res.status);
      const result = data?.results?.[0];
      if (!result || typeof result.flagged !== "boolean") throw new ModerationError("moderation returned no result", 502);
      return result;
    }, retryOpts);
  }

  return {
    /** { blocked, categories } for one image. Throws ModerationError when the check couldn't be done. */
    async checkImage({ bytes, mime }) {
      if (bytes.byteLength > MODERATION.maxImageBytes) throw new ModerationError("image too large to check", 413);
      const url = `data:${mime};base64,${toBase64(bytes)}`;
      const image = { type: "image_url", image_url: { url } };
      const categories = blockedCategories(await call(MODERATION.model, [image]), BLOCKING.image);
      if (csam) categories.push(...blockedCategories(await call(MODERATION.csamModel, [image]), BLOCKING.csam));
      return { blocked: categories.length > 0, categories };
    },
    /** { blocked, categories } for request text. */
    async checkText(text) {
      const categories = blockedCategories(await call(MODERATION.model, [{ type: "text", text: String(text).slice(0, 10_000) }]), BLOCKING.text);
      return { blocked: categories.length > 0, categories };
    },
  };
}
