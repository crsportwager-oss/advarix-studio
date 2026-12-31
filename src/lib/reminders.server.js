// Due-date reminders, by email and push. Runs when the ledger wakes the app (see services/ledger/src/appTicker.ts),
// every 15 minutes. Each assignee gets at most one email per sweep listing their tasks that are due
// tomorrow, due today, or were due yesterday, once their local time has passed REMINDER_HOUR. Each
// reminder is sent once per task and due date; moving the due date starts them again.
import { REMINDER_HOUR, addDays, isQuiet, localClock, reminderKey, reminderStage } from "@/lib/notify";
import { pruneInbox } from "@/lib/inbox.server";
import { readVapid, sendNotifications } from "@/lib/notify.server";
import { normalizeEmail } from "@/lib/workspace.server";
import { isLiveWorkspace } from "@/lib/workspace-deletion";

const MAX_TASKS = 5000;

export async function runReminderSweep({ entities, send, appUrl, now = Date.now(), vapid, pushFetch }) {
  const summary = { tasks: 0, people: 0, emails: 0, pushes: 0, inboxed: 0, skipped: 0, failed: 0, pruned: 0 };
  summary.pruned = await pruneInbox(entities, now);
  // Every time zone is within a day and a bit of UTC, so this window covers all reminder stages.
  const utcToday = new Date(now).toISOString().slice(0, 10);
  const tasks = await entities.Task.filter(
    { status: { $in: ["open", "in_progress"] }, due_date: { $gte: addDays(utcToday, -2), $lte: addDays(utcToday, 2) } },
    "due_date", MAX_TASKS,
  );
  const assigned = tasks.filter((t) => t.assignee_email && t.due_date && t.tenant_id);
  summary.tasks = assigned.length;
  if (!assigned.length) return summary;
  const push = vapid === undefined ? await readVapid().catch(() => null) : vapid; // read once per sweep

  const byTenant = new Map();
  for (const t of assigned) {
    if (!byTenant.has(t.tenant_id)) byTenant.set(t.tenant_id, []);
    byTenant.get(t.tenant_id).push(t);
  }

  for (const [tenantId, list] of byTenant) {
    const workspace = await entities.Workspace.get(tenantId).catch(() => null);
    if (!isLiveWorkspace(workspace)) continue;
    const members = await entities.Membership.filter({ tenant_id: tenantId, status: "active" }, "-created_date", 500);
    const projectIds = [...new Set(list.map((t) => t.project_id))];
    const projects = new Map((await Promise.all(projectIds.map((p) => entities.Project.get(p).catch(() => null))))
      .filter((p) => p && p.tenant_id === tenantId).map((p) => [p.id, p]));

    const byPerson = new Map();
    for (const t of list) {
      const email = normalizeEmail(t.assignee_email);
      if (!byPerson.has(email)) byPerson.set(email, []);
      byPerson.get(email).push(t);
    }

    for (const [email, theirs] of byPerson) {
      const member = members.find((m) => normalizeEmail(m.user_email) === email);
      // Everyone with due tasks gets the inbox item; email and push follow their choices.
      if (!member) continue;
      // During quiet hours the reminder waits; a later sweep sends it once they end.
      if (isQuiet(member, workspace.notification_policy, now)) continue;
      const clock = localClock(now, member.reminder_timezone);
      if (clock.hour < REMINDER_HOUR) continue;
      const due = theirs
        .filter((t) => { const p = projects.get(t.project_id); return p && p.status !== "archived"; })
        .map((t) => ({ task: t, stage: reminderStage(t.due_date, clock.date) }))
        .filter(({ task, stage }) => stage && !(task.reminders_sent ?? []).includes(reminderKey(task.due_date, stage)));
      if (!due.length) continue;
      summary.people += 1;

      const order = { overdue: 0, today: 1, tomorrow: 2 };
      due.sort((a, b) => order[a.stage] - order[b.stage] || String(a.task.title).localeCompare(String(b.task.title)));
      const result = await sendNotifications({
        entities, send, appUrl, tenantId, kind: "due_reminder", recipients: [email], ref: clock.date, now, vapid: push, ...(pushFetch ? { pushFetch } : {}),
        data: { workspaceName: workspace.name, items: due.map(({ task, stage }) => ({ title: task.title, stage, projectName: projects.get(task.project_id)?.name })) },
      });
      summary.emails += result.sent;
      summary.pushes += result.pushed;
      summary.inboxed += result.inboxed;
      summary.skipped += result.skipped;
      summary.failed += result.failed;
      // Mark once delivered. A failed or held-back email is tried again next sweep (the inbox item is
      // replaced, not duplicated, because reminders for the same local date collapse).
      if ((result.sent || result.pushed || result.inboxed) && !result.failed && !result.held) {
        await Promise.all(due.map(({ task, stage }) => entities.Task.update(task.id, {
          reminders_sent: [...(task.reminders_sent ?? []), reminderKey(task.due_date, stage)].slice(-20),
        }).catch(() => null)));
      }
    }
  }
  return summary;
}
