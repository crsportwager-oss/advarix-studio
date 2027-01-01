// Free introductory credits (pricing v2.1, Section 5). Pure rules, tested directly.

export const FREE_CREDITS_KEY = "free_credits";
/** Off until an admin switches it on and sets a monthly budget; 100 credits each, per the pricing document. */
export const FREE_CREDITS_DEFAULTS = { enabled: false, credits: 100, monthly_budget_credits: 0, expires_days: null };
export const FREE_CREDITS_LIMITS = { maxCredits: 10_000, maxBudget: 100_000_000, maxExpiresDays: 3650 };

export function freeCreditsSettings(value) {
  const v = value && typeof value === "object" ? value : {};
  const int = (x, lo, hi, d) => (Number.isInteger(x) && x >= lo && x <= hi ? x : d);
  return {
    enabled: v.enabled === true,
    credits: int(v.credits, 1, FREE_CREDITS_LIMITS.maxCredits, FREE_CREDITS_DEFAULTS.credits),
    monthly_budget_credits: int(v.monthly_budget_credits, 0, FREE_CREDITS_LIMITS.maxBudget, 0),
    expires_days: v.expires_days == null ? null : int(v.expires_days, 1, FREE_CREDITS_LIMITS.maxExpiresDays, null),
  };
}

export const utcMonth = (now = Date.now()) => new Date(now).toISOString().slice(0, 7);

/** The most this month's free credits can cost, at $1.00 per 1,000 credits (Section 12). */
export const budgetCostUsd = (settings) => settings.monthly_budget_credits / 1000;

/**
 * Whether to give free credits now: { give: true } or { give: false, reason }.
 * `already` is whether this person was ever given them; `usedThisMonth` the credits given this month.
 */
export function freeCreditsDecision(settings, { already, usedThisMonth }) {
  if (!settings.enabled) return { give: false, reason: "off" };
  if (already) return { give: false, reason: "already_given" };
  if (usedThisMonth + settings.credits > settings.monthly_budget_credits) return { give: false, reason: "budget_reached" };
  return { give: true };
}
