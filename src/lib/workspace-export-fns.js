// Section 45: workspace owners download the workspace's data.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { logActivity } from "@/lib/activity.server";
import { requireUser } from "@/lib/auth-middleware";
import { readAll } from "@/lib/entity-pages.server";
import { exportFilename } from "@/lib/notification-export";
import { EXPORT_COOLDOWN_MINUTES, EXPORT_TABLES, TABLE_MAX, workspaceExportFile } from "@/lib/workspace-export";
import { AccessError, requireWorkspaceRole } from "@/lib/workspace.server";

const OWNERS = ["owner"];

export const exportWorkspaceData = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: z.string().min(1).max(64) }))
  .handler(async ({ data, context }) => {
    const { entities, workspace, membership } = await requireWorkspaceRole(context, data.tenantId, OWNERS);
    const now = Date.now();
    const since = new Date(now - EXPORT_COOLDOWN_MINUTES * 6e4).toISOString();
    const recent = await entities.ActivityEvent.filter({ tenant_id: workspace.id, action: "workspace.data_export", created_date: { $gte: since } }, "-created_date", 1);
    if (recent.some((e) => e.tenant_id === workspace.id && e.created_date >= since)) {
      const wait = Math.max(1, Math.ceil((Date.parse(recent[0].created_date) + EXPORT_COOLDOWN_MINUTES * 6e4 - now) / 6e4));
      throw new AccessError(`This workspace's data was exported a few minutes ago. Try again in ${wait} ${wait === 1 ? "minute" : "minutes"}.`, 429);
    }
    const tables = {};
    for (const [table, spec] of Object.entries(EXPORT_TABLES)) {
      tables[table] = await readAll(entities[spec.entity], { tenant_id: workspace.id }, "created_date", TABLE_MAX);
    }
    const file = workspaceExportFile({ workspace, tables, now, exportedBy: membership.user_email });
    await logActivity({ context, entities, tenantId: workspace.id, action: "workspace.data_export", target: { type: "workspace", id: workspace.id, name: workspace.name }, detail: { rows: file.rows, truncated: file.truncated.length } });
    return { file: file.text, filename: exportFilename("advarix-workspace-data", workspace.name, now, "json"), type: "application/json", rows: file.rows, counts: file.counts, truncated: file.truncated };
  });
