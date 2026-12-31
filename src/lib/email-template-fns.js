// Editing a workspace's notification email wording. Owners and admins only.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { logActivity } from "@/lib/activity.server";
import { requireUser } from "@/lib/auth-middleware";
import { buildTemplatePreview } from "@/lib/email-template-preview.server";
import { TEMPLATE_KINDS, TEMPLATE_LIMITS, checkTemplates, cleanTemplates } from "@/lib/email-templates";
import { readAppUrl } from "@/lib/notify.server";
import { AccessError, CAN, requireWorkspaceRole } from "@/lib/workspace.server";

const id = z.string().min(1).max(64);
const draft = z.object({
  kinds: z.record(z.enum(Object.keys(TEMPLATE_KINDS)), z.object({ subject: z.string().max(TEMPLATE_LIMITS.subject * 2), lead: z.string().max(TEMPLATE_LIMITS.lead * 2) }).partial()),
  signoff: z.string().max(TEMPLATE_LIMITS.signoff * 2),
});

export const getEmailTemplates = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id }))
  .handler(async ({ data, context }) => {
    const { workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.manageWorkspace);
    return { templates: cleanTemplates(workspace.email_templates) };
  });

/** The email as it would look with these (unsaved) templates, with sample details. */
export const previewEmailTemplate = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, kind: z.enum(Object.keys(TEMPLATE_KINDS)), templates: draft }))
  .handler(async ({ data, context }) => {
    const { workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.manageWorkspace);
    return buildTemplatePreview({ workspace, kind: data.kind, templates: data.templates, appUrl: readAppUrl() });
  });

export const saveEmailTemplates = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, templates: draft }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.manageWorkspace);
    const problems = checkTemplates(data.templates);
    if (Object.keys(problems).length) throw new AccessError(Object.values(problems).flat()[0], 400);
    const next = cleanTemplates(data.templates);
    const before = cleanTemplates(workspace.email_templates);
    await entities.Workspace.update(workspace.id, { email_templates: next });
    const changed = Object.keys(TEMPLATE_KINDS).filter((k) => JSON.stringify(before.kinds[k] ?? null) !== JSON.stringify(next.kinds[k] ?? null)).map((k) => TEMPLATE_KINDS[k].label);
    await logActivity({
      context, entities, tenantId: workspace.id, action: "workspace.email_templates", target: { type: "workspace", id: workspace.id, name: workspace.name },
      detail: { changed: changed.join(", ") || "none", custom: Object.keys(next.kinds).length, signoff: next.signoff ? "set" : before.signoff ? "removed" : "none" },
    });
    return { templates: next };
  });
