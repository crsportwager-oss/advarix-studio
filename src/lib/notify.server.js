// Sends notification emails through Base44's email integration (Core.SendEmail). Best effort: a
// failure is recorded and reported, and never stops the action that caused it. Email addresses and
// message text are never logged.
import { secrets } from "base44:runtime";
import { LIMITS, TRANSACTIONAL, alertFor, allowedByLimits, cleanAppUrl, heldForDigest, isQuiet, renderEmail, renderPush, threadSnoozedUntil, wants, wantsPush } from "@/lib/notify";
import { newToken } from "@/lib/review-crypto";
import { addToInbox } from "@/lib/inbox.server";
import { importVapidKey, sendWebPush } from "@/lib/webpush.server";
import { normalizeEmail } from "@/lib/workspace.server";

export const UNSUBSCRIBE_BASE = "/api/public-routes/email";

/** The app's public address, from the APP_URL secret. Without it, emails go out without links. */
export const readAppUrl = () => cleanAppUrl(secrets.get("APP_URL"));

/** Sends one email with the Base44 service role. Callers have already checked who may trigger it. */
export const emailSender = (context) => (params) => context.getBase44().asServiceRole.integrations.Core.SendEmail(params);

export const reason = (error) => String(error?.message ?? error ?? "error").replace(/\S+@\S+/g, "[address]").slice(0, 200);

/** The member's one-click unsubscribe link for `kind` (or "all"), making their token the first time. Null without APP_URL. */
export async function unsubscribeLink(entities, membership, appUrl, kind) {
  if (!appUrl || !membership) return null;
  let token = membership.email_unsubscribe_token;
  if (!token) {
    token = newToken();
    await entities.Membership.update(membership.id, { email_unsubscribe_token: token });
    membership.email_unsubscribe_token = token;
  }
  return `${appUrl}${UNSUBSCRIBE_BASE}/${token}?kind=${kind}`;
}

/** VAPID keys from the VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY secrets, or null when push isn't set up. */
let vapidCache = null;
export async function readVapid() {
  const publicKey = secrets.get("VAPID_PUBLIC_KEY");
  const privateKey = secrets.get("VAPID_PRIVATE_KEY");
  // Push services want a contact for the sender: the app's address, or VAPID_SUBJECT (mailto: or https:).
  const subject = cleanSubject(secrets.get("VAPID_SUBJECT")) ?? readAppUrl();
  if (!publicKey || !privateKey || !subject) return null;
  if (vapidCache?.publicKey !== publicKey) {
    vapidCache = { publicKey, signingKey: await importVapidKey(publicKey, privateKey).catch(() => null) };
  }
  return vapidCache.signingKey ? { publicKey, signingKey: vapidCache.signingKey, subject } : null;
}
const cleanSubject = (v) => (typeof v === "string" && /^mailto:[^\s@]+@[^\s@]+$/.test(v.trim()) ? v.trim() : cleanAppUrl(v));

/** Send one push notification to each of a member's devices in this workspace; tidy up dead ones. */
async function pushToMember({ entities, vapid, pushFetch, tenantId, email, kind, ref, base, now }) {
  const subs = await entities.PushSubscription.filter({ tenant_id: tenantId, user_email: email }, "-created_date", 10);
  if (!subs.length) return null;
  const payload = renderPush(kind, { ...base, ref });
  if (!payload) return null;
  const results = await Promise.all(subs.map(async (sub) => {
    // Each device's own sound and vibration settings.
    const r = await sendWebPush({ subscription: { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } }, payload: { ...payload, ...alertFor(sub, kind) }, vapid, fetchImpl: pushFetch, now });
    if (r.ok) await entities.PushSubscription.update(sub.id, { last_sent_at: new Date(now).toISOString(), failures: 0 }).catch(() => null);
    else if (r.gone || (sub.failures ?? 0) + 1 >= 5) await entities.PushSubscription.delete(sub.id).catch(() => null);
    else await entities.PushSubscription.update(sub.id, { failures: (sub.failures ?? 0) + 1 }).catch(() => null);
    return r;
  }));
  return results.some((r) => r.ok) ? "sent" : `failed: push service answered ${results.map((r) => r.status).join(", ")}`;
}

/**
 * Notify `recipients` about something that happened in a workspace: in the in-app inbox, by email and by push.
 * - Members get only the kinds they've left on, per channel, and only while their membership is active.
 * - Invitations go to an invited address by email, whatever its settings, and never by push.
 * - The person who did the action is never notified about it.
 * - Each channel has its own repeat and daily limits.
 * Returns counts: emails sent, people reached by push, skipped and failed.
 */
export async function sendNotifications({ entities, send, tenantId, kind, recipients, actorEmail = null, ref = null, data = {}, appUrl = readAppUrl(), now = Date.now(), vapid, pushFetch = fetch }) {
  // held: emails or pushes not sent because of the repeat or daily limits (tried again by reminders).
  // digested: emails left for the member's daily or weekly summary.
  // quieted: push skipped or email saved for later because it's the member's quiet hours.
  // snoozed: replies in a thread the member snoozed (inbox only, already read).
  const result = { sent: 0, pushed: 0, inboxed: 0, digested: 0, quieted: 0, snoozed: 0, skipped: 0, held: 0, failed: 0 };
  try {
    const actor = actorEmail ? normalizeEmail(actorEmail) : null;
    const wanted = [...new Set((recipients ?? []).filter(Boolean).map(normalizeEmail))].filter((e) => e && e !== actor);
    if (!wanted.length) return result;

    // Always read the workspace: its notification policy decides what members get.
    const workspace = await entities.Workspace.get(tenantId).catch(() => null);
    const policy = workspace?.notification_policy ?? null;
    const base = { ...data, tenantId, workspaceName: data.workspaceName ?? workspace?.name };
    const status = TRANSACTIONAL.has(kind) ? "invited" : "active";
    const memberships = await entities.Membership.filter({ tenant_id: tenantId, status }, "-created_date", 500);
    const push = TRANSACTIONAL.has(kind) ? null : vapid === undefined ? await readVapid().catch(() => null) : vapid;

    await Promise.all(wanted.map(async (email) => {
      const membership = memberships.find((m) => normalizeEmail(m.user_email) === email);
      // The in-app inbox always gets it (members only; never invitations), whatever the email and push choices.
      // Replies in a thread they snoozed: inbox only, without adding to their unread count.
      const snoozed = kind === "reply" && Boolean(threadSnoozedUntil(membership, ref, now));
      if (membership && !TRANSACTIONAL.has(kind) && await addToInbox({ entities, tenantId, email, kind, ref, data: { ...base, ref }, now, quietly: snoozed })) result.inboxed += 1;
      if (snoozed) { result.snoozed += 1; return; }
      const byEmail = TRANSACTIONAL.has(kind) ? Boolean(membership) : Boolean(membership) && wants(membership, kind, policy);
      // Quiet hours never apply to invitations: the person isn't a member yet.
      const quiet = Boolean(membership) && !TRANSACTIONAL.has(kind) && isQuiet(membership, policy, now);
      const byPush = Boolean(membership && push) && !quiet && wantsPush(membership, kind, policy);
      if (quiet && push && wantsPush(membership, kind, policy)) result.quieted += 1;
      if (!byEmail && !byPush) { result.skipped += 1; return; }
      const history = await entities.EmailNotification.filter({ tenant_id: tenantId, recipient_email: email }, "-created_date", LIMITS.perDay * 2);
      const record = { tenant_id: tenantId, recipient_email: email, kind, ref_id: ref ?? null };

      const pushAllowed = byPush && allowedByLimits({ kind, ref, history, now, channel: "push" }).ok;
      if (byPush && !pushAllowed) result.held += 1;
      if (pushAllowed) {
        const outcome = await pushToMember({ entities, vapid: push, pushFetch, tenantId, email, kind, ref, base, now }).catch((e) => `failed: ${reason(e)}`);
        if (outcome === "sent") {
          result.pushed += 1;
          await entities.EmailNotification.create({ ...record, channel: "push", status: "sent" }).catch(() => null);
        } else if (outcome) {
          console.error("push notification failed", kind, outcome.slice(0, 120));
          await entities.EmailNotification.create({ ...record, channel: "push", status: "failed", error: outcome.slice(8, 200) }).catch(() => null);
        }
      }

      if (!byEmail) return;
      if (!allowedByLimits({ kind, ref, history, now, channel: "email" }).ok) { result.skipped += 1; result.held += 1; return; }
      // Members on a daily or weekly summary get this in their next summary email instead.
      if (heldForDigest(membership, kind, policy)) { result.digested += 1; return; }
      if (quiet) {
        // Saved for the "while you were away" email sent when quiet hours end (runQuietCatchUp).
        if (!membership.quiet_pending) {
          const since = new Date(now - 1000).toISOString();
          await entities.Membership.update(membership.id, { quiet_pending: true, quiet_pending_since: since });
          membership.quiet_pending = true;
          membership.quiet_pending_since = since;
        }
        result.quieted += 1;
        return;
      }
      const unsubscribeUrl = TRANSACTIONAL.has(kind) ? null : await unsubscribeLink(entities, membership, appUrl, kind);
      const { subject, html, text } = renderEmail(kind, base, { appUrl, unsubscribeUrl, templates: workspace?.email_templates });
      try {
        await send({ to: email, subject, html, text, from_name: "Advarix Studio" });
        await entities.EmailNotification.create({ ...record, channel: "email", status: "sent" });
        result.sent += 1;
      } catch (error) {
        result.failed += 1;
        console.error("notification email failed", kind, reason(error));
        await entities.EmailNotification.create({ ...record, channel: "email", status: "failed", error: reason(error) }).catch(() => null);
      }
    }));
  } catch (error) {
    console.error("notifications skipped", kind, reason(error));
  }
  return result;
}
