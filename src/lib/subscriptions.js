// Subscription rules (Section 42). Pure functions, tested directly.
//
// Base44's payments module doesn't notify the app when a subscription renews. So credits are added
// month by month, and only for months we can confirm were paid for:
//   - the first payment covers its whole first interval (a month, or a year), and is confirmed at checkout;
//   - after that, only a provider that reports `paid_until` (Base44 Payments) confirms renewals.
// A month that isn't confirmed is never credited.

export const INTERVALS = ["month", "year"];
const DAY = 864e5;

/** Add calendar months in UTC, keeping the day where possible (31 Jan + 1 month = 28/29 Feb). */
export function addMonths(date, months) {
  const d = new Date(date);
  const day = d.getUTCDate();
  const target = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, 1, d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds()));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(day, lastDay));
  return target;
}

export const intervalMonths = (interval) => (interval === "year" ? 12 : 1);

/**
 * Whether the yearly price is on sale (pricing v2.1, Section 16). Off until an admin switches it on after
 * checking its margin. Plans saved before the switch existed (yearly_enabled empty) keep selling yearly:
 * their yearly price already passed the margin check when they went on sale.
 */
export function yearlyOnSale(plan) {
  if (!(plan?.yearly_price > 0)) return false;
  return plan.yearly_enabled == null ? true : plan.yearly_enabled === true;
}

/** Credits added each month for an interval: yearly subscribers can get a different allowance. */
export function planCreditsFor(plan, interval) {
  return interval === "year" && plan?.yearly_credits > 0 ? plan.yearly_credits : plan?.included_credits;
}

/** Price for one interval in minor units (cents), or null if the plan isn't sold that way. Plan prices are in dollars. */
export function planPriceMinor(plan, interval) {
  if (interval === "year" && !yearlyOnSale(plan)) return null;
  const dollars = interval === "year" ? plan.yearly_price : plan.monthly_price;
  return dollars > 0 ? Math.round(dollars * 100) : null;
}

/** Monthly-equivalent price, for comparing plans and showing the yearly saving. */
export function monthlyEquivalentMinor(plan, interval) {
  const p = planPriceMinor(plan, interval);
  return p == null ? null : p / intervalMonths(interval);
}

export function yearlySavingPercent(plan) {
  const m = planPriceMinor(plan, "month");
  const y = planPriceMinor(plan, "year");
  if (!m || !y) return 0;
  return Math.max(0, Math.round((1 - y / (m * 12)) * 100));
}

/** Problems with a plan an admin is saving; empty when valid. */
export function checkPlan(plan) {
  const problems = [];
  if (!String(plan.name ?? "").trim()) problems.push("Give the plan a name.");
  if (!Number.isInteger(plan.included_credits) || plan.included_credits < 1 || plan.included_credits > 10_000_000) problems.push("Credits per month must be a whole number from 1 to 10,000,000.");
  const m = plan.monthly_price;
  const y = plan.yearly_price;
  if (m == null && y == null) problems.push("Set a monthly price, a yearly price, or both.");
  for (const [label, v] of [["monthly", m], ["yearly", y]]) {
    if (v != null && !(v >= 0.5 && v <= 100_000)) problems.push(`The ${label} price must be from $0.50 to $100,000.`);
  }
  if (m >= 0.5 && y >= 0.5 && y >= m * 12) problems.push("The yearly price should be less than 12 monthly payments.");
  if (plan.yearly_credits != null && (!Number.isInteger(plan.yearly_credits) || plan.yearly_credits < 1 || plan.yearly_credits > 10_000_000)) problems.push("Yearly credits per month must be a whole number from 1 to 10,000,000.");
  if (plan.yearly_margin_target != null && !(plan.yearly_margin_target > 0 && plan.yearly_margin_target < 1)) problems.push("The yearly margin target must be between 0% and 100%.");
  if (plan.yearly_enabled === true && !(y >= 0.5)) problems.push("Set a yearly price before putting it on sale.");
  if (m == null && y != null && plan.yearly_enabled === false) problems.push("A plan sold only yearly needs its yearly price on sale.");
  return problems;
}

/** Credit prices this plan sells at, in millionths of a dollar per credit, for the margin-floor check. */
export function planCreditPricesMicros(plan) {
  return INTERVALS.map((i) => planPriceMinor(plan, i))
    .map((p, idx) => (p == null ? null : (p * 10_000) / (planCreditsFor(plan, INTERVALS[idx]) * intervalMonths(INTERVALS[idx]))))
    .filter((v) => v != null);
}

/** When the paid period we can confirm ends: the first interval, or the provider's paid_until if later. */
export function confirmedUntil(sub, paidUntil = null) {
  if (!sub.started_at) return null;
  const first = addMonths(sub.started_at, intervalMonths(sub.interval));
  const reported = paidUntil ? new Date(paidUntil) : null;
  return reported && reported > first ? reported : first;
}

/**
 * Month numbers (0 = first month) that are due and confirmed as paid but not yet credited.
 * A month is due once it has started, and confirmed if it starts before the confirmed paid-through date
 * and before the subscription ended.
 */
/** Days a month's credits stay usable, at least, when they're granted late (for example after downtime). */
export const LATE_CREDIT_GRACE_DAYS = 7;

/**
 * When a plan month's credits expire: at the end of that month, since subscription credits don't roll
 * over by default (pricing v2.1, Section 25). Credits granted late still get at least 7 days.
 */
export function subscriptionCreditsExpire(sub, month, now = Date.now()) {
  const end = addMonths(sub.started_at, month + 1).getTime();
  return new Date(Math.max(end, now + LATE_CREDIT_GRACE_DAYS * 864e5)).toISOString();
}

export function monthsToCredit(sub, now = Date.now(), paidUntil = null) {
  if (!sub.started_at || !["active", "canceling", "ended", "replaced"].includes(sub.status)) return [];
  const until = confirmedUntil(sub, paidUntil);
  const ended = sub.ended_at ? new Date(sub.ended_at) : null;
  const months = [];
  for (let k = sub.credited_months ?? 0; k < 1200; k += 1) {
    const start = addMonths(sub.started_at, k);
    if (start.getTime() > now || start >= until || (ended && start >= ended)) break;
    months.push(k);
  }
  return months;
}

/** Next date credits are added, if it's already confirmed. */
export function nextCreditDate(sub, paidUntil = null) {
  if (!sub.started_at || !["active", "canceling"].includes(sub.status)) return null;
  const start = addMonths(sub.started_at, sub.credited_months ?? 0);
  const until = confirmedUntil(sub, paidUntil);
  const ended = sub.ended_at ? new Date(sub.ended_at) : null;
  return start < until && (!ended || start < ended) ? start : null;
}

const STATUS_FROM_PROVIDER = { pending: "pending", paid: "active", refunded: "failed", canceled: "canceled", failed: "failed", unknown: "pending" };

/** Checks the provider's record of the first payment against the subscription we started. */
export function checkProviderSubscription(record, provider) {
  if (!provider) return { activate: false, status: record.status };
  const meta = provider.metadata ?? {};
  if (provider.checkout_id !== record.checkout_id) return { activate: false, status: "pending", problem: "checkout id doesn't match" };
  if (meta.subscription_record_id !== record.id || meta.tenant_id !== record.tenant_id) return { activate: false, status: "pending", problem: "metadata doesn't match this subscription" };
  const status = STATUS_FROM_PROVIDER[provider.status] ?? "pending";
  if (status !== "active") return { activate: false, status };
  if (provider.amount_total != null && provider.amount_total !== record.amount_minor) return { activate: false, status: "pending", problem: "amount doesn't match" };
  if (provider.currency && provider.currency.toLowerCase() !== record.currency) return { activate: false, status: "pending", problem: "currency doesn't match" };
  if (!provider.subscription_id) return { activate: false, status: "pending", problem: "no subscription id yet" };
  return { activate: true, status: "active" };
}

export const isDaysOld = (iso, days, now = Date.now()) => now - Date.parse(iso) > days * DAY;

/**
 * Suggested refund for a yearly plan stopped early (pricing v2.1, Section 16): months whose credits were
 * already added count as used, whether or not the credits were spent, and the rest is refunded pro rata.
 * Months not yet started were never credited, so no credits need taking back.
 * The owner's refund terms decide whether a refund is given at all; this only works out the amount.
 */
export function yearlyRefund({ amountMinor, creditedMonths }) {
  const used = Math.min(12, Math.max(0, Math.floor(Number(creditedMonths) || 0)));
  const amount = Math.max(0, Math.round(Number(amountMinor) || 0));
  const refundMinor = Math.floor((amount * (12 - used)) / 12);
  return { usedMonths: used, unusedMonths: 12 - used, refundMinor, keptMinor: amount - refundMinor };
}
