/**
 * Video jobs end to end against the real ledger, with a fake video service (src/lib/video-runner.js):
 * start on approval, then check until done; charge the delivered seconds, never a failure or refusal.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '../src/db.js';
import { CostGateway } from '../src/gateway.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { advanceVideoJob, startVideoJob } from '../../../src/lib/video-runner.js';
import { freshDb, key, MODEL, PRICE, seedTenant } from './helpers.js';

let db: Db;
let gw: CostGateway;
const T = 'tvideo';
const ledger = () => ({
  complete: (id: string, b: { unitsUsed: number; providerEventId?: string; actorId?: string }) => gw.complete(id, b),
  failTechnical: (id: string, b: { errorCode: string; detail?: string; actorId?: string }) => gw.failTechnical(id, b),
  failPolicy: (id: string, b: { errorCode: string; detail?: string; actorId?: string }) => gw.failPolicy(id, b),
});
async function running(seconds: number) {
  const est = await gw.estimate({ tenantId: T, projectId: 'p', userId: `${T}-editor`, providerModelId: MODEL, unitsWorstCase: seconds, unitsExpected: seconds, idempotencyKey: key() });
  await gw.reserve(est.id, `${T}-editor`);
  await gw.markQueued(est.id, 'system:queue', { exclusive: true });
  return gw.markRunning(est.id);
}
const bal = () => gw.getBalance(T, `${T}-owner`);
const t0 = new Date('2027-01-01T10:00:00Z');
const later = (s: number) => new Date(t0.getTime() + s * 1000);
const genFor = (job: { id: string }, over: Record<string, unknown> = {}) => ({ id: key('g'), ledger_job_id: job.id, state: 'running', count: 5, provider_task_id: 'task-1', last_checked_at: t0.toISOString(), ...over });
const input = { prompt: 'A serum bottle turning slowly', imageUrl: null, seconds: 5, ratio: 'landscape' };

beforeAll(async () => {
  db = await freshDb();
  gw = new CostGateway(db);
  await seedTenant(db, T, 1000);
});
afterAll(async () => db.end());

describe('starting a video', () => {
  it('hands the job to the provider and charges nothing yet', async () => {
    const before = await bal();
    const job = await running(5);
    const change = await startVideoJob({ job, ledger: ledger(), client: { start: async () => 'task-9' }, input, now: t0 });
    expect(change).toEqual({ provider_task_id: 'task-9', last_checked_at: t0.toISOString() });
    const after = await bal();
    expect(after.available).toBe(before.available - 5 * PRICE);
    expect(after.reserved).toBe(before.reserved + 5 * PRICE);
  });
  it('records a refusal as a policy failure and releases the hold', async () => {
    const before = await bal();
    const job = await running(5);
    const change = await startVideoJob({ job, ledger: ledger(), client: { start: async () => { throw Object.assign(new Error('no'), { kind: 'policy' }); } }, input });
    expect(change).toMatchObject({ state: 'failed_policy', charged_credits: 0, error_code: 'POLICY_BLOCKED' });
    expect(change.error_message).toMatch(/content rules\. You weren't charged\.$/);
    expect(await bal()).toEqual(before);
  });
  it("fails without charge when the provider won't take the job", async () => {
    const before = await bal();
    const job = await running(10);
    const change = await startVideoJob({ job, ledger: ledger(), client: { start: async () => { throw new Error('503'); } }, input });
    expect(change).toMatchObject({ state: 'failed_technical', error_code: 'PROVIDER_UNAVAILABLE' });
    expect(await bal()).toEqual(before);
  });
});

describe('checking on a video', () => {
  it("doesn't ask again within 5 seconds, and notes each check while it's working", async () => {
    const job = await running(5);
    const client = { check: async () => ({ state: 'working' }) };
    expect(await advanceVideoJob({ gen: genFor(job), client, ledger: ledger(), store: async () => 'x', now: later(3) })).toBeNull();
    expect(await advanceVideoJob({ gen: genFor(job), client, ledger: ledger(), store: async () => 'x', now: later(6) })).toEqual({ last_checked_at: later(6).toISOString() });
  });

  it('saves the finished video and charges its seconds, once, even if two checks finish it together', async () => {
    const before = await bal();
    const job = await running(5);
    const stored: ArrayBuffer[] = [];
    const client = { check: async () => ({ state: 'done', url: 'https://files.example/v.mp4' }), download: async () => new ArrayBuffer(8) };
    const store = async (b: ArrayBuffer) => { stored.push(b); return 'asset-v'; };
    const gen = genFor(job);
    const [a, b] = await Promise.all([1, 2].map(() => advanceVideoJob({ gen, client, ledger: ledger(), store, now: later(10) })));
    for (const r of [a, b]) expect(r).toMatchObject({ state: 'succeeded', output_asset_ids: ['asset-v'], charged_credits: 5 * PRICE });
    const after = await bal();
    expect(after.available).toBe(before.available - 5 * PRICE);
    expect(after.reserved).toBe(before.reserved);
  });

  it('tries a failed download again next time, without charging meanwhile', async () => {
    const before = await bal();
    const job = await running(5);
    let tries = 0;
    const client = { check: async () => ({ state: 'done', url: 'https://files.example/v.mp4' }), download: async () => { tries += 1; if (tries === 1) throw new Error('reset'); return new ArrayBuffer(4); } };
    const first = await advanceVideoJob({ gen: genFor(job), client, ledger: ledger(), store: async () => 'asset-2', now: later(10) });
    expect(first).toEqual({ last_checked_at: later(10).toISOString(), error_message: null });
    expect((await bal()).available).toBe(before.available - 5 * PRICE); // still only held
    const second = await advanceVideoJob({ gen: genFor(job, { last_checked_at: later(10).toISOString() }), client, ledger: ledger(), store: async () => 'asset-2', now: later(20) });
    expect(second).toMatchObject({ state: 'succeeded', output_asset_ids: ['asset-2'] });
  });

  it('fails without charge when the provider refuses, fails, or the video is too large', async () => {
    const cases = [
      [{ state: 'failed', kind: 'policy', message: 'The video service refused this request under its content rules.' }, 'failed_policy'],
      [{ state: 'failed', kind: 'technical', message: "The video service couldn't make this video." }, 'failed_technical'],
    ] as const;
    for (const [status, state] of cases) {
      const before = await bal();
      const job = await running(10);
      const r = await advanceVideoJob({ gen: genFor(job, { count: 10 }), client: { check: async () => status }, ledger: ledger(), store: async () => 'x', now: later(10) });
      expect(r).toMatchObject({ state, charged_credits: 0 });
      expect(await bal()).toEqual(before);
    }
    const before = await bal();
    const job = await running(5);
    const big = { check: async () => ({ state: 'done', url: 'https://x' }), download: async () => { throw new Error('The video is too large to save.'); } };
    expect(await advanceVideoJob({ gen: genFor(job), client: big, ledger: ledger(), store: async () => 'x', now: later(10) })).toMatchObject({ state: 'failed_technical' });
    expect(await bal()).toEqual(before);
  });

  it('leaves a job alone that has no task or is no longer running', async () => {
    const client = { check: async () => { throw new Error('should not be called'); } };
    expect(await advanceVideoJob({ gen: { state: 'running' }, client, ledger: ledger(), store: async () => 'x' })).toBeNull();
    expect(await advanceVideoJob({ gen: { state: 'succeeded', provider_task_id: 't' }, client, ledger: ledger(), store: async () => 'x' })).toBeNull();
  });
});
