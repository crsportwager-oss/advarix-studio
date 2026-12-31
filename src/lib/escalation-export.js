// Escalation exports for admins: every escalation, a daily summary, a per-rule summary, or the current
// rules, as CSV or JSON. No names or addresses: rules list how many specific people they name, not who.
// Pure: shared by the server function, the export dialog and tests.
import { toCsv } from "@/lib/activity";
import { ESCALATION_TRIGGERS, RECIPIENT_GROUPS, describeRule } from "@/lib/escalation";
import { STATUS_LABEL, escalationHistory } from "@/lib/escalation-history";
import { durationLabel } from "@/lib/notification-analytics";

export const ESCALATION_EXPORTS = {
  events: { label: "Every escalation", help: "One row per escalation: the rule, task, project, how late it was, how it reached people, and where the task stands now." },
  daily: { label: "Daily summary", help: "One row per day: escalations by kind of rule, people named, how they were reached, and how many tasks were done or assigned since." },
  rules: { label: "Summary by rule", help: "One row per rule: how often it fired, how often the task got done or assigned afterwards, and the typical time to done." },
  settings: { label: "Current rules", help: "The rules as they're set now: when each applies and who it notifies (how many specific people, not who)." },
};
export const ESCALATION_EXPORT_RANGES = { 30: "Last 30 days", 90: "Last 90 days", 365: "Last 12 months" };
export const ESCALATION_EXPORT_MAX = 5000;
/** History is kept for a year, so a custom range can't start earlier than this. */
export const EXPORT_LOOKBACK_DAYS = 366;

const DAY = 864e5;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const dayOf = (now) => new Date(now).toISOString().slice(0, 10);

/**
 * The time span to export, from a preset ({ days }) or custom dates ({ from, to }, inclusive, UTC).
 * Returns { from, to, since, until, label } or { error }.
 */
export function exportSpan(range, now = Date.now()) {
  const today = dayOf(now);
  if (range?.days != null) {
    if (!ESCALATION_EXPORT_RANGES[range.days]) return { error: "Choose a range." };
    const from = dayOf(now - (range.days - 1) * DAY);
    return { from, to: today, since: `${from}T00:00:00.000Z`, until: new Date(now + 1).toISOString(), label: ESCALATION_EXPORT_RANGES[range.days] };
  }
  const { from, to } = range ?? {};
  if (!ISO_DAY.test(from ?? "") || !ISO_DAY.test(to ?? "") || Number.isNaN(Date.parse(from)) || Number.isNaN(Date.parse(to))) return { error: "Choose a start and end date." };
  if (from > to) return { error: "The start date is after the end date." };
  if (to > today) return { error: "The end date can't be in the future." };
  if (from < dayOf(now - (EXPORT_LOOKBACK_DAYS - 1) * DAY)) return { error: "Escalation history is kept for a year. Choose a start date within the last 12 months." };
  return { from, to, since: `${from}T00:00:00.000Z`, until: new Date(Date.parse(`${to}T00:00:00Z`) + DAY).toISOString(), label: `${from} to ${to}` };
}

const resolvedStatus = (s) => s === "done" || s === "assigned";
const nowLabel = (r) => (r.status === "done" && r.doneAfterMinutes != null ? `Done ${durationLabel(r.doneAfterMinutes)} later` : STATUS_LABEL[r.status]);

/** Rows (objects) for one kind of export. `events` and `tasks` as for escalationHistory; `rules` are the current rules. */
export function exportRows(kind, { events = [], tasks = new Map(), rules = [], span }) {
  if (kind === "settings") {
    return rules.map((r, i) => ({
      rule: r.name || `Rule ${i + 1}`, on: r.enabled ? "Yes" : "No", when: ESCALATION_TRIGGERS[r.trigger]?.label ?? r.trigger, days: r.after,
      owners: r.notify.owners ? "Yes" : "No", admins: r.notify.admins ? "Yes" : "No", creator: r.notify.creator ? "Yes" : "No",
      specific_people: r.notify.members.length, summary: describeRule(r),
    }));
  }
  const h = escalationHistory({ events, tasks, rules });
  if (kind === "rules") {
    return h.byRule.map((b) => ({
      rule: b.name, deleted: b.deleted ? "Yes" : "No", when: ESCALATION_TRIGGERS[b.trigger]?.label ?? b.trigger,
      escalations: b.fired, done_or_assigned_since: b.resolved, share_done_or_assigned: b.fired ? `${Math.round((b.resolved / b.fired) * 100)}%` : "", typical_time_to_done: b.medianDone, reached_nobody: b.nobody,
    }));
  }
  if (kind === "daily") {
    const days = new Map();
    for (let d = Date.parse(`${span.from}T00:00:00Z`); d <= Date.parse(`${span.to}T00:00:00Z`); d += DAY) {
      const date = dayOf(d);
      days.set(date, { date, escalations: 0, overdue: 0, no_one_assigned: 0, people_named: 0, inbox: 0, email: 0, push: 0, held: 0, turned_off: 0, failed: 0, reached_nobody: 0, done_or_assigned_since: 0 });
    }
    for (const r of h.rows) {
      const d = days.get(r.at.slice(0, 10));
      if (!d) continue;
      d.escalations += 1;
      if (r.trigger === "task_overdue") d.overdue += 1;
      if (r.trigger === "task_unassigned") d.no_one_assigned += 1;
      d.people_named += r.notified; d.inbox += r.inboxed; d.email += r.emailed; d.push += r.pushed; d.held += r.waiting; d.turned_off += r.turnedOff; d.failed += r.failed;
      if (r.nobody) d.reached_nobody += 1;
      if (resolvedStatus(r.status)) d.done_or_assigned_since += 1;
    }
    return [...days.values()].reverse();
  }
  return h.rows.map((r) => ({
    date_utc: r.at.slice(0, 16).replace("T", " "), rule: r.ruleName, when: ESCALATION_TRIGGERS[r.trigger]?.label ?? r.trigger, task: r.taskTitle, project: r.projectName, how_late: r.late,
    people_named: r.notified, inbox: r.inboxed, email: r.emailed, push: r.pushed, held: r.waiting, turned_off: r.turnedOff, failed: r.failed, now: nowLabel(r),
  }));
}

const HEADINGS = {
  date_utc: "Date (UTC)", date: "Date (UTC)", rule: "Rule", on: "On", deleted: "Rule deleted", when: "When", days: "Days", task: "Task", project: "Project", how_late: "How late",
  people_named: "People named", inbox: "Inbox", email: "Email", push: "Push", held: "Held for later", turned_off: "Turned off", failed: "Failed", now: "Now",
  escalations: "Escalations", overdue: "Overdue", no_one_assigned: "No one assigned", reached_nobody: "Reached nobody", done_or_assigned_since: "Done or assigned since",
  share_done_or_assigned: "Share done or assigned", typical_time_to_done: "Typical time to done",
  owners: RECIPIENT_GROUPS.owners, admins: RECIPIENT_GROUPS.admins, creator: RECIPIENT_GROUPS.creator, specific_people: "Specific people (how many)", summary: "Summary",
};

/** The file's text: CSV (with formulas defused) or JSON. */
export function exportFile(kind, format, rows, { workspaceName, span, truncated = false, now = Date.now() }) {
  if (format === "json") {
    return JSON.stringify({
      workspace: workspaceName, export: ESCALATION_EXPORTS[kind].label, generated_at: new Date(now).toISOString(),
      ...(kind === "settings" ? {} : { from: span.from, to: span.to }), truncated, rows,
    }, null, 2);
  }
  const keys = rows.length ? Object.keys(rows[0]) : [];
  const head = keys.length ? keys.map((k) => HEADINGS[k] ?? k) : ["No rows"];
  return `\uFEFF${toCsv([head, ...rows.map((r) => keys.map((k) => r[k]))])}`;
}
