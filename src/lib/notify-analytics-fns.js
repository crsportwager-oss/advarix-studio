// Notification analytics for owners and admins. Counts and rates only.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireUser } from "@/lib/auth-middleware";
import { readAll } from "@/lib/entity-pages.server";
import { ANALYTICS_MAX, ANALYTICS_RANGES, notificationAnalytics, rangeDays } from "@/lib/notification-analytics";
import { CAN, requireWorkspaceRole } from "@/lib/workspace.server";

const id = z.string().min(1).max(64);

export const getNotificationAnalytics = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, days: z.coerce.number().refine((d) => Object.keys(ANALYTICS_RANGES).map(Number).includes(d), "Choose a range.") }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.manageWorkspace);
    const now = Date.now();
    const since = `${rangeDays(data.days, now)[0]}T00:00:00.000Z`;
    const [deliveries, inbox] = await Promise.all([
      readAll(entities.EmailNotification, { tenant_id: workspace.id, created_date: { $gte: since } }, "-created_date", ANALYTICS_MAX),
      readAll(entities.InboxItem, { tenant_id: workspace.id, last_at: { $gte: since } }, "-last_at", ANALYTICS_MAX),
    ]);
    const own = (r) => r.tenant_id === workspace.id;
    return {
      ...notificationAnalytics({ deliveries: deliveries.items.filter(own), inbox: inbox.items.filter(own), days: data.days, now }),
      // More records than we read: the numbers cover the newest ones only.
      partial: deliveries.more || inbox.more,
    };
  });
