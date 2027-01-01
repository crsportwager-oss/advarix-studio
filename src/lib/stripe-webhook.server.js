// Stripe renewal events: checks Stripe's signature, then updates the matching plan subscription and
// adds any credits now confirmed. Only for plans paid with Stripe through Base44 (Blockers #18).
// Headers are read only to check the signature; they are never stored, logged or returned.
import { readCapped } from "@/lib/read-body";
import { STRIPE_EVENTS, STRIPE_MAX_BODY, STRIPE_TOLERANCE_SECONDS, parseStripeSignature, stripeSubscriptionRef, subscriptionChanges } from "@/lib/stripe-events";
import { CREDITABLE, LIVE, settleSubscription } from "@/lib/subscription-sync.server";
import { monthsToCredit } from "@/lib/subscriptions";

const enc = new TextEncoder();
export const STRIPE_STATUS_KEY = "stripe_webhook";

async function hmacHex(secret, message) {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(message));
  return Array.from(new Uint8Array(sig), (b) => b.toString(16).padStart(2, "0")).join("");
}
const sameHex = (a, b) => {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
};

/** The verified event, or null for a 401. Stripe signs `${t}.${body}` with the endpoint's whsec_ secret. */
export async function verifyStripeSignature({ request, secret, nowSeconds = Math.floor(Date.now() / 1000) }) {
  if (typeof secret !== "string" || !secret.startsWith("whsec_") || secret.length < 20 || request.method !== "POST") return null;
  const sig = parseStripeSignature(request.headers.get("stripe-signature"));
  if (!sig || Math.abs(nowSeconds - sig.t) > STRIPE_TOLERANCE_SECONDS) return null;
  const body = await readCapped(request, STRIPE_MAX_BODY);
  if (body === null) return null;
  const expected = await hmacHex(secret, `${sig.t}.${body}`);
  if (!sig.v1.some((v) => sameHex(v, expected))) return null;
  try {
    const event = JSON.parse(body);
    return event && typeof event.type === "string" ? { source: "stripe", event } : null;
  } catch {
    return null;
  }
}

async function findRecord(entities, ref) {
  if (ref.subscriptionId) {
    const [rec] = await entities.Subscription.filter({ subscription_id: ref.subscriptionId }, "-created_date", 1);
    if (rec) return rec;
  }
  if (ref.recordId) {
    const rec = await entities.Subscription.get(ref.recordId).catch(() => null);
    // The metadata must agree with the record: same workspace, and no other Stripe subscription on it.
    if (rec && rec.tenant_id === ref.tenantId && (!rec.subscription_id || !ref.subscriptionId || rec.subscription_id === ref.subscriptionId)) return rec;
  }
  return null;
}

/** Counts for Setup status: when Stripe last wrote, and whether its events match Studio's plans. */
async function noteStatus(entities, event, matched, now) {
  try {
    const [row] = await entities.PlatformSetting.filter({ key: STRIPE_STATUS_KEY }, "-updated_date", 1);
    const prev = row?.value ?? {};
    const at = new Date(now).toISOString();
    const value = { ...prev, last_event_at: at, last_type: event.type, livemode: event.livemode === true, ...(matched ? { last_matched_at: at, unmatched: 0 } : { unmatched: (prev.unmatched ?? 0) + 1 }) };
    if (row) await entities.PlatformSetting.update(row.id, { value });
    else await entities.PlatformSetting.create({ key: STRIPE_STATUS_KEY, value });
  } catch (error) {
    console.error("stripe status note failed", String(error?.message ?? "").slice(0, 120));
  }
}

/** Applies one verified event. Throws only when a record couldn't be saved, so Stripe retries. */
export async function handleStripeEvent({ context, entities, event, now = Date.now(), settle = settleSubscription }) {
  if (!STRIPE_EVENTS.includes(event.type)) return { ignored: "event_type" };
  const rec = await findRecord(entities, stripeSubscriptionRef(event));
  await noteStatus(entities, event, Boolean(rec), now);
  if (!rec) return { ignored: "unknown_subscription" };
  const changes = subscriptionChanges(event, rec, now);
  if (!changes) return { applied: false };
  const updated = await entities.Subscription.update(rec.id, changes);
  try {
    const workspace = await entities.Workspace.get(updated.tenant_id);
    if (workspace) await settle(context, entities, workspace, updated, now);
  } catch (error) {
    // Saved already; the background run adds the credits on its next pass.
    console.error("stripe settle failed", updated.id, error?.code ?? String(error?.message ?? "").slice(0, 120));
  }
  return { applied: true };
}

export const SETTLE_PER_RUN = 25;

/**
 * Background run: adds plan credits that are due, and ends cancelled plans on time, without anyone
 * opening the Plan page. Subscriptions already up to date are skipped without asking the provider.
 */
export async function runSubscriptionSettle({ context, entities, now = Date.now(), settle = settleSubscription }) {
  const rows = [];
  for (const status of CREDITABLE) rows.push(...(await entities.Subscription.filter({ status }, "-created_date", 200)));
  const due = rows.filter((r) => monthsToCredit(r, now, r.paid_until).length > 0 || (r.status === "canceling" && r.ended_at && Date.parse(r.ended_at) <= now)).slice(0, SETTLE_PER_RUN);
  let settled = 0;
  for (const r of due) {
    const workspace = await entities.Workspace.get(r.tenant_id).catch(() => null);
    if (!workspace) continue;
    await settle(context, entities, workspace, r, now);
    settled += 1;
  }
  return { due: due.length, settled, live: rows.filter((r) => LIVE.has(r.status)).length };
}
