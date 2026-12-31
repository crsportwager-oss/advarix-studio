// Workspace notification settings, for owners and admins: what's allowed in the workspace and the
// defaults for members who haven't chosen their own. The overview shows counts only, never who.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { logActivity } from "@/lib/activity.server";
import { requireUser } from "@/lib/auth-middleware";
import { DELIVERY, EMAIL_KINDS, cleanQuiet, normalizePolicy, policyOverview, quietLabel } from "@/lib/notify";
import { readVapid } from "@/lib/notify.server";
import { CAN, requireWorkspaceRole } from "@/lib/workspace.server";

const id = z.string().min(1).max(100);
const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/);
const kindFlags = z.object(Object.fromEntries(Object.keys(EMAIL_KINDS).map((k) => [k, z.boolean()])));

export const getNotificationPolicy = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.manageWorkspace);
    const policy = normalizePolicy(workspace.notification_policy);
    const [members, devices, vapid] = await Promise.all([
      entities.Membership.filter({ tenant_id: workspace.id, status: "active" }, "-created_date", 500),
      entities.PushSubscription.filter({ tenant_id: workspace.id }, "-created_date", 1000),
      readVapid().catch(() => null),
    ]);
    return { policy, overview: policyOverview(members, devices, workspace.notification_policy), pushReady: Boolean(vapid) };
  });

export const saveNotificationPolicy = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({
    tenantId: id,
    policy: z.object({
      email: z.boolean(),
      push: z.boolean(),
      defaults: z.object({
        email: kindFlags, push: kindFlags, delivery: z.enum(Object.keys(DELIVERY)),
        quiet: z.object({ enabled: z.boolean(), start: hhmm, end: hhmm, weekends: z.boolean() }),
      }),
    }),
  }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.manageWorkspace);
    const before = normalizePolicy(workspace.notification_policy);
    const deliveryChanged = before.defaults.delivery !== data.policy.defaults.delivery;
    const next = {
      ...data.policy,
      defaults: { ...data.policy.defaults, quiet: cleanQuiet(data.policy.defaults.quiet) },
      // Members on the default start their summary window when the default changes, so nothing already emailed repeats.
      delivery_since: deliveryChanged ? new Date().toISOString() : before.delivery_since,
    };
    await entities.Workspace.update(workspace.id, { notification_policy: next, default_email_delivery: next.defaults.delivery });
    const kindsChanged = (channel) => Object.keys(EMAIL_KINDS).filter((k) => before.defaults[channel][k] !== next.defaults[channel][k]).length;
    await logActivity({
      context, entities, tenantId: workspace.id, action: "workspace.notifications", target: { type: "workspace", id: workspace.id, name: workspace.name },
      detail: {
        email: next.email ? "allowed" : "off", push: next.push ? "allowed" : "off", default_delivery: DELIVERY[next.defaults.delivery].label,
        email_defaults_changed: kindsChanged("email"), push_defaults_changed: kindsChanged("push"),
        default_quiet_hours: quietLabel(next.defaults.quiet),
      },
    });
    return { policy: normalizePolicy(next) };
  });
