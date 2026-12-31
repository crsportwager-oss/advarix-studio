// Escalation history and analytics for a workspace's owners and admins.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { logActivity } from "@/lib/activity.server";
import { requireUser } from "@/lib/auth-middleware";
import { cleanRules } from "@/lib/escalation";
import { ESCALATION_EXPORTS, ESCALATION_EXPORT_MAX, exportFile, exportRows, exportSpan } from "@/lib/escalation-export";
import { ESCALATION_ANALYTICS_MAX, ESCALATION_ANALYTICS_RANGES, escalationAnalytics } from "@/lib/escalation-analytics";
import { HISTORY_MAX, HISTORY_RANGES, escalationHistory } from "@/lib/escalation-history";
import { readAll } from "@/lib/entity-pages.server";
import { loadTasks } from "@/lib/escalation-tasks.server";
import { exportFilename } from "@/lib/notification-export";
import { AccessError, CAN, requireWorkspaceRole } from "@/lib/workspace.server";

const id = z.string().min(1).max(64);

export const getEscalationHistory = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, days: z.coerce.number().refine((d) => Object.keys(HISTORY_RANGES).map(Number).includes(d), "Choose a range.") }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.manageWorkspace);
    const since = new Date(Date.now() - data.days * 864e5).toISOString();
    const read = await readAll(entities.EscalationEvent, { tenant_id: workspace.id, created_date: { $gte: since } }, "-created_date", HISTORY_MAX);
    const events = read.items.filter((e) => e.tenant_id === workspace.id);
    const tasks = await loadTasks(entities, workspace.id, events.map((e) => e.task_id));
    return { ...escalationHistory({ events, tasks, rules: cleanRules(workspace.escalation_rules) }), partial: read.more };
  });

/** A file of escalations for owners and admins, built on the server. Recorded in the activity log. */
export const exportEscalations = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({
    tenantId: id,
    kind: z.enum(Object.keys(ESCALATION_EXPORTS)),
    format: z.enum(["csv", "json"]),
    range: z.union([z.object({ days: z.number().int() }), z.object({ from: z.string().max(10), to: z.string().max(10) })]),
  }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.manageWorkspace);
    const now = Date.now();
    const rules = cleanRules(workspace.escalation_rules);
    let span = null;
    let events = [];
    let tasks = new Map();
    let truncated = false;
    if (data.kind !== "settings") {
      span = exportSpan(data.range, now);
      if (span.error) throw new AccessError(span.error, 400);
      const read = await readAll(entities.EscalationEvent, { tenant_id: workspace.id, created_date: { $gte: span.since, $lt: span.until } }, "-created_date", ESCALATION_EXPORT_MAX);
      events = read.items.filter((e) => e.tenant_id === workspace.id && e.created_date >= span.since && e.created_date < span.until);
      truncated = read.more;
      tasks = await loadTasks(entities, workspace.id, events.map((e) => e.task_id));
    }
    const rows = exportRows(data.kind, { events, tasks, rules, span });
    await logActivity({
      context, entities, tenantId: workspace.id, action: "workspace.escalation_export", target: { type: "workspace", id: workspace.id, name: workspace.name },
      detail: { what: ESCALATION_EXPORTS[data.kind].label, format: data.format.toUpperCase(), range: span?.label ?? "current", rows: rows.length },
    });
    return {
      file: exportFile(data.kind, data.format, rows, { workspaceName: workspace.name, span, truncated, now }),
      filename: exportFilename(`advarix-escalations-${data.kind}`, workspace.name, now, data.format),
      type: data.format === "json" ? "application/json" : "text/csv;charset=utf-8",
      rows: rows.length,
      truncated,
    };
  });

export const getEscalationAnalytics = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, days: z.coerce.number().refine((d) => Object.keys(ESCALATION_ANALYTICS_RANGES).map(Number).includes(d), "Choose a range.") }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.manageWorkspace);
    const now = Date.now();
    // This range and the one before it, so the page can compare.
    const since = new Date(now - (data.days * 2 + 1) * 864e5).toISOString();
    const read = await readAll(entities.EscalationEvent, { tenant_id: workspace.id, created_date: { $gte: since } }, "-created_date", ESCALATION_ANALYTICS_MAX);
    const events = read.items.filter((e) => e.tenant_id === workspace.id);
    const tasks = await loadTasks(entities, workspace.id, events.map((e) => e.task_id));
    return { ...escalationAnalytics({ events, tasks, days: data.days, now }), partial: read.more };
  });
