// Pricing control centre calculations (pricing v2.1, Sections 12 and 23). Pure, and kept in step with
// services/ledger/src/pricing.ts, so the margin shown before saving is the one the ledger checks.
import { creditPriceMicros } from "@/lib/billing";
import { planCreditPricesMicros } from "@/lib/subscriptions";

export const DEFAULT_ALLOWANCE = 0.2;
export const DEFAULT_MARGIN = 0.6;

/**
 * The lowest price a customer pays per credit, in micro-dollars, across plans and packs on sale; drafts
 * count when nothing is on sale yet. Model prices must keep their margin at this price. Null if none.
 */
export function lowestCreditPriceMicros(plans = [], packs = []) {
  const prices = (rows) => rows.flatMap((r) => (r.kind === "pack" ? [creditPriceMicros(r)] : planCreditPricesMicros(r)));
  const tagged = [...plans.map((p) => ({ ...p, kind: "plan" })), ...packs.filter((p) => p.currency).map((p) => ({ ...p, kind: "pack" }))];
  const onSale = prices(tagged.filter((r) => r.status === "active")).filter((v) => v > 0);
  const all = onSale.length ? onSale : prices(tagged).filter((v) => v > 0);
  return all.length ? Math.floor(Math.min(...all)) : null;
}

/** The standard charge in credits: cost in USD x (1 + allowance) x 1,000, rounded up (to 10 for whole outputs). */
export function standardCredits(costMicros, allowance = DEFAULT_ALLOWANCE, unit = "image") {
  const roundTo = ["image", "clip", "video", "request"].includes(unit) ? 10 : 1;
  const microCredits = Math.round((costMicros * Math.round((1 + allowance) * 10_000)) / 10_000 * 1000);
  const credits = Math.ceil(microCredits / 1_000_000);
  return Math.max(roundTo, Math.ceil(credits / roundTo) * roundTo);
}

/** Gross margin of one unit sold at the lowest credit price: 1 - cost / (credits x price per credit). */
export function modelMargin(costMicros, credits, lowestMicros) {
  if (!(credits > 0) || !(lowestMicros > 0)) return null;
  return 1 - costMicros / (credits * lowestMicros);
}

/**
 * The fewest credits per unit allowed: the margin target at the lowest credit price, and never more than
 * $0.001 of provider cost per credit (the ledger applies the same two floors).
 */
export function floorCredits(costMicros, marginTarget, lowestMicros) {
  if (!(lowestMicros > 0)) return null;
  return Math.max(Math.ceil(costMicros / (1 - marginTarget) / lowestMicros), Math.ceil(costMicros / 1000));
}

/** What the admin sees before saving: credits, margin, floor and whether it's below target. */
export function projectPrice({ costMicros, credits, allowance = DEFAULT_ALLOWANCE, marginTarget = DEFAULT_MARGIN, unit, lowestMicros }) {
  const charge = credits ?? standardCredits(costMicros, allowance, unit);
  const margin = modelMargin(costMicros, charge, lowestMicros);
  const floor = floorCredits(costMicros, marginTarget, lowestMicros);
  return { credits: charge, margin, floor, belowTarget: (margin != null && margin < marginTarget) || (floor != null && charge < floor) };
}

export const usd = (micros) => `$${(micros / 1e6).toFixed(micros < 10_000 ? 4 : micros < 1_000_000 ? 3 : 2)}`;
