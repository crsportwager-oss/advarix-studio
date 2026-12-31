// Sends notification emails through Base44's email integration (Core.SendEmail). Best effort: a
// failure is recorded and reported, and never stops the action that caused it. Email addresses and
// message text are never logged.
import { secrets } from "base44:runtime";
import { LIMITS, TRANSACTIONAL, allowedByLimits, cleanAppUrl, renderEmail, wants } from "@/lib/notify";
import { newToken } from "@/lib/review-crypto";
import { normalizeEmail } from "@/lib/workspace.server";

export const UNSUBSCRIBE_BASE = "/api/public-routes/email";

/** The app's public address, from the APP_URL secret. Without it, emails go out without links. */
export const readAppUrl = () => cleanAppUrl(secrets.get("APP_URL"));

/** Sends one email with the Base44 service role. Callers have already checked who may trigger it. */
export const emailSender = (context) => (params) => context.getBase44().asServiceRole.integrations.Core.SendEmail(params);

const reason = (error) => String(error?.message ?? error ?? "error").replace(/\S+@\S+/g, "[address]").slice(0, 200);

/**
 * Email `recipients` about something that happened in a workspace.
 * - Members get only the kinds they've left on, and only while their membership is active.
 * - Invitations go to an invited address whatever its settings.
 * - The person who did the action never gets an email about it.
 * Returns how many emails were sent and skipped.
 */
export async function sendNotifications({ entities, send, tenantId, kind, recipients, actorEmail = null, ref = null, data = {}, appUrl = readAppUrl(), now = Date.now() }) {
  const result = { sent: 0, skipped: 0, failed: 0 };
  try {
    const actor = actorEmail ? normalizeEmail(actorEmail) : null;
    const wanted = [...new Set((recipients ?? []).filter(Boolean).map(normalizeEmail))].filter((e) => e && e !== actor);
    if (!wanted.length) return result;

    const workspace = data.workspaceName ? null : await entities.Workspace.get(tenantId).catch(() => null);
    const base = { ...data, tenantId, workspaceName: data.workspaceName ?? workspace?.name };
    const status = TRANSACTIONAL.has(kind) ? "invited" : "active";
    const memberships = await entities.Membership.filter({ tenant_id: tenantId, status }, "-created_date", 500);

    await Promise.all(wanted.map(async (email) => {
      const membership = memberships.find((m) => normalizeEmail(m.user_email) === email);
      if (!membership || !wants(membership, kind)) { result.skipped += 1; return; }
      const history = await entities.EmailNotification.filter({ tenant_id: tenantId, recipient_email: email }, "-created_date", LIMITS.perDay);
      if (!allowedByLimits({ kind, ref, history, now }).ok) { result.skipped += 1; return; }

      let unsubscribeUrl = null;
      if (appUrl && !TRANSACTIONAL.has(kind)) {
        let token = membership.email_unsubscribe_token;
        if (!token) {
          token = newToken();
          await entities.Membership.update(membership.id, { email_unsubscribe_token: token });
        }
        unsubscribeUrl = `${appUrl}${UNSUBSCRIBE_BASE}/${token}?kind=${kind}`;
      }
      const { subject, html, text } = renderEmail(kind, base, { appUrl, unsubscribeUrl });
      const record = { tenant_id: tenantId, recipient_email: email, kind, ref_id: ref ?? null };
      try {
        await send({ to: email, subject, html, text, from_name: "Advarix Studio" });
        await entities.EmailNotification.create({ ...record, status: "sent" });
        result.sent += 1;
      } catch (error) {
        result.failed += 1;
        console.error("notification email failed", kind, reason(error));
        await entities.EmailNotification.create({ ...record, status: "failed", error: reason(error) }).catch(() => null);
      }
    }));
  } catch (error) {
    console.error("notification emails skipped", kind, reason(error));
  }
  return result;
}
