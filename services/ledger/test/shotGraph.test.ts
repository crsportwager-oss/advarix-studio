/** Shot graph, continuity records, production schedule and edit decision list (Section 20). */
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '../src/db.js';
import { CostGateway } from '../src/gateway.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import * as G from '../../../src/lib/shot-graph.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import * as R from '../../../src/lib/storyboard-rules.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { finalRenderStillAllowed, panelRequest } from '../../../src/lib/storyboard.server.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { runAndSettle } from '../../../src/lib/job-runner.js';
import { freshDb, key, MODEL, PRICE, seedTenant } from './helpers.js';

type Panel = { id: string; scene_id: string | null; revision: number; approved_revision: number | null; duration_seconds: number; depends_on: string[]; transition: string; [k: string]: unknown };
type Out = Record<string, { final?: { asset_id: string; revision: number } | null; preview?: unknown; open?: { panel_stage: string; state: string }[] }>;
const WS = { id: 'ws1' };
const PROJECT = { id: 'proj1' };

const panel = (id: string, scene: string | null, extra: Record<string, unknown> = {}): Panel =>
  R.cleanPanel({ id, scene_id: scene, description: `Shot ${id}`, duration_seconds: 5, ...extra });
const approve = (p: Panel): Panel => ({ ...p, approved_revision: p.revision });

/** A three-scene commercial: kitchen (2 shots), street (2 shots), end card (1 shot). */
function film() {
  const scenes = [
    G.cleanScene({ id: 'kitchen', heading: 'Kitchen', location: 'Loft kitchen', time_of_day: 'Morning', wardrobe: 'Ama: white hoodie', props: 'Copper bottle' }),
    G.cleanScene({ id: 'street', heading: 'Street', location: 'Queen St W', time_of_day: 'Noon' }),
    G.cleanScene({ id: 'end', heading: 'End card' }),
  ];
  const panels = [
    panel('k1', 'kitchen', { audio: 'Afrobeat bed starts' }),
    panel('k2', 'kitchen', { duration_seconds: 10, characters: 'Ama', depends_on: ['k1'], transition: 'dissolve' }),
    panel('s1', 'street', { dialogue: 'Ama: Where did you get that?' }),
    panel('s2', 'street'),
    panel('e1', 'end', { transition: 'fade' }),
  ].map(approve);
  return { scenes, panels };
}
const fakeEntities = (tables: Record<string, Record<string, unknown>[]>) => new Proxy({}, {
  get: (_t, name: string) => ({
    get: async (id: string) => (tables[name] ?? []).find((r) => r.id === id) ?? Promise.reject(new Error('not found')),
    filter: async (q: Record<string, unknown>) => (tables[name] ?? []).filter((r) => Object.entries(q).every(([k, v]) => r[k] === v)),
  }),
}) as Record<string, unknown>;
const finalGen = (p: Panel, asset: string) => ({ id: `g-${p.id}-${p.revision}`, tenant_id: 'ws1', storyboard_id: 'sb1', panel_id: p.id, panel_stage: 'final', panel_revision: p.revision, state: 'succeeded', output_asset_ids: [asset] });

describe('the shot graph is stored data', () => {
  it('has scenes, shots in order with timing, characters, locations, dialogue, audio, transitions and dependencies', () => {
    const g = G.buildShotGraph(film());
    expect(g.duration).toBe(30);
    expect(g.scenes.map((s: { id: string; shot_ids: string[]; start: number; duration: number }) => [s.id, s.shot_ids, s.start, s.duration])).toEqual([
      ['kitchen', ['k1', 'k2'], 0, 15], ['street', ['s1', 's2'], 15, 10], ['end', ['e1'], 25, 5],
    ]);
    expect(g.shots[1]).toMatchObject({ id: 'k2', number: 2, start: 5, end: 15, duration: 10, characters: 'Ama', location: 'Loft kitchen', transition: 'dissolve', depends_on: ['k1'] });
    expect(g.shots[0]).toMatchObject({ audio: 'Afrobeat bed starts', transition: 'cut' });
    expect(g.shots[2].dialogue).toBe('Ama: Where did you get that?');
    expect(g.edges).toContainEqual({ from: 'k1', to: 'k2', kind: 'depends' });
    expect(g.edges.filter((e: { kind: string }) => e.kind === 'sequence')).toHaveLength(4);
    expect(g.problems).toEqual([]);
  });
  it('reordering panels changes the graph, and flags a shot moved before the one it continues from', () => {
    const { scenes, panels } = film();
    const moved = R.movePanel(panels, 'k2', -1);
    const g = G.buildShotGraph({ scenes, panels: moved });
    expect(g.shots.map((s: { id: string }) => s.id)).toEqual(['k2', 'k1', 's1', 's2', 'e1']);
    expect(g.shots[0]).toMatchObject({ start: 0, end: 10 });
    expect(g.problems).toEqual([{ shot_id: 'k2', code: 'DEPENDS_ON_LATER', message: 'Shot 1 continues from shot 2, which now comes after it.' }]);
  });
  it('flags a scene split into pieces, and moving a whole scene keeps its shots together', () => {
    const { scenes, panels } = film();
    const split = R.movePanel(panels, 's1', -1); // k1, s1, k2, ...
    expect(G.buildShotGraph({ scenes, panels: split }).problems.map((p: { code: string }) => p.code)).toContain('SCENE_SPLIT');
    const r = G.moveScene(scenes, panels, 'street', -1);
    expect(r.panels.map((p: Panel) => p.id)).toEqual(['s1', 's2', 'k1', 'k2', 'e1']);
    expect(r.scenes.map((s: { id: string }) => s.id)).toEqual(['street', 'kitchen', 'end']);
    expect(G.moveScene(scenes, panels, 'end', 1).panels).toBe(panels);
  });
  it('gives storyboards made before scenes existed a scene for every panel', () => {
    const r = G.ensureScenes({ panels: [panel('a', null, { heading: 'Opening' }), panel('b', null), panel('c', 'x1', { heading: 'Park' })] }, () => 'new1');
    expect(r.panels.map((p: Panel) => p.scene_id)).toEqual(['new1', 'new1', 'x1']);
    expect(r.scenes.map((s: { id: string; heading: string }) => [s.id, s.heading])).toEqual([['new1', 'Opening'], ['x1', 'Park']]);
    expect(G.ensureScenes({ panels: [] }, () => 'only').scenes).toHaveLength(1);
  });
  it('the Storyboard tab stores the rebuilt graph on every save, including reorders', () => {
    const src = readFileSync(new URL('../../../src/lib/storyboard-fns.js', import.meta.url), 'utf8');
    const save = src.slice(src.indexOf('async function saveBoard'), src.indexOf('async function ownBoard'));
    expect(save).toMatch(/shot_graph: buildShotGraph\(board\)/);
    expect(save).toMatch(/graph_version: \(storyboard\.graph_version \?\? 0\) \+ 1/);
    const move = src.slice(src.indexOf('export const movePanelFn'), src.indexOf('export const deletePanel'));
    expect(move).toMatch(/await saveBoard\(/);
    expect(src).not.toMatch(/Storyboard\.update\(storyboard\.id, \{ panels(?!: board)/);
  });
});

describe('continuity records', () => {
  it('are added to every shot\'s description, with the shot\'s own setting and lighting first', () => {
    const { scenes, panels } = film();
    expect(R.panelPrompt(panels[0], 'final', 2000, scenes[0])).toBe('Cinematic video shot: Shot k1 Setting: Loft kitchen. Time of day: Morning. Wardrobe: Ama: white hoodie. Props: Copper bottle.');
    const own = { ...panels[0], environment: 'Balcony', lighting: 'Blue hour' };
    expect(R.panelPrompt(own, 'preview', 2000, { ...scenes[0], lighting: 'Warm' })).toMatch(/Setting: Balcony\. .*Lighting: Blue hour\.$/);
  });
  it('changing what a scene\'s shots show withdraws approval of exactly those shots; notes don\'t', () => {
    const { scenes, panels } = film();
    const r = G.applySceneEdit(scenes, panels, { ...scenes[1], time_of_day: 'Dusk' });
    expect(r.changed).toEqual(['s1', 's2']);
    expect(r.panels.filter((p: Panel) => R.isApproved(p)).map((p: Panel) => p.id)).toEqual(['k1', 'k2', 'e1']);
    expect(r.panels.find((p: Panel) => p.id === 's1')).toMatchObject({ revision: 2, approved_revision: null });
    const notes = G.applySceneEdit(scenes, panels, { ...scenes[1], notes: 'Permit booked' });
    expect(notes.changed).toEqual([]);
    expect(notes.panels).toBe(panels);
  });
  it('moving a panel to another scene is a change; editing only its audio, link or transition is not', () => {
    const p = film().panels[2]!;
    expect(R.isApproved(R.applyPanelEdit(p, { ...p, scene_id: 'kitchen' }))).toBe(false);
    expect(R.isApproved(R.applyPanelEdit(p, { ...p, audio: 'Traffic', depends_on: ['k1'], transition: 'dissolve' }))).toBe(true);
  });
});

describe('dependencies', () => {
  it('refuse loops', () => {
    const { panels } = film();
    expect(G.wouldCycle(panels, 'k1', ['k2'])).toBe(true);
    expect(G.wouldCycle(panels, 's1', ['k2'])).toBe(false);
    expect(R.cleanPanel({ id: 'a', depends_on: ['a', 'b', 'b'] }).depends_on).toEqual(['b']);
  });
  it('a shot\'s video waits for the videos of the shots it continues from, even with approval skipped', async () => {
    const { scenes, panels } = film();
    const board = { id: 'sb1', tenant_id: 'ws1', project_id: 'proj1', ratio: 'landscape', scenes, panels };
    const gens: Record<string, unknown>[] = [];
    const entities = fakeEntities({ Storyboard: [board], Generation: gens, Asset: [], Licence: [] });
    await expect(panelRequest({ entities, workspace: WS, project: PROJECT, storyboardId: 'sb1', panelId: 'k2', stage: 'final', skipApproval: true })).rejects.toThrow('This shot continues from shot 1. Render it first, or remove the link.');
    const gen = { storyboard_id: 'sb1', panel_id: 'k2', panel_stage: 'final', panel_revision: 1 };
    expect(await finalRenderStillAllowed(entities, WS, gen)).toMatch(/continues from shot 1/);
    gens.push(finalGen(panels[0]!, 'clip-k1'));
    const r = await panelRequest({ entities, workspace: WS, project: PROJECT, storyboardId: 'sb1', panelId: 'k2', stage: 'final' });
    expect(r).toMatchObject({ count: 10, modelId: 'runway.video' });
    expect(r.prompt).toMatch(/Time of day: Morning\..*Wardrobe: Ama: white hoodie\./);
    expect(await finalRenderStillAllowed(entities, WS, gen)).toBeNull();
  });
});

describe('production schedule', () => {
  it('orders dependencies first and reports what\'s left and what it costs', () => {
    const { scenes } = film();
    const panels = [panel('a', 'kitchen', { depends_on: ['b'] }), panel('b', 'kitchen', { duration_seconds: 10 }), panel('c', 'street'), panel('d', 'street', { description: '' })].map((p, i) => (i < 2 ? approve(p) : p));
    const s = G.productionSchedule({ scenes, panels }, {}, 100);
    expect(s.rows.map((r: { id: string; state: string }) => [r.id, r.state])).toEqual([['b', 'ready'], ['a', 'waiting'], ['c', 'approve'], ['d', 'describe']]);
    expect(s.rows[1]).toMatchObject({ number: 1, waiting_for: [2] });
    expect(s).toMatchObject({ done: 0, total: 4, remainingCredits: 2500, readyToAssemble: false });
    expect(s.next.id).toBe('b');
  });
  it('(acceptance) replacing one scene re-renders only that scene: the schedule and the ledger charge only its shots', async () => {
    const { scenes, panels } = film();
    const outputs: Out = Object.fromEntries(panels.map((p) => [p.id, { final: { asset_id: `clip-${p.id}`, revision: p.revision } }]));
    const before = G.productionSchedule({ scenes, panels }, outputs, PRICE);
    expect(before).toMatchObject({ done: 5, remainingCredits: 0, readyToAssemble: true });

    // Replace the street scene: new time of day, re-approve its shots.
    const edit = G.applySceneEdit(scenes, panels, { ...scenes[1], time_of_day: 'Night', lighting: 'Neon signs' });
    const replaced = edit.panels.map((p: Panel) => (edit.changed.includes(p.id) ? approve(p) : p));
    const after = G.productionSchedule({ scenes: edit.scenes, panels: replaced }, outputs, PRICE);
    const redo = after.rows.filter((r: { state: string }) => r.state !== 'done');
    expect(redo.map((r: { id: string; state: string }) => [r.id, r.state])).toEqual([['s1', 'redo'], ['s2', 'redo']]);
    expect(after.remainingCredits).toBe(10 * PRICE); // 5 s + 5 s, nothing for the other scenes

    // Render those two shots through the real ledger: the charge is exactly their seconds.
    const db: Db = await freshDb();
    const gw = new CostGateway(db);
    const T = 'tgraph';
    await seedTenant(db, T, 1000);
    const api = {
      complete: (id: string, b: { unitsUsed: number; providerEventId?: string; actorId?: string }) => gw.complete(id, b),
      partial: (id: string, b: { unitsSucceeded: number; providerEventId?: string; actorId?: string }) => gw.completePartial(id, b),
      failTechnical: (id: string, b: { errorCode: string; detail?: string; actorId?: string }) => gw.failTechnical(id, b),
      failPolicy: (id: string, b: { errorCode: string; detail?: string; actorId?: string }) => gw.failPolicy(id, b),
    };
    const start = (await gw.getBalance(T, `${T}-owner`)).available;
    for (const row of redo) {
      const est = await gw.estimate({ tenantId: T, projectId: 'p', userId: `${T}-editor`, providerModelId: MODEL, unitsWorstCase: row.duration, unitsExpected: row.duration, idempotencyKey: key() });
      await gw.reserve(est.id, `${T}-editor`);
      await gw.markQueued(est.id, 'system:queue', { exclusive: true });
      const job = await gw.markRunning(est.id);
      await runAndSettle({ job, count: row.duration, produce: async () => `clip-${row.id}-v2`, ledger: api, eventId: key('ev') });
      const p = replaced.find((x: Panel) => x.id === row.id)!;
      outputs[row.id] = { final: { asset_id: `clip-${row.id}-v2`, revision: p.revision } };
    }
    expect((await gw.getBalance(T, `${T}-owner`)).available).toBe(start - 10 * PRICE);
    await db.end();

    const done = G.productionSchedule({ scenes: edit.scenes, panels: replaced }, outputs, PRICE);
    expect(done).toMatchObject({ done: 5, readyToAssemble: true });
    // The new cut uses the new street clips and the untouched ones elsewhere.
    const edl = G.editDecisionList({ scenes: edit.scenes, panels: replaced }, outputs, { title: 'Copper bottle' });
    expect(edl.json.events.map((e: { asset_id: string }) => e.asset_id)).toEqual(['clip-k1', 'clip-k2', 'clip-s1-v2', 'clip-s2-v2', 'clip-e1']);
  });
});

describe('edit decision list (multi-scene film from separate clips)', () => {
  it('lists every clip with record timecodes, transitions and audio, in CMX 3600 and JSON', () => {
    const { scenes, panels } = film();
    const outputs: Out = Object.fromEntries(panels.map((p) => [p.id, { final: { asset_id: `clip-${p.id}`, revision: p.revision } }]));
    const edl = G.editDecisionList({ scenes, panels }, outputs, { title: 'Copper bottle — launch', assetNames: { 'clip-k1': 'Kitchen wide.mp4' } });
    const lines = edl.text.split('\n');
    expect(lines.slice(0, 2)).toEqual(['TITLE: Copper bottle  launch', 'FCM: NON-DROP FRAME']);
    expect(edl.text).toContain('001  AX001    AA/V  C        00:00:00:00 00:00:05:00 00:00:00:00 00:00:05:00\n* FROM CLIP NAME: Kitchen wide.mp4\n* AUDIO: Afrobeat bed starts');
    expect(edl.text).toContain('002  AX002    AA/V  D    025 00:00:00:00 00:00:10:00 00:00:05:00 00:00:15:00');
    expect(edl.text).toContain('005  AX005    AA/V  D    025 00:00:00:00 00:00:05:00 00:00:25:00 00:00:30:00\n* FROM CLIP NAME: Shot 5\n* EFFECT: FADE THROUGH BLACK');
    expect(edl.json).toMatchObject({ fps: 25, duration_seconds: 30, missing_shot_ids: [] });
    expect(edl.json.events[2]).toMatchObject({ shot_id: 's1', scene_id: 'street', asset_id: 'clip-s1', record_in: '00:00:15:00', record_out: '00:00:20:00', transition: 'cut' });
  });
  it('marks shots without a current video as missing', () => {
    const { scenes, panels } = film();
    const edl = G.editDecisionList({ scenes, panels }, { k1: { final: { asset_id: 'old', revision: 0 } } });
    expect(edl.missing).toEqual(['k1', 'k2', 's1', 's2', 'e1']);
    expect(edl.text).toContain('* FROM CLIP NAME: MISSING - Shot 1');
  });
  it('formats timecodes at 25 frames a second', () => {
    expect(G.timecode(0)).toBe('00:00:00:00');
    expect(G.timecode(3725.4)).toBe('01:02:05:10');
  });
});
