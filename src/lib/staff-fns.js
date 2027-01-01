// Advarix Studio staff roles and the admin history (pricing v2.1, Section 23).
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireUser } from "@/lib/auth-middleware";
import { STAFF_ROLES, staffPermissions } from "@/lib/staff";
import { adminAudit, requireStaff, staffRole } from "@/lib/staff.server";
import { AccessError, normalizeEmail } from "@/lib/workspace.server";

const id = z.string().min(1).max(100);

/** The signed-in person's staff role and what it allows, for showing the right admin pages. */
export const getMyStaffRole = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .handler(async ({ context }) => {
    const role = await staffRole(context);
    return { role, can: staffPermissions(role) };
  });

export const listStaff = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .handler(async ({ context }) => {
    const { entities } = await requireStaff(context, "admin.only");
    const rows = await entities.PlatformStaff.list("-created_date", 200);
    return { staff: rows.map((r) => ({ id: r.id, email: r.email, role: r.role, added_by: r.added_by ?? null, created_date: r.created_date })) };
  });

export const addStaff = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ email: z.string().email().max(254), role: z.enum(STAFF_ROLES) }))
  .handler(async ({ data, context }) => {
    const staff = await requireStaff(context, "admin.only");
    const email = normalizeEmail(data.email);
    const [existing] = await staff.entities.PlatformStaff.filter({ email }, "-created_date", 1);
    const row = existing
      ? await staff.entities.PlatformStaff.update(existing.id, { role: data.role, added_by: staff.email })
      : await staff.entities.PlatformStaff.create({ email, role: data.role, added_by: staff.email });
    await adminAudit(staff, existing ? "staff.change" : "staff.add", email, { role: data.role, before: existing?.role ?? null });
    return { id: row.id, email, role: row.role };
  });

export const removeStaff = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ staffId: id }))
  .handler(async ({ data, context }) => {
    const staff = await requireStaff(context, "admin.only");
    const row = await staff.entities.PlatformStaff.get(data.staffId).catch(() => null);
    if (!row) throw new AccessError("Not found.", 404);
    await staff.entities.PlatformStaff.delete(row.id);
    await adminAudit(staff, "staff.remove", row.email, { role: row.role });
    return { ok: true };
  });

/** Recent sensitive changes, newest first. */
export const listAdminAudit = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .handler(async ({ context }) => {
    const { entities } = await requireStaff(context, "pricing.view");
    const rows = await entities.AdminAudit.list("-created_date", 100);
    return { events: rows.map((r) => ({ id: r.id, action: r.action, target: r.target ?? "", detail: r.detail ?? {}, actor_email: r.actor_email ?? null, actor_role: r.actor_role, created_date: r.created_date })) };
  });
