// Server-only: which staff role the signed-in person has, checked before any platform-wide change.
import { AccessError, normalizeEmail, serviceEntities } from "@/lib/workspace.server";
import { ROLE_LABELS, staffCan } from "@/lib/staff";

/** "admin" for Base44 app admins, "finance" or "support" for staff added by an administrator, else null. */
export async function staffRole(context, entities = serviceEntities(context)) {
  if (context.user?.role === "admin") return "admin";
  const email = normalizeEmail(context.user?.email ?? "");
  if (!email) return null;
  const [row] = await entities.PlatformStaff.filter({ email }, "-created_date", 1);
  return row?.role ?? null;
}

/** The service-role entities, once the caller's staff role allows `permission`; else an AccessError. */
export async function requireStaff(context, permission) {
  const entities = serviceEntities(context);
  const role = await staffRole(context, entities);
  if (!staffCan(role, permission)) throw new AccessError(role ? `Your ${ROLE_LABELS[role]} role can't do this.` : "Only Advarix Studio staff can do this.");
  return { entities, role, email: normalizeEmail(context.user.email) };
}

/** Records a sensitive change. A failed record never blocks the change, but is logged. */
export async function adminAudit(staff, action, target, detail = {}) {
  try {
    await staff.entities.AdminAudit.create({ action, target: String(target ?? "").slice(0, 200), detail, actor_email: staff.email, actor_role: staff.role });
  } catch (error) {
    console.error("admin audit failed", action, String(error?.message ?? "").slice(0, 120));
  }
}
