// Server functions for the Activity page (Section 39): the workspace's activity events, and the
// ledger's spending audit trail. Owners and admins see activity; owners, admins and billing members
// see the spending audit (the ledger checks that too).
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { CATEGORIES } from "@/lib/activity";
import { requireUser } from "@/lib/auth-middleware";
import { BILLING_ROLES } from "@/lib/billing";
import { isLedgerOffline, ledger } from "@/lib/ledger.server";
import { AccessError, CAN, normalizeEmail, requireWorkspaceRole } from "@/lib/workspace.server";

const id = z.string().min(1).max(100);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const PAGE = 50;

const eventView = (e) => ({
  id: e.id, created_date: e.created_date, actor_type: e.actor_type, actor_email: e.actor_email ?? null, actor_name: e.actor_name ?? null,
  action: e.action, category: e.category, target_type: e.target_type ?? null, target_id: e.target_id ?? null, target_name: e.target_name ?? null,
  detail: e.detail ?? {},
});

/** One page of activity, newest first, with optional filters. Dates are whole UTC days. */
export const getActivity = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .validator(z.object({
    tenantId: id,
    category: z.enum(Object.keys(CATEGORIES)).optional(),
    actor: z.string().max(320).optional(),
    from: day.optional(),
    to: day.optional(),
    cursor: z.string().max(4000).nullable().optional(),
  }))
  .handler(async ({ data, context }) => {
    const { entities, workspace, membership } = await requireWorkspaceRole(context, data.tenantId);
    const canSeeAudit = BILLING_ROLES.includes(membership.role);
    if (!CAN.manageWorkspace.includes(membership.role)) {
      return { allowed: false, canSeeAudit, events: [], nextCursor: null, members: [] };
    }
    const query = { tenant_id: workspace.id };
    if (data.category) query.category = data.category;
    if (data.actor) query.actor_email = normalizeEmail(data.actor);
    if (data.from || data.to) {
      query.created_date = {};
      if (data.from) query.created_date.$gte = `${data.from}T00:00:00.000Z`;
      if (data.to) query.created_date.$lt = new Date(Date.parse(`${data.to}T00:00:00.000Z`) + 864e5).toISOString();
      if (data.from && data.to && data.from > data.to) throw new AccessError("The start date is after the end date.", 400);
    }
    let page;
    try {
      page = await entities.ActivityEvent.filter(query, { sort: "-created_date", limit: PAGE, cursor: data.cursor ?? null });
    } catch (error) {
      if (data.cursor) throw new AccessError("The list changed. Reload to start from the newest activity.", 409);
      throw error;
    }
    const members = data.cursor ? [] : (await entities.Membership.filter({ tenant_id: workspace.id }, "-created_date", 500))
      .filter((m) => m.status !== "invited").map((m) => normalizeEmail(m.user_email));
    return {
      allowed: true,
      canSeeAudit,
      // Defence in depth: never return another workspace's event, whatever the cursor says.
      events: (page.items ?? []).filter((e) => e.tenant_id === workspace.id).map(eventView),
      nextCursor: page.next_cursor ?? null,
      members: [...new Set(members)].sort(),
    };
  });

/** One page of the ledger's spending audit trail, newest first. */
export const getSpendingAudit = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, beforeId: z.number().int().positive().nullable().optional() }))
  .handler(async ({ data, context }) => {
    const { workspace } = await requireWorkspaceRole(context, data.tenantId, BILLING_ROLES);
    try {
      const { events, nextBeforeId } = await ledger.audit(workspace.id, normalizeEmail(context.user.email), PAGE, data.beforeId ?? null);
      return { connected: true, events, nextBeforeId };
    } catch (error) {
      if (isLedgerOffline(error)) return { connected: false, events: [], nextBeforeId: null };
      throw error;
    }
  });
