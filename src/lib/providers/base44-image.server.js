// Provider adapter for Base44's image generation (Core.GenerateImage).
// Section 11: only code in a providers folder may call a model, and only for a job the ledger has
// already reserved. generateImage() refuses to run otherwise.
import { looksLikeTimeout, tagFailure } from "@/lib/failures";
import { detectFileType } from "@/lib/file-types";
import { isSafeToRepeat, withRetry } from "@/lib/retry";

export class ProviderError extends Error {
  /** kind: "policy" when the provider refused the content, "technical" for everything else. Neither is charged. */
  constructor(kind, message) {
    super(message);
    this.name = "ProviderError";
    this.kind = kind;
  }
}

const POLICY = /policy|safety|refus|not allowed|prohibited|inappropriate|moderation/i;

/** Returns { bytes: ArrayBuffer, mime, ext } for one image. */
export async function generateImage(context, job, { prompt, referenceUrls = [] }) {
  if (job?.state !== "running") throw new ProviderError("technical", "Generation can only start for a running, paid-for job.");
  // Brief failures are retried. The generate call is repeated only when it clearly wasn't carried out
  // (see isSafeToRepeat), so a retry can't make an extra image; once an image exists, only its
  // download is retried, never the generation.
  const note = (step) => (attempt, error) => console.warn(`${step} retry`, attempt, error?.status ?? error?.code ?? "");
  let result;
  try {
    result = await withRetry(() => context.getBase44().asServiceRole.integrations.Core.GenerateImage({
      prompt,
      ...(referenceUrls.length ? { existing_image_urls: referenceUrls } : {}),
    }), { retryable: (error) => !POLICY.test(String(error?.data?.message ?? error?.message ?? "")) && isSafeToRepeat(error), onRetry: note("GenerateImage") });
  } catch (error) {
    const message = String(error?.data?.message ?? error?.message ?? "");
    if (POLICY.test(message)) throw new ProviderError("policy", "The image service refused this request under its content rules.");
    console.error("GenerateImage failed", error?.status ?? "", message.slice(0, 200));
    throw tagFailure(new ProviderError("technical", "The image service didn't respond properly."), looksLikeTimeout(error) ? "timeout" : "provider_error");
  }
  if (!result?.url) throw tagFailure(new ProviderError("technical", "The image service returned no image."), "empty_output");

  let res;
  try {
    res = await withRetry(async () => {
      const r = await fetch(result.url, { signal: AbortSignal.timeout(30_000) });
      if (!r.ok) throw Object.assign(new Error(`download ${r.status}`), { status: r.status });
      return r;
    }, { onRetry: note("image download") });
  } catch {
    // The image was made, so the provider has charged for it.
    throw tagFailure(new ProviderError("technical", "The generated image couldn't be downloaded."), "incomplete_render", true);
  }
  const bytes = await res.arrayBuffer();
  if (!bytes.byteLength) throw tagFailure(new ProviderError("technical", "The image service returned an empty file."), "empty_output", true);
  const kind = detectFileType(new Uint8Array(bytes, 0, Math.min(64, bytes.byteLength)));
  if (!kind || kind.type !== "image") throw tagFailure(new ProviderError("technical", "The image service returned a file that isn't an image."), "corrupt_output", true);
  return { bytes, mime: kind.mime, ext: kind.ext };
}
