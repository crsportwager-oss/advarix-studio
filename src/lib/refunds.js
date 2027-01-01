// Refund requests (legal framework, Phase 1): reasons, statuses and the money rules. Pure, tested
// directly (services/ledger/test/refunds.test.ts). The policy text is the Refund and Cancellation Policy;
// these rules only suggest amounts: an administrator decides every request.

export const REFUND_WINDOW_DAYS = 14;
export const MAX_REFUND_FILES = 3;
export const REFUND_FILE_MAX_BYTES = 10 * 1024 * 1024;
export const REFUND_TARGET = "5–10 business days after approval, depending on your bank or card provider";

/** What the request is about. */
export const REFUND_KINDS = ["subscription", "credit_pack", "credits_issue", "custom_development", "other"];
export const KIND_LABEL = {
  subscription: "A plan (subscription)",
  credit_pack: "A credit pack",
  credits_issue: "Credits charged for a job",
  custom_development: "Custom development project",
  other: "Something else",
};

export const REFUND_REASONS = [
  "new_subscription", "renewal", "duplicate_charge", "billing_error", "unauthorized", "failed_generation", "defective_output", "unused_credits", "custom_development", "other",
];
export const REASON_LABEL = {
  new_subscription: "New plan, within 14 days",
  renewal: "A renewal I didn't want",
  duplicate_charge: "I was charged twice",
  billing_error: "The amount charged is wrong",
  unauthorized: "I didn't authorise this charge",
  failed_generation: "A job was charged but didn't deliver",
  defective_output: "A result was defective because of a technical fault",
  unused_credits: "Unused credits from a pack",
  custom_development: "Custom development project",
  other: "Something else",
};
/** Which reasons fit which kind of purchase. */
export const REASONS_FOR = {
  subscription: ["new_subscription", "renewal", "duplicate_charge", "billing_error", "unauthorized", "other"],
  credit_pack: ["unused_credits", "duplicate_charge", "billing_error", "unauthorized", "other"],
  credits_issue: ["failed_generation", "defective_output", "other"],
  custom_development: ["custom_development", "billing_error", "other"],
  other: ["billing_error", "unauthorized", "other"],
};

export const REFUND_STATUSES = ["submitted", "under_review", "approved", "rejected", "refund_pending", "refunded", "credits_restored", "withdrawn", "failed"];
export const STATUS_LABEL = {
  submitted: "Received",
  under_review: "Under review",
  approved: "Approved, refund being arranged",
  rejected: "Not approved",
  refund_pending: "Approved, waiting for the payment processor",
  refunded: "Refunded",
  credits_restored: "Credits restored",
  withdrawn: "Withdrawn",
  failed: "Refund failed, being looked into",
};
export const OPEN_STATUSES = ["submitted", "under_review", "approved", "refund_pending", "failed"];
export const FINAL_STATUSES = ["rejected", "refunded", "credits_restored", "withdrawn"];

/** Whether a request with this kind and reason may be sent. */
export const reasonFits = (kind, reason) => Boolean(REASONS_FOR[kind]?.includes(reason));

/** Days since a date (whole days, rounded down). */
export const daysSince = (iso, now = Date.now()) => Math.floor((now - Date.parse(iso)) / 864e5);
/** The 14-day window for a new plan's refund, from its first payment. */
export const withinRefundWindow = (iso, now = Date.now()) => Boolean(iso) && daysSince(iso, now) < REFUND_WINDOW_DAYS;

/**
 * The owner's 14-day rule (2027-01-01): full price if no plan credits were used; otherwise the price minus
 * the value of the credits used, at the price paid per credit. Never below 0 or above the price.
 */
export function suggestedPlanRefund({ priceMinor, credits, used }) {
  const price = Math.max(0, Math.round(Number(priceMinor) || 0));
  const total = Math.max(0, Number(credits) || 0);
  const spent = Math.min(total, Math.max(0, Number(used) || 0));
  if (!total || !spent) return price;
  return Math.max(0, Math.min(price, price - Math.ceil((spent * price) / total)));
}

/** Money formatting for minor units. */
export const money = (minor, currency = "usd") => new Intl.NumberFormat("en-US", { style: "currency", currency: String(currency || "usd").toUpperCase() }).format((Number(minor) || 0) / 100);

/** Refunds made in the payment processor's dashboard and then recorded in Studio. */
export const isOutsideRefund = (request) => request.kind === "custom_development" || request.kind === "other" || (request.kind === "subscription" && request.reason === "renewal");

/**
 * What an administrator's approval does, checked before anything happens. Returns { problems, actions }.
 * A money refund goes through the payment processor; credits are restored in the ledger; custom work and
 * other payments are refunded outside Studio and need the processor's reference.
 */
export function approvalPlan(request, input) {
  const problems = [];
  const amount = Math.round(Number(input.refund_amount_minor) || 0);
  const credits = Math.round(Number(input.credits_restore) || 0);
  // Studio can look up only a plan's first payment, so a renewal is refunded in the processor and recorded here.
  const outside = isOutsideRefund(request);
  if (!String(input.reason ?? "").trim()) problems.push("Give the reason for the decision: the customer sees it.");
  if (amount < 0 || credits < 0) problems.push("Amounts can't be negative.");
  if (request.kind === "credits_issue") {
    if (amount) problems.push("Credits issues are put right with credits, not money.");
    if (!credits) problems.push("Enter the credits to restore.");
  } else if (outside) {
    if (!amount) problems.push("Enter the amount refunded.");
    if (!String(input.processor_reference ?? "").trim()) problems.push("Enter the payment processor's refund reference.");
    if (input.processor_confirmed !== true) problems.push("Confirm the payment processor shows the refund as succeeded.");
  } else {
    if (!amount) problems.push("Enter the amount to refund.");
    if (request.amount_minor && amount > request.amount_minor) problems.push("The refund can't be more than was paid.");
  }
  const actions = request.kind === "credits_issue" ? ["restore_credits"] : outside ? ["record_outside_refund"] : ["processor_refund", ...(request.kind === "subscription" ? ["end_plan", "remove_plan_credits"] : [])];
  return { problems, actions, amount, credits };
}

/** A history entry for a request's audit trail. */
export const refundHistory = (status, by, note = "") => ({ status, at: new Date().toISOString(), by: String(by ?? "").slice(0, 254), ...(note ? { note: String(note).slice(0, 1000) } : {}) });
