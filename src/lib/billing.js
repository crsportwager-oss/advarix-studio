// Credit-pack rules (Section 42). Pure functions, tested directly.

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
