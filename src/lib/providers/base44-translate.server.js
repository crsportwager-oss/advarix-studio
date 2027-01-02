// Provider adapter for subtitle and dubbing translation (Section 29) on the Base44 AI gateway (TanStack AI, model "automatic").
// Section 11: only code in a providers folder may call a model, and only for a job the ledger has
// already reserved. translateLines() refuses to run otherwise. One model call per batch of lines, no tools.
import { chat, maxIterations } from "@tanstack/ai";
import { gatewayModel } from "@/lib/ai.server";
import { looksLikeTimeout, tagFailure } from "@/lib/failures";
import { ProviderError } from "@/lib/providers/base44-image.server";

const POLICY = /content[_ ]?filter|content policy|safety|refus|not allowed|prohibited|moderation/i;
const TIMEOUT_MS = 120_000;

/** Returns the model's reply text. Throws ProviderError ("policy" or "technical"); neither is charged. */
export async function translateLines(context, job, { system, user }, { adapter = null } = {}) {
  if (job?.state !== "running") throw new ProviderError("technical", "Translation can only start for a running, paid-for job.");
  const abortController = new AbortController();
  const timer = setTimeout(() => abortController.abort(), TIMEOUT_MS);
  try {
    const result = await chat({
      adapter: adapter ?? gatewayModel(context.getBase44()),
      threadId: `translate-job-${job.id}`,
      systemPrompts: [system],
      messages: [{ role: "user", content: user }],
      agentLoopStrategy: maxIterations(1),
      stream: false,
      abortController,
    });
    const text = String(result?.text ?? "").trim();
    if (!text) throw tagFailure(new ProviderError("technical", "The translation service returned nothing."), "empty_output");
    return text;
  } catch (error) {
    if (error instanceof ProviderError) throw error;
    const message = String(error?.message ?? "");
    if (POLICY.test(message)) throw new ProviderError("policy", "The translation service refused this request under its content rules.");
    console.error("translation failed", error?.status ?? "", message.slice(0, 200));
    throw tagFailure(new ProviderError("technical", "The translation service didn't respond properly."), abortController.signal.aborted || looksLikeTimeout(error) ? "timeout" : "provider_error");
  } finally {
    clearTimeout(timer);
  }
}
