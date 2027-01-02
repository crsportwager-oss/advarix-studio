// Server helpers for storyboard panels (Section 22). A panel's preview and final render are ordinary
// generations (image and video), so they go through the same checks, price, approval and ledger as the
// Create tab; this module turns a panel into that request, built here from the stored panel, never
// from what the browser sends.
import { licenceStatus } from "@/lib/rights";
import { dependencyBlock, ensureScenes } from "@/lib/shot-graph";
import { finalRenderBlock, panelPrompt, panelReady } from "@/lib/storyboard-rules";
import { AccessError, getOwned } from "@/lib/workspace.server";

export const PREVIEW_MODEL = "base44.generate-image";
export const FINAL_MODEL = "runway.video";

const blocked = (message) => Object.assign(new AccessError(message, 422), { code: "VALIDATION_FAILED" });

/** Whether an asset has a licence allowing commercial use, so it can be sent to a model as a reference. */
export async function usableForReference(entities, workspace, asset, now = Date.now()) {
  if (!asset?.licence_id) return false;
  const l = await entities.Licence.get(asset.licence_id).catch(() => null);
  return Boolean(l && l.tenant_id === workspace.id && l.commercial_use && licenceStatus(l, now) !== "expired");
}

/** The latest delivered output of each stage for each panel, and jobs still waiting or running. */
export async function panelOutputs(entities, workspace, storyboard) {
  const gens = await entities.Generation.filter({ tenant_id: workspace.id, storyboard_id: storyboard.id }, "-created_date", 300);
  const out = {};
  for (const g of gens) {
    const slot = (out[g.panel_id] ??= { preview: null, final: null, open: [] });
    const stage = g.panel_stage === "final" ? "final" : "preview";
    if (!slot[stage] && (g.output_asset_ids ?? []).length && ["succeeded", "partially_succeeded"].includes(g.state)) {
      slot[stage] = { generation_id: g.id, asset_id: g.output_asset_ids[0], revision: g.panel_revision ?? null, skipped_approval: Boolean(g.skip_approval) };
    }
    if (!["succeeded", "partially_succeeded", "failed_technical", "failed_policy", "cancelled", "reconciled"].includes(g.state)) slot.open.push(g);
  }
  return { gens, byPanel: out };
}

/**
 * The generation request for a panel's preview or final render:
 * { modelId, prompt, count, ratio, referenceAssetIds, link }, where link is stored on the Generation.
 * A preview uses the panel's character reference images. A final render starts from the panel's latest
 * preview when that image has a commercial licence (Studio's rule for any reference); otherwise it's
 * made from the description alone.
 */
export async function panelRequest({ entities, workspace, project, storyboardId, panelId, stage, skipApproval = false }) {
  const storyboard = await getOwned(entities, "Storyboard", storyboardId, workspace.id);
  if (storyboard.project_id !== project.id) throw new AccessError("Not found.", 404);
  const panel = (storyboard.panels ?? []).find((p) => p.id === panelId);
  if (!panel) throw new AccessError("That panel isn't in this storyboard any more.", 404);
  if (!panelReady(panel)) throw blocked("Describe the panel (what happens or where) before making it.");
  const scene = ensureScenes(storyboard).scenes.find((s) => s.id === panel.scene_id) ?? null;
  const link = { storyboard_id: storyboard.id, panel_id: panel.id, panel_stage: stage, panel_revision: panel.revision, skip_approval: stage === "final" && skipApproval };

  if (stage === "preview") {
    return { modelId: PREVIEW_MODEL, prompt: panelPrompt(panel, "preview", 2000, scene), count: 1, ratio: null, referenceAssetIds: panel.character_asset_ids ?? [], characterId: panel.character_id ?? null, link };
  }
  const why = finalRenderBlock(panel, { skipApproval });
  if (why) throw blocked(why);
  const { byPanel } = await panelOutputs(entities, workspace, storyboard);
  // A shot that continues from others renders after them (Section 20); skipping approval doesn't skip this.
  const waits = dependencyBlock(panel, storyboard.panels, finalsOf(byPanel));
  if (waits) throw blocked(waits);
  const preview = byPanel[panel.id]?.preview;
  let start = [];
  if (preview && preview.revision === panel.revision) {
    const asset = await entities.Asset.get(preview.asset_id).catch(() => null);
    if (asset?.tenant_id === workspace.id && asset.status === "ready" && (await usableForReference(entities, workspace, asset))) start = [asset.id];
  }
  return { modelId: FINAL_MODEL, prompt: panelPrompt(panel, "final", 2000, scene), count: panel.duration_seconds, ratio: storyboard.ratio ?? "landscape", referenceAssetIds: start, link: { ...link, start_from_preview: start.length > 0 } };
}

const finalsOf = (byPanel) => Object.fromEntries(Object.entries(byPanel).map(([k, v]) => [k, v.final]));

/**
 * Run again when a final render is approved: the panel must still exist, be unchanged, be approved
 * unless approval was skipped, and the shots it continues from must have current videos.
 */
export async function finalRenderStillAllowed(entities, workspace, gen) {
  const storyboard = await entities.Storyboard.get(gen.storyboard_id).catch(() => null);
  const panel = storyboard?.tenant_id === workspace.id ? (storyboard.panels ?? []).find((p) => p.id === gen.panel_id) : null;
  const why = finalRenderBlock(panel, { skipApproval: Boolean(gen.skip_approval), revision: gen.panel_revision ?? null });
  if (why || !(panel.depends_on ?? []).length) return why;
  const { byPanel } = await panelOutputs(entities, workspace, storyboard);
  return dependencyBlock(panel, storyboard.panels, finalsOf(byPanel));
}
