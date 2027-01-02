// Provider adapter for the identity check on the Base44 AI gateway (TanStack AI, model "automatic").
// Section 11: only code in a providers folder may call a model, and only for a job the ledger has
// already reserved. scoreIdentity() refuses to run otherwise. One model call per check, no tools.
// The reference images and the generated image are sent as image URLs (OpenAI-style image_url parts);
// nothing else about the workspace is sent.
import { chat, maxIterations } from "@tanstack/ai";
import { gatewayModel } from "@/lib/ai.server";
import { looksLikeTimeout, tagFailure } from "@/lib/failures";
import { identityCheckPrompt, parseIdentityReply } from "@/lib/identity-rules";
import { ProviderError } from "@/lib/providers/base44-image.server";

const POLICY = /content[_ ]?filter|content policy|safety|refus|not allowed|prohibited|moderation/i;
const TIMEOUT_MS = 60_000;

/**
 * Scores one image against a character's references: { contains_character, drift, differences }.
 * Throws ProviderError ("policy" or "technical"); an unreadable reply is a technical failure.
 */
export async function scoreIdentity(context, job, { character, referenceUrls, imageUrl, callId }, { adapter = null } = {}) {
  if (job?.state !== "running") throw new ProviderError("technical", "The identity check can only run for a running, paid-for job.");
  if (!referenceUrls.length || !imageUrl) throw new ProviderError("technical", "The identity check needs the reference images and the new image.");
  const abortController = new AbortController();
  const timer = setTimeout(() => abortController.abort(), TIMEOUT_MS);
  try {
    const image = (url) => ({ type: "image", source: { type: "url", value: url } });
    const result = await chat({
      adapter: adapter ?? gatewayModel(context.getBase44()),
      threadId: `identity-job-${job.id}-${callId}`,
      systemPrompts: [identityCheckPrompt(character)],
      messages: [{
        role: "user",
        content: [
          { type: "text", content: `Reference images of ${character.name}:` },
          ...referenceUrls.map(image),
          { type: "text", content: "Generated image to check:" },
          image(imageUrl),
        ],
      }],
      agentLoopStrategy: maxIterations(1),
      stream: false,
      abortController,
    });
    const parsed = parseIdentityReply(result?.text);
    if (!parsed) throw tagFailure(new ProviderError("technical", "The identity check's answer couldn't be read."), "corrupt_output");
    return parsed;
  } catch (error) {
    if (error instanceof ProviderError) throw error;
    const message = String(error?.message ?? "");
    if (POLICY.test(message)) throw new ProviderError("policy", "The identity check refused this image under its content rules.");
    console.error("identity check failed", error?.status ?? "", message.slice(0, 200));
    throw tagFailure(new ProviderError("technical", "The identity check didn't respond properly."), abortController.signal.aborted || looksLikeTimeout(error) ? "timeout" : "provider_error");
  } finally {
    clearTimeout(timer);
  }
}
