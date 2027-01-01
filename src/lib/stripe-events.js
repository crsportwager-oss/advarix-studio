// Stripe renewal events, for plans paid with Stripe through Base44's payments module. Base44 reports
// renewals only for Base44 Payments, so Stripe tells Studio directly (docs/STRIPE_RENEWALS_SETUP.md).
// Pure rules, tested directly; the signature check and record updates are in stripe-webhook.server.js.

/** The only events Studio acts on. Others get a 200 and are ignored. */
export const STRIPE_EVENTS = ["invoice.paid", "customer.subscription.updated", "customer.subscription.deleted"];
export const STRIPE_MAX_BODY = 512 * 1024;
export const STRIPE_TOLERANCE_SECONDS = 300; // Stripe's own default
/** No paid period runs longer than a year; anything later than this is refused as a mistake. */
export const MAX_PAID_AHEAD_DAYS = 400;

const OPEN = new Set(["started", "pending"]);
const LIVE = new Set(["active", "canceling"]);
const idOf = (x) => (typeof x === "string" ? x : (x?.id ?? null));
const iso = (seconds) => (Number.isFinite(seconds) && seconds > 0 ? new Date(seconds * 1000).toISOString() : null);

/** `t=…,v1=…,v1=…` into its timestamp and v1 signatures; null if malformed. */
export function parseStripeSignature(header) {
  if (typeof header !== "string" || header.length > 2000) return null;
  let t = null;
  const v1 = [];
  for (const part of header.split(",")) {
    const [k, v] = part.split("=", 2).map((s) => s?.trim());
    if (k === "t" && /^\d{1,12}$/.test(v ?? "")) t = Number(v);
    else if (k === "v1" && /^[0-9a-f]{64}$/i.test(v ?? "")) v1.push(v.toLowerCase());
  }
  return t && v1.length ? { t, v1 } : null;
}

/** Which subscription an event is about: Stripe's id, and the Studio record named in checkout metadata. */
export function stripeSubscriptionRef(event) {
  const obj = event?.data?.object ?? {};
  let subscriptionId = null;
  let metadata = {};
  if (obj.object === "invoice") {
    // Older API versions put the subscription on the invoice; 2025 versions under parent.subscription_details.
    subscriptionId = idOf(obj.subscription) ?? idOf(obj.parent?.subscription_details?.subscription);
    metadata = obj.parent?.subscription_details?.metadata ?? obj.subscription_details?.metadata ?? {};
  } else if (obj.object === "subscription") {
    subscriptionId = idOf(obj.id);
    metadata = obj.metadata ?? {};
  }
  const str = (v) => (typeof v === "string" && v.length <= 200 ? v : null);
  return { subscriptionId: str(subscriptionId), recordId: str(metadata.subscription_record_id), tenantId: str(metadata.tenant_id) };
}

/** The end of the period a paid invoice pays for: the latest end among its non-proration lines. */
export function invoicePaidThrough(invoice) {
  const ends = (invoice?.lines?.data ?? []).filter((l) => l?.proration !== true).map((l) => Number(l?.period?.end)).filter((n) => Number.isFinite(n) && n > 0);
  return ends.length ? iso(Math.max(...ends)) : null;
}

/** When a subscription is set to end, if it is: an explicit cancel_at, or the period end when cancelling at period end. */
function cancelsAt(sub) {
  if (Number.isFinite(sub.cancel_at) && sub.cancel_at > 0) return sub.cancel_at;
  if (sub.cancel_at_period_end !== true) return null;
  return sub.current_period_end ?? sub.items?.data?.[0]?.current_period_end ?? null;
}

/**
 * What an event changes on Studio's subscription record, or null for nothing. A paid invoice only ever
 * moves the paid-through date forward, so repeated or out-of-order deliveries are harmless; status
 * events older than the last one applied are ignored. A failed renewal sends no paid invoice, so no
 * credits are added for an unpaid month.
 */
export function subscriptionChanges(event, rec, now = Date.now()) {
  if (!rec) return null;
  const obj = event?.data?.object ?? {};
  const eventAt = iso(Number(event?.created)) ?? new Date(now).toISOString();
  if (event.type === "invoice.paid") {
    if (!(OPEN.has(rec.status) || LIVE.has(rec.status))) return null;
    if (obj.currency && rec.currency && String(obj.currency).toLowerCase() !== rec.currency) return null;
    const through = invoicePaidThrough(obj);
    if (!through || Date.parse(through) > now + MAX_PAID_AHEAD_DAYS * 864e5) return null;
    if (rec.paid_until && Date.parse(through) <= Date.parse(rec.paid_until)) return null;
    return { paid_until: through };
  }
  if (!LIVE.has(rec.status)) return null;
  if (rec.provider_event_at && Date.parse(eventAt) < Date.parse(rec.provider_event_at)) return null;
  const ended = event.type === "customer.subscription.deleted" || ["canceled", "incomplete_expired"].includes(obj.status);
  if (ended) return { status: "canceling", ended_at: iso(Number(obj.ended_at)) ?? eventAt, provider_event_at: eventAt };
  if (event.type !== "customer.subscription.updated") return null;
  const at = cancelsAt(obj);
  if (at && rec.status === "active") return { status: "canceling", ended_at: iso(Number(at)), canceled_by: rec.canceled_by ?? "stripe", provider_event_at: eventAt };
  if (!at && rec.status === "canceling" && obj.status === "active") return { status: "active", ended_at: null, provider_event_at: eventAt };
  return null;
}
