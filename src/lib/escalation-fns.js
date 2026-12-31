// Editing a workspace's automatic escalation rules. Owners and admins only.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { logActivity } from "@/lib/activity.server";
import { requireUser } from "@/lib/auth-middleware";
import { ESCALATION_LIMITS, ESCALATION_TRIGGERS, checkRules, cleanRules, describeRule } from "@/lib/escalation";
import { escalationPreview } from "@/lib/escalation-preview.server";
import { AccessError, CAN, normalizeEmail, requireWorkspaceRole } from "@/lib/workspace.server";

const id = z.string().min(1).max(64);
const rule = z.object({
  id: z.string().regex(/^[a-z0-9]{6,16}$/),
  name: z.string().max(ESCALATION_LIMITS.name * 2),
  enabled: z.boolean(),
  trigger: z.enum(Object.keys(ESCALATION_TRIGGERS)),
  after: z.number().int().min(0).max(30),
  notify: z.object({ owners: z.boolean(), admins: z.boolean(), creator: z.boolean(), members: z.array(z.string().max(200)).max(ESCALATION_LIMITS.members * 2) }),
});
const rulesInput = z.array(rule).max(ESCALATION_LIMITS.rules * 2);

const activeMembers = (entities, tenantId) => entities.Membership.filter({ tenant_id: tenantId, status: "active" }, "-created_date", 500);
const peopleOf = (members) => members.map((m) => ({ email: normalizeEmail(m.user_email), role: m.role })).sort((a, b) => a.email.localeCompare(b.email));

export const getEscalationRules = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.manageWorkspace);
    const members = await activeMembers(entities, workspace.id);
    return { rules: cleanRules(workspace.escalation_rules), people: peopleOf(members) };
  });

/** How many tasks each rule (as typed, saved or not) would flag right now, and how many people it would reach. */
export const previewEscalationRules = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, rules: rulesInput }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.manageWorkspace);
    const members = await activeMembers(entities, workspace.id);
    const rules = cleanRules({ rules: data.rules });
    return { counts: await escalationPreview({ entities, workspace, rules, members }) };
  });

export const saveEscalationRules = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, rules: rulesInput }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.manageWorkspace);
    const members = await activeMembers(entities, workspace.id);
    const problems = checkRules(data.rules, members.map((m) => m.user_email));
    if (Object.keys(problems).length) throw new AccessError(Object.values(problems).flat()[0], 400);
    const rules = cleanRules({ rules: data.rules });
    const before = cleanRules(workspace.escalation_rules);
    await entities.Workspace.update(workspace.id, { escalation_rules: { rules }, escalations_on: rules.some((r) => r.enabled) });
    const ids = (list) => new Set(list.map((r) => r.id));
    await logActivity({
      context, entities, tenantId: workspace.id, action: "workspace.escalation_rules", target: { type: "workspace", id: workspace.id, name: workspace.name },
      detail: {
        rules: rules.length, on: rules.filter((r) => r.enabled).length,
        added: rules.filter((r) => !ids(before).has(r.id)).length, removed: before.filter((r) => !ids(rules).has(r.id)).length,
        summary: rules.filter((r) => r.enabled).map(describeRule).join(" ").slice(0, 500) || "none on",
      },
    });
    return { rules };
  });
