// Owners delete a workspace (7-day undo), restore it, or see what deleting it would do.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { logActivity } from "@/lib/activity.server";
import { requireUser } from "@/lib/auth-middleware";
import { daysLeft, deletionBlocker, deletionDue, deletionRequestedEmail, nameConfirms } from "@/lib/workspace-deletion";
import { AccessError, requireWorkspaceRole } from "@/lib/workspace.server";

const OWNERS = ["owner"];
const tenantId = z.string().min(1).max(64);

async function creditsLeft(workspaceId, email) {
  const { ledger } = await import("@/lib/ledger.server");
  try {
    return (await ledger.balance(workspaceId, email)).available ?? 0;
  } catch {
    return null; // billing not connected or unreachable: nothing known to lose
  }
}
const billingSubscriptions = (entities, id) => entities.Subscription.filter({ tenant_id: id }, "-created_date", 50);

/** What deleting would do: credits that would be lost, and anything that must happen first. */
export const getWorkspaceDeletion = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .validator(z.object({ tenantId }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, OWNERS, { allowDeleting: true });
    if (workspace.status === "deleting") return { status: "deleting", dueAt: workspace.deletion_due_at, daysLeft: daysLeft(workspace.deletion_due_at) };
    const [credits, subscriptions] = await Promise.all([creditsLeft(workspace.id, context.user.email), billingSubscriptions(entities, workspace.id)]);
    return { status: workspace.status, name: workspace.name, credits, blocker: deletionBlocker({ subscriptions: subscriptions.filter((s) => s.tenant_id === workspace.id) }) };
  });

export const requestWorkspaceDeletion = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId, confirmName: z.string().max(200) }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, OWNERS);
    if (!nameConfirms(data.confirmName, workspace.name)) throw new AccessError("Type the workspace's name exactly to confirm.");
    const subscriptions = (await billingSubscriptions(entities, workspace.id)).filter((s) => s.tenant_id === workspace.id);
    const blocker = deletionBlocker({ subscriptions });
    if (blocker) throw new AccessError(blocker, 409);
    const credits = await creditsLeft(workspace.id, context.user.email);
    const now = new Date();
    const dueAt = deletionDue(now);
    await entities.Workspace.update(workspace.id, { status: "deleting", deletion_requested_at: now.toISOString(), deletion_due_at: dueAt, deletion_requested_by: context.user.email });
    await logActivity({ context, entities, tenantId: workspace.id, action: "workspace.delete_requested", target: { type: "workspace", id: workspace.id, name: workspace.name }, detail: { due_at: dueAt, credits_lost: credits ?? 0 } });
    // Tell every owner, so a mistaken or unauthorised request is noticed while it can still be undone.
    const { emailSender, readAppUrl } = await import("@/lib/notify.server");
    const owners = await entities.Membership.filter({ tenant_id: workspace.id, role: "owner", status: "active" }, "-created_date", 50);
    const email = deletionRequestedEmail({ workspaceName: workspace.name, dueAt, creditsLost: credits ?? 0, appUrl: readAppUrl() });
    const send = emailSender(context);
    let emailed = 0;
    for (const o of owners.filter((m) => m.tenant_id === workspace.id)) {
      try { await send({ to: o.user_email, subject: email.subject, html: email.html, text: email.text, from_name: "Advarix Studio" }); emailed += 1; } catch { /* counted below */ }
    }
    return { dueAt, emailed, owners: owners.length };
  });

export const restoreWorkspace = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, OWNERS, { allowDeleting: true });
    if (workspace.status !== "deleting") throw new AccessError("This workspace isn't scheduled for deletion.", 409);
    if (Date.parse(workspace.deletion_due_at) <= Date.now()) throw new AccessError("The undo period has ended and the workspace is being erased.", 410);
    await entities.Workspace.update(workspace.id, { status: "active", deletion_requested_at: null, deletion_due_at: null, deletion_requested_by: null });
    await logActivity({ context, entities, tenantId: workspace.id, action: "workspace.restored", target: { type: "workspace", id: workspace.id, name: workspace.name } });
    return { ok: true };
  });
