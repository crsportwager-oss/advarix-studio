// Video jobs finish minutes after they're approved, so they run in two steps:
//   startVideoJob   on approval: the ledger job is already running; hand the work to the provider.
//   advanceVideoJob on each later check (the open page, the job list, the 15-minute background run):
//                   ask the provider; when the video is ready, save it and charge the delivered seconds.
// A refusal or failure is never charged. No server-only imports, so it's tested against the real ledger.

const SYSTEM = "system:worker";

/** Fails the running ledger job without charge; returns the Generation changes. */
async function failJob({ ledger, jobId, kind, message, failure, charged = false, units = 0 }) {
  const policy = kind === "policy";
  const code = policy ? "POLICY_BLOCKED" : "PROVIDER_UNAVAILABLE";
  // What the provider charged for a failed video is Studio's cost, never the customer's (Section 27).
  const report = { failureKind: policy ? "policy_blocked" : failure ?? "provider_error", providerChargedUnits: charged ? units : 0 };
  const job = policy
    ? await ledger.failPolicy(jobId, { errorCode: code, detail: message, actorId: "system:moderation", ...report })
    : await ledger.failTechnical(jobId, { errorCode: code, detail: message, actorId: SYSTEM, ...report });
  return { state: job.state, charged_credits: 0, error_code: code, error_message: `${message} You weren't charged.`, finished_at: new Date().toISOString() };
}

/**
 * @param {object} p
 * @param {object} p.job       the running ledger job
 * @param {object} p.client    { start } from runway-client
 * @param {object} p.input     { prompt, imageUrl, seconds, ratio }
 * @returns the Generation changes: { provider_task_id, ... } or a failed state
 */
export async function startVideoJob({ job, client, input, ledger, now = new Date() }) {
  try {
    const taskId = await client.start(input);
    return { provider_task_id: taskId, last_checked_at: now.toISOString() };
  } catch (error) {
    return failJob({ ledger, jobId: job.id, kind: error?.kind === "policy" ? "policy" : "technical", message: error?.kind === "policy" ? "The video service refused this request under its content rules." : "The video service didn't accept the job." });
  }
}

/**
 * Moves one running video job forward. Returns the Generation changes, or null when it's too soon to ask
 * again. A failed download is tried again on the next check (the ledger's deadline still applies).
 * store(bytes) saves the video and returns its asset id.
 */
export async function advanceVideoJob({ gen, client, ledger, store, now = new Date(), minPollSeconds = 5 }) {
  if (!gen?.provider_task_id || gen.state !== "running") return null;
  if (gen.last_checked_at && now.getTime() - Date.parse(gen.last_checked_at) < minPollSeconds * 1000) return null;
  const checked = { last_checked_at: now.toISOString() };
  let status;
  try {
    status = await client.check(gen.provider_task_id);
  } catch {
    return checked; // the provider didn't answer; try again later
  }
  if (status.state === "working") return checked;
  if (status.state === "failed") return { ...checked, ...(await failJob({ ledger, jobId: gen.ledger_job_id, kind: status.kind, message: status.message, failure: status.failure, charged: status.charged, units: gen.count })) };

  let assetId;
  try {
    assetId = await store(await client.download(status.url));
  } catch (error) {
    if (error?.message === "The video is too large to save.") {
      return { ...checked, ...(await failJob({ ledger, jobId: gen.ledger_job_id, kind: "technical", message: "The finished video was too large to save.", failure: "other", charged: true, units: gen.count })) };
    }
    return { ...checked, error_message: null }; // try the download again next time
  }
  const job = await ledger.complete(gen.ledger_job_id, { providerEventId: `generation:${gen.id}`, unitsUsed: gen.count, actorId: SYSTEM });
  return { ...checked, state: job.state, output_asset_ids: [assetId], charged_credits: job.consumed_credits, error_code: null, error_message: null, finished_at: now.toISOString() };
}
