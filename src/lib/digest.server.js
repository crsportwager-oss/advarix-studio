// Daily and weekly summary emails. Run when the ledger wakes the app (every 15 minutes), after the
// due-date reminders so today's reminder is in a daily summary. Each member on a summary gets at
// most one per local day (Mondays for weekly), soon after REMINDER_HOUR in their time zone, listing
// their unread inbox items since the last summary, only for the kinds they want emails about.
import { DIGEST_MAX_ITEMS, deliveryOf, digestDue, normalizePolicy, renderEmail, wants } from "@/lib/notify";
import { reason, unsubscribeLink } from "@/lib/notify.server";

const MAX_MEMBERS = 5000;
const MAX_FAILURES_A_DAY = 3;

export async function runDigestSweep({ entities, send, appUrl, now = Date.now() }) {
  const summary = { due: 0, emails: 0, empty: 0, failed: 0 };
  // Members who chose a summary themselves, plus members of workspaces whose default is a summary.
  const chosen = await entities.Membership.filter({ status: "active", email_delivery: { $in: ["daily", "weekly"] } }, "-created_date", MAX_MEMBERS);
  const defaulting = await entities.Workspace.filter({ default_email_delivery: { $in: ["daily", "weekly"] } }, "-created_date", 1000).catch(() => []);
  const workspaces = new Map(defaulting.map((w) => [w.id, w]));
  const members = [...chosen];
  for (const w of defaulting) {
    const all = await entities.Membership.filter({ tenant_id: w.id, status: "active" }, "-created_date", 500).catch(() => []);
    members.push(...all.filter((m) => !m.email_delivery));
  }
  for (const m of members) {
    try {
      if (!workspaces.has(m.tenant_id)) workspaces.set(m.tenant_id, await entities.Workspace.get(m.tenant_id).catch(() => null));
      const workspace = workspaces.get(m.tenant_id);
      const policy = workspace?.notification_policy ?? null;
      const date = digestDue(m, now, policy);
      if (!date) continue;
      summary.due += 1;
      if (!workspace || workspace.status === "closed") continue;

      const period = deliveryOf(m, policy);
      // From the last summary, or from when the member (or, on the default, the workspace) chose one;
      // otherwise look back a week at most.
      const starts = [m.digest_last_at, m.email_delivery ? null : normalizePolicy(policy).delivery_since].filter(Boolean).sort();
      const since = starts.at(-1) ?? new Date(now - 7 * 864e5).toISOString();
      const unread = await entities.InboxItem.filter({ tenant_id: m.tenant_id, user_email: m.user_email, read: false }, "-last_at", 200);
      const fresh = unread.filter((i) => i.read === false && i.last_at > since && wants(m, i.kind, policy));
      if (!fresh.length) {
        // Nothing new: don't look again until tomorrow, but keep the window open from the last summary.
        await entities.Membership.update(m.id, { digest_last_date: date });
        summary.empty += 1;
        continue;
      }

      const items = fresh.slice(0, DIGEST_MAX_ITEMS).map((i) => ({ title: i.title, body: i.body ?? "" }));
      const { subject, html, text } = renderEmail("digest", {
        tenantId: m.tenant_id, workspaceName: workspace.name, period, items, more: fresh.length - items.length,
      }, { appUrl, unsubscribeUrl: await unsubscribeLink(entities, m, appUrl, "all") });
      const record = { tenant_id: m.tenant_id, recipient_email: m.user_email, kind: "digest", channel: "email", ref_id: date };
      try {
        await send({ to: m.user_email, subject, html, text, from_name: "Advarix Studio" });
        await entities.Membership.update(m.id, { digest_last_date: date, digest_last_at: new Date(now).toISOString() });
        await entities.EmailNotification.create({ ...record, status: "sent" }).catch(() => null);
        summary.emails += 1;
      } catch (error) {
        summary.failed += 1;
        console.error("summary email failed", reason(error));
        await entities.EmailNotification.create({ ...record, status: "failed", error: reason(error) }).catch(() => null);
        // Try again next sweep, but give up for the day after a few failures; the items stay for tomorrow.
        const failures = await entities.EmailNotification.filter({ tenant_id: m.tenant_id, recipient_email: m.user_email, kind: "digest", ref_id: date, status: "failed" }, "-created_date", MAX_FAILURES_A_DAY);
        if (failures.length >= MAX_FAILURES_A_DAY) await entities.Membership.update(m.id, { digest_last_date: date }).catch(() => null);
      }
    } catch (error) {
      summary.failed += 1;
      console.error("summary skipped", reason(error));
    }
  }
  return summary;
}
