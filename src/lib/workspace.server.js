// Server-only workspace access checks. Every entity is admin-only in its access rules
// (base44/entities/*.jsonc), so members reach workspace data only through these checks:
// requireUser → find the caller's active Membership for the workspace → check the role →
// then use the service role, scoped to that one workspace.

export const ROLES = ["owner", "admin", "editor", "reviewer", "viewer", "billing"];

export const CAN = {
  view: ROLES,
  edit: ["owner", "admin", "editor"],
  manageTeam: ["owner", "admin"],
  manageBrand: ["owner", "admin", "editor"],
  manageWorkspace: ["owner", "admin"],
};

export class AccessError extends Error {
  constructor(message, status = 403) {
    super(message);
    this.name = "AccessError";
    this.status = status;
  }
}

/** Emails are compared case-insensitively. */
export const normalizeEmail = (email) => String(email ?? "").trim().toLowerCase();

/** The service-role entities client. Only call after `requireUser`. */
export const serviceEntities = (context) => context.getBase44().asServiceRole.entities;

/** The caller's active membership in a workspace, or null. */
export async function findMembership(entities, tenantId, email) {
  const rows = await entities.Membership.filter({ tenant_id: tenantId, user_email: normalizeEmail(email), status: "active" }, "-created_date", 1);
  return rows[0] ?? null;
}

/**
 * Throws AccessError unless the signed-in caller is an active member of the workspace with one of `roles`.
 * Returns { entities, membership, workspace } for use by the handler.
 */
export async function requireWorkspaceRole(context, tenantId, roles = CAN.view, { allowDeleting = false } = {}) {
  if (!tenantId) throw new AccessError("Workspace not found.", 404);
  const entities = serviceEntities(context);
  const membership = await findMembership(entities, tenantId, context.user.email);
  if (!membership) throw new AccessError("You don't have access to this workspace.", 404);
  if (!roles.includes(membership.role)) throw new AccessError(`Your role (${membership.role}) can't do this.`);
  const workspace = await entities.Workspace.get(tenantId);
  if (!workspace || workspace.status === "closed" || workspace.status === "erased") throw new AccessError("Workspace not found.", 404);
  // Scheduled for deletion: locked for everyone; only the restore and status functions pass allowDeleting.
  if (workspace.status === "deleting" && !allowDeleting) throw new AccessError("This workspace is scheduled for deletion. An owner can restore it from your workspace list.", 423);
  return { entities, membership, workspace };
}

/** Loads a record and confirms it belongs to the workspace, so ids from the caller can't reach other workspaces. */
export async function getOwned(entities, entityName, id, tenantId) {
  const record = await entities[entityName].get(id).catch(() => null);
  if (!record || record.tenant_id !== tenantId) throw new AccessError("Not found.", 404);
  return record;
}
