// The 15-minute background run: step labels and how healthy it looks. Pure.

export const TICK_STEPS = {
  videos: "Finishing videos",
  metaVideos: "Finishing Meta video ads",
  reminders: "Due-date reminders",
  escalations: "Escalations",
  digests: "Summary emails",
  quiet: "Quiet-hours catch-up",
  escalationDigests: "Escalation summaries",
  breakerAlerts: "Safety alerts",
  profitAlerts: "Profit alerts",
  erasure: "Workspace erasure",
  accounts: "Account erasure",
  metaDeletions: "Meta data deletion requests",
  refundRequests: "Refund confirmations from the payment processor",
  taxRecords: "Tax records",
  platformData: "Platform data cleanup (30 days after disconnecting)",
};
export const TICK_KEEP = 96; // about a day of runs
export const TICK_LATE_MINUTES = 35; // two missed runs plus slack

/** Only numbers and booleans from a step's reply, at most two levels deep: nothing that could be personal. */
export function countsOnly(value, depth = 0) {
  if (typeof value === "number" || typeof value === "boolean") return value;
  if (!value || typeof value !== "object" || Array.isArray(value) || depth > 1) return undefined;
  const out = {};
  for (const [k, v] of Object.entries(value).slice(0, 20)) {
    const c = countsOnly(v, depth + 1);
    if (c !== undefined) out[k.slice(0, 40)] = c;
  }
  return out;
}

/**
 * Health of the background run from its newest records (newest first).
 * status: ok | problem | missing (never ran) ; detail in plain words.
 */
export function tickHealth(runs, now = Date.now()) {
  const last = runs[0];
  if (!last) return { status: "missing", detail: "The background run hasn't happened yet.", lastAt: null, failed: [] };
  const minutes = Math.round((now - Date.parse(last.started_at)) / 60000);
  const ago = minutes < 1 ? "just now" : minutes < 120 ? `${minutes} min ago` : `${Math.round(minutes / 60)} hours ago`;
  const failed = (last.failed_steps ?? []).map((s) => TICK_STEPS[s] ?? s);
  const runs24 = runs.filter((r) => now - Date.parse(r.started_at) < 24 * 3600 * 1000).length;
  if (minutes > TICK_LATE_MINUTES) return { status: "problem", detail: `The last background run was ${ago}; it should run every 15 minutes.`, lastAt: last.started_at, failed, runs24 };
  if (failed.length) return { status: "problem", detail: `The last run (${ago}) had errors in: ${failed.join(", ")}. The other steps ran.`, lastAt: last.started_at, failed, runs24 };
  return { status: "ok", detail: `Last run ${ago}, every step finished. ${runs24} run${runs24 === 1 ? "" : "s"} in the last 24 hours.`, lastAt: last.started_at, failed, runs24 };
}
