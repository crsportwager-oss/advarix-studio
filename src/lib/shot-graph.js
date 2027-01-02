// Shot graph, continuity records and production schedule (Section 20). Pure, shared by the server and
// the Storyboard tab, tested directly.
//
// A storyboard's panels are the shots. Each belongs to a scene; a scene carries the continuity record
// that every shot in it must keep (location, time of day, lighting, wardrobe, props, character state).
// A shot can depend on others (it continues from them), which sets the render order but not the cut.
// The graph is stored on the storyboard and rebuilt on every change, so reordering panels updates it.
//
// The schedule lists what's left to make, in an order that respects dependencies; because each shot is
// its own job, replacing one scene re-renders only its shots. The edit decision list describes the cut
// (which clip, where, how long, which transition) for assembly, which runs on a render worker.
import { TRANSITIONS, finalCredits, isApproved, panelReady } from "@/lib/storyboard-rules";

export const SCENE_LIMITS = { scenes: 40, heading: 160, location: 300, time_of_day: 80, lighting: 200, wardrobe: 400, props: 400, character_state: 400, notes: 600 };
export const SCENE_FIELDS = ["heading", "location", "time_of_day", "lighting", "wardrobe", "props", "character_state", "notes"];
// Fields that go into every shot's description; changing one changes what the scene's shots show.
export const CONTINUITY_FIELDS = ["location", "time_of_day", "lighting", "wardrobe", "props", "character_state"];
export const EDL_FPS = 25;

const sceneId = () => `s${crypto.randomUUID().replace(/-/g, "").slice(0, 10)}`;
const clip = (v, n) => String(v ?? "").replace(/[ \t]+/g, " ").trim().slice(0, n);

/** A clean scene (continuity record), keeping its id. */
export function cleanScene(input, makeId = sceneId) {
  const s = { id: typeof input?.id === "string" && /^[A-Za-z0-9_-]{1,40}$/.test(input.id) ? input.id : makeId() };
  for (const f of SCENE_FIELDS) s[f] = f === "notes" ? String(input?.[f] ?? "").trim().slice(0, SCENE_LIMITS[f]) : clip(input?.[f], SCENE_LIMITS[f]);
  return s;
}

/**
 * Scenes and panels made consistent: every panel belongs to a stored scene. Storyboards made before
 * scenes existed, and panels whose scene is gone, get one (a panel without a scene joins the scene of
 * the panel before it). Scenes are in the order their first shot appears; empty ones come last.
 */
export function ensureScenes(storyboard, makeId = sceneId) {
  const panels = (storyboard?.panels ?? []).map((p) => ({ ...p }));
  const scenes = new Map((storyboard?.scenes ?? []).map((s) => [s.id, cleanScene(s)]));
  let prev = null;
  for (const p of panels) {
    if (p.scene_id && !scenes.has(p.scene_id)) scenes.set(p.scene_id, cleanScene({ id: p.scene_id, heading: p.heading }));
    if (!p.scene_id) {
      if (!prev) { const s = cleanScene({ heading: p.heading || "Scene 1" }, makeId); scenes.set(s.id, s); prev = s.id; }
      p.scene_id = prev;
    }
    prev = p.scene_id;
  }
  if (scenes.size === 0) { const s = cleanScene({ heading: "Scene 1" }, makeId); scenes.set(s.id, s); }
  const used = [...new Set(panels.map((p) => p.scene_id))];
  const order = [...used, ...[...scenes.keys()].filter((k) => !used.includes(k))];
  return { scenes: order.map((k) => scenes.get(k)), panels };
}

/** Scenes made from a script's scenes, keeping their ids so shots, scenes and script lines stay linked. */
export const scenesFromScript = (scriptScenes) =>
  (scriptScenes ?? []).slice(0, SCENE_LIMITS.scenes).map((s) => cleanScene({ id: s.id, heading: s.heading, location: s.heading }));

/**
 * Save a scene's continuity record. If what its shots show changed, each of them gets a new revision and
 * loses its approval (their previews and renders no longer match). Returns { scenes, panels, changed }.
 */
export function applySceneEdit(scenes, panels, input) {
  const before = scenes.find((s) => s.id === input.id) ?? null;
  const next = cleanScene({ ...input, id: before?.id ?? input.id });
  const shows = before && CONTINUITY_FIELDS.some((f) => (before[f] ?? "") !== next[f]);
  const changed = shows ? panels.filter((p) => p.scene_id === next.id).map((p) => p.id) : [];
  return {
    scenes: before ? scenes.map((s) => (s.id === next.id ? next : s)) : [...scenes, next],
    panels: shows ? panels.map((p) => (p.scene_id === next.id ? { ...p, revision: p.revision + 1, approved_revision: null } : p)) : panels,
    changed,
  };
}

/** Move a whole scene (all its shots, kept together) one place earlier (-1) or later (+1). */
export function moveScene(scenes, panels, id, step) {
  const order = ensureScenes({ scenes, panels }).scenes.map((s) => s.id);
  const i = order.indexOf(id);
  const j = i + step;
  if (i < 0 || j < 0 || j >= order.length) return { scenes, panels };
  [order[i], order[j]] = [order[j], order[i]];
  const rank = new Map(order.map((k, n) => [k, n]));
  const sorted = panels.map((p, n) => ({ p, n })).sort((a, b) => (rank.get(a.p.scene_id) ?? 0) - (rank.get(b.p.scene_id) ?? 0) || a.n - b.n).map((x) => x.p);
  return { scenes: order.map((k) => scenes.find((s) => s.id === k)).filter(Boolean), panels: sorted };
}

/** Whether making `panelId` depend on `deps` would create a loop (A needs B needs A). */
export function wouldCycle(panels, panelId, deps) {
  const next = new Map(panels.map((p) => [p.id, p.id === panelId ? deps : (p.depends_on ?? [])]));
  const seen = new Set();
  const stack = [...deps];
  while (stack.length) {
    const id = stack.pop();
    if (id === panelId) return true;
    if (seen.has(id)) continue;
    seen.add(id);
    stack.push(...(next.get(id) ?? []));
  }
  return false;
}

/**
 * The shot graph, as stored: scenes with their time range, shots with order, start and end time,
 * duration, characters, location, dialogue, audio, transition and dependencies, the edges between shots,
 * and problems worth fixing (a dependency on a later or deleted shot, a scene split into pieces).
 */
export function buildShotGraph(storyboard) {
  const { scenes, panels } = ensureScenes(storyboard);
  const byId = new Map(scenes.map((s) => [s.id, s]));
  const number = new Map(panels.map((p, i) => [p.id, i + 1]));
  let t = 0;
  const shots = panels.map((p, i) => {
    const scene = byId.get(p.scene_id);
    const shot = {
      id: p.id, number: i + 1, scene_id: p.scene_id, start: t, end: t + p.duration_seconds, duration: p.duration_seconds,
      heading: p.heading, characters: p.characters, character_asset_ids: p.character_asset_ids ?? [],
      location: p.environment || scene?.location || "", dialogue: p.dialogue, audio: p.audio ?? "",
      transition: i === 0 ? "cut" : (p.transition ?? "cut"), depends_on: (p.depends_on ?? []).filter((d) => number.has(d)),
      line_ids: p.line_ids ?? [], revision: p.revision,
    };
    t = shot.end;
    return shot;
  });
  const sceneViews = scenes.map((s) => {
    const mine = shots.filter((x) => x.scene_id === s.id);
    return { id: s.id, heading: s.heading, location: s.location, time_of_day: s.time_of_day, shot_ids: mine.map((x) => x.id), start: mine[0]?.start ?? null, duration: mine.reduce((n, x) => n + x.duration, 0) };
  });
  const edges = [
    ...shots.slice(1).map((x, i) => ({ from: shots[i].id, to: x.id, kind: "sequence" })),
    ...shots.flatMap((x) => x.depends_on.map((d) => ({ from: d, to: x.id, kind: "depends" }))),
  ];
  const problems = [];
  for (const p of panels) {
    for (const d of p.depends_on ?? []) {
      if (!number.has(d)) problems.push({ shot_id: p.id, code: "MISSING_DEPENDENCY", message: `Shot ${number.get(p.id)} continued from a shot that was deleted.` });
      else if (number.get(d) > number.get(p.id)) problems.push({ shot_id: p.id, code: "DEPENDS_ON_LATER", message: `Shot ${number.get(p.id)} continues from shot ${number.get(d)}, which now comes after it.` });
    }
  }
  for (const s of sceneViews) {
    const at = s.shot_ids.map((id) => number.get(id));
    if (at.some((n, i) => i > 0 && n !== at[i - 1] + 1)) problems.push({ scene_id: s.id, code: "SCENE_SPLIT", message: `"${s.heading || "A scene"}" is split: its shots ${at.join(", ")} aren't together.` });
  }
  return { duration: t, scenes: sceneViews, shots, edges, problems };
}

/** A shot's dependencies that don't yet have a video for their current version. */
export function unmetDependencies(panel, panels, finals) {
  const byId = new Map(panels.map((p) => [p.id, p]));
  return (panel.depends_on ?? []).filter((d) => {
    const dep = byId.get(d);
    const f = finals[d];
    return dep && !(f && f.revision === dep.revision);
  });
}

/** Why a shot's video can't start yet because of its dependencies, or null. */
export function dependencyBlock(panel, panels, finals) {
  const waiting = unmetDependencies(panel, panels, finals);
  if (!waiting.length) return null;
  const n = waiting.map((d) => panels.findIndex((p) => p.id === d) + 1).sort((a, b) => a - b);
  return `This shot continues from shot${n.length > 1 ? "s" : ""} ${n.join(" and ")}. Render ${n.length > 1 ? "them" : "it"} first, or remove the link.`;
}

/**
 * The production schedule: every shot in render order (dependencies first, otherwise film order) with
 * its state and the credits its video still needs. `outputs` maps panel id → { preview, final, open }
 * with each output's revision. States:
 *   done:      its video matches the current version;
 *   rendering: a video job is running;
 *   redo:      it has a video, but the shot changed since, so it needs rendering again;
 *   ready:     approved, nothing to wait for;
 *   waiting:   approved, but a shot it continues from has no current video;
 *   approve:   needs approving before its video (or rendering with approval skipped);
 *   describe:  needs a description first.
 */
export function productionSchedule(storyboard, outputs, videoCreditsPerSecond) {
  const { panels } = ensureScenes(storyboard);
  const finals = Object.fromEntries(panels.map((p) => [p.id, outputs[p.id]?.final ?? null]));
  const number = new Map(panels.map((p, i) => [p.id, i + 1]));
  // Dependencies first, otherwise film order (a depth-first topological sort that ignores missing ids).
  const order = [];
  const seen = new Set();
  const byId = new Map(panels.map((p) => [p.id, p]));
  const visit = (p, path = new Set()) => {
    if (seen.has(p.id) || path.has(p.id)) return;
    path.add(p.id);
    for (const d of p.depends_on ?? []) if (byId.has(d)) visit(byId.get(d), path);
    seen.add(p.id);
    order.push(p);
  };
  for (const p of panels) visit(p);

  const rows = order.map((p) => {
    const out = outputs[p.id] ?? {};
    const final = out.final ?? null;
    const rendering = (out.open ?? []).some((g) => g.panel_stage === "final" && g.state !== "estimated");
    const waitingFor = unmetDependencies(p, panels, finals).map((d) => number.get(d));
    let state;
    if (final && final.revision === p.revision) state = "done";
    else if (rendering) state = "rendering";
    else if (!panelReady(p)) state = "describe";
    else if (!isApproved(p)) state = final ? "redo" : "approve";
    else if (waitingFor.length) state = "waiting";
    else state = final ? "redo" : "ready";
    const cost = state === "done" || state === "rendering" ? 0 : finalCredits(p, videoCreditsPerSecond);
    return { id: p.id, number: number.get(p.id), scene_id: p.scene_id, heading: p.heading, duration: p.duration_seconds, approved: isApproved(p), state, waiting_for: waitingFor, credits: cost };
  });
  const left = rows.filter((r) => r.state !== "done");
  return {
    rows,
    done: rows.length - left.length,
    total: rows.length,
    remainingCredits: videoCreditsPerSecond == null ? null : left.reduce((n, r) => n + (r.credits ?? 0), 0),
    next: rows.find((r) => r.state === "ready" || (r.state === "redo" && r.approved && !r.waiting_for.length)) ?? null,
    readyToAssemble: rows.length > 0 && left.length === 0,
  };
}

const pad = (n, w = 2) => String(n).padStart(w, "0");
/** Seconds as an SMPTE timecode HH:MM:SS:FF at the given frame rate. */
export function timecode(seconds, fps = EDL_FPS) {
  const frames = Math.round(seconds * fps);
  const f = frames % fps;
  const s = Math.floor(frames / fps);
  return `${pad(Math.floor(s / 3600))}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}:${pad(f)}`;
}

/**
 * The edit decision list for assembling the film from each shot's current video: a CMX 3600 text EDL
 * (reel names AX001…, one event per shot, dissolves and fades as 1-second transitions) and the same cut
 * as JSON with asset ids, dialogue and audio notes. Shots without a current video are listed as missing.
 */
export function editDecisionList(storyboard, outputs, { title = "Storyboard", fps = EDL_FPS, assetNames = {} } = {}) {
  const graph = buildShotGraph(storyboard);
  const lines = [`TITLE: ${clip(title, 70).replace(/[^\x20-\x7E]/g, "")}`, "FCM: NON-DROP FRAME", ""];
  const events = [];
  const missing = [];
  graph.shots.forEach((s, i) => {
    const final = outputs[s.id]?.final ?? null;
    const current = final && final.revision === s.revision ? final : null;
    if (!current) missing.push(s.id);
    const reel = `AX${pad(i + 1, 3)}`;
    const mix = s.transition === "cut" ? "C       " : `D    ${pad(fps, 3)}`;
    const ev = pad(i + 1, 3);
    lines.push(`${ev}  ${reel.padEnd(8)} AA/V  ${mix} ${timecode(0, fps)} ${timecode(s.duration, fps)} ${timecode(s.start, fps)} ${timecode(s.end, fps)}`);
    lines.push(`* FROM CLIP NAME: ${clip(current ? (assetNames[current.asset_id] ?? `Shot ${s.number}`) : `MISSING - Shot ${s.number}`, 60).replace(/[^\x20-\x7E]/g, "")}`);
    if (s.transition === "fade") lines.push("* EFFECT: FADE THROUGH BLACK");
    if (s.audio) lines.push(`* AUDIO: ${clip(s.audio, 120).replace(/[^\x20-\x7E]/g, "")}`);
    lines.push("");
    events.push({
      event: i + 1, reel, shot_id: s.id, shot: s.number, scene_id: s.scene_id, asset_id: current?.asset_id ?? null,
      record_in: timecode(s.start, fps), record_out: timecode(s.end, fps), source_in: timecode(0, fps), source_out: timecode(s.duration, fps),
      duration_seconds: s.duration, transition: s.transition, transition_label: TRANSITIONS[s.transition], dialogue: s.dialogue, audio: s.audio,
    });
  });
  return { text: lines.join("\n"), json: { title, fps, duration_seconds: graph.duration, events, missing_shot_ids: missing }, missing };
}

