// Credit-pack rules (Section 42). Pure functions, tested directly.
import { planCreditsFor, yearlyOnSale } from "@/lib/subscriptions";

/** Who can buy credits and see purchases for a workspace. */
export const BILLING_ROLES = ["owner", "admin", "billing"];
export const PACK_LIMITS = { minCredits: 1, maxCredits: 10_000_000, minPriceMinor: 50, maxPriceMinor: 10_000_000 }; // $0.50 is Stripe's minimum charge
const MICROS_PER_MINOR = { usd: 10_000 };

/** "$12.00" */
export function formatMoney(minor, currency = "usd") {
  return new Intl.NumberFormat("en-US", { style: "currency", currency: currency.toUpperCase() }).format((Number(minor) || 0) / 100);
}

/** What one credit sells for in the pack, in millionths of a dollar (the ledger's unit). */
export function creditPriceMicros(pack) {
  const perMinor = MICROS_PER_MINOR[pack.currency];
  if (!perMinor) throw new Error(`Unsupported currency: ${pack.currency}`);
  return (pack.price_minor * perMinor) / pack.credits;
}

/** Problems with a pack an admin is saving; empty when it is valid. */
export function checkPack(pack) {
  const problems = [];
  if (!String(pack.name ?? "").trim()) problems.push("Give the pack a name.");
  if (!Number.isInteger(pack.credits) || pack.credits < PACK_LIMITS.minCredits || pack.credits > PACK_LIMITS.maxCredits) problems.push("Credits must be a whole number from 1 to 10,000,000.");
  if (!Number.isInteger(pack.price_minor) || pack.price_minor < PACK_LIMITS.minPriceMinor || pack.price_minor > PACK_LIMITS.maxPriceMinor) problems.push("The price must be from $0.50 to $100,000.");
  if (!MICROS_PER_MINOR[pack.currency]) problems.push("Only US dollars are supported for now.");
  return problems;
}

const STATUS_FROM_PROVIDER = { pending: "pending", paid: "paid", refunded: "refunded", canceled: "canceled", failed: "failed", unknown: "pending" };

/**
 * Checks the payment provider's record of a checkout against the purchase we started, before any credits
 * are added. Returns { credit: true } only for a paid checkout that matches this workspace, purchase,
 * amount and currency; otherwise { credit: false, status, problem? }. A mismatch is never credited.
 */
export function checkProviderPurchase(record, provider) {
  if (!provider) return { credit: false, status: record.status === "started" ? "started" : "pending" };
  const status = STATUS_FROM_PROVIDER[provider.status] ?? "pending";
  const meta = provider.metadata ?? {};
  if (provider.checkout_id !== record.checkout_id) return { credit: false, status: "pending", problem: "checkout id doesn't match" };
  if (meta.purchase_id !== record.id || meta.tenant_id !== record.tenant_id) return { credit: false, status: "pending", problem: "metadata doesn't match this purchase" };
  if (status !== "paid") return { credit: false, status };
  if (provider.amount_total != null && provider.amount_total !== record.amount_minor) return { credit: false, status: "pending", problem: "amount doesn't match" };
  if (provider.currency && provider.currency.toLowerCase() !== record.currency) return { credit: false, status: "pending", problem: "currency doesn't match" };
  return { credit: true, status: "paid" };
}

// ───────── Full-use margin with payment fees (pricing v2.1, Sections 12, 15, 18) ─────────

/** Section 12: 1,000 credits are worth at most $1.00 of metered generation. */
export const CREDIT_COST_USD = 0.001;
/** Section 18: the starting gross margin target, with every credit used. */
export const MARGIN_TARGET = 0.6;
/**
 * US card fees the pricing document uses (Section 18, v2.1): 2.9% + $0.30 a payment, plus 0.7% for
 * recurring billing. International cards and currency conversion cost more; this is the floor.
 */
export const PAYMENT_FEES = { percent: 0.029, fixedUsd: 0.3, recurringPercent: 0.007 };

/**
 * Gross margin of one sale if every credit is used at its maximum cost, after payment fees:
 * (price - fees - credits x $0.001) / price. `months` spreads a yearly charge over its months.
 */
export function fullUseMargin({ priceUsd, credits, recurring = false, months = 1 }) {
  if (!(priceUsd > 0)) return -Infinity;
  const fees = priceUsd * (PAYMENT_FEES.percent + (recurring ? PAYMENT_FEES.recurringPercent : 0)) + PAYMENT_FEES.fixedUsd;
  const generation = credits * months * CREDIT_COST_USD;
  return (priceUsd - fees - generation) / priceUsd;
}

/** A plain sentence when a sale misses the margin target, or null when it meets it. */
export function marginProblem({ label, priceUsd, credits, recurring = false, months = 1, target = MARGIN_TARGET }) {
  const m = fullUseMargin({ priceUsd, credits, recurring, months });
  if (m >= target) return null;
  return `${label} keeps ${Math.floor(m * 100)}% after payment fees if every credit is used, below the ${Math.round(target * 100)}% target. Raise the price or lower the credits.`;
}

/**
 * The yearly price's margin and how much is left above its target, for the admin dialog. A yearly price
 * that only just meets the target leaves almost nothing for storage, hosting and support (Section 16).
 */
export function yearlyMargin(plan, target = MARGIN_TARGET) {
  if (!(plan?.yearly_price > 0) || !(planCreditsFor(plan, "year") > 0)) return null;
  const base = plan.margin_target > 0 && plan.margin_target < 1 ? plan.margin_target : target;
  const t = plan.yearly_margin_target > 0 && plan.yearly_margin_target < 1 ? plan.yearly_margin_target : base;
  const margin = fullUseMargin({ priceUsd: plan.yearly_price, credits: planCreditsFor(plan, "year"), recurring: true, months: 12 });
  return { margin, target: t, headroom: margin - t, thin: margin >= t && margin - t < THIN_MARGIN };
}
export const THIN_MARGIN = 0.05; // less than 5 points above target counts as too thin to run on

/** Margin problems for a plan going on sale: its monthly price, and its yearly price spread over 12 months. */
export function planMarginProblems(plan, target = MARGIN_TARGET) {
  const out = [];
  const t = plan.margin_target > 0 && plan.margin_target < 1 ? plan.margin_target : target;
  if (plan.monthly_price > 0) out.push(marginProblem({ label: "The monthly price", priceUsd: plan.monthly_price, credits: plan.included_credits, recurring: true, target: t }));
  // Yearly is checked only when it's on sale, with its own credits and, if set, its own target (Section 16).
  if (yearlyOnSale(plan)) {
    const yt = plan.yearly_margin_target > 0 && plan.yearly_margin_target < 1 ? plan.yearly_margin_target : t;
    out.push(marginProblem({ label: "The yearly price", priceUsd: plan.yearly_price, credits: planCreditsFor(plan, "year"), recurring: true, months: 12, target: yt }));
  }
  return out.filter(Boolean);
}

/** The margin problem for a credit pack going on sale, or null. */
export const packMarginProblem = (pack, target = MARGIN_TARGET) =>
  marginProblem({ label: "This pack", priceUsd: pack.price_minor / 100, credits: pack.credits, target });
