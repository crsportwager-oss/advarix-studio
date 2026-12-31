// Notification history exports. A member downloads their own history; owners and admins download
// counts of what the workspace sent, without names or addresses.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { logActivity } from "@/lib/activity.server";
import { requireUser } from "@/lib/auth-middleware";
import { EXPORT_MAX_ROWS, EXPORT_RANGES, deliverySummaryCsv, exportFilename, memberHistoryCsv, sinceFor } from "@/lib/notification-export";
import { CAN, normalizeEmail, requireWorkspaceRole } from "@/lib/workspace.server";

const id = z.string().min(1).max(64);
const days = z.coerce.number().refine((d) => Object.keys(EXPORT_RANGES).map(Number).includes(d), "Choose a range.");

/** Every record matching `query`, newest first, a page at a time, up to `max`. Returns the records and whether there were more. */
async function readAll(entity, query, sort, max = EXPORT_MAX_ROWS) {
  const out = [];
  let cursor = null;
  for (let pages = 0; pages < 60 && out.length < max; pages += 1) {
    const page = await entity.filter(query, { sort, limit: Math.min(200, max - out.length), cursor });
    if (Array.isArray(page)) { out.push(...page); return { items: out.slice(0, max), more: page.length > max }; }
    out.push(...(page.items ?? []));
    if (!page.has_more || !page.next_cursor) return { items: out.slice(0, max), more: false };
    cursor = page.next_cursor;
  }
  return { items: out.slice(0, max), more: true };
}

export const exportMyNotifications = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, days }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId);
    const email = normalizeEmail(context.user.email);
    const since = sinceFor(data.days);
    const [inbox, deliveries] = await Promise.all([
      readAll(entities.InboxItem, { tenant_id: workspace.id, user_email: email, last_at: { $gte: since } }, "-last_at"),
      readAll(entities.EmailNotification, { tenant_id: workspace.id, recipient_email: email, created_date: { $gte: since } }, "-created_date"),
    ]);
    // Defence in depth: only this person's records in this workspace.
    const mine = (r, field) => r.tenant_id === workspace.id && normalizeEmail(r[field]) === email;
    const rows = { inbox: inbox.items.filter((r) => mine(r, "user_email")), deliveries: deliveries.items.filter((r) => mine(r, "recipient_email")) };
    return {
      csv: memberHistoryCsv(rows),
      filename: exportFilename("advarix-my-notifications", workspace.name),
      rows: rows.inbox.length + rows.deliveries.length,
      truncated: inbox.more || deliveries.more,
    };
  });

export const exportNotificationSummary = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, days }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.manageWorkspace);
    const since = sinceFor(data.days);
    const deliveries = await readAll(entities.EmailNotification, { tenant_id: workspace.id, created_date: { $gte: since } }, "-created_date", EXPORT_MAX_ROWS * 4);
    const mine = deliveries.items.filter((r) => r.tenant_id === workspace.id);
    await logActivity({
      context, entities, tenantId: workspace.id, action: "workspace.notifications_export", target: { type: "workspace", id: workspace.id, name: workspace.name },
      detail: { range: EXPORT_RANGES[data.days], deliveries: mine.length },
    });
    return {
      csv: deliverySummaryCsv(mine),
      filename: exportFilename("advarix-notification-summary", workspace.name),
      deliveries: mine.length,
      truncated: deliveries.more,
    };
  });
