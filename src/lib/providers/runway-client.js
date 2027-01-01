// Runway API client (video). No server-only imports, so it's tested with a fake fetch; the key is passed
// in by runway-video.server.js, which reads it from Base44 Secrets. Only provider code calls a model
// (Section 11), and only for a job the ledger has reserved.
//
// VERIFY WITH A REAL KEY before launch: everything in RUNWAY below came from Runway's public docs as found
// in January 2027 (endpoints, version header, task statuses); the model name and ratio values were not
// confirmed and may need changing. docs/PROVIDERS.md has the sources.
import { tagFailure } from "@/lib/failures";
import { isSafeToRepeat, isTransient, withRetry } from "@/lib/retry";

export const RUNWAY = {
  base: "https://api.dev.runwayml.com",
  version: "2024-11-06",
  model: "gen4.5",
  ratios: { landscape: "1280:720", portrait: "720:1280" },
  minPollSeconds: 5, // Runway asks for no more than one status check per task every 5 seconds
  maxVideoBytes: 50 * 1024 * 1024,
};

export class RunwayError extends Error {
  /** kind: "policy" when Runway refused the content, "technical" otherwise. */
  constructor(kind, message, status = 0) {
    super(message);
    this.name = "RunwayError";
    this.kind = kind;
    this.status = status;
  }
}

const MODERATION = /SAFETY|MODERATION|CONTENT|POLICY/i;

export function runwayClient({ apiKey, fetchFn = fetch, sleep, now } = {}) {
  if (!apiKey) throw new RunwayError("technical", "Video isn't set up yet.");
  const headers = { Authorization: `Bearer ${apiKey}`, "X-Runway-Version": RUNWAY.version, "Content-Type": "application/json" };
  const retryOpts = (retryable) => ({ retryable, ...(sleep ? { sleep } : {}), ...(now ? { now } : {}) });

  async function call(method, path, body) {
    const res = await fetchFn(`${RUNWAY.base}${path}`, { method, headers, ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(30_000) });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      const text = String(data?.error ?? data?.message ?? "");
      throw Object.assign(new RunwayError(res.status === 400 && MODERATION.test(text) ? "policy" : "technical", text.slice(0, 200) || `Runway answered ${res.status}`, res.status), { status: res.status });
    }
    return data;
  }

  return {
    /** Starts a video and returns Runway's task id. A start is repeated only if it clearly wasn't carried out. */
    async start({ prompt, imageUrl = null, seconds, ratio }) {
      const body = { model: RUNWAY.model, promptText: prompt, ratio: RUNWAY.ratios[ratio] ?? RUNWAY.ratios.landscape, duration: seconds };
      const path = imageUrl ? "/v1/image_to_video" : "/v1/text_to_video";
      const data = await withRetry(() => call("POST", path, imageUrl ? { ...body, promptImage: imageUrl } : body), retryOpts((e) => e?.kind !== "policy" && isSafeToRepeat(e)));
      if (!data?.id) throw new RunwayError("technical", "Runway didn't return a task.");
      return String(data.id);
    },

    /** { state: "working" | "done" | "failed", url?, kind?, message? } */
    async check(taskId) {
      const t = await withRetry(() => call("GET", `/v1/tasks/${encodeURIComponent(taskId)}`), retryOpts(isTransient));
      if (t.status === "SUCCEEDED") {
        const url = Array.isArray(t.output) ? t.output[0] : null;
        // Runway reported success, so it has charged for the task.
        return url ? { state: "done", url } : { state: "failed", kind: "technical", failure: "empty_output", charged: true, message: "Runway finished without a video." };
      }
      if (t.status === "FAILED") {
        const policy = MODERATION.test(`${t.failureCode ?? ""} ${t.failure ?? ""}`);
        return { state: "failed", kind: policy ? "policy" : "technical", failure: policy ? "policy_blocked" : "provider_error", message: policy ? "The video service refused this request under its content rules." : "The video service couldn't make this video." };
      }
      if (t.status === "CANCELLED") return { state: "failed", kind: "technical", failure: "incomplete_render", message: "The video was cancelled at the video service." };
      return { state: "working" };
    },

    /** Stops a task we no longer need (best effort: a job the ledger already ended). */
    async cancel(taskId) {
      await call("DELETE", `/v1/tasks/${encodeURIComponent(taskId)}`).catch(() => {});
    },

    /** Downloads the finished video, refusing anything over the size limit without reading it all. */
    async download(url) {
      if (!/^https:\/\//.test(String(url))) throw tagFailure(new RunwayError("technical", "The video link isn't secure."), "corrupt_output", true);
      const res = await withRetry(async () => {
        const r = await fetchFn(url, { signal: AbortSignal.timeout(60_000) });
        if (!r.ok) throw Object.assign(new Error(`download ${r.status}`), { status: r.status });
        return r;
      }, retryOpts(isTransient));
      if (Number(res.headers.get("content-length") ?? 0) > RUNWAY.maxVideoBytes) throw tagFailure(new RunwayError("technical", "The video is too large to save."), "other", true);
      const reader = res.body.getReader();
      const chunks = [];
      let size = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > RUNWAY.maxVideoBytes) { await reader.cancel().catch(() => {}); throw tagFailure(new RunwayError("technical", "The video is too large to save."), "other", true); }
        chunks.push(value);
      }
      const bytes = new Uint8Array(size);
      let at = 0;
      for (const c of chunks) { bytes.set(c, at); at += c.byteLength; }
      return bytes.buffer;
    },
  };
}
