/** Storyboard engine (Section 22): panels, approval before final renders, per-panel jobs and charges. */
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '../src/db.js';
import { CostGateway } from '../src/gateway.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import * as R from '../../../src/lib/storyboard-rules.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { finalRenderStillAllowed, panelRequest } from '../../../src/lib/storyboard.server.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { runAndSettle } from '../../../src/lib/job-runner.js';
import { freshDb, key, MODEL, PRICE, seedTenant } from './helpers.js';

type Panel = { id: string; revision: number; approved_revision: number | null; duration_seconds: number; description: string; environment: string; line_ids: string[]; [k: string]: unknown };
let n = 0;
const ids = () => `p${++n}`;
const WS = { id: 'ws1' };
const PROJECT = { id: 'proj1', tenant_id: 'ws1' };

/** In-memory Base44 entities: get(id) and filter(query). */
function fakeEntities(tables: Record<string, Record<string, unknown>[]>) {
  const table = (name: string) => (tables[name] ??= []);
  return new Proxy({}, {
    get: (_t, name: string) => ({
      get: async (id: string) => table(name).find((r) => r.id === id) ?? Promise.reject(new Error('not found')),
      filter: async (q: Record<string, unknown>) => table(name).filter((r) => Object.entries(q).every(([k, v]) => r[k] === v)),
    }),
  }) as Record<string, unknown>;
}

const scenes = [
  { id: 's1', heading: 'Kitchen, morning', description: 'A sunlit kitchen.', lines: [
    { id: 'l1', kind: 'action', speaker: '', text: 'A copper bottle sits on the counter.' },
    { id: 'l2', kind: 'shot', speaker: '', text: 'Slow push-in.' },
    { id: 'l3', kind: 'narration', speaker: '', text: 'Every sip keeps the Black dollar home.' },
  ] },
  { id: 's2', heading: 'Street', description: '', lines: [
    { id: 'l4', kind: 'dialogue', speaker: 'Ama', text: 'Where did you get that bottle? It looks incredible, I need one for the gym and the office.' },
    { id: 'l5', kind: 'on_screen', speaker: '', text: 'Shop at afroconnect.ca' },
  ] },
];

describe('panels from a script (traceability)', () => {
  it('makes one panel per scene that keeps its scene and line ids', () => {
    const panels = R.panelsFromScript(scenes, 'en', ids);
    expect(panels).toHaveLength(2);
    expect(panels[0]).toMatchObject({ scene_id: 's1', line_ids: ['l1', 'l2', 'l3'], environment: 'Kitchen, morning', camera: 'Slow push-in.', description: 'A sunlit kitchen. A copper bottle sits on the counter.', dialogue: 'Every sip keeps the Black dollar home.', duration_seconds: 5, revision: 1, approved_revision: null });
    expect(panels[1].dialogue).toBe('Ama: Where did you get that bottle? It looks incredible, I need one for the gym and the office.\n[On screen] Shop at afroconnect.ca');
    expect(panels[1].duration_seconds).toBe(10);
  });
  it('finds panel lines the script no longer has', () => {
    const panels = R.panelsFromScript(scenes, 'en', ids);
    const edited = [scenes[0], { ...scenes[1], lines: [scenes[1]!.lines[0]] }];
    expect(R.missingLines(panels, edited)).toEqual({ [panels[0].id]: [], [panels[1].id]: ['l5'] });
  });
});

describe('approval (acceptance: no final render on an unapproved panel unless approval is skipped)', () => {
  const draft: Panel = R.cleanPanel({ id: 'a', description: 'A bottle on a counter', duration_seconds: 5 });
  const approved: Panel = { ...draft, approved_revision: draft.revision };
  it('blocks an unapproved panel, allows an approved one, and allows skipping approval when chosen', () => {
    expect(R.finalRenderBlock(draft)).toMatch(/Approve this panel/);
    expect(R.finalRenderBlock(approved)).toBeNull();
    expect(R.finalRenderBlock(draft, { skipApproval: true })).toBeNull();
    expect(R.finalRenderBlock(null)).toMatch(/deleted/);
  });
  it('editing what an approved panel shows withdraws its approval; re-saving it unchanged keeps it', () => {
    const same = R.applyPanelEdit(approved, { ...approved });
    expect(R.isApproved(same)).toBe(true);
    const changed = R.applyPanelEdit(approved, { ...approved, camera: 'Wide shot' });
    expect(changed).toMatchObject({ revision: 2, approved_revision: null });
    expect(R.finalRenderBlock(changed)).toMatch(/Approve this panel/);
    expect(R.isApproved(R.applyPanelEdit(approved, { ...approved, duration_seconds: 10 }))).toBe(false);
  });
  it('refuses a render priced for an earlier revision, even when approval was skipped', () => {
    const changed = R.applyPanelEdit(approved, { ...approved, lighting: 'Night' });
    expect(R.finalRenderBlock({ ...changed, approved_revision: changed.revision }, { revision: 1 })).toMatch(/changed since the price/);
    expect(R.finalRenderBlock(changed, { skipApproval: true, revision: 1 })).toMatch(/changed since the price/);
  });
  it('is checked again when the render is approved, from the stored panel', async () => {
    const board = { id: 'sb1', tenant_id: 'ws1', project_id: 'proj1', ratio: 'landscape', panels: [draft] };
    const entities = fakeEntities({ Storyboard: [board] });
    const gen = { storyboard_id: 'sb1', panel_id: 'a', panel_stage: 'final', panel_revision: 1, skip_approval: false };
    expect(await finalRenderStillAllowed(entities, WS, gen)).toMatch(/Approve this panel/);
    expect(await finalRenderStillAllowed(entities, WS, { ...gen, skip_approval: true })).toBeNull();
    board.panels = [approved];
    expect(await finalRenderStillAllowed(entities, WS, gen)).toBeNull();
    // Another workspace's storyboard is never found.
    expect(await finalRenderStillAllowed(entities, { id: 'other' }, gen)).toMatch(/deleted/);
  });
  it('approveGeneration runs that check for every final render, and the estimate builds panels on the server', () => {
    const src = readFileSync(new URL('../../../src/lib/job-fns.js', import.meta.url), 'utf8');
    const approve = src.slice(src.indexOf('export const approveGeneration'), src.indexOf('export const cancelGeneration'));
    expect(approve).toMatch(/if \(gen\.panel_stage === "final"\) \{\s*const why = await finalRenderStillAllowed\(entities, workspace, gen\);/);
    expect(approve.indexOf('finalRenderStillAllowed')).toBeLessThan(approve.indexOf('ledger.reserve('));
    const estimate = src.slice(src.indexOf('export const estimateGeneration'), src.indexOf('export const approveGeneration'));
    expect(estimate).toMatch(/const req = await panelRequest\(/);
    expect(estimate).toMatch(/prompt: req\.prompt, count: req\.count/);
  });
});

describe('panel requests', () => {
  const panel = R.cleanPanel({ id: 'a', description: 'A bottle on a counter', camera: 'Push-in', lighting: 'Warm', characters: 'Ama', dialogue: 'Hi there', character_asset_ids: ['ref1'], duration_seconds: 10 });
  const setup = (extra: Record<string, Record<string, unknown>[]> = {}) => fakeEntities({
    Storyboard: [{ id: 'sb1', tenant_id: 'ws1', project_id: 'proj1', ratio: 'portrait', panels: [panel, R.cleanPanel({ id: 'b', description: 'Street' })] }],
    ...extra,
  });
  it('a preview is one image of that panel, with its character references and no dialogue', async () => {
    const r = await panelRequest({ entities: setup(), workspace: WS, project: PROJECT, storyboardId: 'sb1', panelId: 'a', stage: 'preview' });
    expect(r).toMatchObject({ modelId: 'base44.generate-image', count: 1, ratio: null, referenceAssetIds: ['ref1'], link: { storyboard_id: 'sb1', panel_id: 'a', panel_stage: 'preview', panel_revision: 1, skip_approval: false } });
    expect(r.prompt).toBe('Storyboard frame, cinematic still: A bottle on a counter Characters: Ama. Camera: Push-in. Lighting: Warm.');
    expect(r.prompt).not.toMatch(/Hi there/);
  });
  it('a final render is priced by the panel\'s seconds in the storyboard\'s shape, and refused until approved', async () => {
    await expect(panelRequest({ entities: setup(), workspace: WS, project: PROJECT, storyboardId: 'sb1', panelId: 'a', stage: 'final' })).rejects.toThrow(/Approve this panel/);
    const r = await panelRequest({ entities: setup(), workspace: WS, project: PROJECT, storyboardId: 'sb1', panelId: 'a', stage: 'final', skipApproval: true });
    expect(r).toMatchObject({ modelId: 'runway.video', count: 10, ratio: 'portrait', referenceAssetIds: [], link: { skip_approval: true, start_from_preview: false } });
  });
  it('a final render starts from the current preview only when that image has a commercial licence', async () => {
    const approved = { ...panel, approved_revision: 1 };
    const tables = (licence: Record<string, unknown> | null) => ({
      Storyboard: [{ id: 'sb1', tenant_id: 'ws1', project_id: 'proj1', ratio: 'landscape', panels: [approved] }],
      Generation: [{ id: 'g1', tenant_id: 'ws1', storyboard_id: 'sb1', panel_id: 'a', panel_stage: 'preview', panel_revision: 1, state: 'succeeded', output_asset_ids: ['img1'] }],
      Asset: [{ id: 'img1', tenant_id: 'ws1', status: 'ready', type: 'image', licence_id: licence ? 'lic1' : null }],
      Licence: licence ? [{ id: 'lic1', tenant_id: 'ws1', ...licence }] : [],
    });
    const unlicensed = await panelRequest({ entities: fakeEntities(tables(null)), workspace: WS, project: PROJECT, storyboardId: 'sb1', panelId: 'a', stage: 'final' });
    expect(unlicensed.referenceAssetIds).toEqual([]);
    const licensed = await panelRequest({ entities: fakeEntities(tables({ commercial_use: true })), workspace: WS, project: PROJECT, storyboardId: 'sb1', panelId: 'a', stage: 'final' });
    expect(licensed).toMatchObject({ referenceAssetIds: ['img1'], link: { start_from_preview: true } });
  });
  it('refuses panels from another project, deleted panels and empty panels', async () => {
    await expect(panelRequest({ entities: setup(), workspace: WS, project: { id: 'proj2' }, storyboardId: 'sb1', panelId: 'a', stage: 'preview' })).rejects.toThrow(/Not found/);
    await expect(panelRequest({ entities: setup(), workspace: WS, project: PROJECT, storyboardId: 'sb1', panelId: 'zzz', stage: 'preview' })).rejects.toThrow(/isn't in this storyboard/);
    const empty = fakeEntities({ Storyboard: [{ id: 'sb1', tenant_id: 'ws1', project_id: 'proj1', ratio: 'landscape', panels: [R.cleanPanel({ id: 'e' })] }] });
    await expect(panelRequest({ entities: empty, workspace: WS, project: PROJECT, storyboardId: 'sb1', panelId: 'e', stage: 'preview' })).rejects.toThrow(/Describe the panel/);
    await expect(panelRequest({ entities: setup(), workspace: { id: 'other' }, project: PROJECT, storyboardId: 'sb1', panelId: 'a', stage: 'preview' })).rejects.toThrow(/Not found/);
  });
});

describe('editing and order', () => {
  it('moves a panel one place and leaves the ends alone', () => {
    const ps = ['a', 'b', 'c'].map((id) => ({ id }));
    expect(R.movePanel(ps, 'b', -1).map((p: { id: string }) => p.id)).toEqual(['b', 'a', 'c']);
    expect(R.movePanel(ps, 'c', 1)).toBe(ps);
    expect(R.movePanel(ps, 'nope', 1)).toBe(ps);
  });
  it('cleans panels: caps lengths and references, fixes durations, keeps a safe id', () => {
    const p = R.cleanPanel({ id: 'bad id!', description: 'x'.repeat(5000), character_asset_ids: ['a', 'a', 'b', 'c', 'd'], duration_seconds: 7 }, () => 'fresh');
    expect(p.id).toBe('fresh');
    expect(p.description).toHaveLength(R.PANEL_LIMITS.description);
    expect(p.character_asset_ids).toEqual(['a', 'b', 'c']);
    expect(p.duration_seconds).toBe(5);
  });
  it('totals the length and the expected cost of every final render', () => {
    const ps = [{ duration_seconds: 5, revision: 1, approved_revision: 1 }, { duration_seconds: 10, revision: 2, approved_revision: 1 }];
    expect(R.storyboardTotals(ps, 144)).toEqual({ panels: 2, seconds: 15, approved: 1, finalCredits: 2160 });
    expect(R.storyboardTotals(ps, null).finalCredits).toBeNull();
    expect(R.finalCredits(ps[1], 144)).toBe(1440);
  });
  it('every Storyboard server function requires sign-in, validates input and checks the workspace role', () => {
    const src = readFileSync(new URL('../../../src/lib/storyboard-fns.js', import.meta.url), 'utf8');
    const fns = src.split('createServerFn(').slice(1);
    expect(fns.length).toBe(11);
    for (const f of fns) {
      expect(f).toMatch(/\.middleware\(\[requireUser\]\)/);
      expect(f).toMatch(/\.validator\(z\.object/);
      expect(f).toMatch(/requireWorkspaceRole\(context, data\.tenantId/);
    }
  });
});

// Acceptance: redoing one panel charges only for that panel, against the real ledger.
describe('per-panel charges (real ledger)', () => {
  let db: Db;
  let gw: CostGateway;
  const T = 'tstory';
  const ledgerApi = () => ({
    complete: (id: string, b: { unitsUsed: number; providerEventId?: string; actorId?: string }) => gw.complete(id, b),
    partial: (id: string, b: { unitsSucceeded: number; providerEventId?: string; actorId?: string }) => gw.completePartial(id, b),
    failTechnical: (id: string, b: { errorCode: string; detail?: string; actorId?: string }) => gw.failTechnical(id, b),
    failPolicy: (id: string, b: { errorCode: string; detail?: string; actorId?: string }) => gw.failPolicy(id, b),
  });
  beforeAll(async () => {
    db = await freshDb();
    gw = new CostGateway(db);
    await seedTenant(db, T, 1000);
  });
  afterAll(async () => db.end());

  it('regenerating one panel\'s preview charges one preview, whatever the storyboard\'s size', async () => {
    const panels = R.panelsFromScript([...scenes, { id: 's3', heading: 'Park', description: 'A park bench.', lines: [{ id: 'l9', kind: 'action', speaker: '', text: 'Ama drinks.' }] }], 'en', ids);
    const entities = fakeEntities({ Storyboard: [{ id: 'sb9', tenant_id: 'ws1', project_id: 'proj1', ratio: 'landscape', panels }] });
    const req = await panelRequest({ entities, workspace: WS, project: PROJECT, storyboardId: 'sb9', panelId: panels[1].id, stage: 'preview' });
    expect(req.count).toBe(1);
    const before = (await gw.getBalance(T, `${T}-owner`)).available;
    const est = await gw.estimate({ tenantId: T, projectId: 'p', userId: `${T}-editor`, providerModelId: MODEL, unitsWorstCase: req.count, unitsExpected: req.count, idempotencyKey: key() });
    expect(est.worst_case_credits).toBe(PRICE);
    await gw.reserve(est.id, `${T}-editor`);
    await gw.markQueued(est.id, 'system:queue', { exclusive: true });
    const job = await gw.markRunning(est.id);
    const r = await runAndSettle({ job, count: req.count, produce: async () => 'preview-asset', ledger: ledgerApi(), eventId: key('ev') });
    expect(r.job.consumed_credits).toBe(PRICE);
    expect((await gw.getBalance(T, `${T}-owner`)).available).toBe(before - PRICE);
  });
});
