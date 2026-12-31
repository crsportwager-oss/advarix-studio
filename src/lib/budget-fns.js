// Server functions for teams and spending limits (Section 13).
// Limits live in the ledger, which enforces them atomically whenever credits are reserved; nothing here is
// only a display rule. Owners, admins and billing members set limits; owners and admins manage teams.
import { createServerFn } from "@tanstack/react-start";
import { logActivity } from "@/lib/activity.server";
import { z } from "zod";
import { requireUser } from "@/lib/auth-middleware";
import { BILLING_ROLES } from "@/lib/billing";
import { BUDGET_PERIODS, TEAM_NAME_MAX, checkLimit, checkTeamName } from "@/lib/budgets";
import { isLedgerOffline, ledger } from "@/lib/ledger.server";
import { AccessError, CAN, getOwned, normalizeEmail, requireWorkspaceRole } from "@/lib/workspace.server";

const id = z.string().min(1).max(100);
const OFFLINE = "Billing isn't connected yet, so spending limits can't be changed.";

async function ledgerCall(work) {
  try {
    return await work();
  } catch (error) {
    if (isLedgerOffline(error)) throw new AccessError(OFFLINE, 503);
    throw error;
  }
}

const activeTeams = (entities, tenantId) => entities.Team.filter({ tenant_id: tenantId, status: "active" }, "name", 200);
const activeMembers = (entities, tenantId) => entities.Membership.filter({ tenant_id: tenantId, status: "active" }, "-created_date", 500);

/** Teams, members, project caps and every limit with this period's usage. Any member can view. */
export const getBudgets = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace, membership } = await requireWorkspaceRole(context, data.tenantId);
    const [teams, members, projects] = await Promise.all([
      activeTeams(entities, workspace.id),
      activeMembers(entities, workspace.id),
      entities.Project.filter({ tenant_id: workspace.id }, "-updated_date", 200),
    ]);
    let limits = [];
    let connected = true;
    try {
      await ledger.syncTenant(workspace.id, workspace.name);
      await Promise.all(members.map((m) => ledger.syncMember(workspace.id, normalizeEmail(m.user_email), m.role, "active", m.team_id ?? null)));
      ({ limits } = await ledger.budgets(workspace.id));
    } catch (error) {
      if (!isLedgerOffline(error)) throw error;
      connected = false;
    }
    const teamIds = new Set(teams.map((t) => t.id));
    return {
      tenantId: workspace.id,
      me: normalizeEmail(context.user.email),
      teams: teams.map((t) => ({ id: t.id, name: t.name, description: t.description ?? "", member_count: members.filter((m) => m.team_id === t.id).length })),
      members: members.map((m) => ({ id: m.id, email: normalizeEmail(m.user_email), role: m.role, team_id: teamIds.has(m.team_id) ? m.team_id : null })),
      projects: projects.filter((p) => p.status !== "archived").map((p) => ({ id: p.id, name: p.name, cap: p.max_approved_spend ?? null })),
      limits,
      connected,
      canSetLimits: BILLING_ROLES.includes(membership.role),
      canManageTeams: CAN.manageTeam.includes(membership.role),
    };
  });

/** Set or remove a daily or monthly limit for the workspace, a team or a member. */
export const setBudgetLimit = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({
    tenantId: id,
    scope: z.enum(["tenant", "team", "user"]),
    scopeId: z.string().min(1).max(320),
    period: z.enum(BUDGET_PERIODS),
    limit: z.number().nullable(),
  }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, BILLING_ROLES);
    const problems = checkLimit(data.limit);
    if (problems.length) throw new AccessError(problems.join(" "), 400);
    let scopeId = data.scopeId;
    let scopeName = "the workspace";
    if (data.scope === "tenant") {
      scopeId = workspace.id;
    } else if (data.scope === "team") {
      const team = await getOwned(entities, "Team", data.scopeId, workspace.id);
      if (team.status !== "active") throw new AccessError("This team is archived.", 409);
      scopeName = team.name;
    } else {
      scopeId = normalizeEmail(data.scopeId);
      const found = (await activeMembers(entities, workspace.id)).some((m) => normalizeEmail(m.user_email) === scopeId);
      if (!found) throw new AccessError("That person isn't an active member of this workspace.", 404);
      scopeName = scopeId;
    }
    await ledgerCall(() => ledger.setBudget({
      tenantId: workspace.id, scope: data.scope, scopeId, period: data.period, limitCredits: data.limit, actorId: normalizeEmail(context.user.email),
    }));
    await logActivity({ context, entities, tenantId: workspace.id, action: data.limit === null ? "budget.remove" : "budget.set", target: { type: data.scope, id: scopeId, name: scopeName }, detail: { period: data.period, limit_credits: data.limit } });
    return { ok: true };
  });

const teamFields = z.object({ name: z.string().trim().max(TEAM_NAME_MAX), description: z.string().trim().max(200).default("") });

export const saveTeam = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, teamId: id.optional(), team: teamFields }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.manageTeam);
    const others = (await activeTeams(entities, workspace.id)).filter((t) => t.id !== data.teamId);
    const problems = checkTeamName(data.team.name, others);
    if (problems.length) throw new AccessError(problems.join(" "), 400);
    if (data.teamId) {
      const team = await getOwned(entities, "Team", data.teamId, workspace.id);
      if (team.status !== "active") throw new AccessError("This team is archived.", 409);
      await entities.Team.update(team.id, data.team);
      await logActivity({ context, entities, tenantId: workspace.id, action: "team.save", target: { type: "team", id: team.id, name: data.team.name } });
      return { id: team.id };
    }
    if (others.length >= 200) throw new AccessError("A workspace can have up to 200 teams.", 409);
    const team = await entities.Team.create({ tenant_id: workspace.id, ...data.team, status: "active" });
    await logActivity({ context, entities, tenantId: workspace.id, action: "team.save", target: { type: "team", id: team.id, name: team.name }, detail: { created: true } });
    return { id: team.id };
  });

/** Archive a team: its limits are removed first, then its members leave it. */
export const archiveTeam = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, teamId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.manageTeam);
    const team = await getOwned(entities, "Team", data.teamId, workspace.id);
    if (team.status !== "active") return { ok: true };
    const actorId = normalizeEmail(context.user.email);
    await ledgerCall(async () => {
      for (const period of BUDGET_PERIODS) await ledger.setBudget({ tenantId: workspace.id, scope: "team", scopeId: team.id, period, limitCredits: null, actorId });
    });
    const members = (await activeMembers(entities, workspace.id)).filter((m) => m.team_id === team.id);
    for (const m of members) {
      await entities.Membership.update(m.id, { team_id: null });
      await ledgerCall(() => ledger.syncMember(workspace.id, normalizeEmail(m.user_email), m.role, "active", null));
    }
    await entities.Team.update(team.id, { status: "archived" });
    await logActivity({ context, entities, tenantId: workspace.id, action: "team.archive", target: { type: "team", id: team.id, name: team.name }, detail: { members: members.length } });
    return { ok: true };
  });

/** Put a member in a team (or none). Their spending then counts against that team's limits. */
export const setMemberTeam = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, membershipId: id, teamId: id.nullable() }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.manageTeam);
    const member = await getOwned(entities, "Membership", data.membershipId, workspace.id);
    if (member.status !== "active") throw new AccessError("Only active members can be put in a team.", 409);
    let team = null;
    if (data.teamId) {
      team = await getOwned(entities, "Team", data.teamId, workspace.id);
      if (team.status !== "active") throw new AccessError("This team is archived.", 409);
    }
    // The ledger first: if it can't be told, the member's team doesn't change, so limits never disagree.
    await ledgerCall(() => ledger.syncMember(workspace.id, normalizeEmail(member.user_email), member.role, "active", data.teamId));
    await entities.Membership.update(member.id, { team_id: data.teamId });
    await logActivity({ context, entities, tenantId: workspace.id, action: "team.member", target: { type: "member", id: member.id, name: normalizeEmail(member.user_email) }, detail: { to_team: team?.name ?? "no team" } });
    return { ok: true };
  });
