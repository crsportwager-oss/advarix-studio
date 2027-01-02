// Runs the outputs of a job the ledger has already reserved and moved to running, then settles it:
// every output delivered → charge them all; some → charge only those; none → fail with no charge
// (a provider refusal is recorded as a policy failure, anything else as a technical failure).
// No server-only imports, so it is tested directly against the real ledger.
// Failures carry their kind and whether the provider charged anyway, so the ledger can count Studio's
// unrecoverable costs apart from what customers pay (Section 27).
import { failureReport } from "@/lib/failures";

/**
 * @param {object} p
 * @param {object} p.job          the running ledger job
 * @param {number} p.count        outputs requested
 * @param {(i: number) => Promise<string>} p.produce  makes output i and returns its asset id; errors with kind "policy" are refusals
 * @param {object} p.ledger       { complete, partial, failTechnical, failPolicy } taking (jobId, input)
 * @param {string} p.eventId      unique per job, so a repeated settle is ignored by the ledger
 */
export async function runAndSettle({ job, count, produce, ledger, eventId }) {
  const attempts = await Promise.allSettled(Array.from({ length: count }, (_, i) => produce(i)));
  const outputs = attempts.filter((a) => a.status === "fulfilled").map((a) => a.value);
  const failures = attempts.filter((a) => a.status === "rejected").map((a) => a.reason);
  const event = { providerEventId: eventId };

  if (outputs.length === count) {
    return { job: await ledger.complete(job.id, { ...event, unitsUsed: outputs.length, actorId: "system:worker" }), outputs, failures, code: null, message: null };
  }
  if (outputs.length > 0) {
    const settled = await ledger.partial(job.id, { ...event, unitsSucceeded: outputs.length, failedChargedUnits: failureReport(failures).providerChargedUnits, actorId: "system:worker" });
    return { job: settled, outputs, failures, code: null, message: `${failures.length} of ${count} couldn't be made and weren't charged.` };
  }
  const policy = failures.length > 0 && failures.every((f) => f?.kind === "policy");
  const code = policy ? "POLICY_BLOCKED" : "PROVIDER_UNAVAILABLE";
  const reason = failures.find((f) => f?.kind)?.message ?? "Generation failed.";
  const report = failureReport(failures);
  const settled = policy
    ? await ledger.failPolicy(job.id, { errorCode: code, detail: reason, actorId: "system:moderation", ...report, failureKind: "policy_blocked" })
    : await ledger.failTechnical(job.id, { errorCode: code, detail: reason, actorId: "system:worker", ...report });
  return { job: settled, outputs, failures, code, message: `${reason} You were not charged.` };
}

/**
 * One output priced by size rather than by count (a voice-over: its units are its script length).
 * Delivered → charge all `units`; not delivered → fail with no charge (refusals as policy failures).
 */
export async function runSingleAndSettle({ job, units, produce, ledger, eventId, unitsOf = null }) {
  let output;
  try {
    output = await produce();
  } catch (error) {
    const policy = error?.kind === "policy";
    const code = policy ? "POLICY_BLOCKED" : "PROVIDER_UNAVAILABLE";
    const reason = error?.kind ? error.message : "Generation failed.";
    // A charged failure of a single output costs all of its units.
    const report = { ...failureReport(error), providerChargedUnits: error?.charged === true ? units : 0 };
    const settled = policy
      ? await ledger.failPolicy(job.id, { errorCode: code, detail: reason, actorId: "system:moderation", ...report, failureKind: "policy_blocked" })
      : await ledger.failTechnical(job.id, { errorCode: code, detail: reason, actorId: "system:worker", ...report });
    return { job: settled, outputs: [], failures: [error], code, message: `${reason} You were not charged.` };
  }
  // Only a failure to produce is a provider failure; an error saving the charge is raised as it is.
  // A job that made fewer units than approved (say 3 of 5 ad variants) is charged for those it made.
  const used = unitsOf ? Math.max(1, Math.min(units, unitsOf(output))) : units;
  const settled = await ledger.complete(job.id, { providerEventId: eventId, unitsUsed: used, actorId: "system:worker" });
  return { job: settled, outputs: [output], failures: [], code: null, message: null };
}
