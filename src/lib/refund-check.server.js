// Background run: notices credit pack purchases refunded in the payment provider's dashboard and takes
// back their unused credits (pricing v2.1, Section 26). Credits already spent stay spent.
import { logActivity } from "@/lib/activity.server";
import { isLedgerOffline, ledger } from "@/lib/ledger.server";
import { PAYMENTS_PROVIDER, findPurchase } from "@/lib/payments.server";

export const REFUND_WATCH_DAYS = 120; // card refunds and disputes are usually raised within this time
export const REFUND_RECHECK_HOURS = 24;
export const REFUND_CHECKS_PER_RUN = 20;

/** Purchases due a check: paid, recent, not checked in the last day; least recently checked first. */
export function refundCheckDue(purchases, now = Date.now()) {
  return purchases
    .filter((p) => p.status === "paid" && p.checkout_id && now - Date.parse(p.credited_at ?? p.created_date) <= REFUND_WATCH_DAYS * 864e5)
    .filter((p) => !p.refund_checked_at || now - Date.parse(p.refund_checked_at) >= REFUND_RECHECK_HOURS * 3600e3)
    .sort((a, b) => Date.parse(a.refund_checked_at ?? 0) - Date.parse(b.refund_checked_at ?? 0))
    .slice(0, REFUND_CHECKS_PER_RUN);
}

export async function runRefundCheck({ context, entities, ledgerApi = ledger, find = findPurchase, now = Date.now() }) {
  const summary = { checked: 0, refunded: 0, reversed: 0 };
  const paid = await entities.CreditPurchase.filter({ status: "paid" }, "-created_date", 500);
  for (const p of refundCheckDue(paid, now)) {
    const found = await find(context, { checkout_id: p.checkout_id });
    if (found === undefined) break; // the provider didn't answer: try next run
    summary.checked += 1;
    if (found?.status !== "refunded") {
      await entities.CreditPurchase.update(p.id, { refund_checked_at: new Date(now).toISOString() });
      continue;
    }
    let r;
    try {
      r = await ledgerApi.reversePayment({ provider: PAYMENTS_PROVIDER, eventId: p.checkout_id, reason: "credit_pack_refunded" });
    } catch (error) {
      if (isLedgerOffline(error)) break;
      throw error;
    }
    await entities.CreditPurchase.update(p.id, { status: "refunded", provider_status: "refunded", refunded_at: new Date(now).toISOString(), reversed_credits: r.reversed, refund_checked_at: new Date(now).toISOString() });
    await logActivity({ entities, tenantId: p.tenant_id, action: "credits.purchase_refunded", actor: { type: "system" }, target: { type: "credit_purchase", id: p.id, name: `${Number(p.credits).toLocaleString("en-US")} credits (${p.pack_name})` }, detail: { reversed: r.reversed, already_used: r.used } });
    summary.refunded += 1;
    summary.reversed += r.reversed;
  }
  return summary;
}
