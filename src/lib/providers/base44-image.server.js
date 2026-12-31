// Provider adapter for Base44's image generation (Core.GenerateImage).
// Section 11: only code in a providers folder may call a model, and only for a job the ledger has
// already reserved. generateImage() refuses to run otherwise.
import { detectFileType } from "@/lib/file-types";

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
  let result;
  try {
    result = await context.getBase44().asServiceRole.integrations.Core.GenerateImage({
      prompt,
      ...(referenceUrls.length ? { existing_image_urls: referenceUrls } : {}),
    });
  } catch (error) {
    const message = String(error?.data?.message ?? error?.message ?? "");
    if (POLICY.test(message)) throw new ProviderError("policy", "The image service refused this request under its content rules.");
    console.error("GenerateImage failed", error?.status ?? "", message.slice(0, 200));
    throw new ProviderError("technical", "The image service didn't respond properly.");
  }
  if (!result?.url) throw new ProviderError("technical", "The image service returned no image.");

  const res = await fetch(result.url);
  if (!res.ok) throw new ProviderError("technical", "The generated image couldn't be downloaded.");
  const bytes = await res.arrayBuffer();
  const kind = detectFileType(new Uint8Array(bytes, 0, Math.min(64, bytes.byteLength)));
  if (!kind || kind.type !== "image") throw new ProviderError("technical", "The image service returned a file that isn't an image.");
  return { bytes, mime: kind.mime, ext: kind.ext };
}
