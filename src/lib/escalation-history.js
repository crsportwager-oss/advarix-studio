// Escalation history for admins: what fired, for which tasks, how it was delivered, and whether the task
// got done afterwards. Counts only, never who was told. Pure: shared by the server function, the page and tests.
import { toCsv } from "@/lib/activity";
import { ESCALATION_TRIGGERS, lateLabel } from "@/lib/escalation";
import { durationLabel } from "@/lib/notification-analytics";

export const HISTORY_RANGES = { 7: "Last 7 days", 30: "Last 30 days", 90: "Last 90 days", 365: "Last 12 months" };
export const HISTORY_MAX = 2000;

const median = (list) => {
  if (!list.length) return null;
  const s = [...list].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};

/** Where a task stands now, compared with when it was escalated. */
export function outcomeOf(event, task) {
  if (!task) return { status: "gone", doneAfterMinutes: null };
  if (task.status === "done" || task.completed_at) {
    const done = Date.parse(task.completed_at ?? "");
    const at = Date.parse(event.created_date);
    if (Number.isFinite(done) && Number.isFinite(at)) return done >= at ? { status: "done", doneAfterMinutes: Math.round((done - at) / 60000) } : { status: "done", doneAfterMinutes: 0 };
    return { status: "done", doneAfterMinutes: null };
  }
  if (task.due_date && event.due_date && task.due_date !== event.due_date) return { status: "rescheduled", doneAfterMinutes: null };
  if (!event.assigned && task.assignee_email) return { status: "assigned", doneAfterMinutes: null };
  return { status: "open", doneAfterMinutes: null };
}

export const STATUS_LABEL = { done: "Done since", assigned: "Assigned since", rescheduled: "Due date moved", open: "Still open", gone: "Task deleted" };

/**
 * `events`: EscalationEvent records, newest first. `tasks`: the current tasks they're about, by id.
 * `rules`: the workspace's current rules, for current names (a rule deleted since keeps its old name).
 */
export function escalationHistory({ events, tasks, rules = [] }) {
  const ruleName = (e) => rules.find((r) => r.id === e.rule_id)?.name || e.rule_name || ESCALATION_TRIGGERS[e.trigger]?.label || "Rule";
  const rows = events.map((e) => {
    const outcome = outcomeOf(e, tasks.get(e.task_id));
    return {
      id: e.id, at: e.created_date, ruleId: e.rule_id, ruleName: ruleName(e), ruleDeleted: !rules.some((r) => r.id === e.rule_id), trigger: e.trigger,
      taskId: e.task_id, taskTitle: e.task_title || "Untitled task", projectId: e.project_id, projectName: e.project_name || "Project",
      late: lateLabel(e.days_late ?? 0), assigned: Boolean(e.assigned),
      notified: e.notified ?? 0, inboxed: e.inboxed ?? 0, emailed: e.emailed ?? 0, pushed: e.pushed ?? 0, waiting: e.waiting ?? 0, turnedOff: e.turned_off ?? 0, failed: e.failed ?? 0,
      nobody: !e.notified, ...outcome,
    };
  });
  const sum = (f) => rows.reduce((n, r) => n + f(r), 0);
  const resolved = (r) => r.status === "done" || r.status === "assigned";
  const doneTimes = rows.filter((r) => r.status === "done" && r.doneAfterMinutes != null).map((r) => r.doneAfterMinutes);
  const byRule = new Map();
  for (const r of rows) {
    if (!byRule.has(r.ruleId)) byRule.set(r.ruleId, { ruleId: r.ruleId, name: r.ruleName, deleted: r.ruleDeleted, trigger: r.trigger, fired: 0, resolved: 0, nobody: 0, times: [] });
    const b = byRule.get(r.ruleId);
    b.fired += 1;
    if (resolved(r)) b.resolved += 1;
    if (r.nobody) b.nobody += 1;
    if (r.status === "done" && r.doneAfterMinutes != null) b.times.push(r.doneAfterMinutes);
  }
  return {
    summary: {
      escalations: rows.length,
      tasks: new Set(rows.map((r) => r.taskId)).size,
      notified: sum((r) => r.notified),
      nobody: rows.filter((r) => r.nobody).length,
      resolved: rows.filter(resolved).length,
      open: rows.filter((r) => r.status === "open").length,
      failed: sum((r) => r.failed),
      medianDone: durationLabel(median(doneTimes)),
    },
    byRule: [...byRule.values()].map(({ times, ...b }) => ({ ...b, medianDone: durationLabel(median(times)) })).sort((a, b) => b.fired - a.fired || a.name.localeCompare(b.name)),
    rows,
  };
}

/** The history as CSV: no names or addresses, just what's on screen. */
export function historyCsv(rows) {
  const head = ["Date (UTC)", "Rule", "When", "Task", "Project", "How late", "People named", "Inbox", "Email", "Push", "Waiting", "Turned off", "Failed", "Now"];
  const body = rows.map((r) => [r.at.slice(0, 16).replace("T", " "), r.ruleName, ESCALATION_TRIGGERS[r.trigger]?.label ?? r.trigger, r.taskTitle, r.projectName, r.late, r.notified, r.inboxed, r.emailed, r.pushed, r.waiting, r.turnedOff, r.failed,
    r.status === "done" && r.doneAfterMinutes != null ? `Done ${durationLabel(r.doneAfterMinutes)} later` : STATUS_LABEL[r.status]]);
  return `\uFEFF${toCsv([head, ...body])}`;
}
