/**
 * Margin protection (Section 15, Appendix D).
 * price floor = direct cost ÷ (1 − margin target)
 */
export const PLANNING_MARGIN = 0.7;

export function priceFloor(directCost: number, marginTarget: number = PLANNING_MARGIN): number {
  if (!(marginTarget >= 0 && marginTarget < 1)) {
    throw new RangeError('marginTarget must be at least 0 and less than 1');
  }
  if (directCost < 0) throw new RangeError('directCost cannot be negative');
  return directCost / (1 - marginTarget);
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
