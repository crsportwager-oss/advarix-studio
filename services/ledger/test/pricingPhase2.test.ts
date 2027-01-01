/** Pricing v2.1, phase 2: plans and packs (Sections 3, 15), free credits (Section 5), refunds (Section 26). */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '../src/db.js';
import { CostGateway } from '../src/gateway.js';
import { freshDb, key, MODEL, seedTenant } from './helpers.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { checkPack, fullUseMargin, packMarginProblem, planMarginProblems } from '../../../src/lib/billing.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { checkPlan } from '../../../src/lib/subscriptions.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { PRESET_PACKS, PRESET_PLANS } from '../../../src/lib/pricing-preset.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { freeCreditsDecision, freeCreditsSettings } from '../../../src/lib/promo.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { refundCheckDue, runRefundCheck } from '../../../src/lib/refund-check.server.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { giveFreeCredits } from '../../../src/lib/promo.server.js';

type Rec = Record<string, any>;
let db: Db;
let gw: CostGateway;
beforeAll(async () => { db = await freshDb(); gw = new CostGateway(db); });
afterAll(async () => db.end());

function store(names: string[]) {
  const tables: Record<string, Map<string, Rec>> = Object.fromEntries(names.map((n) => [n, new Map()]));
  let n = 0;
  const match = (r: Rec, q: Rec) => Object.entries(q).every(([k, v]) => r[k] === v);
  const entity = (name: string) => ({
    get: async (id: string) => tables[name]!.get(id),
    create: async (d: Rec) => { n += 1; const r = { id: `${name}-${n}`, created_date: new Date(Date.now() + n).toISOString(), ...d }; tables[name]!.set(r.id, r); return r; },
    update: async (id: string, c: Rec) => { const r = { ...tables[name]!.get(id), ...c }; tables[name]!.set(id, r); return r; },
    filter: async (q: Rec) => [...tables[name]!.values()].filter((r) => match(r, q)).reverse(),
    list: async () => [...tables[name]!.values()],
  });
  return { tables, entities: Object.fromEntries(names.map((k) => [k, entity(k)])) as Rec };
}

describe('full-use margin after card fees (Sections 15, 18)', () => {
  it("matches the pricing document's pack table", () => {
    // The document rounds to the nearest percent.
    const m = (credits: number, dollars: number) => Math.round(fullUseMargin({ priceUsd: dollars, credits }) * 100);
    expect([m(1000, 4.99), m(2500, 9.99), m(5000, 19.99), m(10000, 39.99), m(25000, 99.99), m(50000, 199.99)]).toEqual([71, 69, 71, 71, 72, 72]);
    expect([m(10000, 34.99), m(25000, 84.99), m(50000, 169.99)]).toEqual([68, 67, 68]);
  });

  it("matches what's left for other costs on each monthly plan (Section 18)", () => {
    const left = (price: number, credits: number) => Math.round((fullUseMargin({ priceUsd: price, credits, recurring: true }) * price - 0.6 * price) * 100) / 100;
    expect([left(9.99, 3000), left(19.99, 6000), left(39.99, 12000), left(79.99, 24000)]).toEqual([0.34, 0.98, 2.26, 4.82]);
  });

  it('refuses a plan or pack that misses the 60% target, and explains', () => {
    expect(planMarginProblems({ monthly_price: 9.99, included_credits: 6000 })[0]).toMatch(/monthly price keeps -?\d+% after payment fees .* below the 60% target/);
    expect(planMarginProblems({ monthly_price: 9.99, included_credits: 3000, margin_target: 0.7 })).toHaveLength(1); // a stricter plan target wins
    expect(packMarginProblem({ price_minor: 499, credits: 2500 })).toMatch(/below the 60% target/);
  });
});

describe("the pricing document's plans and packs", () => {
  it('are valid, meet the margin target, list no features Studio lacks, and keep annual prices off', () => {
    expect(PRESET_PLANS.map((p: Rec) => [p.name, p.monthly_price, p.included_credits])).toEqual([['Starter', 9.99, 3000], ['Creator', 19.99, 6000], ['Professional', 39.99, 12000], ['Studio', 79.99, 24000]]);
    for (const p of PRESET_PLANS) {
      expect(checkPlan(p)).toEqual([]);
      expect(planMarginProblems(p)).toEqual([]);
      expect(p.yearly_enabled).toBe(false); // the document's yearly prices are kept, switched off (Section 16)
      expect(JSON.stringify(p.features)).not.toMatch(/Creative Director|character|influencer|music|dubbing|storyboard|priority/i);
    }
    expect(PRESET_PLANS.find((p: Rec) => p.name === 'Studio').limits).toEqual({ storage_gb: 100, seats: 5 });
    const names = PRESET_PACKS.map((p: Rec) => p.name);
    expect(names).toContain('Max');
    expect(names).not.toContain('Enterprise');
    for (const p of PRESET_PACKS) {
      expect(checkPack(p)).toEqual([]);
      expect(packMarginProblem(p)).toBeNull();
    }
    // The volume prices stay above what monthly subscribers pay per 1,000 credits ($3.33).
    for (const p of PRESET_PACKS.filter((x: Rec) => /volume/.test(x.name))) expect(p.price_minor / p.credits * 10).toBeGreaterThan(3.33);
  });
});

describe('free introductory credits (Section 5)', () => {
  it('normalizes settings and decides', () => {
    expect(freeCreditsSettings(undefined)).toEqual({ enabled: false, credits: 100, monthly_budget_credits: 0, expires_days: null });
    expect(freeCreditsSettings({ enabled: true, credits: -5, monthly_budget_credits: 1000, expires_days: 30 })).toEqual({ enabled: true, credits: 100, monthly_budget_credits: 1000, expires_days: 30 });
    const on = { enabled: true, credits: 100, monthly_budget_credits: 250, expires_days: null };
    expect(freeCreditsDecision(on, { already: false, usedThisMonth: 100 })).toEqual({ give: true });
    expect(freeCreditsDecision(on, { already: false, usedThisMonth: 200 })).toEqual({ give: false, reason: 'budget_reached' });
    expect(freeCreditsDecision(on, { already: true, usedThisMonth: 0 })).toEqual({ give: false, reason: 'already_given' });
    expect(freeCreditsDecision({ ...on, enabled: false }, { already: false, usedThisMonth: 0 })).toEqual({ give: false, reason: 'off' });
  });

  it('gives once per person, within the monthly budget, emails admins once when it runs out, and expires if set', async () => {
    const s = store(['PlatformSetting', 'PromoGrant']);
    const sent: Rec[] = [];
    const send = async (m: Rec) => { sent.push(m); };
    const ledgerApi = { grant: (b: Rec) => gw.grant(b as never) };
    const give = (email: string, tenantId: string) => giveFreeCredits({ entities: s.entities, ledgerApi, email, tenantId, send, addresses: ['admin@example.com'] });
    for (const t of ['f1', 'f2', 'f3', 'f4']) await seedTenant(db, t, 0);
    expect(await give('ana@example.com', 'f1')).toBe('off');
    await s.entities.PlatformSetting.create({ key: 'free_credits', value: { enabled: true, credits: 100, monthly_budget_credits: 200, expires_days: 30 } });
    // Two workspaces created at the same moment by the same person: one grant between them.
    const both = await Promise.all([give('Ana@Example.com', 'f1'), give('ana@example.com', 'f2')]);
    const bal = async (t: string) => (await gw.getBalance(t, `${t}-owner`)).available;
    expect((await bal('f1')) + (await bal('f2'))).toBe(100);
    expect(both).toContain('granted');
    expect(await give('ana@example.com', 'f3')).toBe('already_given');
    const lots = await gw.listLots({ tenantId: (await bal('f1')) ? 'f1' : 'f2', actorId: `${(await bal('f1')) ? 'f1' : 'f2'}-owner` });
    expect(lots[0]).toMatchObject({ kind: 'promotional', remaining: 100 });
    expect(Date.parse(lots[0]!.expires_at!) - Date.now()).toBeGreaterThan(29 * 864e5);
    expect(await give('ben@example.com', 'f3')).toBe('granted');
    expect(await give('cy@example.com', 'f4')).toBe('budget_reached');
    expect(await give('di@example.com', 'f4')).toBe('budget_reached');
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: 'admin@example.com', subject: "Free credits paused: this month's budget is used" });
    // Only a hash of the address is stored.
    expect(JSON.stringify([...s.tables.PromoGrant!.values()])).not.toMatch(/@/);
  });
});

describe('refunds take back unused credits (Section 26)', () => {
  it('reverses only what the refunded payment added and is still unused, once', async () => {
    await seedTenant(db, 'rf', 0);
    await gw.creditFromPayment({ provider: 'base44_payments', eventId: 'cs_1', type: 'credit_pack', tenantId: 'rf', credits: 100, payloadHash: 'h' });
    await gw.grant({ tenantId: 'rf', credits: 50, kind: 'subscription', expiresAt: new Date(Date.now() + 864e5 * 20).toISOString(), reason: 'plan', key: key('g'), actorId: 'system:test' });
    // Spend 80: 50 plan credits first (they expire), then 30 from the pack.
    const job = await gw.estimate({ tenantId: 'rf', projectId: 'p', userId: 'rf-editor', providerModelId: MODEL, unitsWorstCase: 8, unitsExpected: 8, idempotencyKey: key('e') });
    await gw.reserve(job.id, 'rf-editor');
    await gw.markQueued(job.id);
    await gw.markRunning(job.id);
    await gw.complete(job.id, { unitsUsed: 8 });
    // Refund requests read the same numbers first, without changing anything.
    expect(await gw.paymentUsage({ provider: 'base44_payments', eventId: 'cs_1' })).toEqual({ found: true, initial: 100, remaining: 70, used: 30 });
    expect(await gw.paymentUsage({ provider: 'base44_payments', eventId: 'cs_1' })).toEqual({ found: true, initial: 100, remaining: 70, used: 30 });
    expect(await gw.paymentUsage({ provider: 'base44_payments', eventId: 'nope' })).toEqual({ found: false, initial: 0, remaining: 0, used: 0 });
    expect(await gw.reversePayment({ provider: 'base44_payments', eventId: 'cs_1' })).toEqual({ reversed: 70, used: 30, found: true });
    expect(await gw.reversePayment({ provider: 'base44_payments', eventId: 'cs_1' })).toEqual({ reversed: 0, used: 30, found: true });
    expect(await gw.reversePayment({ provider: 'base44_payments', eventId: 'nope' })).toEqual({ reversed: 0, used: 0, found: false });
    expect(await gw.getBalance('rf', 'rf-owner')).toMatchObject({ available: 0 });
    expect(await gw.verifyLots()).toEqual([]);
    expect(await gw.verifyLedger()).toEqual([]);
  });

  it('checks paid packs for refunds in the background, a few at a time', async () => {
    const now = Date.parse('2027-03-01T00:00:00Z');
    const paid = (id: string, over: Rec = {}) => ({ id, tenant_id: 'rf', status: 'paid', checkout_id: `cs_${id}`, credits: 100, pack_name: 'Mini', credited_at: '2027-02-20T00:00:00Z', ...over });
    expect(refundCheckDue([paid('a'), paid('b', { refund_checked_at: '2027-02-28T12:00:00Z' }), paid('c', { credited_at: '2026-09-01T00:00:00Z' }), paid('d', { status: 'refunded' })], now).map((p: Rec) => p.id)).toEqual(['a']);
    const s = store(['CreditPurchase', 'ActivityEvent']);
    const a = await s.entities.CreditPurchase.create(paid('x', { checkout_id: 'cs_refunded' }));
    const b = await s.entities.CreditPurchase.create(paid('y', { checkout_id: 'cs_fine' }));
    const reversals: Rec[] = [];
    const ledgerApi = { reversePayment: async (r: Rec) => { reversals.push(r); return { reversed: 60, used: 40, found: true }; } };
    const find = async (_c: unknown, f: Rec) => ({ checkout_id: f.checkout_id, status: f.checkout_id === 'cs_refunded' ? 'refunded' : 'paid' });
    expect(await runRefundCheck({ context: {}, entities: s.entities, ledgerApi, find, now })).toEqual({ checked: 2, refunded: 1, reversed: 60 });
    expect(reversals).toEqual([{ provider: 'base44_payments', eventId: 'cs_refunded', reason: 'credit_pack_refunded' }]);
    expect(s.tables.CreditPurchase!.get(a.id)).toMatchObject({ status: 'refunded', reversed_credits: 60 });
    expect(s.tables.CreditPurchase!.get(b.id)).toMatchObject({ status: 'paid', refund_checked_at: '2027-03-01T00:00:00.000Z' });
    expect([...s.tables.ActivityEvent!.values()][0]).toMatchObject({ action: 'credits.purchase_refunded', detail: { reversed: 60, already_used: 40 } });
  });
});
