// Escalation analytics for admins: trends over time, how fast escalated tasks get done, which projects
// escalate most, and how escalations reach people. Counts and rates only, never who was told or who
// did the work. Pure: shared by the server function, the page and tests.
import { ESCALATION_TRIGGERS } from "@/lib/escalation";
import { outcomeOf } from "@/lib/escalation-history";
import { rangeDays } from "@/lib/notification-analytics";

export const ESCALATION_ANALYTICS_RANGES = { 7: "Last 7 days", 30: "Last 30 days", 90: "Last 90 days" };
/** Events read per request: the range and the one before it, for comparison. */
export const ESCALATION_ANALYTICS_MAX = 4000;

export const DONE_BUCKETS = [
  { key: "h1", label: "Within an hour", max: 60 },
  { key: "h4", label: "1–4 hours", max: 240 },
  { key: "d1", label: "4–24 hours", max: 1440 },
  { key: "d3", label: "1–3 days", max: 4320 },
  { key: "d7", label: "3–7 days", max: 10080 },
  { key: "more", label: "Over a week", max: Infinity },
];

const median = (list) => {
  if (!list.length) return null;
  const s = [...list].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const pct = (n, of) => (of ? Math.round((n / of) * 100) : null);
/** Change from the previous period as a whole percentage, or null when there's nothing to compare with. */
export const change = (now, before) => (before ? Math.round(((now - before) / before) * 100) : null);

function figures(rows) {
  const resolved = rows.filter((r) => r.status === "done" || r.status === "assigned").length;
  const times = rows.filter((r) => r.status === "done" && r.doneAfterMinutes != null).map((r) => r.doneAfterMinutes);
  return { escalations: rows.length, resolved, resolvedRate: pct(resolved, rows.length), medianDoneMinutes: median(times), times };
}

/**
 * `events`: EscalationEvent records from the start of the previous period (newest first or not).
 * `tasks`: current tasks by id. `days`: the range.
 */
export function escalationAnalytics({ events, tasks, days, now = Date.now() }) {
  const dates = rangeDays(days, now);
  const start = `${dates[0]}T00:00:00.000Z`;
  const prevStart = new Date(Date.parse(start) - days * 864e5).toISOString();
  const rows = events.map((e) => ({ e, ...outcomeOf(e, tasks.get(e.task_id)) }));
  const cur = rows.filter((r) => r.e.created_date >= start);
  const prev = rows.filter((r) => r.e.created_date >= prevStart && r.e.created_date < start);
  const c = figures(cur);
  const p = figures(prev);

  const daily = dates.map((date) => ({ date, task_overdue: 0, task_unassigned: 0 }));
  const index = new Map(dates.map((d, i) => [d, i]));
  for (const r of cur) {
    const d = daily[index.get(r.e.created_date.slice(0, 10))];
    if (d && r.e.trigger in ESCALATION_TRIGGERS) d[r.e.trigger] += 1;
  }

  const buckets = DONE_BUCKETS.map((b) => ({ key: b.key, label: b.label, count: 0 }));
  for (const t of c.times) buckets[DONE_BUCKETS.findIndex((b) => t < b.max)].count += 1;

  const projects = new Map();
  for (const r of cur) {
    const k = r.e.project_id || "none";
    if (!projects.has(k)) projects.set(k, { key: k, label: r.e.project_name || "Project", escalations: 0, resolved: 0 });
    const x = projects.get(k);
    x.escalations += 1;
    if (r.status === "done" || r.status === "assigned") x.resolved += 1;
  }

  const byTrigger = Object.entries(ESCALATION_TRIGGERS).map(([k, t]) => {
    const f = figures(cur.filter((r) => r.e.trigger === k));
    return { key: k, label: t.label, short: t.short, escalations: f.escalations, resolved: f.resolved, resolvedRate: f.resolvedRate, medianDoneMinutes: f.medianDoneMinutes };
  });

  const named = cur.reduce((n, r) => n + (r.e.notified ?? 0), 0);
  const sum = (k) => cur.reduce((n, r) => n + (r.e[k] ?? 0), 0);
  // Never more people reached a way than were named, so a share can't pass 100%.
  const reached = (k) => cur.reduce((n, r) => n + Math.min(r.e[k] ?? 0, r.e.notified ?? 0), 0);
  const reach = [
    { key: "inboxed", label: "In their inbox", count: reached("inboxed") },
    { key: "emailed", label: "By email", count: reached("emailed") },
    { key: "pushed", label: "By push", count: reached("pushed") },
    { key: "waiting", label: "Held for later", count: reached("waiting") },
    { key: "turned_off", label: "Turned off", count: reached("turned_off") },
  ].map((x) => ({ ...x, rate: pct(x.count, named) }));

  const perTask = new Map();
  for (const r of cur) perTask.set(r.e.task_id, (perTask.get(r.e.task_id) ?? 0) + 1);
  const overdue = cur.filter((r) => r.e.trigger === "task_overdue" && Number.isFinite(r.e.days_late));

  return {
    days,
    totals: {
      escalations: c.escalations, previous: p.escalations, change: change(c.escalations, p.escalations),
      resolvedRate: c.resolvedRate, previousResolvedRate: p.resolvedRate,
      medianDoneMinutes: c.medianDoneMinutes, previousMedianDoneMinutes: p.medianDoneMinutes,
      tasks: perTask.size, repeatTasks: [...perTask.values()].filter((n) => n > 1).length,
      nobody: cur.filter((r) => !r.e.notified).length,
      failed: sum("failed"),
      named,
      averageDaysLate: overdue.length ? Math.round((overdue.reduce((n, r) => n + r.e.days_late, 0) / overdue.length) * 10) / 10 : null,
      notDoneYet: cur.filter((r) => r.status !== "done").length,
    },
    daily,
    timeToDone: buckets,
    byTrigger,
    byProject: [...projects.values()].map((x) => ({ ...x, resolvedRate: pct(x.resolved, x.escalations) })).sort((a, b) => b.escalations - a.escalations || a.label.localeCompare(b.label)).slice(0, 8),
    reach,
  };
}
