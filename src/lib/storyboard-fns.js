// Server functions for the Storyboard tab (Section 22). Panels are edited, reordered and approved here
// for free. A panel's preview and final render are paid generations, priced and approved through
// estimateGeneration / approveGeneration (src/lib/job-fns.js) with the panel named, so they share every
// check and the ledger flow with the Create tab.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { logActivity } from "@/lib/activity.server";
import { requireUser } from "@/lib/auth-middleware";
import { isLedgerOffline, ledger } from "@/lib/ledger.server";
import { FINAL_STATES, getModel, syncFromJob } from "@/lib/models";
import { FINAL_MODEL, PREVIEW_MODEL, panelOutputs, usableForReference } from "@/lib/storyboard.server";
import { PANEL_DURATIONS, PANEL_LIMITS, STORYBOARD_RATIOS, applyPanelEdit, cleanPanel, isApproved, missingLines, movePanel, panelsFromScript } from "@/lib/storyboard-rules";
import { isEvidence, signedUrl } from "@/lib/uploads.server";
import { AccessError, CAN, getOwned, normalizeEmail, requireWorkspaceRole } from "@/lib/workspace.server";

const id = z.string().min(1).max(100);
const panelId = z.string().min(1).max(40);
const VIEW_ROLES = ["owner", "admin", "editor", "reviewer", "viewer"];
// Approving a panel signs off the shot, so reviewers can approve as well as editors.
const APPROVE_ROLES = ["owner", "admin", "editor", "reviewer"];

const panelInput = z.object({
  id: panelId.optional(),
  heading: z.string().max(PANEL_LIMITS.heading).default(""),
  description: z.string().max(PANEL_LIMITS.description).default(""),
  characters: z.string().max(PANEL_LIMITS.characters).default(""),
  character_asset_ids: z.array(id).max(PANEL_LIMITS.characterRefs).default([]),
  camera: z.string().max(PANEL_LIMITS.camera).default(""),
  lighting: z.string().max(PANEL_LIMITS.lighting).default(""),
  environment: z.string().max(PANEL_LIMITS.environment).default(""),
  dialogue: z.string().max(PANEL_LIMITS.dialogue).default(""),
  duration_seconds: z.number().int().refine((n) => PANEL_DURATIONS.includes(n), "Choose 5 or 10 seconds."),
});

const summary = (s) => {
  const panels = s.panels ?? [];
  return {
    id: s.id, title: s.title, ratio: s.ratio, script_id: s.script_id ?? null, script_version: s.script_version ?? null,
    panels: panels.length, approved: panels.filter(isApproved).length, seconds: panels.reduce((n, p) => n + (p.duration_seconds ?? 0), 0),
    updated_date: s.updated_date ?? s.created_date,
  };
};
const jobView = (g) => ({ id: g.id, stage: g.panel_stage, state: g.state, estimated_credits: g.estimated_credits ?? null, skip_approval: Boolean(g.skip_approval) });

async function saveBoard(entities, storyboard, panels, email) {
  if (panels.length > PANEL_LIMITS.panels) throw Object.assign(new AccessError(`A storyboard can have at most ${PANEL_LIMITS.panels} panels.`, 422), { code: "VALIDATION_FAILED" });
  return entities.Storyboard.update(storyboard.id, { panels, updated_by: email });
}
async function ownBoard(entities, workspace, storyboardId) {
  return getOwned(entities, "Storyboard", storyboardId, workspace.id);
}

/** The project's storyboards, and the scripts a new one can be made from. */
export const getStoryboards = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, projectId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace, membership } = await requireWorkspaceRole(context, data.tenantId, VIEW_ROLES);
    const project = await getOwned(entities, "Project", data.projectId, workspace.id);
    const [boards, scripts] = await Promise.all([
      entities.Storyboard.filter({ tenant_id: workspace.id, project_id: project.id }, "-updated_date", 100),
      entities.Script.filter({ tenant_id: workspace.id, project_id: project.id }, "-updated_date", 100),
    ]);
    return {
      storyboards: boards.map(summary),
      scripts: scripts.map((s) => ({ id: s.id, title: s.title, current_version: s.current_version })),
      canRun: CAN.edit.includes(membership.role),
      canApprove: APPROVE_ROLES.includes(membership.role),
    };
  });

/** One storyboard with each panel's latest preview and final render, prices, and images usable as character references. */
export const getStoryboard = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, storyboardId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace, membership } = await requireWorkspaceRole(context, data.tenantId, VIEW_ROLES);
    const board = await ownBoard(entities, workspace, data.storyboardId);
    const email = normalizeEmail(context.user.email);
    const { videoConfigured } = await import("@/lib/providers/runway-video.server");
    const videoOn = videoConfigured();

    // Bring unfinished panel jobs up to date, as the Create tab's history does.
    let { byPanel } = await panelOutputs(entities, workspace, board);
    const open = Object.values(byPanel).flatMap((s) => s.open);
    let moved = false;
    for (const g of open) {
      if (g.state === "estimated") continue;
      try {
        if (g.state === "running" && g.provider_task_id && getModel(g.model_id)?.async) {
          const { advanceVideo } = await import("@/lib/video-jobs.server");
          const after = await advanceVideo({ context, entities, ledger, gen: g });
          if (after.state !== g.state) { moved = true; continue; }
        }
        const change = syncFromJob(g, await ledger.getJob(workspace.id, email, g.ledger_job_id));
        if (change && FINAL_STATES.has(change.state)) { await entities.Generation.update(g.id, change); moved = true; }
      } catch {
        // Shown as it was; the next load tries again.
      }
    }
    if (moved) ({ byPanel } = await panelOutputs(entities, workspace, board));

    let prices = [];
    let balance = null;
    let billing = "connected";
    try {
      [prices, balance] = await Promise.all([ledger.prices([PREVIEW_MODEL, FINAL_MODEL]), ledger.balance(workspace.id, email)]);
    } catch (error) {
      if (!isLedgerOffline(error)) throw error;
      billing = "offline";
    }
    const priceOf = (m) => prices.find((p) => p.provider_model_id === m)?.credits_per_unit ?? null;

    const assetView = async (slot) => {
      if (!slot) return null;
      const a = await entities.Asset.get(slot.asset_id).catch(() => null);
      if (!a || a.tenant_id !== workspace.id || a.status === "deleted") return null;
      return { ...slot, name: a.name, type: a.type, url: await signedUrl(context, a, 3600), licensed: await usableForReference(entities, workspace, a) };
    };
    const panels = await Promise.all((board.panels ?? []).map(async (p) => {
      const slot = byPanel[p.id] ?? { preview: null, final: null, open: [] };
      const [preview, final] = await Promise.all([assetView(slot.preview), assetView(slot.final)]);
      return {
        ...p, approved: isApproved(p),
        preview: preview && { ...preview, stale: preview.revision !== p.revision },
        final: final && { ...final, stale: final.revision !== p.revision },
        jobs: slot.open.map(jobView),
      };
    }));

    // Images in the project that can be chosen as character references.
    const images = (await entities.Asset.filter({ tenant_id: workspace.id, project_id: board.project_id, type: "image", status: "ready" }, "-created_date", 100)).filter((a) => !isEvidence(a)).slice(0, 48);
    const references = await Promise.all(images.map(async (a) => ({ id: a.id, name: a.name, url: await signedUrl(context, a, 3600), usable: await usableForReference(entities, workspace, a) })));

    // Lines the panels came from that the script no longer has (it was edited since).
    let scriptInfo = null;
    if (board.script_id) {
      const script = await entities.Script.get(board.script_id).catch(() => null);
      if (script?.tenant_id === workspace.id) {
        const [v] = await entities.ScriptVersion.filter({ tenant_id: workspace.id, script_id: script.id, number: script.current_version }, "-created_date", 1);
        const missing = v ? missingLines(board.panels ?? [], v.scenes ?? []) : {};
        scriptInfo = { id: script.id, title: script.title, current_version: script.current_version, used_version: board.script_version ?? null, missing };
      }
    }

    return {
      storyboard: { ...summary(board), panels },
      script: scriptInfo,
      prices: { preview: priceOf(PREVIEW_MODEL), finalPerSecond: videoOn ? priceOf(FINAL_MODEL) : null },
      videoOn, balance, billing, references,
      canRun: CAN.edit.includes(membership.role),
      canApprove: APPROVE_ROLES.includes(membership.role),
    };
  });

/** A new storyboard: one panel per scene of a script's latest version, or one empty panel. */
export const createStoryboard = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, projectId: id, title: z.string().trim().min(1).max(120), ratio: z.enum(Object.keys(STORYBOARD_RATIOS)), scriptId: id.nullable().default(null) }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.edit);
    const project = await getOwned(entities, "Project", data.projectId, workspace.id);
    const email = normalizeEmail(context.user.email);
    let panels = [cleanPanel({})];
    let scriptLink = {};
    if (data.scriptId) {
      const script = await getOwned(entities, "Script", data.scriptId, workspace.id);
      if (script.project_id !== project.id) throw new AccessError("Not found.", 404);
      const [v] = await entities.ScriptVersion.filter({ tenant_id: workspace.id, script_id: script.id, number: script.current_version }, "-created_date", 1);
      const made = panelsFromScript(v?.scenes ?? [], script.language);
      if (made.length) panels = made;
      scriptLink = { script_id: script.id, script_version: script.current_version };
    }
    const board = await entities.Storyboard.create({ tenant_id: workspace.id, project_id: project.id, title: data.title, ratio: data.ratio, panels, ...scriptLink, created_by: email, updated_by: email });
    await logActivity({ context, entities, tenantId: workspace.id, action: "storyboard.create", target: { type: "storyboard", id: board.id, name: board.title }, detail: { panels: panels.length, from_script: Boolean(data.scriptId) } });
    return { storyboard: summary(board) };
  });

/**
 * Add a panel (after another, or at the end) or save an edited one. Changing what a panel shows makes
 * a new revision and withdraws its approval, so the video can't be rendered from an unapproved shot.
 */
export const savePanel = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, storyboardId: id, panel: panelInput, afterPanelId: panelId.nullable().default(null) }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.edit);
    const board = await ownBoard(entities, workspace, data.storyboardId);
    const panels = board.panels ?? [];
    for (const assetId of data.panel.character_asset_ids) {
      const a = await getOwned(entities, "Asset", assetId, workspace.id);
      if (a.type !== "image" || a.status !== "ready" || isEvidence(a)) throw Object.assign(new AccessError(`"${a.name}" can't be a character reference; only ready images can.`, 422), { code: "VALIDATION_FAILED" });
    }
    const i = data.panel.id ? panels.findIndex((p) => p.id === data.panel.id) : -1;
    if (data.panel.id && i < 0) throw new AccessError("That panel isn't in this storyboard any more.", 404);
    const before = i >= 0 ? panels[i] : null;
    const saved = applyPanelEdit(before, data.panel);
    let next;
    if (before) next = panels.map((p, k) => (k === i ? saved : p));
    else {
      const at = data.afterPanelId ? panels.findIndex((p) => p.id === data.afterPanelId) + 1 : panels.length;
      next = [...panels.slice(0, at || panels.length), saved, ...panels.slice(at || panels.length)];
    }
    const email = normalizeEmail(context.user.email);
    await saveBoard(entities, board, next, email);
    if (!before || saved.revision !== before.revision) {
      await logActivity({ context, entities, tenantId: workspace.id, action: "storyboard.edit", target: { type: "storyboard", id: board.id, name: board.title }, detail: { panel: saved.id, revision: saved.revision, approval_withdrawn: Boolean(before && isApproved(before)) } });
    }
    return { panel: saved };
  });

/** Move a panel one place earlier or later. */
export const movePanelFn = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, storyboardId: id, panelId, step: z.union([z.literal(-1), z.literal(1)]) }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.edit);
    const board = await ownBoard(entities, workspace, data.storyboardId);
    const next = movePanel(board.panels ?? [], data.panelId, data.step);
    await saveBoard(entities, board, next, normalizeEmail(context.user.email));
    await logActivity({ context, entities, tenantId: workspace.id, action: "storyboard.reorder", target: { type: "storyboard", id: board.id, name: board.title }, detail: { panel: data.panelId, step: data.step } });
    return { order: next.map((p) => p.id) };
  });

/** Delete a panel. Its past previews and renders stay in the project's assets and billing history. */
export const deletePanel = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, storyboardId: id, panelId }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.edit);
    const board = await ownBoard(entities, workspace, data.storyboardId);
    const next = (board.panels ?? []).filter((p) => p.id !== data.panelId);
    await saveBoard(entities, board, next, normalizeEmail(context.user.email));
    await logActivity({ context, entities, tenantId: workspace.id, action: "storyboard.edit", target: { type: "storyboard", id: board.id, name: board.title }, detail: { panel: data.panelId, deleted: true } });
    return { ok: true };
  });

/** Approve a panel as it is now (its current revision), or withdraw approval. */
export const setPanelApproval = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, storyboardId: id, panelId, approved: z.boolean(), revision: z.number().int().min(1) }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, APPROVE_ROLES);
    const board = await ownBoard(entities, workspace, data.storyboardId);
    const panel = (board.panels ?? []).find((p) => p.id === data.panelId);
    if (!panel) throw new AccessError("That panel isn't in this storyboard any more.", 404);
    // Approve exactly what the member saw: if someone changed the panel meanwhile, they must look again.
    if (data.approved && panel.revision !== data.revision) throw new AccessError("This panel was changed since you opened it. Look at it again before approving.", 409);
    const next = board.panels.map((p) => (p.id === panel.id ? { ...p, approved_revision: data.approved ? p.revision : null } : p));
    await saveBoard(entities, board, next, normalizeEmail(context.user.email));
    await logActivity({ context, entities, tenantId: workspace.id, action: data.approved ? "storyboard.approve_panel" : "storyboard.unapprove_panel", target: { type: "storyboard", id: board.id, name: board.title }, detail: { panel: panel.id, revision: panel.revision } });
    return { approved: data.approved };
  });

/** Delete a storyboard. Previews and renders stay in the project's assets and billing history. */
export const deleteStoryboard = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, storyboardId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.edit);
    const board = await ownBoard(entities, workspace, data.storyboardId);
    await entities.Storyboard.delete(board.id);
    await logActivity({ context, entities, tenantId: workspace.id, action: "storyboard.delete", target: { type: "storyboard", id: board.id, name: board.title }, detail: { panels: (board.panels ?? []).length } });
    return { ok: true };
  });
