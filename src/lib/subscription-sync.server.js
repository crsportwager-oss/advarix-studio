// Server-only: bring a subscription up to date with the payment provider and add the credits for
// months confirmed as paid. Shared by the plan server functions; tested with fakes and the real ledger.
import { sha256Hex } from "@/lib/file-types";
import { logActivity } from "@/lib/activity.server";
import { ledger } from "@/lib/ledger.server";
import { PAYMENTS_PROVIDER, findPurchase } from "@/lib/payments.server";
import { checkProviderSubscription, confirmedUntil, monthsToCredit, subscriptionCreditsExpire } from "@/lib/subscriptions";

export const LIVE = new Set(["active", "canceling"]);
export const OPENING = new Set(["started", "pending"]);
export const CREDITABLE = new Set(["active", "canceling", "replaced", "ended"]);

async function endReplaced(context, entities, record) {
  if (!record.replaces_id) return;
  const old = await entities.Subscription.get(record.replaces_id).catch(() => null);
  if (!old || old.tenant_id !== record.tenant_id || !LIVE.has(old.status)) return;
  try {
    if (old.subscription_id) await context.getBase44().asServiceRole.payments.cancelSubscription(old.subscription_id, { at_period_end: false });
    await entities.Subscription.update(old.id, { status: "replaced", ended_at: new Date().toISOString() });
  } catch (error) {
    // Left live and retried on the next check, so the old plan is never silently left billing.
    console.error("couldn't end replaced subscription", old.id, error?.data?.code ?? error?.message);
  }
}

/** Bring one subscription up to date with the provider, and add any confirmed months' credits. */
export async function settleSubscription(context, entities, workspace, record, now = Date.now(), { ledgerApi = ledger } = {}) {
  let rec = record;
  if (OPENING.has(rec.status) && rec.checkout_id) {
    const found = await findPurchase(context, { checkout_id: rec.checkout_id });
    if (found === undefined) return rec;
    const verdict = checkProviderSubscription(rec, found);
    if (verdict.problem) console.error("subscription not activated", rec.id, verdict.problem);
    if (!verdict.activate) {
      return verdict.status !== rec.status ? entities.Subscription.update(rec.id, { status: verdict.status, provider_status: found?.status ?? null }) : rec;
    }
    rec = await entities.Subscription.update(rec.id, {
      status: "active", subscription_id: found.subscription_id, started_at: new Date(now).toISOString(),
      paid_until: found.paid_until ?? rec.paid_until ?? null, provider_status: found.status, credited_months: 0,
    });
    await entities.Workspace.update(workspace.id, { plan_id: rec.plan_id });
    await logActivity({ entities, tenantId: rec.tenant_id, action: "plan.active", actor: { type: "member", email: rec.buyer_email }, target: { type: "subscription", id: rec.id, name: rec.plan_name }, detail: { interval: rec.interval, amount_minor: rec.amount_minor } });
  }

  if (LIVE.has(rec.status)) {
    await endReplaced(context, entities, rec);
    if (rec.subscription_id) {
      const found = await findPurchase(context, { subscription_id: rec.subscription_id });
      if (found) {
        const changes = {};
        if (found.paid_until && found.paid_until !== rec.paid_until) changes.paid_until = found.paid_until;
        if (found.subscription_status === "canceled" && rec.status === "active") {
          changes.status = "canceling";
          changes.ended_at = (found.paid_until ? new Date(found.paid_until) : confirmedUntil(rec, rec.paid_until)).toISOString();
        }
        if (Object.keys(changes).length) rec = await entities.Subscription.update(rec.id, changes);
      }
    }
  }

  if (CREDITABLE.has(rec.status)) {
    for (const month of monthsToCredit(rec, now, rec.paid_until)) {
      const eventId = `subscription:${rec.id}:month:${month}`;
      const payloadHash = await sha256Hex(new TextEncoder().encode(JSON.stringify({ eventId, credits: rec.monthly_credits, subscription_id: rec.subscription_id ?? null })));
      try {
        await ledgerApi.creditFromPayment({ provider: PAYMENTS_PROVIDER, eventId, type: "subscription_month", tenantId: rec.tenant_id, credits: rec.monthly_credits, payloadHash, kind: "subscription", expiresAt: subscriptionCreditsExpire(rec, month, now) });
      } catch (error) {
        console.error("subscription credit failed", rec.id, month, error?.code ?? error?.message);
        break; // tried again on the next check; the ledger records each month once
      }
      rec = await entities.Subscription.update(rec.id, { credited_months: month + 1 });
    }
  }

  if (rec.status === "canceling" && rec.ended_at && Date.parse(rec.ended_at) <= now) {
    rec = await entities.Subscription.update(rec.id, { status: "ended" });
    if (workspace.plan_id === rec.plan_id) await entities.Workspace.update(workspace.id, { plan_id: null });
  }
  return rec;
}

