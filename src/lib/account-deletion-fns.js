// Signed-in people delete their own account. Self-scoped: everything is found by the caller's own email.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { accountBlockers, emailConfirms } from "@/lib/account-deletion";
import { requireUser } from "@/lib/auth-middleware";
import { AccessError, serviceEntities } from "@/lib/workspace.server";

const normalize = (e) => String(e ?? "").trim().toLowerCase();

/** The caller's memberships and the workspaces they'd leave without an owner. */
async function whatDeletingMeans(entities, email) {
  const memberships = (await entities.Membership.filter({ user_email: email }, "-created_date", 500)).filter((m) => normalize(m.user_email) === email);
  const ownedIds = [...new Set(memberships.filter((m) => m.status === "active" && m.role === "owner").map((m) => m.tenant_id))];
  const workspaces = {};
  const ownersByTenant = {};
  for (const id of ownedIds) {
    workspaces[id] = await entities.Workspace.get(id).catch(() => null);
    ownersByTenant[id] = (await entities.Membership.filter({ tenant_id: id, role: "owner", status: "active" }, "-created_date", 50)).map((m) => normalize(m.user_email));
  }
  return { memberships, blockers: accountBlockers({ email, memberships, ownersByTenant, workspaces }) };
}

export const getAccountDeletion = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .handler(async ({ context }) => {
    const email = normalize(context.user.email);
    const { memberships, blockers } = await whatDeletingMeans(serviceEntities(context), email);
    return { email, workspaces: new Set(memberships.filter((m) => m.status === "active").map((m) => m.tenant_id)).size, blockers };
  });

export const deleteMyAccount = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ confirmEmail: z.string().max(320) }))
  .handler(async ({ data, context }) => {
    const email = normalize(context.user.email);
    if (!emailConfirms(data.confirmEmail, email)) throw new AccessError("Type your email address exactly to confirm.");
    const entities = serviceEntities(context);
    const { memberships, blockers } = await whatDeletingMeans(entities, email);
    if (blockers.length) throw new AccessError(`Add another owner to, or delete, ${blockers.map((b) => b.name).join(", ")} first.`, 409);
    // The erasure record comes first, so a removed account can never be left with its data. Erasure also
    // searches every workspace for the person's email, so these are only a head start.
    const tenantIds = [...new Set(memberships.map((m) => m.tenant_id))].filter(Boolean);
    let marker = await entities.AccountDeletion.create({ user_email: email, user_name: context.user.full_name ?? null, tenant_ids: tenantIds, requested_at: new Date().toISOString(), attempts: 0, account_removed: false });
    try {
      await context.getBase44().asServiceRole.entities.User.delete(context.user.id);
    } catch {
      await entities.AccountDeletion.delete(marker.id).catch(() => {});
      throw new AccessError("Your account couldn't be deleted. Base44 doesn't allow removing the app owner's account; otherwise try again later.", 409);
    }
    marker = { ...marker, account_removed: true };
    await entities.AccountDeletion.update(marker.id, { account_removed: true }).catch(() => {}); // the tick confirms it otherwise
    const { eraseAccount } = await import("@/lib/account-deletion.server");
    try {
      await eraseAccount({ entities, marker });
      await entities.AccountDeletion.delete(marker.id);
      return { finished: true };
    } catch {
      return { finished: false }; // the 15-minute tick finishes it
    }
  });
