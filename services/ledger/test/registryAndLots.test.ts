/** Subscription engine v2.1, phase 1: pricing registry (Sections 12, 21), credit lots (Section 25), gateway rules (Section 22). */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '../src/db.js';
import { CostGateway } from '../src/gateway.js';
import { creditsForCost, roundingFor } from '../src/pricing.js';
import { freshDb, key, MODEL, seedTenant } from './helpers.js';

let db: Db;
let gw: CostGateway;
let now = new Date('2027-02-01T12:00:00Z');
beforeAll(async () => {
  db = await freshDb();
  gw = new CostGateway(db, () => now);
});
afterAll(async () => db.end());

const usd = (n: number) => Math.round(n * 1_000_000);
const LOWEST = 3_333; // $79.99 / 24,000 credits, the cheapest credit (Studio plan), in micro-dollars

async function estimate(t: string, model: string, units: number, extra: Record<string, unknown> = {}) {
  return gw.estimate({ tenantId: t, projectId: 'p1', userId: `${t}-editor`, providerModelId: model, unitsWorstCase: units, unitsExpected: units, idempotencyKey: key('est'), ...extra });
}
async function run(t: string, model: string, units: number) {
  const job = await estimate(t, model, units);
  await gw.reserve(job.id, `${t}-editor`);
  await gw.markQueued(job.id);
  await gw.markRunning(job.id);
  return job;
}
const lots = async (t: string) => gw.listLots({ tenantId: t, actorId: `${t}-owner` });

describe('standard charge formula (Section 12, v2.1)', () => {
  it('matches every rate in the pricing document', () => {
    const perSecond = (c: number) => creditsForCost(usd(c), 0.2, roundingFor('second'));
    expect(perSecond(0.05) * 5).toBe(300); // Runway Gen-4 Turbo, 5 seconds
    expect(perSecond(0.12) * 5).toBe(720); // Runway Gen-4.5, 5 seconds
    expect(perSecond(0.09) * 5).toBe(540); // Kling 3.0 Standard, 5 seconds
    expect(perSecond(0.15)).toBe(180); // Veo 3.1 Fast with audio, per second
    expect([4, 6, 8].map((s) => perSecond(0.15) * s)).toEqual([720, 1080, 1440]);
    expect(perSecond(0.40) * 8).toBe(3840); // Veo 3.1 with audio, 8 seconds
    const image = (c: number) => creditsForCost(usd(c), 0.2, roundingFor('image'));
    expect([image(0.0083), image(0.0166), image(0.0416)]).toEqual([10, 20, 50]);
    expect(image(0.134)).toBe(170); // Gemini 3 Pro Image: "about 170, not 50"
    expect(image(0.067)).toBe(90); // Gemini 3.1 Flash Image
    expect(image(0.01)).toBe(20); // the cheapest Runway image: fits standard, not economy
  });
});

describe('pricing registry (Section 21)', () => {
  it('stores the registry fields, uses the formula when no charge is given, and keeps every version', async () => {
    const r = await gw.setPrice({
      providerModelId: 'runway.gen4_turbo', unit: 'second', directCostMicrosPerUnit: usd(0.05), lowestCreditPriceMicros: LOWEST,
      provider: 'Runway', modelName: 'Gen-4 Turbo', modelVersion: 'gen4_turbo', accessRoute: 'runway_api', options: { durations: [5, 10] },
      commercialUse: true, sourceUrl: 'https://docs.dev.runwayml.com/guides/pricing/', verifiedAt: '2026-12-31T00:00:00Z', actorId: 'admin@example.com',
    });
    expect(r.creditsPerUnit).toBe(60);
    now = new Date('2027-02-02T12:00:00Z');
    await gw.setPrice({ providerModelId: 'runway.gen4_turbo', unit: 'second', directCostMicrosPerUnit: usd(0.06), lowestCreditPriceMicros: LOWEST, verifiedAt: now });
    const [current] = (await gw.listRegistry()).filter((e) => e.provider_model_id === 'runway.gen4_turbo');
    expect(current).toMatchObject({ credits_per_unit: 72, allowance: 0.2, currency: 'USD', status: 'active' });
    const history = await gw.priceHistory({ providerModelId: 'runway.gen4_turbo' });
    expect(history.map((h) => h.credits_per_unit)).toEqual([72, 60]);
    expect(history[1]).toMatchObject({ provider: 'Runway', access_route: 'runway_api', commercial_use: true, options: { durations: [5, 10] } });
    // Prices can't be edited or deleted, only replaced.
    await expect(db.query('UPDATE cost_config SET credits_per_unit = 1')).rejects.toThrow(/append-only/);
    const audit = await db.query("SELECT actor_id, detail FROM audit_events WHERE action = 'price.set' AND target_id = 'runway.gen4_turbo' ORDER BY id");
    expect(audit.rows[0]).toMatchObject({ actor_id: 'admin@example.com', detail: { credits_per_unit: 60 } });
  });

  it('rolls back to an earlier entry as a new entry', async () => {
    const [, first] = await gw.priceHistory({ providerModelId: 'runway.gen4_turbo' });
    now = new Date('2027-02-03T12:00:00Z');
    await gw.rollbackPrice({ entryId: first!.id, lowestCreditPriceMicros: LOWEST, actorId: 'admin@example.com' });
    const history = await gw.priceHistory({ providerModelId: 'runway.gen4_turbo' });
    expect(history.map((h) => h.credits_per_unit)).toEqual([60, 72, 60]);
    expect(history[0]!.source_url).toBe('https://docs.dev.runwayml.com/guides/pricing/');
  });

  it('refuses to run a switched-off, retired or not-included model, and hides its price', async () => {
    await seedTenant(db, 'tr', 100_000);
    const base = { unit: 'second', directCostMicrosPerUnit: usd(0.4), lowestCreditPriceMicros: LOWEST };
    await gw.setPrice({ ...base, providerModelId: 'runway.veo3.1', status: 'inactive', note: 'Veo route not confirmed (Section 14)' });
    await gw.setPrice({ ...base, providerModelId: 'old.model', retiresAt: '2027-01-15T00:00:00Z', replacementModelId: 'runway.gen4_turbo' });
    await gw.setPrice({ ...base, providerModelId: 'pro.model', planIds: ['plan_pro', 'plan_studio'] });
    await expect(estimate('tr', 'runway.veo3.1', 8)).rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE' });
    await expect(estimate('tr', 'old.model', 8)).rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE' });
    await expect(estimate('tr', 'pro.model', 8, { planId: 'plan_starter' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(estimate('tr', 'pro.model', 8)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect((await estimate('tr', 'pro.model', 8, { planId: 'plan_pro' })).worst_case_credits).toBe(3840);
    const prices = await gw.listPrices({ providerModelIds: ['runway.veo3.1', 'old.model', 'pro.model'] });
    expect(prices.map((p) => p.provider_model_id)).toEqual(['pro.model']);
  });

  it('applies a minimum charge per request', async () => {
    await gw.setPrice({ providerModelId: 'min.model', unit: 'image', creditsPerUnit: 10, minCredits: 50, directCostMicrosPerUnit: usd(0.008), lowestCreditPriceMicros: LOWEST });
    const job = await estimate('tr', 'min.model', 2);
    expect(job).toMatchObject({ estimated_credits: 50, worst_case_credits: 50 });
  });

  it('warns about models retiring within 60 days, retired, or unverified for 30 days', async () => {
    now = new Date('2027-03-10T12:00:00Z');
    await gw.setPrice({ providerModelId: 'soon.model', unit: 'image', directCostMicrosPerUnit: usd(0.01), lowestCreditPriceMicros: LOWEST, verifiedAt: now, retiresAt: '2027-04-20T00:00:00Z', replacementModelId: 'min.model' });
    const alerts = await gw.registryAlerts();
    expect(alerts).toContainEqual({ provider_model_id: 'soon.model', kind: 'retiring', date: '2027-04-20T00:00:00.000Z', replacement_model_id: 'min.model' });
    expect(alerts).toContainEqual({ provider_model_id: 'old.model', kind: 'retired', date: '2027-01-15T00:00:00.000Z', replacement_model_id: 'runway.gen4_turbo' });
    // Verified 2027-02-01 (rolled back entry): more than 30 days ago.
    expect(alerts.filter((a) => a.provider_model_id === 'runway.gen4_turbo').map((a) => a.kind)).toEqual(['unverified']);
    expect(alerts.some((a) => a.provider_model_id === 'soon.model' && a.kind === 'unverified')).toBe(false);
    // Switched-off models don't warn.
    expect(alerts.some((a) => a.provider_model_id === 'runway.veo3.1')).toBe(false);
  });

  it('refuses an active price below the 60% margin floor, but stores a disabled one', async () => {
    const base = { providerModelId: 'cheap.model', unit: 'image', creditsPerUnit: 1, directCostMicrosPerUnit: usd(0.01), lowestCreditPriceMicros: LOWEST };
    await expect(gw.setPrice(base)).rejects.toMatchObject({ code: 'VALIDATION_FAILED', details: { floor_credits_per_unit: 10 } }); // $0.01 of cost needs at least 10 credits
    await expect(gw.setPrice({ ...base, status: 'inactive' })).resolves.toMatchObject({ creditsPerUnit: 1 });
    await expect(gw.setPrice({ ...base, sourceUrl: 'javascript:alert(1)', status: 'inactive' })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });
});

describe('credit lots (Section 25)', () => {
  it('spends the earliest expiry first; on the same date promotional, subscription, then purchased; no expiry last', async () => {
    now = new Date('2027-03-10T12:00:00Z');
    await seedTenant(db, 'tl', 0);
    const g = (credits: number, kind: 'promotional' | 'subscription' | 'purchased', expiresAt: string | null) =>
      gw.grant({ tenantId: 'tl', credits, kind, expiresAt, reason: `test_${kind}`, key: key('g'), actorId: 'system:test' });
    await g(100, 'purchased', null);
    await g(100, 'subscription', '2027-04-01T00:00:00Z');
    await g(100, 'promotional', '2027-04-01T00:00:00Z');
    await g(100, 'promotional', '2027-05-01T00:00:00Z');
    const job = await run('tl', MODEL, 15); // 150 credits
    await gw.complete(job.id, { unitsUsed: 15 });
    expect(await lots('tl')).toEqual([
      { kind: 'subscription', remaining: 50, expires_at: '2027-04-01T00:00:00.000Z' },
      { kind: 'promotional', remaining: 100, expires_at: '2027-05-01T00:00:00.000Z' },
      { kind: 'purchased', remaining: 100, expires_at: null },
    ]);
    expect(await gw.verifyLots()).toEqual([]);
  });

  it('returns released and restored credits to the lots they came from', async () => {
    const job = await run('tl', MODEL, 10); // holds 50 subscription + 50 promotional
    await gw.complete(job.id, { unitsUsed: 6 }); // spends 50 subscription + 10 promotional, releases 40
    expect((await lots('tl')).map((l) => [l.kind, l.remaining])).toEqual([['promotional', 90], ['purchased', 100]]);
    await gw.restore(job.id, { reasonCode: 'verified_technical_failure', actorId: 'system:test' });
    expect((await lots('tl')).map((l) => [l.kind, l.remaining])).toEqual([['subscription', 50], ['promotional', 100], ['purchased', 100]]);
    expect(await gw.verifyLots()).toEqual([]);
  });

  it('expires lots on their date, with a ledger entry, and never lets expired credits be spent', async () => {
    now = new Date('2027-04-01T00:00:01Z');
    // A reservation expires due lots first: 50 subscription credits are gone, so 250 is too much.
    await expect(gw.reserve((await estimate('tl', MODEL, 25)).id, 'tl-editor')).rejects.toMatchObject({ code: 'INSUFFICIENT_CREDITS' });
    expect(await gw.getBalance('tl', 'tl-owner')).toMatchObject({ available: 200 });
    const entries = await gw.listEntries({ tenantId: 'tl', actorId: 'tl-owner' });
    expect(entries[0]).toMatchObject({ type: 'expire', amount: 50, reason_code: 'subscription_credits_expired' });
    now = new Date('2027-05-02T00:00:00Z');
    expect(await gw.expireCredits()).toEqual({ tenants: 1, credits: 100 });
    expect(await gw.expireCredits()).toEqual({ tenants: 0, credits: 0 });
    expect(await lots('tl')).toEqual([{ kind: 'purchased', remaining: 100, expires_at: null }]);
    expect(await gw.verifyLots()).toEqual([]);
    expect(await gw.verifyLedger()).toEqual([]);
  });

  it('refuses an expiry date on purchased credits, and keeps payment credits as purchased', async () => {
    await expect(gw.grant({ tenantId: 'tl', credits: 10, kind: 'purchased', expiresAt: '2028-01-01', reason: 'x', key: key('g'), actorId: 'system:test' }))
      .rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await gw.creditFromPayment({ provider: 'stripe', eventId: 'evt_1', type: 'checkout.session.completed', tenantId: 'tl', credits: 500, payloadHash: 'h' });
    await gw.creditFromPayment({ provider: 'stripe', eventId: 'evt_1', type: 'checkout.session.completed', tenantId: 'tl', credits: 500, payloadHash: 'h' });
    expect((await lots('tl')).filter((l) => l.kind === 'purchased').reduce((s, l) => s + l.remaining, 0)).toBe(600);
    await expect(gw.listLots({ tenantId: 'tl', actorId: 'stranger' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('never lets 100 simultaneous requests take a balance below zero', async () => {
    await seedTenant(db, 'tc', 0);
    await gw.grant({ tenantId: 'tc', credits: 300, kind: 'subscription', expiresAt: '2027-06-01T00:00:00Z', reason: 'plan', key: key('g'), actorId: 'system:test' });
    await gw.grant({ tenantId: 'tc', credits: 200, kind: 'purchased', reason: 'pack', key: key('g'), actorId: 'system:test' });
    const jobs = await Promise.all(Array.from({ length: 100 }, () => estimate('tc', MODEL, 1)));
    const results = await Promise.allSettled(jobs.map((j) => gw.reserve(j.id, 'tc-editor')));
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(50);
    expect(await gw.getBalance('tc', 'tc-owner')).toEqual({ tenant_id: 'tc', available: 0, reserved: 500 });
    expect(await gw.verifyLots()).toEqual([]);
  });
});
