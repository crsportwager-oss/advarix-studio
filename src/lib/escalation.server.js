// Automatic escalation: every 15 minutes (with the reminder run), find tasks that have waited longer than a
// workspace's escalation rules allow and notify the people each rule names. Each person gets at most one
// escalation per sweep listing every task flagged for them; each rule fires once per task and due date.
import { ESCALATION_LIMITS, addDaysUtc, cleanRules, lateLabel, ruleMatch, ruleRecipients, utcDay } from "@/lib/escalation";
import { readVapid, sendNotifications } from "@/lib/notify.server";
import { normalizeEmail } from "@/lib/workspace.server";
import { isLiveWorkspace } from "@/lib/workspace-deletion";

const MAX_TASKS = 2000;
const MAX_WORKSPACES = 500;

/** Open tasks in a workspace that any rule could flag today. */
export async function candidateTasks(entities, tenantId, today) {
  return entities.Task.filter(
    { tenant_id: tenantId, status: { $in: ["open", "in_progress"] }, due_date: { $gte: addDaysUtc(today, -ESCALATION_LIMITS.lookbackDays), $lte: addDaysUtc(today, 14) } },
    "due_date", MAX_TASKS,
  );
}

/** What each rule flags in this workspace now: per rule, the matching tasks and who they go to. */
export function planEscalations({ rules, tasks, members, projects, today }) {
  const plan = [];
  for (const rule of rules) {
    if (!rule.enabled) continue;
    for (const task of tasks) {
      const project = projects.get(task.project_id);
      if (!project || project.status === "archived") continue;
      const match = ruleMatch(rule, task, today);
      if (!match) continue;
      plan.push({ rule, task, project, key: match.key, late: match.late, to: ruleRecipients(rule, task, members) });
    }
  }
  return plan;
}

/** The history record for one rule firing for one task: counts of how it reached the people named, no names. */
export function escalationEvent(tenantId, p, results) {
  const count = (f) => results.filter(f).length;
  return {
    tenant_id: tenantId, rule_id: p.rule.id, rule_name: p.rule.name || "", trigger: p.rule.trigger, after: p.rule.after,
    task_id: p.task.id, task_title: String(p.task.title ?? "").slice(0, 200), project_id: p.project.id, project_name: String(p.project.name ?? "").slice(0, 120),
    due_date: p.task.due_date, days_late: p.late, assigned: Boolean(p.task.assignee_email),
    notified: p.to.length,
    inboxed: count((r) => r.inboxed > 0),
    emailed: count((r) => r.sent > 0),
    pushed: count((r) => r.pushed > 0),
    waiting: count((r) => r.quieted > 0 || r.held > 0),
    turned_off: count((r) => r.skipped > 0 && !r.sent && !r.held && !r.quieted && !r.failed),
    failed: count((r) => r.failed > 0),
  };
}

/** History older than a year is removed, a few hundred records per run. */
export async function pruneEscalationEvents(entities, now = Date.now()) {
  const old = await entities.EscalationEvent.filter({ created_date: { $lt: new Date(now - 365 * 864e5).toISOString() } }, "created_date", 200).catch(() => []);
  await Promise.all(old.map((e) => entities.EscalationEvent.delete(e.id).catch(() => null)));
  return old.length;
}

export async function runEscalationSweep({ entities, send, appUrl, now = Date.now(), vapid, pushFetch }) {
  const summary = { workspaces: 0, tasks: 0, people: 0, emails: 0, pushes: 0, inboxed: 0, skipped: 0, failed: 0, pruned: 0 };
  summary.pruned = await pruneEscalationEvents(entities, now);
  const workspaces = await entities.Workspace.filter({ escalations_on: true }, "-updated_date", MAX_WORKSPACES);
  if (!workspaces.length) return summary;
  const today = utcDay(now);
  const push = vapid === undefined ? await readVapid().catch(() => null) : vapid;

  for (const workspace of workspaces) {
    if (!isLiveWorkspace(workspace)) continue;
    const rules = cleanRules(workspace.escalation_rules);
    if (!rules.some((r) => r.enabled)) continue;
    summary.workspaces += 1;
    const tasks = await candidateTasks(entities, workspace.id, today);
    if (!tasks.length) continue;
    const members = await entities.Membership.filter({ tenant_id: workspace.id, status: "active" }, "-created_date", 500);
    const projectIds = [...new Set(tasks.map((t) => t.project_id))];
    const projects = new Map((await Promise.all(projectIds.map((p) => entities.Project.get(p).catch(() => null))))
      .filter((p) => p && p.tenant_id === workspace.id).map((p) => [p.id, p]));
    const plan = planEscalations({ rules, tasks, members, projects, today });
    if (!plan.length) continue;

    // Group by person, so each gets one notification listing everything flagged for them.
    const byPerson = new Map();
    for (const p of plan) {
      for (const email of p.to) {
        if (!byPerson.has(email)) byPerson.set(email, []);
        byPerson.get(email).push(p);
      }
    }
    const delivered = new Map(); // task id -> keys that reached everyone they were meant for
    const reached = new Set(); // task|key pairs that reached at least one person
    const outcomes = new Map(); // email -> that person's delivery result this run
    const ref = `escalation:${new Date(now).toISOString().slice(0, 16)}`;
    for (const [email, theirs] of byPerson) {
      // One line per task, even if two rules flag it.
      const seen = new Set();
      const items = [];
      for (const p of theirs.sort((a, b) => b.late - a.late || String(a.task.title).localeCompare(String(b.task.title)))) {
        if (seen.has(p.task.id)) continue;
        seen.add(p.task.id);
        items.push({ title: p.task.title, detail: lateLabel(p.late), projectName: p.project.name, projectId: p.project.id, assignee: p.task.assignee_email ? normalizeEmail(p.task.assignee_email) : null, rule: p.rule.name || null });
      }
      summary.people += 1;
      const result = await sendNotifications({
        entities, send, appUrl, tenantId: workspace.id, kind: "escalation", recipients: [email], ref, now, vapid: push, ...(pushFetch ? { pushFetch } : {}),
        data: { workspaceName: workspace.name, items: items.slice(0, ESCALATION_LIMITS.itemsPerEmail * 5) },
      });
      outcomes.set(email, result);
      summary.emails += result.sent;
      summary.pushes += result.pushed;
      summary.inboxed += result.inboxed;
      summary.skipped += result.skipped;
      summary.failed += result.failed;
      // Reaching anyone (inbox, email or push) settles it; tried again next sweep only if it reached nobody,
      // so people who got it aren't sent it twice. Failed emails are recorded as usual.
      if (result.inboxed || result.sent || result.pushed) theirs.forEach((p) => reached.add(`${p.task.id}|${p.key}`));
    }
    const events = [];
    for (const p of plan) {
      if (p.to.length && !reached.has(`${p.task.id}|${p.key}`)) continue;
      events.push(escalationEvent(workspace.id, p, p.to.map((e) => outcomes.get(e)).filter(Boolean)));
      if (!delivered.has(p.task.id)) delivered.set(p.task.id, { task: p.task, keys: [] });
      delivered.get(p.task.id).keys.push(p.key);
    }
    // Mark every flagged task, including ones whose rule had nobody to notify, so they aren't checked again for this due date.
    await Promise.all([...delivered.values()].map(({ task, keys }) => entities.Task.update(task.id, {
      escalations_sent: [...(task.escalations_sent ?? []), ...keys].slice(-40),
    }).catch(() => null)));
    summary.tasks += delivered.size;
    // History for admins (counts only). Best effort: a failure here never re-sends anything.
    await Promise.all(events.map((e) => entities.EscalationEvent.create(e).catch(() => null)));
  }
  return summary;
}
