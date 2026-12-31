// What a workspace's escalation rules would flag right now: counts only, for the rules page. Server only.
import { candidateTasks, planEscalations } from "@/lib/escalation.server";
import { utcDay } from "@/lib/escalation";

export async function escalationPreview({ entities, workspace, rules, members, now = Date.now() }) {
  const today = utcDay(now);
  const tasks = await candidateTasks(entities, workspace.id, today);
  const projectIds = [...new Set(tasks.map((t) => t.project_id))];
  const projects = new Map((await Promise.all(projectIds.map((p) => entities.Project.get(p).catch(() => null))))
    .filter((p) => p && p.tenant_id === workspace.id).map((p) => [p.id, p]));
  const plan = planEscalations({ rules: rules.map((r) => ({ ...r, enabled: true })), tasks, members, projects, today });
  return Object.fromEntries(rules.map((r) => {
    const mine = plan.filter((p) => p.rule.id === r.id);
    return [r.id, { tasks: mine.length, people: new Set(mine.flatMap((p) => p.to)).size, nobody: mine.filter((p) => !p.to.length).length }];
  }));
}
