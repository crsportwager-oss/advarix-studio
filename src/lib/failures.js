// Why a generation failed, and whether the provider charged Studio for it anyway (Section 27).
// Failed jobs are never charged to the customer; what the provider charged is tracked as Studio's cost.
// Pure, shared by the providers and the job runners.

export const FAILURE_KINDS = ["provider_error", "timeout", "empty_output", "corrupt_output", "incomplete_render", "policy_blocked", "other"];

export const FAILURE_LABELS = {
  provider_error: "Provider error",
  timeout: "Timed out",
  empty_output: "Nothing returned",
  corrupt_output: "Unusable file",
  incomplete_render: "Incomplete",
  policy_blocked: "Blocked by content rules",
  other: "Other",
};

/** Marks an error with its failure kind and whether the provider charged for the attempt. Returns the error. */
export function tagFailure(error, failure, charged = false) {
  return Object.assign(error, { failure, charged });
}

/** A timeout or a dropped connection, judged from the error's text. */
export function looksLikeTimeout(error) {
  return /timeout|timed out|AbortError|ETIMEDOUT/i.test(`${error?.name ?? ""} ${error?.code ?? ""} ${error?.message ?? ""}`);
}

/** The failure kind to report for an error (a refusal is always policy_blocked). */
export function failureKindOf(error) {
  if (error?.kind === "policy") return "policy_blocked";
  if (FAILURE_KINDS.includes(error?.failure)) return error.failure;
  return looksLikeTimeout(error) ? "timeout" : "provider_error";
}

/** How a failed job is reported to the ledger: the kind of the first failure, and units the provider charged for. */
export function failureReport(failures) {
  const list = (Array.isArray(failures) ? failures : [failures]).filter(Boolean);
  return {
    failureKind: list.length ? failureKindOf(list[0]) : "other",
    providerChargedUnits: list.filter((f) => f?.charged === true).length,
  };
}
