/**
 * The paid job flow end to end against the real ledger, with a fake image service:
 * estimate → reserve → claim → running → generate → settle (src/lib/job-runner.js).
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '../src/db.js';
import { CostGateway } from '../src/gateway.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { runAndSettle } from '../../../src/lib/job-runner.js';
import { freshDb, key, MODEL, PRICE, seedTenant } from './helpers.js';

let db: Db;
let gw: CostGateway;
const T = 'tflow';
const ledgerApi = () => ({
  complete: (id: string, b: { unitsUsed: number; providerEventId?: string; actorId?: string }) => gw.complete(id, b),
  partial: (id: string, b: { unitsSucceeded: number; providerEventId?: string; actorId?: string }) => gw.completePartial(id, b),
  failTechnical: (id: string, b: { errorCode: string; detail?: string; actorId?: string }) => gw.failTechnical(id, b),
  failPolicy: (id: string, b: { errorCode: string; detail?: string; actorId?: string }) => gw.failPolicy(id, b),
});
const refusal = () => Object.assign(new Error('The image service refused this request under its content rules.'), { kind: 'policy' });
const outage = () => Object.assign(new Error("The image service didn't respond properly."), { kind: 'technical' });

/** Estimate, approve, claim and start a job, as approveGeneration does. */
async function startJob(count: number) {
  const est = await gw.estimate({ tenantId: T, projectId: 'p', userId: `${T}-editor`, providerModelId: MODEL, unitsWorstCase: count, unitsExpected: count, idempotencyKey: key() });
  await gw.reserve(est.id, `${T}-editor`);
  await gw.markQueued(est.id, 'system:queue', { exclusive: true });
  return gw.markRunning(est.id);
}
const balance = async () => (await gw.getBalance(T, `${T}-owner`)).available;

beforeAll(async () => {
  db = await freshDb();
  gw = new CostGateway(db);
  await seedTenant(db, T, 1000);
});
afterAll(async () => db.end());

describe('paid job flow', () => {
  it('charges for every image when all are delivered', async () => {
    const before = await balance();
    const job = await startJob(3);
    const r = await runAndSettle({ job, count: 3, produce: async (i: number) => `asset-${i}`, ledger: ledgerApi(), eventId: key('ev') });
    expect(r.job.state).toBe('succeeded');
    expect(r.outputs).toEqual(['asset-0', 'asset-1', 'asset-2']);
    expect(r.job.consumed_credits).toBe(3 * PRICE);
    expect(await balance()).toBe(before - 3 * PRICE);
  });

  it('charges only for delivered images when some fail, and releases the rest', async () => {
    const before = await balance();
    const job = await startJob(4);
    const r = await runAndSettle({ job, count: 4, produce: async (i: number) => { if (i % 2) throw outage(); return `a${i}`; }, ledger: ledgerApi(), eventId: key('ev') });
    expect(r.job.state).toBe('partially_succeeded');
    expect(r.job.consumed_credits).toBe(2 * PRICE);
    expect(r.message).toBe("2 of 4 couldn't be made and weren't charged.");
    expect(await balance()).toBe(before - 2 * PRICE);
    expect((await gw.getBalance(T, `${T}-owner`)).reserved).toBe(0);
  });

  it('charges nothing when the service is down', async () => {
    const before = await balance();
    const job = await startJob(2);
    const r = await runAndSettle({ job, count: 2, produce: async () => { throw outage(); }, ledger: ledgerApi(), eventId: key('ev') });
    expect(r.job.state).toBe('failed_technical');
    expect(r.code).toBe('PROVIDER_UNAVAILABLE');
    expect(r.message).toMatch(/You were not charged\.$/);
    expect(await balance()).toBe(before);
  });

  it('records a refusal as a policy failure, with nothing charged', async () => {
    const before = await balance();
    const job = await startJob(2);
    const r = await runAndSettle({ job, count: 2, produce: async () => { throw refusal(); }, ledger: ledgerApi(), eventId: key('ev') });
    expect(r.job.state).toBe('failed_policy');
    expect(r.code).toBe('POLICY_BLOCKED');
    expect(await balance()).toBe(before);
  });

  it('a mix of refusals and outages counts as technical (still free)', async () => {
    const job = await startJob(2);
    const r = await runAndSettle({ job, count: 2, produce: async (i: number) => { throw i ? refusal() : new Error('storage write failed'); }, ledger: ledgerApi(), eventId: key('ev') });
    expect(r.job.state).toBe('failed_technical');
    expect(r.job.consumed_credits).toBe(0);
  });

  it('settling the same job twice charges once', async () => {
    const before = await balance();
    const job = await startJob(1);
    const eventId = key('ev');
    await runAndSettle({ job, count: 1, produce: async () => 'x', ledger: ledgerApi(), eventId });
    await runAndSettle({ job, count: 1, produce: async () => 'x', ledger: ledgerApi(), eventId });
    expect(await balance()).toBe(before - PRICE);
  });

  it('a second Approve click cannot start the same job again', async () => {
    const est = await gw.estimate({ tenantId: T, projectId: 'p', userId: `${T}-editor`, providerModelId: MODEL, unitsWorstCase: 1, unitsExpected: 1, idempotencyKey: key() });
    await gw.reserve(est.id, `${T}-editor`);
    await gw.reserve(est.id, `${T}-editor`); // repeated reserve is harmless
    await gw.markQueued(est.id, 'system:queue', { exclusive: true });
    await expect(gw.markQueued(est.id, 'system:queue', { exclusive: true })).rejects.toMatchObject({ code: 'INVALID_STATE_TRANSITION' });
  });
});
