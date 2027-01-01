/** Section 15 price setting and the job read endpoints the Studio app uses. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '../src/db.js';
import { CostGateway } from '../src/gateway.js';
import { freshDb, key, MODEL, PRICE, seedTenant } from './helpers.js';

let db: Db;
let gw: CostGateway;
beforeAll(async () => {
  db = await freshDb();
  gw = new CostGateway(db);
  await seedTenant(db, 'tp', 1000);
  await seedTenant(db, 'tq', 1000);
});
afterAll(async () => db.end());

describe('prices', () => {
  it('refuses a price below the margin floor and says what the floor is', async () => {
    // $0.004 direct cost, 70% margin → floor $0.01333; at $0.01 a credit that needs 2 credits, but a credit
    // never buys more than $0.001 of cost, so the floor is 4.
    const base = { providerModelId: 'm-floor', unit: 'image', directCostMicrosPerUnit: 4000, lowestCreditPriceMicros: 10_000, marginTarget: 0.7 };
    await expect(gw.setPrice({ ...base, creditsPerUnit: 3 })).rejects.toMatchObject({ code: 'VALIDATION_FAILED', details: { floor_credits_per_unit: 4 } });
    await expect(gw.setPrice({ ...base, creditsPerUnit: 4 })).resolves.toMatchObject({ floorCreditsPerUnit: 4 });
  });

  it('lists current customer prices without our direct cost', async () => {
    const prices = await gw.listPrices({ providerModelIds: [MODEL, 'm-floor', 'unpriced'] });
    expect(prices).toEqual(expect.arrayContaining([
      { provider_model_id: MODEL, unit: 'image', credits_per_unit: PRICE },
      { provider_model_id: 'm-floor', unit: 'image', credits_per_unit: 4 },
    ]));
    expect(prices).toHaveLength(2);
    expect(JSON.stringify(prices)).not.toMatch(/direct_cost/);
  });

  it('a later price applies to new estimates only', async () => {
    await gw.setPrice({ providerModelId: 'm-floor', unit: 'image', creditsPerUnit: 5, directCostMicrosPerUnit: 4000, lowestCreditPriceMicros: 10_000 });
    const [p] = await gw.listPrices({ providerModelIds: ['m-floor'] });
    expect(p!.credits_per_unit).toBe(5);
  });
});

describe('job reads', () => {
  it("lists a workspace's jobs and hides other workspaces' jobs", async () => {
    const job = await gw.estimate({ tenantId: 'tp', projectId: 'proj1', userId: 'tp-editor', providerModelId: MODEL, unitsWorstCase: 2, unitsExpected: 2, idempotencyKey: key() });
    await gw.estimate({ tenantId: 'tp', projectId: 'proj2', userId: 'tp-editor', providerModelId: MODEL, unitsWorstCase: 1, unitsExpected: 1, idempotencyKey: key() });
    expect((await gw.listJobs({ tenantId: 'tp', actorId: 'tp-viewer', projectId: 'proj1' })).map((j) => j.id)).toEqual([job.id]);
    expect(await gw.listJobs({ tenantId: 'tp', actorId: 'tp-viewer' })).toHaveLength(2);
    await expect(gw.getTenantJob({ tenantId: 'tq', actorId: 'tq-owner', jobId: job.id })).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(gw.listJobs({ tenantId: 'tp', actorId: 'tq-owner' })).rejects.toBeTruthy();
    expect((await gw.getTenantJob({ tenantId: 'tp', actorId: 'tp-viewer', jobId: job.id })).estimated_credits).toBe(2 * PRICE);
  });

  it('an exclusive queue claim lets only one caller start a job', async () => {
    const job = await gw.estimate({ tenantId: 'tp', projectId: 'proj1', userId: 'tp-editor', providerModelId: MODEL, unitsWorstCase: 1, unitsExpected: 1, idempotencyKey: key() });
    await gw.reserve(job.id, 'tp-editor');
    const results = await Promise.allSettled([1, 2, 3].map(() => gw.markQueued(job.id, 'system:queue', { exclusive: true })));
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((r) => r.status === 'rejected').map((r) => (r as PromiseRejectedResult).reason.code)).toEqual(['INVALID_STATE_TRANSITION', 'INVALID_STATE_TRANSITION']);
  });

  it("a project's spending cap blocks reservations past it, and can be raised or removed", async () => {
    const est = (n: number) => gw.estimate({ tenantId: 'tq', projectId: 'capped', userId: 'tq-editor', providerModelId: MODEL, unitsWorstCase: n, unitsExpected: n, idempotencyKey: key() });
    await gw.upsertBudgetLimit({ tenantId: 'tq', scope: 'project', scopeId: 'capped', period: 'lifetime', limitCredits: 3 * PRICE });
    await gw.reserve((await est(2)).id, 'tq-editor');
    await expect(gw.reserve((await est(2)).id, 'tq-editor')).rejects.toMatchObject({ code: 'BUDGET_LIMIT_REACHED' });
    await gw.upsertBudgetLimit({ tenantId: 'tq', scope: 'project', scopeId: 'capped', period: 'lifetime', limitCredits: 4 * PRICE });
    await gw.reserve((await est(2)).id, 'tq-editor');
    await gw.upsertBudgetLimit({ tenantId: 'tq', scope: 'project', scopeId: 'capped', period: 'lifetime', limitCredits: null });
    await gw.reserve((await est(3)).id, 'tq-editor');
  });

  it('flags a credit price that would push a model below its margin floor', async () => {
    // MODEL: 10 credits per image, $0.003 direct cost → floor $0.01 per image → at least $0.001 per credit.
    const fine = await gw.checkCreditPrice({ creditPriceMicros: 1_000, marginTarget: 0.7 });
    expect(fine.belowFloor.map((m) => m.provider_model_id)).not.toContain(MODEL);
    const cheap = await gw.checkCreditPrice({ creditPriceMicros: 999, marginTarget: 0.7 });
    expect(cheap.belowFloor).toContainEqual({ provider_model_id: MODEL, credits_per_unit: PRICE, floor_credits_per_unit: 11 });
  });
});
