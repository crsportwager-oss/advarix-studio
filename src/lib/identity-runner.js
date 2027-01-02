// Runs an image job made with a character (Section 23): every image is scored by the identity check,
// and an image over the drift limit is remade with the differences named, up to the maximum number of
// corrections. Then it stops and leaves the image for a person to review. Two ledger jobs, both reserved
// at their worst case before anything runs (every image with all its corrections, and a check for each),
// are settled for what was actually used, so nothing can spend past what the member approved.
// No server-only imports, so it is tested directly against the real ledger.
import { failureReport } from "@/lib/failures";
import { driftVerdict } from "@/lib/identity-rules";

/**
 * @param {object} p
 * @param {object} p.imageJob        running ledger job for the images (reserved for count × (1 + maxCorrections))
 * @param {object} p.checkJob        running ledger job for the identity checks (same worst case)
 * @param {number} p.count           images requested
 * @param {number} p.maxCorrections  corrective attempts allowed per image
 * @param {number} p.threshold       highest drift that passes
 * @param {(i: number, attempt: number, last: object|null) => Promise<string>} p.generate  makes attempt `attempt` (0 = first) of image i, returns its asset id; `last` is the previous check
 * @param {(assetId: string, i: number, attempt: number) => Promise<{drift: number, differences: string[], contains_character: boolean}>} p.score
 * @param {object} p.ledger          { complete, partial, failTechnical, failPolicy }
 * @param {string} p.eventId         unique per generation
 * @returns {{ imageJob, checkJob, outputs: string[], checks: object[], images: number, scored: number, failures: Error[], message: string|null, code: string|null }}
 *   checks: one row per image made: { output, attempt, asset_id, drift|null, differences, state } where state is
 *   passed, superseded (a correction followed), review (over the limit after the last correction) or unscored.
 */
export async function runCharacterJob({ imageJob, checkJob, count, maxCorrections, threshold, generate, score, ledger, eventId }) {
  const checks = [];
  const failures = [];
  let scored = 0;

  const one = async (i) => {
    let last = null;
    const mine = [];
    for (let attempt = 0; attempt <= maxCorrections; attempt++) {
      let assetId;
      try {
        assetId = await generate(i, attempt, last);
      } catch (error) {
        failures.push(error);
        break; // a failed image isn't retried here; earlier attempts of this image stand
      }
      let result;
      try {
        result = await score(assetId, i, attempt);
        scored++;
      } catch {
        // No score means no basis for a correction: keep the image and ask a person.
        mine.push({ output: i, attempt, asset_id: assetId, drift: null, differences: [], state: "unscored" });
        break;
      }
      const passed = driftVerdict(result.drift, threshold) === "passed";
      mine.push({ output: i, attempt, asset_id: assetId, drift: result.drift, differences: result.differences ?? [], state: passed ? "passed" : "drifted" });
      if (passed) break;
      last = result;
    }
    // The image kept: the one that passed, else an unscored last attempt, else the closest. A kept image
    // that still drifts needs review; every other attempt was replaced.
    const final = mine[mine.length - 1];
    const keep = mine.find((r) => r.state === "passed") ?? (final?.state === "unscored" ? final : [...mine].sort((a, b) => a.drift - b.drift)[0]) ?? null;
    for (const r of mine) r.state = r !== keep ? "superseded" : r.state === "drifted" ? "review" : r.state;
    checks.push(...mine);
    return keep?.asset_id ?? null;
  };

  const kept = await Promise.all(Array.from({ length: count }, (_, i) => one(i)));
  const outputs = kept.filter(Boolean);
  const images = checks.length;
  const actor = { actorId: "system:worker" };

  // Images: charge every image made (corrections included), never more than was reserved.
  let settledImages;
  let code = null;
  let message = null;
  if (images > 0) {
    settledImages = failures.length
      ? await ledger.partial(imageJob.id, { providerEventId: `${eventId}:images`, unitsSucceeded: images, failedChargedUnits: failureReport(failures).providerChargedUnits, ...actor })
      : await ledger.complete(imageJob.id, { providerEventId: `${eventId}:images`, unitsUsed: images, ...actor });
  } else {
    const policy = failures.length > 0 && failures.every((f) => f?.kind === "policy");
    code = policy ? "POLICY_BLOCKED" : "PROVIDER_UNAVAILABLE";
    const reason = failures.find((f) => f?.kind)?.message ?? "Generation failed.";
    const report = failureReport(failures);
    settledImages = policy
      ? await ledger.failPolicy(imageJob.id, { errorCode: code, detail: reason, actorId: "system:moderation", ...report, failureKind: "policy_blocked" })
      : await ledger.failTechnical(imageJob.id, { errorCode: code, detail: reason, ...actor, ...report });
    message = `${reason} You were not charged.`;
  }
  // Checks: charge the checks that returned a score; none → no charge.
  const settledChecks = scored > 0
    ? await ledger.complete(checkJob.id, { providerEventId: `${eventId}:checks`, unitsUsed: scored, ...actor })
    : await ledger.failTechnical(checkJob.id, { errorCode: "PROVIDER_UNAVAILABLE", detail: images ? "The identity check couldn't score any image." : "No images to check.", ...actor });

  if (!message) {
    const review = checks.filter((r) => r.state === "review" || r.state === "unscored").length;
    const lost = count - outputs.length;
    const parts = [];
    if (review) parts.push(`${review} image${review === 1 ? "" : "s"} still ${review === 1 ? "drifts" : "drift"} from the character or couldn't be scored, so ${review === 1 ? "it needs" : "they need"} your review.`);
    if (lost) parts.push(`${lost} of ${count} couldn't be made and weren't charged.`);
    message = parts.join(" ") || null;
  }
  return { imageJob: settledImages, checkJob: settledChecks, outputs, checks, images, scored, failures, message, code };
}
