// Server functions the Advarix Studio pages call. Every one of them is a public HTTP endpoint
// (AGENTS.md, Server Security), so each one:
//   1. requires a signed-in caller (requireUser),
//   2. validates and bounds its input with zod,
//   3. checks the caller's workspace membership and role before reading or changing anything,
//   4. only then uses the service role, scoped to that workspace.
import { createServerFn } from "@tanstack/react-start";
import { disconnectGoogleOf } from "@/lib/google-publishing";
import { disconnectMetaOf } from "@/lib/meta-publishing";
import { disconnectTikTokOf } from "@/lib/tiktok-publishing";
import { emailSender, sendNotifications } from "@/lib/notify.server";
import { z } from "zod";
import { logActivity } from "@/lib/activity.server";
import { requireUser } from "@/lib/auth-middleware";
import { isLedgerOffline, ledger } from "@/lib/ledger.server";
import { giveFreeCredits } from "@/lib/promo.server";
import { INVITE_DAYS, inviteAction } from "@/lib/invitations";
import { openTasksFor } from "@/lib/collab";
import { isLiveWorkspace } from "@/lib/workspace-deletion";
import {
  AccessError,
  CAN,
  ROLES,
  getOwned,
  normalizeEmail,
  requireWorkspaceRole,
  serviceEntities,
} from "@/lib/workspace.server";

const id = z.string().min(1).max(100);
const name = z.string().trim().min(1, "Please enter a name.").max(120);
const role = z.enum(ROLES);

const WORKSPACE_TYPES = ["individual", "team", "agency", "enterprise"];
const MODES = ["autopilot", "professional"];
const TIERS = ["economy", "professional", "cinematic"];
const PROJECT_STATUSES = ["draft", "in_production", "review", "delivered", "archived"];

/** Keep billing in step with the app. Never blocks the user: if billing isn't connected, it is skipped. */
async function syncLedger(work) {
  try {
    await work();
    return true;
  } catch (error) {
    if (!isLedgerOffline(error)) console.error("ledger sync failed", error?.code ?? error?.message);
    return false;
  }
}

const pick = (record, fields) => Object.fromEntries(fields.map((f) => [f, record[f] ?? null]));
const WORKSPACE_FIELDS = ["id", "name", "type", "status", "onboarding", "created_date", "deletion_due_at"];
const PROJECT_FIELDS = ["id", "tenant_id", "name", "brand_id", "mode", "tier", "status", "max_approved_spend", "currency", "created_date", "updated_date"];
const BRAND_FIELDS = ["id", "tenant_id", "name", "colours", "fonts", "image_style", "voice_rules", "banned_terms", "required_disclaimers", "glossary", "created_date"];
const MEMBER_FIELDS = ["id", "user_email", "role", "status", "invited_by", "invite_expires_at", "created_date"];

// ───────────────────────────── workspaces ─────────────────────────────

/** The caller's workspaces and any invitations waiting for them. */
export const getMyWorkspaces = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .handler(async ({ context }) => {
    const entities = serviceEntities(context);
    const email = normalizeEmail(context.user.email);
    const [active, invited] = await Promise.all([
      entities.Membership.filter({ user_email: email, status: "active" }, "-created_date", 100),
      entities.Membership.filter({ user_email: email, status: "invited" }, "-created_date", 50),
    ]);
    const load = async (m) => {
      const ws = await entities.Workspace.get(m.tenant_id).catch(() => null);
      // Scheduled for deletion: still listed, so owners can restore it and others see why it's locked.
      return ws && (isLiveWorkspace(ws) || ws.status === "deleting") ? { ...pick(ws, WORKSPACE_FIELDS), role: m.role, membership_id: m.id } : null;
    };
    const now = Date.now();
    const pending = invited.filter((m) => !m.invite_expires_at || Date.parse(m.invite_expires_at) > now);
    return {
      user: { email, name: context.user.full_name ?? null },
      workspaces: (await Promise.all(active.map(load))).filter(Boolean),
      invitations: (await Promise.all(pending.map(load))).filter(Boolean),
    };
  });

/** Create a workspace; the caller becomes its owner. */
export const createWorkspace = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ name, type: z.enum(WORKSPACE_TYPES) }))
  .handler(async ({ data, context }) => {
    const entities = serviceEntities(context);
    const email = normalizeEmail(context.user.email);
    const owned = await entities.Membership.filter({ user_email: email, role: "owner", status: "active" }, "-created_date", 21);
    if (owned.length >= 20) throw new AccessError("You can own up to 20 workspaces.");
    const ws = await entities.Workspace.create({ name: data.name, type: data.type, status: "active" });
    await entities.Membership.create({ tenant_id: ws.id, user_email: email, role: "owner", status: "active", invited_by: email });
    await syncLedger(async () => {
      await ledger.syncTenant(ws.id, ws.name);
      await ledger.syncMember(ws.id, email, "owner");
    });
    // Free introductory credits, once per person and within the monthly budget (pricing v2.1, Section 5).
    await giveFreeCredits({ entities, ledgerApi: ledger, email, tenantId: ws.id, send: emailSender(context) });
    await logActivity({ context, entities, tenantId: ws.id, action: "workspace.create", target: { type: "workspace", id: ws.id, name: ws.name } });
    return { id: ws.id };
  });

/** Accept or decline an invitation addressed to the caller. */
export const answerInvitation = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ membershipId: id, accept: z.boolean() }))
  .handler(async ({ data, context }) => {
    const entities = serviceEntities(context);
    const m = await entities.Membership.get(data.membershipId).catch(() => null);
    if (!m || m.status !== "invited" || normalizeEmail(m.user_email) !== normalizeEmail(context.user.email)) {
      throw new AccessError("This invitation isn't available.", 404);
    }
    if (m.invite_expires_at && Date.parse(m.invite_expires_at) < Date.now()) throw new AccessError("This invitation has expired.");
    const ws = await entities.Workspace.get(m.tenant_id).catch(() => null);
    if (data.accept && !isLiveWorkspace(ws)) throw new AccessError("This invitation isn't available.", 404);
    await entities.Membership.update(m.id, { status: data.accept ? "active" : "revoked" });
    if (data.accept) {
      await syncLedger(async () => {
        await ledger.syncTenant(ws.id, ws.name);
        await ledger.syncMember(ws.id, normalizeEmail(m.user_email), m.role, "active", m.team_id ?? null);
      });
    }
    await logActivity({ context, entities, tenantId: m.tenant_id, action: data.accept ? "member.join" : "member.decline", target: { type: "member", id: m.id }, detail: { role: m.role } });
    return { tenantId: data.accept ? m.tenant_id : null };
  });

/** Workspace header data: the workspace, the caller's role and simple counts. */
export const getWorkspace = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id }))
  .handler(async ({ data, context }) => {
    const { entities, membership, workspace } = await requireWorkspaceRole(context, data.tenantId);
    const [projects, brands, members] = await Promise.all([
      entities.Project.filter({ tenant_id: workspace.id }, "-updated_date", 200),
      entities.Brand.filter({ tenant_id: workspace.id }, "-created_date", 200),
      entities.Membership.filter({ tenant_id: workspace.id, status: "active" }, "-created_date", 200),
    ]);
    return {
      workspace: pick(workspace, WORKSPACE_FIELDS),
      role: membership.role,
      email: normalizeEmail(context.user.email),
      counts: {
        projects: projects.filter((p) => p.status !== "archived").length,
        brands: brands.length,
        members: members.length,
      },
      recentProjects: projects.filter((p) => p.status !== "archived").slice(0, 5).map((p) => pick(p, PROJECT_FIELDS)),
    };
  });

/** Section 5: onboarding answers configure the workspace defaults. Skippable and editable later. */
export const saveOnboarding = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(
    z.object({
      tenantId: id,
      answers: z.object({
        audience: z.enum(["creator", "influencer", "business", "agency", "filmmaker", "educator", "enterprise"]).optional(),
        goals: z.array(z.string().max(60)).max(10).default([]),
        skill: z.enum(["beginner", "intermediate", "professional"]).optional(),
        formats: z.array(z.enum(["image", "video", "audio", "music", "ads", "film", "influencer", "multilingual"])).max(8).default([]),
        tier: z.enum(TIERS).optional(),
        mode: z.enum(MODES).optional(),
        skipped: z.boolean().default(false),
      }),
    }),
  )
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.manageWorkspace);
    await entities.Workspace.update(workspace.id, { onboarding: { ...data.answers, completed_at: new Date().toISOString() } });
    await logActivity({ context, entities, tenantId: workspace.id, action: "workspace.onboarding", detail: { skipped: data.answers.skipped } });
    return { ok: true };
  });

export const renameWorkspace = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, name }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.manageWorkspace);
    await entities.Workspace.update(workspace.id, { name: data.name });
    await syncLedger(() => ledger.syncTenant(workspace.id, data.name));
    await logActivity({ context, entities, tenantId: workspace.id, action: "workspace.rename", target: { type: "workspace", id: workspace.id, name: data.name }, detail: { from: workspace.name } });
    return { ok: true };
  });

// ───────────────────────────── projects ─────────────────────────────

export const listProjects = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, includeArchived: z.boolean().default(false) }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId);
    const [projects, brands] = await Promise.all([
      entities.Project.filter({ tenant_id: workspace.id }, "-updated_date", 200),
      entities.Brand.filter({ tenant_id: workspace.id }, "name", 200),
    ]);
    return {
      projects: projects.filter((p) => data.includeArchived || p.status !== "archived").map((p) => pick(p, PROJECT_FIELDS)),
      brands: brands.map((b) => ({ id: b.id, name: b.name })),
    };
  });

const projectInput = z.object({
  name,
  brand_id: id.nullable().optional(),
  mode: z.enum(MODES).default("autopilot"),
  tier: z.enum(TIERS).default("economy"),
  max_approved_spend: z.number().int().min(0).max(10_000_000).nullable().optional(),
});

export const createProject = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, project: projectInput }))
  .handler(async ({ data, context }) => {
    const { entities, workspace, membership } = await requireWorkspaceRole(context, data.tenantId, CAN.edit);
    if (data.project.brand_id) await getOwned(entities, "Brand", data.project.brand_id, workspace.id);
    if (data.project.max_approved_spend != null && !CAN.manageWorkspace.includes(membership.role)) {
      throw new AccessError("Only owners and admins can set a project's spending cap.");
    }
    const p = await entities.Project.create({
      tenant_id: workspace.id,
      name: data.project.name,
      brand_id: data.project.brand_id ?? null,
      mode: data.project.mode,
      tier: data.project.tier,
      status: "draft",
      max_approved_spend: data.project.max_approved_spend ?? null,
      currency: "USD",
    });
    await logActivity({ context, entities, tenantId: workspace.id, action: "project.create", target: { type: "project", id: p.id, name: p.name }, detail: { cap: p.max_approved_spend } });
    return { id: p.id };
  });

export const getProject = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, projectId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace, membership } = await requireWorkspaceRole(context, data.tenantId);
    const project = await getOwned(entities, "Project", data.projectId, workspace.id);
    const brand = project.brand_id ? await entities.Brand.get(project.brand_id).catch(() => null) : null;
    const brands = await entities.Brand.filter({ tenant_id: workspace.id }, "name", 200);
    return {
      project: pick(project, PROJECT_FIELDS),
      brand: brand && brand.tenant_id === workspace.id ? { id: brand.id, name: brand.name } : null,
      brands: brands.map((b) => ({ id: b.id, name: b.name })),
      canEdit: CAN.edit.includes(membership.role),
      canSetCap: CAN.manageWorkspace.includes(membership.role),
    };
  });

export const updateProject = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(
    z.object({
      tenantId: id,
      projectId: id,
      changes: projectInput.partial().extend({ status: z.enum(PROJECT_STATUSES).optional() }),
    }),
  )
  .handler(async ({ data, context }) => {
    const { entities, workspace, membership } = await requireWorkspaceRole(context, data.tenantId, CAN.edit);
    const project = await getOwned(entities, "Project", data.projectId, workspace.id);
    if (data.changes.brand_id) await getOwned(entities, "Brand", data.changes.brand_id, workspace.id);
    const capChanged = "max_approved_spend" in data.changes && (data.changes.max_approved_spend ?? null) !== (project.max_approved_spend ?? null);
    if (capChanged && !CAN.manageWorkspace.includes(membership.role)) {
      throw new AccessError("Only owners and admins can change a project's spending cap.");
    }
    await entities.Project.update(data.projectId, data.changes);
    // The ledger enforces the cap when credits are reserved; it is synced again before every job, so
    // a sync that fails here (billing not connected yet) is caught up later.
    if (capChanged) await syncLedger(() => ledger.setProjectCap(workspace.id, project.id, data.changes.max_approved_spend ?? null));
    const target = { type: "project", id: project.id, name: data.changes.name ?? project.name };
    if (capChanged) await logActivity({ context, entities, tenantId: workspace.id, action: "project.cap", target, detail: { from: project.max_approved_spend ?? null, to: data.changes.max_approved_spend ?? null } });
    const other = Object.keys(data.changes).filter((k) => k !== "max_approved_spend" && data.changes[k] !== project[k]);
    if (other.length) await logActivity({ context, entities, tenantId: workspace.id, action: "project.update", target, detail: { changed: other.join(", "), status: data.changes.status ?? null } });
    return { ok: true };
  });

// ───────────────────────────── brands ─────────────────────────────

export const listBrands = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace, membership } = await requireWorkspaceRole(context, data.tenantId);
    const brands = await entities.Brand.filter({ tenant_id: workspace.id }, "name", 200);
    return { brands: brands.map((b) => pick(b, BRAND_FIELDS)), canEdit: CAN.manageBrand.includes(membership.role) };
  });

const hex = z.string().regex(/^#[0-9a-fA-F]{6}$/, "Use a colour code like #1EE8F5.");
const shortList = (max) => z.array(z.string().trim().min(1).max(80)).max(max).default([]);

export const saveBrand = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(
    z.object({
      tenantId: id,
      brandId: id.optional(),
      brand: z.object({
        name,
        colours: z.array(hex).max(12).default([]),
        fonts: shortList(6),
        image_style: z.string().trim().max(500).default(""),
        voice_rules: z.string().max(4000).default(""),
        banned_terms: shortList(100),
        required_disclaimers: shortList(20),
        // Terms never to translate (Section 29): brand and product names, kept as written in every language.
        glossary: z.array(z.object({ term: z.string().trim().min(1).max(80), note: z.string().trim().max(200).default("") })).max(200).default([]),
      }),
    }),
  )
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.manageBrand);
    if (data.brandId) {
      await getOwned(entities, "Brand", data.brandId, workspace.id);
      await entities.Brand.update(data.brandId, data.brand);
      await logActivity({ context, entities, tenantId: workspace.id, action: "brand.save", target: { type: "brand", id: data.brandId, name: data.brand.name } });
      return { id: data.brandId };
    }
    const b = await entities.Brand.create({ tenant_id: workspace.id, ...data.brand });
    await logActivity({ context, entities, tenantId: workspace.id, action: "brand.save", target: { type: "brand", id: b.id, name: b.name }, detail: { created: true } });
    return { id: b.id };
  });

export const deleteBrand = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, brandId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.manageBrand);
    const brand = await getOwned(entities, "Brand", data.brandId, workspace.id);
    const inUse = await entities.Project.filter({ tenant_id: workspace.id, brand_id: data.brandId }, "-created_date", 1);
    if (inUse.length) throw new AccessError("This brand is used by a project. Change the project's brand first.", 409);
    await entities.Brand.delete(data.brandId);
    await logActivity({ context, entities, tenantId: workspace.id, action: "brand.delete", target: { type: "brand", id: brand.id, name: brand.name } });
    return { ok: true };
  });

// ───────────────────────────── team ─────────────────────────────

export const listMembers = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace, membership } = await requireWorkspaceRole(context, data.tenantId);
    const rows = await entities.Membership.filter({ tenant_id: workspace.id }, "-created_date", 500);
    return {
      members: rows.filter((m) => m.status !== "revoked").map((m) => pick(m, MEMBER_FIELDS)),
      canManage: CAN.manageTeam.includes(membership.role),
      myRole: membership.role,
      myEmail: normalizeEmail(context.user.email),
    };
  });

export const inviteMember = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, email: z.email("Please enter a valid email.").max(200), role }))
  .handler(async ({ data, context }) => {
    const { entities, workspace, membership } = await requireWorkspaceRole(context, data.tenantId, CAN.manageTeam);
    if (data.role === "owner" && membership.role !== "owner") throw new AccessError("Only an owner can invite another owner.");
    const email = normalizeEmail(data.email);
    const existing = await entities.Membership.filter({ tenant_id: workspace.id, user_email: email }, "-created_date", 5);
    const action = inviteAction(existing);
    if (action.block) throw new AccessError(action.block, 409);
    const expires = new Date(Date.now() + INVITE_DAYS * 24 * 3600 * 1000).toISOString();
    const fields = { role: data.role, invited_by: normalizeEmail(context.user.email), invite_expires_at: expires };
    // An expired invitation is renewed rather than duplicated.
    const invite = action.renew
      ? await entities.Membership.update(action.renew.id, fields)
      : await entities.Membership.create({ tenant_id: workspace.id, user_email: email, status: "invited", ...fields });
    await logActivity({ context, entities, tenantId: workspace.id, action: "member.invite", target: { type: "member", name: email }, detail: { role: data.role } });
    // Base44 can always email people who already use the app; other addresses need a custom email
    // domain on a paid plan. If the email can't go, the invitation still shows when they sign in.
    const mail = await sendNotifications({
      entities, send: emailSender(context), tenantId: workspace.id, kind: "invitation", recipients: [email], ref: invite.id,
      actorEmail: context.user.email,
      data: { actorName: context.user.full_name || normalizeEmail(context.user.email), workspaceName: workspace.name, roleLabel: data.role.replace(/^./, (c) => c.toUpperCase()), expires: new Date(expires).toUTCString().slice(5, 16) },
    });
    return { ok: true, expires, emailed: mail.sent > 0 };
  });

/** Owners can't be demoted or removed if they are the last owner, so a workspace never loses its owner. */
async function assertNotLastOwner(entities, tenantId, target) {
  if (target.role !== "owner" || target.status !== "active") return;
  const owners = await entities.Membership.filter({ tenant_id: tenantId, role: "owner", status: "active" }, "-created_date", 3);
  if (owners.length <= 1) throw new AccessError("A workspace needs at least one owner. Make someone else an owner first.", 409);
}

export const changeMemberRole = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, membershipId: id, role }))
  .handler(async ({ data, context }) => {
    const { entities, workspace, membership } = await requireWorkspaceRole(context, data.tenantId, CAN.manageTeam);
    const target = await getOwned(entities, "Membership", data.membershipId, workspace.id);
    if ((target.role === "owner" || data.role === "owner") && membership.role !== "owner") {
      throw new AccessError("Only an owner can change owner roles.");
    }
    if (data.role !== "owner") await assertNotLastOwner(entities, workspace.id, target);
    await entities.Membership.update(target.id, { role: data.role });
    if (target.status === "active") await syncLedger(() => ledger.syncMember(workspace.id, normalizeEmail(target.user_email), data.role, "active", target.team_id ?? null));
    await logActivity({ context, entities, tenantId: workspace.id, action: "member.role", target: { type: "member", id: target.id, name: normalizeEmail(target.user_email) }, detail: { from: target.role, to: data.role } });
    return { ok: true };
  });

export const removeMember = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, membershipId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace, membership } = await requireWorkspaceRole(context, data.tenantId, CAN.view);
    const target = await getOwned(entities, "Membership", data.membershipId, workspace.id);
    const isSelf = normalizeEmail(target.user_email) === normalizeEmail(context.user.email);
    if (!isSelf && !CAN.manageTeam.includes(membership.role)) throw new AccessError("Your role can't remove members.");
    if (!isSelf && target.role === "owner" && membership.role !== "owner") throw new AccessError("Only an owner can remove an owner.");
    await assertNotLastOwner(entities, workspace.id, target);
    await entities.Membership.update(target.id, { status: "revoked" });
    // A Meta connection made with their sign-in stops being used once they've left.
    const metaDisconnected = await disconnectMetaOf(entities, workspace.id, target.user_email);
    const googleDisconnected = await disconnectGoogleOf(entities, workspace.id, target.user_email);
    const tiktokDisconnected = await disconnectTikTokOf(entities, workspace.id, target.user_email);
    // Their open tasks stay assigned (nothing is changed for them); the remover is told so they can reassign.
    const openTasks = target.status === "active"
      ? openTasksFor(await entities.Task.filter({ tenant_id: workspace.id, assignee_email: normalizeEmail(target.user_email) }, "-created_date", 500), target.user_email)
      : 0;
    if (target.status === "active") {
      await syncLedger(() => ledger.syncMember(workspace.id, normalizeEmail(target.user_email), target.role, "revoked", target.team_id ?? null));
    }
    await logActivity({ context, entities, tenantId: workspace.id, action: isSelf ? "member.leave" : "member.remove", target: { type: "member", id: target.id, name: isSelf ? null : normalizeEmail(target.user_email) }, detail: { role: target.role, was: target.status } });
    return { ok: true, leftWorkspace: isSelf, openTasks, metaDisconnected, googleDisconnected, tiktokDisconnected };
  });

// ───────────────────────────── credits ─────────────────────────────

/**
 * Balance and history from the ledger (Section 14). If billing isn't connected yet,
 * says so honestly instead of showing made-up numbers.
 */
export const getCredits = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId);
    const email = normalizeEmail(context.user.email);
    try {
      // Keep the ledger's copy of the workspace and its members current (idempotent).
      await ledger.syncTenant(workspace.id, workspace.name);
      const members = await entities.Membership.filter({ tenant_id: workspace.id, status: "active" }, "-created_date", 500);
      await Promise.all(members.map((m) => ledger.syncMember(workspace.id, normalizeEmail(m.user_email), m.role, "active", m.team_id ?? null)));
      const [balance, entries] = await Promise.all([ledger.balance(workspace.id, email), ledger.entries(workspace.id, email, 50)]);
      return { connected: true, balance, entries };
    } catch (error) {
      if (isLedgerOffline(error)) return { connected: false, balance: null, entries: [] };
      throw new Error(error?.message ?? "Couldn't load credits right now. Nothing was charged.");
    }
  });
