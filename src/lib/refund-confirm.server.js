// Server-only: the background run's check of refunds still waiting for the payment processor.
import { reason as safeReason } from "@/lib/notify.server";
import { refundHistory } from "@/lib/refunds";

/**
 * Background run: asks the processor again about refunds still pending (the same idempotency key returns
 * the original refund, never a second one) and marks them refunded only once it says they succeeded.
 */
export async function runRefundConfirmations({ context, entities, now = Date.now() }) {
  const summary = { checked: 0, confirmed: 0 };
  const pending = await entities.RefundRequest.filter({ status: "refund_pending" }, "last_checked_at", 20);
  for (const r of pending) {
    if (!r.provider_payment_id || !r.refund_amount_minor) continue;
    let result;
    try {
      result = await context.getBase44().asServiceRole.payments.refund({ payment_id: r.provider_payment_id, amount: r.refund_amount_minor, idempotency_key: `refund-request-${r.id}` });
    } catch (error) {
      console.error("refund confirmation failed", r.id, safeReason(error));
      continue;
    }
    summary.checked += 1;
    const at = new Date(now).toISOString();
    if (result.status === "succeeded") {
      await entities.RefundRequest.update(r.id, { status: "refunded", provider_refund_status: "succeeded", confirmed_at: at, last_checked_at: at, history: [...(r.history ?? []), refundHistory("refunded", "payment processor", "succeeded")] });
      summary.confirmed += 1;
    } else {
      await entities.RefundRequest.update(r.id, { provider_refund_status: result.status, last_checked_at: at });
    }
  }
  return summary;
}
