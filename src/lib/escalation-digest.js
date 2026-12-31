// The escalation summary email for owners and admins: once a day or once a week, what the workspace's
// escalation rules flagged and which escalated tasks are still stuck. Each owner or admin chooses it for
// themselves (Membership.escalation_digest). Pure: shared by the sweep, the settings and tests.
import { lateLabel } from "@/lib/escalation";
import { escalationHistory } from "@/lib/escalation-history";
import { REMINDER_HOUR, isQuiet, localClock, normalizePolicy } from "@/lib/notify";

export const ESCALATION_DIGEST = {
  off: { label: "Off" },
  daily: { label: "Daily", help: `Around ${REMINDER_HOUR}:00 your time, covering the last day.` },
  weekly: { label: "Weekly", help: `Mondays around ${REMINDER_HOUR}:00 your time, covering the last week.` },
};
/** Escalated tasks from this far back still count as "still open" if nobody has acted on them. */
export const STILL_OPEN_DAYS = 30;
export const DIGEST_OPEN_ITEMS = 10;
const DAY = 864e5;

export const digestModeOf = (membership) => (ESCALATION_DIGEST[membership?.escalation_digest] ? membership.escalation_digest : "off");
const canGet = (membership) => membership?.status === "active" && (membership.role === "owner" || membership.role === "admin");

/** The local date an escalation summary is due for this member right now, or null. */
export function escalationDigestDue(membership, policy, now = Date.now()) {
  const mode = digestModeOf(membership);
  if (mode === "off" || !canGet(membership) || !normalizePolicy(policy).email) return null;
  if (isQuiet(membership, policy, now)) return null; // waits for quiet hours to end
  const clock = localClock(now, membership.reminder_timezone);
  if (clock.hour < REMINDER_HOUR) return null;
  if (mode === "weekly" && new Date(`${clock.date}T00:00:00Z`).getUTCDay() !== 1) return null;
  return membership.escalation_digest_last_date === clock.date ? null : clock.date;
}

/** From the last summary (or a day or week ago), never more than one period back. */
export function digestSince(membership, now = Date.now()) {
  const span = (digestModeOf(membership) === "weekly" ? 7 : 1) * DAY;
  const floor = new Date(now - span).toISOString();
  const last = membership?.escalation_digest_last_at;
  return last && last > floor ? last : floor;
}

/**
 * What goes in one summary. `events`: EscalationEvent records from the last STILL_OPEN_DAYS days.
 * `since`: the start of this summary's period. Returns null when there's nothing to report.
 */
export function escalationDigestData({ events, tasks, rules, since, now = Date.now() }) {
  const h = escalationHistory({ events, tasks, rules });
  const fresh = h.rows.filter((r) => r.at >= since);
  // Tasks escalated in the last 30 days that are still open as escalated, most overdue first, once each.
  const seen = new Map();
  for (const r of h.rows) {
    if (r.status !== "open") continue;
    const task = tasks.get(r.taskId);
    const late = task?.due_date ? Math.round((Date.parse(new Date(now).toISOString().slice(0, 10)) - Date.parse(task.due_date)) / DAY) : null;
    const prior = seen.get(r.taskId);
    if (prior) { prior.times += 1; continue; }
    seen.set(r.taskId, { title: r.taskTitle, projectName: r.projectName, projectId: r.projectId, assigned: Boolean(task?.assignee_email), late, times: 1 });
  }
  const stillOpen = [...seen.values()].sort((a, b) => (b.late ?? -99) - (a.late ?? -99) || a.title.localeCompare(b.title));
  if (!fresh.length && !stillOpen.length) return null;
  const rulesHit = new Map();
  for (const r of fresh) {
    if (!rulesHit.has(r.ruleId)) rulesHit.set(r.ruleId, { name: r.ruleName, fired: 0, resolved: 0 });
    const x = rulesHit.get(r.ruleId);
    x.fired += 1;
    if (r.status === "done" || r.status === "assigned") x.resolved += 1;
  }
  return {
    totals: {
      escalations: fresh.length,
      tasks: new Set(fresh.map((r) => r.taskId)).size,
      resolved: fresh.filter((r) => r.status === "done" || r.status === "assigned").length,
      nobody: fresh.filter((r) => r.nobody).length,
      failed: fresh.reduce((n, r) => n + r.failed, 0),
      stillOpen: stillOpen.length,
    },
    rules: [...rulesHit.values()].sort((a, b) => b.fired - a.fired || a.name.localeCompare(b.name)),
    stillOpen: stillOpen.slice(0, DIGEST_OPEN_ITEMS).map((t) => ({
      ...t,
      detail: [t.late == null ? null : lateLabel(t.late), t.projectName, t.assigned ? null : "no one assigned", t.times > 1 ? `escalated ${t.times} times` : null].filter(Boolean).join(" · "),
    })),
    more: Math.max(0, stillOpen.length - DIGEST_OPEN_ITEMS),
  };
}
