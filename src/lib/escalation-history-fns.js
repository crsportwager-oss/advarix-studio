// Escalation history for a workspace's owners and admins.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { logActivity } from "@/lib/activity.server";
import { requireUser } from "@/lib/auth-middleware";
import { cleanRules } from "@/lib/escalation";
import { HISTORY_MAX, HISTORY_RANGES, escalationHistory } from "@/lib/escalation-history";
import { readAll } from "@/lib/entity-pages.server";
import { CAN, requireWorkspaceRole } from "@/lib/workspace.server";

const id = z.string().min(1).max(64);

export const getEscalationHistory = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, days: z.coerce.number().refine((d) => Object.keys(HISTORY_RANGES).map(Number).includes(d), "Choose a range.") }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.manageWorkspace);
    const since = new Date(Date.now() - data.days * 864e5).toISOString();
    const read = await readAll(entities.EscalationEvent, { tenant_id: workspace.id, created_date: { $gte: since } }, "-created_date", HISTORY_MAX);
    const events = read.items.filter((e) => e.tenant_id === workspace.id);
    // Where each task stands now, read in batches. A task that can't be found was deleted.
    const ids = [...new Set(events.map((e) => e.task_id))];
    const tasks = new Map();
    for (let i = 0; i < ids.length; i += 25) {
      const found = await Promise.all(ids.slice(i, i + 25).map((t) => entities.Task.get(t).catch(() => null)));
      for (const t of found) if (t && t.tenant_id === workspace.id) tasks.set(t.id, t);
    }
    return { ...escalationHistory({ events, tasks, rules: cleanRules(workspace.escalation_rules) }), partial: read.more };
  });

/** Recorded in the activity log when an admin downloads the history. */
export const logEscalationHistoryExport = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, days: z.number().int(), rows: z.number().int().min(0).max(HISTORY_MAX) }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.manageWorkspace);
    await logActivity({ context, entities, tenantId: workspace.id, action: "workspace.escalation_history_export", target: { type: "workspace", id: workspace.id, name: workspace.name }, detail: { range: HISTORY_RANGES[data.days] ?? `${data.days} days`, rows: data.rows } });
    return { ok: true };
  });
