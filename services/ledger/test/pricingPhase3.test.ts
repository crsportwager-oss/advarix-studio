/** Pricing v2.1, phase 3: staff roles, second confirmation, the pricing centre (Section 23) and the billing summary (Section 24). */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '../src/db.js';
import { CostGateway } from '../src/gateway.js';
import { creditsForCost, roundingFor } from '../src/pricing.js';
import { freshDb, key, MODEL, seedTenant } from './helpers.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { staffCan, staffPermissions } from '../../../src/lib/staff.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { adminAudit, requireStaff, staffRole } from '../../../src/lib/staff.server.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { packLiveChanges, planLiveChanges, priceLiveChanges } from '../../../src/lib/live-change.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { floorCredits, lowestCreditPriceMicros, projectPrice, standardCredits } from '../../../src/lib/pricing-admin.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { PRESET_PACKS, PRESET_PLANS } from '../../../src/lib/pricing-preset.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { creditCalculator, groupLots, monthStart, storageUse } from '../../../src/lib/credit-summary.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { PERSON_GLOBAL_CLEAR, PERSON_GLOBAL_DELETE } from '../../../src/lib/account-deletion.js';

type Rec = Record<string, any>;
let db: Db;
let gw: CostGateway;
beforeAll(async () => { db = await freshDb(); gw = new CostGateway(db); });
afterAll(async () => db.end());

function fakeContext(user: Rec, staff: Rec[] = []) {
  const audit: Rec[] = [];
  const entities = {
    PlatformStaff: { filter: async (q: Rec) => staff.filter((s) => s.email === q.email) },
    AdminAudit: { create: async (d: Rec) => { audit.push(d); return d; } },
  };
  return { audit, context: { user, getBase44: () => ({ asServiceRole: { entities } }) } };
}

describe('staff roles (Section 23)', () => {
  it('gives each role only its own pages', () => {
    expect(staffPermissions('admin')).toEqual({ 'support.view': true, 'pricing.view': true, 'pricing.edit': true, 'refunds.view': true, 'refunds.manage': true, 'tax.view': true, 'admin.only': true });
    expect(staffPermissions('finance')).toEqual({ 'support.view': false, 'pricing.view': true, 'pricing.edit': true, 'refunds.view': true, 'refunds.manage': true, 'tax.view': true, 'admin.only': false });
    expect(staffPermissions('support')).toEqual({ 'support.view': true, 'pricing.view': false, 'pricing.edit': false, 'refunds.view': true, 'refunds.manage': false, 'tax.view': false, 'admin.only': false });
    expect(staffPermissions(null)).toEqual({ 'support.view': false, 'pricing.view': false, 'pricing.edit': false, 'refunds.view': false, 'refunds.manage': false, 'tax.view': false, 'admin.only': false });
    expect(staffCan('finance', 'made.up')).toBe(false);
  });

  it('checks the role on the server and records changes', async () => {
    const staff = [{ email: 'fin@example.com', role: 'finance' }, { email: 'help@example.com', role: 'support' }];
    const admin = fakeContext({ email: 'Boss@Example.com', role: 'admin' }, staff);
    expect(await staffRole(admin.context)).toBe('admin');
    const fin = fakeContext({ email: 'FIN@example.com', role: 'user' }, staff);
    const s = await requireStaff(fin.context, 'pricing.edit');
    expect(s).toMatchObject({ role: 'finance', email: 'fin@example.com' });
    await adminAudit(s, 'price.set', MODEL, { credits_after: 20 });
    expect(fin.audit).toEqual([{ action: 'price.set', target: MODEL, detail: { credits_after: 20 }, actor_email: 'fin@example.com', actor_role: 'finance' }]);
    await expect(requireStaff(fin.context, 'admin.only')).rejects.toThrow("Your Finance role can't do this.");
    await expect(requireStaff(fakeContext({ email: 'help@example.com', role: 'user' }, staff).context, 'pricing.view')).rejects.toThrow("Your Support role can't do this.");
    await expect(requireStaff(fakeContext({ email: 'someone@example.com', role: 'user' }, staff).context, 'support.view')).rejects.toThrow('Only Advarix Studio staff can do this.');
  });

  it("erases a deleted account's staff role and its name in the admin history", () => {
    expect(PERSON_GLOBAL_DELETE).toContainEqual(['PlatformStaff', 'email']);
    expect(PERSON_GLOBAL_CLEAR).toContainEqual(['AdminAudit', 'actor_email']);
    expect(PERSON_GLOBAL_CLEAR).toContainEqual(['AdminAudit', 'target']);
  });
});

describe('second confirmation for live changes (Section 23, v2.1)', () => {
  it('asks only when customers would see or pay something different', () => {
    expect(planLiveChanges({ status: 'draft', monthly_price: 9.99 }, { status: 'draft', monthly_price: 12 })).toEqual([]);
    expect(planLiveChanges({ status: 'active', monthly_price: 9.99, included_credits: 3000, name: 'A' }, { status: 'active', monthly_price: 9.99, included_credits: 3000, name: 'B' })).toEqual([]);
    expect(planLiveChanges({ status: 'active', monthly_price: 9.99, included_credits: 3000 }, { status: 'active', monthly_price: 12.99, included_credits: 3000 })).toEqual([{ field: 'monthly_price', before: 9.99, after: 12.99 }]);
    expect(planLiveChanges(null, { status: 'active', monthly_price: 9.99, included_credits: 3000 }).map((c: Rec) => c.field)).toEqual(['status', 'monthly_price', 'included_credits']);
    expect(packLiveChanges({ status: 'active', price_minor: 499, credits: 1000, currency: 'usd' }, { status: 'retired', price_minor: 499, credits: 1000, currency: 'usd' })).toEqual([{ field: 'status', before: 'active', after: 'retired' }]);
    expect(priceLiveChanges({ status: 'inactive', credits_per_unit: 10 }, { status: 'inactive', credits_per_unit: 20 })).toEqual([]);
    expect(priceLiveChanges({ status: 'active', credits_per_unit: 10, min_credits: 0 }, { status: 'active', credits_per_unit: 20, min_credits: 0 })).toEqual([{ field: 'credits_per_unit', before: 10, after: 20 }]);
  });
});

describe('pricing centre (Section 23)', () => {
  it("uses the lowest price a customer pays per credit: on-sale first, else drafts", () => {
    expect(lowestCreditPriceMicros(PRESET_PLANS, PRESET_PACKS)).toBe(3330); // Starter, $9.99 for 3,000 credits
    const onSale = PRESET_PACKS.map((p: Rec) => ({ ...p, status: p.name === 'Mini' ? 'active' : 'draft' }));
    expect(lowestCreditPriceMicros(PRESET_PLANS, onSale)).toBe(4990);
    expect(lowestCreditPriceMicros([], [])).toBeNull();
  });

  it("matches the ledger's formula and floor exactly, so the margin shown is the margin checked", async () => {
    for (const [cost, unit] of [[40_000, 'image'], [120_000, 'second'], [50_000, 'image'], [8_300, 'image'], [1_000, '100_characters']] as const) {
      expect(standardCredits(cost, 0.2, unit)).toBe(creditsForCost(cost, 0.2, roundingFor(unit)));
    }
    const lowest = 3332;
    const cost = 40_000;
    const floor = floorCredits(cost, 0.6, lowest);
    expect(projectPrice({ costMicros: cost, credits: floor, lowestMicros: lowest, unit: 'image' }).belowTarget).toBe(false);
    expect(projectPrice({ costMicros: cost, credits: floor - 1, lowestMicros: lowest, unit: 'image' }).belowTarget).toBe(true);
    const base = { providerModelId: 'test.floor-check', unit: 'image', directCostMicrosPerUnit: cost, lowestCreditPriceMicros: lowest };
    await expect(gw.setPrice({ ...base, creditsPerUnit: floor - 1 })).rejects.toThrow(/below the margin floor/);
    expect((await gw.setPrice({ ...base, creditsPerUnit: floor })).floorCreditsPerUnit).toBe(floor);
  });

  it('schedules a change, lists it, and a dated rollback cancels it', async () => {
    const t0 = Date.parse('2027-03-01T00:00:00Z');
    let now = t0;
    const clockGw = new CostGateway(db, () => new Date(now));
    const base = { providerModelId: 'test.scheduled', unit: 'image', directCostMicrosPerUnit: 10_000, lowestCreditPriceMicros: 3332, effectiveFrom: new Date(t0 - 864e5) };
    const current = await clockGw.setPrice({ ...base, creditsPerUnit: 10 });
    const later = new Date(t0 + 7 * 864e5).toISOString();
    await clockGw.setPrice({ ...base, creditsPerUnit: 20, effectiveFrom: later });
    expect((await clockGw.listScheduled()).filter((e) => e.provider_model_id === 'test.scheduled').map((e) => e.credits_per_unit)).toEqual([20]);
    expect((await clockGw.listRegistry()).find((e) => e.provider_model_id === 'test.scheduled')!.credits_per_unit).toBe(10);
    await clockGw.rollbackPrice({ entryId: current.id, lowestCreditPriceMicros: 3332, actorId: 'staff:fin@example.com', effectiveFrom: later });
    now = t0 + 8 * 864e5;
    expect((await clockGw.listRegistry()).find((e) => e.provider_model_id === 'test.scheduled')!.credits_per_unit).toBe(10);
    expect(await clockGw.listScheduled()).toEqual([]);
  });
});

describe('billing summary (Section 24)', () => {
  it('groups credits by type and soonest expiry', () => {
    const lots = [
      { kind: 'subscription', remaining: 2000, expires_at: '2027-02-01T00:00:00.000Z' },
      { kind: 'subscription', remaining: 500, expires_at: '2027-03-01T00:00:00.000Z' },
      { kind: 'promotional', remaining: 100, expires_at: null },
      { kind: 'purchased', remaining: 2500, expires_at: null },
      { kind: 'purchased', remaining: 0, expires_at: null },
    ];
    expect(groupLots(lots)).toEqual({ plan: { total: 2500, expires_at: '2027-02-01T00:00:00.000Z', expiring: 2000 }, free: { total: 100, expires_at: null, expiring: 0 }, bought: 2500 });
  });

  it('works out what the credits can make, storage against the plan, and the month start', () => {
    const models = [{ id: 'a', label: 'Image', unitLabel: 'image' }, { id: 'b', label: 'Video', unitLabel: 'second' }, { id: 'c', label: 'Voice', unitLabel: '100 characters' }];
    expect(creditCalculator(1005, models, [{ provider_model_id: 'a', credits_per_unit: 50 }, { provider_model_id: 'b', credits_per_unit: 144 }]))
      .toEqual([{ id: 'a', label: 'Image', unit_label: 'image', credits_per_unit: 50, count: 20 }, { id: 'b', label: 'Video', unit_label: 'second', credits_per_unit: 144, count: 6 }]);
    expect(storageUse([{ size_bytes: 1024 ** 3, status: 'ready' }, { size_bytes: 5 * 1024 ** 3, status: 'deleted' }], 5)).toEqual({ bytes: 1024 ** 3, limit_bytes: 5 * 1024 ** 3, percent: 20 });
    expect(storageUse([{ size_bytes: 10 }], null)).toEqual({ bytes: 10, limit_bytes: null, percent: null });
    expect(monthStart(Date.parse('2027-01-19T15:00:00Z'))).toBe('2027-01-01T00:00:00.000Z');
  });

  it('totals credits charged per project this month, net of restores, for roles that can see credits', async () => {
    await seedTenant(db, 'spend', 1000);
    const run = async (projectId: string, units: number) => {
      const job = await gw.estimate({ tenantId: 'spend', projectId, userId: 'spend-editor', providerModelId: MODEL, unitsWorstCase: units, unitsExpected: units, idempotencyKey: key('s') });
      await gw.reserve(job.id, 'spend-editor');
      await gw.markQueued(job.id);
      await gw.markRunning(job.id);
      await gw.complete(job.id, { unitsUsed: units });
    };
    await run('p-big', 3);
    await run('p-big', 2);
    await run('p-small', 1);
    const since = new Date(Date.now() - 3600e3).toISOString();
    expect(await gw.projectSpend({ tenantId: 'spend', actorId: 'spend-owner', since })).toEqual([{ project_id: 'p-big', credits: 50, jobs: 2 }, { project_id: 'p-small', credits: 10, jobs: 1 }]);
    await expect(gw.projectSpend({ tenantId: 'spend', actorId: 'nobody', since })).rejects.toThrow();
  });
});
