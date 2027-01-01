// Server-only: the inputs of the profit report, shared by the report page and the alert step (Section 28).
import { ledger } from "@/lib/ledger.server";
import { lowestCreditPriceMicros } from "@/lib/pricing-admin";
import { PROFIT_DEFAULTS } from "@/lib/profitability";

export const PROFIT_SETTINGS_KEY = "profit_settings";
const soft = (p) => p.catch(() => null);

/** Staff-set thresholds and running costs, with defaults for anything not set. */
export async function profitSettings(entities) {
  const [row] = await entities.PlatformSetting.filter({ key: PROFIT_SETTINGS_KEY }, "-updated_date", 1);
  return { row, settings: { ...PROFIT_DEFAULTS, ...(row?.value ?? {}) } };
}

/** The pieces the report is built from, shared with the alert step. */
export async function loadProfitInputs(entities, { since, until }) {
  const [report, subscriptions, purchases, plans, packs, { settings }] = await Promise.all([
    ledger.profitability(since, until),
    entities.Subscription.list("-created_date", 5000),
    entities.CreditPurchase.list("-created_date", 5000),
    entities.Plan.list("sort_order", 200),
    entities.CreditPack.list("sort_order", 200),
    profitSettings(entities),
  ]);
  // Each list is read up to 5,000 records; past that the revenue figures would be incomplete.
  const partial = subscriptions.length >= 5000 || purchases.length >= 5000;
  return { report, subscriptions, purchases, creditPriceMicros: lowestCreditPriceMicros(plans, packs), settings, partial };
}

