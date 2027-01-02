// Storyboard engine (Section 22). Pure rules shared by the server and the Storyboard tab, tested directly.
//
// A storyboard is an ordered list of panels. Each panel describes one shot: what happens, who's in it
// (with optional reference images), camera, lighting, environment, dialogue and length. A panel made
// from a script keeps the ids of its scene and lines, so a shot traces back to the words it came from.
//
// Each panel has two paid steps, each its own job, so redoing one panel charges only that panel:
//   preview: one still image, the economical step, to check the shot before spending on video;
//   final:   a video clip, allowed only once the panel is approved (unless the member chooses to skip
//            approval for that render). Editing an approved panel withdraws its approval.
// The panel order is the shot order. Panels belong to scenes, whose continuity records (time of day,
// wardrobe, props, lighting, character state) are added to every shot's description; the shot graph
// built from both is in src/lib/shot-graph.js (Section 20).
import { allLines, estimateSeconds } from "@/lib/script-rules";

export const PANEL_LIMITS = { panels: 60, heading: 160, description: 800, characters: 300, camera: 200, lighting: 200, environment: 300, dialogue: 1000, characterRefs: 3, audio: 300, dependsOn: 3 };
// How a shot joins the one before it in the assembled film.
export const TRANSITIONS = { cut: "Cut", dissolve: "Dissolve", fade: "Fade through black" };
export const PANEL_DURATIONS = [5, 10];
export const STORYBOARD_RATIOS = { landscape: "Landscape 16:9", portrait: "Portrait 9:16" };
export const PANEL_TEXT_FIELDS = ["heading", "description", "characters", "camera", "lighting", "environment", "dialogue"];

const clip = (v, n) => String(v ?? "").replace(/[ \t]+/g, " ").trim().slice(0, n);
const newId = () => `p${crypto.randomUUID().replace(/-/g, "").slice(0, 10)}`;

/** A clean panel from the editor or the server, keeping its id, revision and approval. */
export function cleanPanel(input, makeId = newId) {
  const p = {
    id: typeof input?.id === "string" && /^[A-Za-z0-9_-]{1,40}$/.test(input.id) ? input.id : makeId(),
    scene_id: typeof input?.scene_id === "string" ? input.scene_id.slice(0, 40) : null,
    line_ids: Array.isArray(input?.line_ids) ? input.line_ids.filter((x) => typeof x === "string").slice(0, 80).map((x) => x.slice(0, 40)) : [],
    character_asset_ids: Array.isArray(input?.character_asset_ids) ? [...new Set(input.character_asset_ids.filter((x) => typeof x === "string"))].slice(0, PANEL_LIMITS.characterRefs) : [],
    duration_seconds: PANEL_DURATIONS.includes(input?.duration_seconds) ? input.duration_seconds : PANEL_DURATIONS[0],
    revision: Number.isInteger(input?.revision) && input.revision > 0 ? input.revision : 1,
    approved_revision: Number.isInteger(input?.approved_revision) ? input.approved_revision : null,
    // Shot graph fields (Section 20). They shape the schedule and the edit, not the picture, so changing
    // them keeps the panel's approval.
    audio: String(input?.audio ?? "").trim().slice(0, PANEL_LIMITS.audio),
    depends_on: Array.isArray(input?.depends_on) ? [...new Set(input.depends_on.filter((x) => typeof x === "string" && /^[A-Za-z0-9_-]{1,40}$/.test(x)))].slice(0, PANEL_LIMITS.dependsOn) : [],
    transition: Object.hasOwn(TRANSITIONS, input?.transition) ? input.transition : "cut",
    // A workspace character (Section 23): its references and profile go into the preview, which is checked for drift.
    character_id: typeof input?.character_id === "string" && /^[A-Za-z0-9_-]{1,100}$/.test(input.character_id) ? input.character_id : null,
  };
  p.depends_on = p.depends_on.filter((x) => x !== p.id);
  for (const f of PANEL_TEXT_FIELDS) p[f] = f === "dialogue" || f === "description" ? String(input?.[f] ?? "").trim().slice(0, PANEL_LIMITS[f]) : clip(input?.[f], PANEL_LIMITS[f]);
  return p;
}

/** Whether what a panel shows changed (which withdraws its approval and dates its preview). */
export const panelChanged = (before, after) =>
  !before || (before.scene_id ?? null) !== (after.scene_id ?? null) || (before.character_id ?? null) !== (after.character_id ?? null) || PANEL_TEXT_FIELDS.some((f) => (before[f] ?? "") !== (after[f] ?? "")) || before.duration_seconds !== after.duration_seconds ||
  JSON.stringify(before.character_asset_ids ?? []) !== JSON.stringify(after.character_asset_ids ?? []);

/** The saved panel: a new revision when its content changed, and then no longer approved. */
export function applyPanelEdit(before, input) {
  // Moving a panel to another scene changes its continuity, so it counts as a change.
  const sceneId = input?.scene_id !== undefined ? input.scene_id : before?.scene_id;
  const next = cleanPanel({ ...input, id: before?.id ?? input?.id, scene_id: sceneId, line_ids: before?.line_ids ?? input?.line_ids });
  if (!before) return { ...next, revision: 1, approved_revision: null };
  if (!panelChanged(before, next)) return { ...next, revision: before.revision, approved_revision: before.approved_revision ?? null };
  return { ...next, revision: before.revision + 1, approved_revision: null };
}

export const isApproved = (panel) => Boolean(panel) && panel.approved_revision === panel.revision;

/** Panels in a new order: the panel moves one place (-1 earlier, +1 later). Unchanged at the ends. */
export function movePanel(panels, panelId, step) {
  const i = panels.findIndex((p) => p.id === panelId);
  const j = i + step;
  if (i < 0 || j < 0 || j >= panels.length) return panels;
  const out = [...panels];
  [out[i], out[j]] = [out[j], out[i]];
  return out;
}

/**
 * Whether a final render may start for this panel (acceptance: not on an unapproved panel unless the
 * member chose to skip approval). `revision` is the panel revision the job was priced for.
 * Returns null when it may start, else a plain reason.
 */
export function finalRenderBlock(panel, { skipApproval = false, revision = null } = {}) {
  if (!panel) return "This panel was deleted.";
  if (revision != null && revision !== panel.revision) return "This panel changed since the price was given. Get a new price.";
  if (skipApproval) return null;
  return isApproved(panel) ? null : "Approve this panel before rendering its video, or choose to skip approval for this render.";
}

/**
 * The description sent to the image or video model for a panel, with its scene's continuity record so
 * every shot in a scene keeps the same time of day, wardrobe, props and character state. The panel's own
 * setting and lighting win over the scene's. Dialogue and audio aren't drawn, so they're left out.
 */
export function panelPrompt(panel, stage = "preview", max = 2000, scene = null) {
  const setting = panel.environment || scene?.location;
  const lighting = panel.lighting || scene?.lighting;
  const parts = [
    stage === "preview" ? "Storyboard frame, cinematic still:" : "Cinematic video shot:",
    panel.description,
    setting && `Setting: ${setting}.`,
    scene?.time_of_day && `Time of day: ${scene.time_of_day}.`,
    panel.characters && `Characters: ${panel.characters}.`,
    scene?.wardrobe && `Wardrobe: ${scene.wardrobe}.`,
    scene?.character_state && `Character state: ${scene.character_state}.`,
    scene?.props && `Props: ${scene.props}.`,
    panel.camera && `Camera: ${panel.camera}.`,
    lighting && `Lighting: ${lighting}.`,
  ].filter(Boolean).map((s) => s.trim());
  return parts.join(" ").replace(/\.\./g, ".").slice(0, max);
}

/** Enough to describe a panel for an image or video: it needs a description or a setting. */
export const panelReady = (panel) => (panel.description?.trim().length ?? 0) >= 3 || (panel.environment?.trim().length ?? 0) >= 3;

/**
 * One panel per scene of a script version. Action lines become the description, shot lines the camera,
 * the heading the environment, and narration and dialogue the panel's dialogue. The panel lasts 5 or
 * 10 seconds, whichever better fits the scene's spoken time. Each panel keeps its scene and line ids.
 */
export function panelsFromScript(scenes, language = "en", makeId = newId) {
  return (scenes ?? []).slice(0, PANEL_LIMITS.panels).map((s) => {
    const of = (...kinds) => s.lines.filter((l) => kinds.includes(l.kind));
    const spoken = estimateSeconds([s], language);
    return cleanPanel({
      id: makeId(),
      scene_id: s.id,
      line_ids: s.lines.map((l) => l.id),
      heading: s.heading,
      description: [s.description, ...of("action").map((l) => l.text)].filter(Boolean).join(" "),
      environment: s.heading,
      camera: of("shot").map((l) => l.text).join(" "),
      dialogue: of("narration", "dialogue", "on_screen").map((l) => (l.kind === "dialogue" && l.speaker ? `${l.speaker}: ${l.text}` : l.kind === "on_screen" ? `[On screen] ${l.text}` : l.text)).join("\n"),
      duration_seconds: spoken > 6 ? 10 : 5,
    }, makeId);
  });
}

/** For each panel, the script lines it came from that are no longer in the given script version. */
export function missingLines(panels, scenes) {
  const ids = new Set(allLines(scenes).map((l) => l.id));
  return Object.fromEntries(panels.map((p) => [p.id, p.line_ids.filter((id) => !ids.has(id))]));
}

/** Totals for the storyboard header: length, approved panels, and the expected cost of every final render. */
export function storyboardTotals(panels, videoCreditsPerSecond) {
  const seconds = panels.reduce((n, p) => n + p.duration_seconds, 0);
  return {
    panels: panels.length,
    seconds,
    approved: panels.filter(isApproved).length,
    finalCredits: videoCreditsPerSecond == null ? null : seconds * videoCreditsPerSecond,
  };
}

/** The expected credits for one panel's final render (its seconds at the video price), or null if unpriced. */
export const finalCredits = (panel, videoCreditsPerSecond) => (videoCreditsPerSecond == null ? null : panel.duration_seconds * videoCreditsPerSecond);
