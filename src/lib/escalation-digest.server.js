// Sends escalation summary emails, from the 15-minute run. Server only.
import { cleanRules } from "@/lib/escalation";
import { STILL_OPEN_DAYS, digestModeOf, digestSince, escalationDigestData, escalationDigestDue } from "@/lib/escalation-digest";
import { loadTasks } from "@/lib/escalation-tasks.server";
import { inertHtml } from "@/lib/digest-preview.server";
import { LIMITS, allowedByLimits, renderEmail } from "@/lib/notify";
import { reason, unsubscribeLink } from "@/lib/notify.server";
import { isLiveWorkspace } from "@/lib/workspace-deletion";

const MAX_MEMBERS = 2000;
const MAX_FAILURES_A_DAY = 3;

/** The workspace's escalation events from the last STILL_OPEN_DAYS days, with the tasks they're about. */
async function workspaceData(entities, workspace, now) {
  const since = new Date(now - STILL_OPEN_DAYS * 864e5).toISOString();
  const events = (await entities.EscalationEvent.filter({ tenant_id: workspace.id, created_date: { $gte: since } }, "-created_date", 2000)).filter((e) => e.tenant_id === workspace.id);
  const tasks = await loadTasks(entities, workspace.id, events.map((e) => e.task_id));
  return { events, tasks, rules: cleanRules(workspace.escalation_rules) };
}

/** Subject, HTML and text of one member's summary now, or null when there's nothing to report. */
export async function buildEscalationDigest({ entities, workspace, membership, appUrl, now = Date.now(), period, data, unsubscribeUrl = null }) {
  const { events, tasks, rules } = data ?? await workspaceData(entities, workspace, now);
  const mode = period ?? digestModeOf(membership);
  const since = digestSince({ ...membership, escalation_digest: mode }, now);
  const content = escalationDigestData({ events, tasks, rules, since, now });
  if (!content) return null;
  return renderEmail("escalation_digest", { tenantId: workspace.id, workspaceName: workspace.name, period: mode, ...content }, { appUrl, unsubscribeUrl });
}

export async function previewEscalationDigestEmail({ entities, workspace, membership, appUrl, period, now = Date.now() }) {
  const email = await buildEscalationDigest({ entities, workspace, membership, appUrl, now, period, unsubscribeUrl: appUrl ? `${appUrl}/unsubscribe-link-appears-here` : null });
  return email ? { subject: email.subject, html: inertHtml(email.html), text: email.text, empty: false } : { empty: true };
}

export async function runEscalationDigests({ entities, send, appUrl, now = Date.now() }) {
  const summary = { due: 0, emails: 0, empty: 0, failed: 0 };
  const members = await entities.Membership.filter({ status: "active", escalation_digest: { $in: ["daily", "weekly"] } }, "-created_date", MAX_MEMBERS);
  const workspaces = new Map();
  const data = new Map();
  for (const m of members) {
    try {
      if (!workspaces.has(m.tenant_id)) workspaces.set(m.tenant_id, await entities.Workspace.get(m.tenant_id).catch(() => null));
      const workspace = workspaces.get(m.tenant_id);
      if (!isLiveWorkspace(workspace)) continue;
      const date = escalationDigestDue(m, workspace.notification_policy, now);
      if (!date) continue;
      summary.due += 1;
      if (!data.has(workspace.id)) data.set(workspace.id, await workspaceData(entities, workspace, now));
      const unsubscribeUrl = await unsubscribeLink(entities, m, appUrl, "escalation_digest");
      const email = await buildEscalationDigest({ entities, workspace, membership: m, appUrl, now, data: data.get(workspace.id), unsubscribeUrl });
      if (!email) {
        // Nothing to report: skip today, and keep the period open from the last summary.
        await entities.Membership.update(m.id, { escalation_digest_last_date: date });
        summary.empty += 1;
        continue;
      }
      const history = await entities.EmailNotification.filter({ tenant_id: m.tenant_id, recipient_email: m.user_email }, "-created_date", LIMITS.perDay * 2);
      if (!allowedByLimits({ kind: "escalation_digest", ref: date, history, now }).ok) continue; // over the daily limit: tried again later
      const record = { tenant_id: m.tenant_id, recipient_email: m.user_email, kind: "escalation_digest", channel: "email", ref_id: date };
      try {
        await send({ to: m.user_email, subject: email.subject, html: email.html, text: email.text, from_name: "Advarix Studio" });
        await entities.Membership.update(m.id, { escalation_digest_last_date: date, escalation_digest_last_at: new Date(now).toISOString() });
        await entities.EmailNotification.create({ ...record, status: "sent" }).catch(() => null);
        summary.emails += 1;
      } catch (error) {
        summary.failed += 1;
        console.error("escalation summary failed", reason(error));
        await entities.EmailNotification.create({ ...record, status: "failed", error: reason(error) }).catch(() => null);
        // Tried again next run, up to a few times a day.
        const failures = await entities.EmailNotification.filter({ tenant_id: m.tenant_id, recipient_email: m.user_email, kind: "escalation_digest", ref_id: date, status: "failed" }, "-created_date", MAX_FAILURES_A_DAY);
        if (failures.length >= MAX_FAILURES_A_DAY) await entities.Membership.update(m.id, { escalation_digest_last_date: date }).catch(() => null);
      }
    } catch (error) {
      summary.failed += 1;
      console.error("escalation summary skipped", reason(error));
    }
  }
  return summary;
}
