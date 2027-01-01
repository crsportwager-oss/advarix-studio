/**
 * Margin protection (Section 15, Appendix D).
 * price floor = direct cost ÷ (1 − margin target)
 */
// Subscription engine v2.1, Section 18: start at 60%, moving toward 70% as provider costs fall.
export const PLANNING_MARGIN = 0.6;

/** Section 12 (v2.1): 1,000 credits = $1.00 of metered generation; each charge adds a 20% allowance. */
export const CREDITS_PER_USD = 1000;
export const DEFAULT_ALLOWANCE = 0.2;

/**
 * The standard charge in credits for one billing unit (Section 12, v2.1):
 *   provider cost in USD x (1 + allowance) x 1,000, rounded up.
 * Whole outputs (an image, a clip) round up to the next 10 credits. Per-second or per-character units
 * round up to a whole credit, so a clip's total matches the same formula applied to the clip
 * (e.g. Runway Gen-4.5 at $0.12 a second: 144 a second, 720 for 5 seconds).
 */
export function creditsForCost(costMicrosPerUnit: number, allowance: number = DEFAULT_ALLOWANCE, roundTo: 1 | 10 = 10): number {
  if (!(costMicrosPerUnit >= 0) || !Number.isFinite(costMicrosPerUnit)) throw new RangeError('cost cannot be negative');
  if (!(allowance >= 0) || allowance > 5) throw new RangeError('allowance must be between 0 and 5');
  // Work in whole micro-credits to avoid floating-point rounding up an exact result (e.g. 0.05 x 1.2).
  const microCredits = Math.round(costMicrosPerUnit * Math.round((1 + allowance) * 10_000) / 10_000 * CREDITS_PER_USD);
  const credits = Math.ceil(microCredits / 1_000_000);
  return Math.max(roundTo, Math.ceil(credits / roundTo) * roundTo);
}

/** Units priced per whole output round to 10 credits; metered units (seconds, characters, tokens) to 1. */
export const roundingFor = (unit: string): 1 | 10 => (['image', 'clip', 'video', 'request'].includes(unit) ? 10 : 1);

export function priceFloor(directCost: number, marginTarget: number = PLANNING_MARGIN): number {
  if (!(marginTarget >= 0 && marginTarget < 1)) {
    throw new RangeError('marginTarget must be at least 0 and less than 1');
  }
  if (directCost < 0) throw new RangeError('directCost cannot be negative');
  return directCost / (1 - marginTarget);
}

/**
 * The fewest credits a unit may cost (Section 12 and Section 30's full-use pass condition). Two floors:
 *  - the margin floor: at the cheapest credit price on sale, the unit keeps the margin target;
 *  - the credit value: a credit never buys more than $0.001 of provider cost (1,000 credits = $1.00).
 *    Plan and pack margins after payment fees are checked assuming exactly that, so this keeps every
 *    plan at its target even if all its credits go on one model.
 */
export const CREDIT_COST_MICROS = 1_000_000 / CREDITS_PER_USD;
export function floorCredits(directCost: number, lowestCreditPriceMicros: number, marginTarget: number = PLANNING_MARGIN): number {
  return Math.max(Math.ceil(priceFloor(directCost, marginTarget) / lowestCreditPriceMicros), Math.ceil(directCost / CREDIT_COST_MICROS));
}

/** Gross margin of a price, given its direct cost. */
export function grossMargin(price: number, directCost: number): number {
  if (price <= 0) return -Infinity;
  return (price - directCost) / price;
}

/** True when a route sells below its margin target and should trigger an alert. */
export function belowMarginTarget(price: number, directCost: number, marginTarget: number = PLANNING_MARGIN): boolean {
  return grossMargin(price, directCost) < marginTarget;
}
