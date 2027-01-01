/**
 * Subscription sync (src/lib/subscription-sync.server.js) against the real ledger, with fake Base44
 * records and a fake payment provider: activation, monthly credits, renewals, cancellation, upgrades.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '../src/db.js';
import { CostGateway } from '../src/gateway.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { settleSubscription } from '../../../src/lib/subscription-sync.server.js';
import { freshDb, seedTenant } from './helpers.js';

type Rec = Record<string, any>;
let db: Db;
let gw: CostGateway;
const T = 'tsub';
const at = (iso: string) => Date.parse(iso);

let worlds = 0;
/** A tiny in-memory stand-in for Base44 entities and the payments module. Record ids are unique, as in Base44. */
function world() {
  worlds += 1;
  const prefix = `w${worlds}`;
  const tables: Record<string, Map<string, Rec>> = { Subscription: new Map(), Workspace: new Map([[T, { id: T, plan_id: null }]]) };
  let n = 0;
  const entity = (name: string) => ({
    get: async (id: string) => tables[name]!.get(id) ?? null,
    update: async (id: string, changes: Rec) => { const r = { ...tables[name]!.get(id), ...changes }; tables[name]!.set(id, r); return r; },
    create: async (data: Rec) => { n += 1; const r = { id: `${prefix}-${name}-${n}`, created_date: new Date().toISOString(), ...data }; tables[name]!.set(r.id, r); return r; },
  });
  const purchases: Rec[] = [];
  const cancels: Array<[string, boolean]> = [];
  const context = {
    getBase44: () => ({
      asServiceRole: {
        payments: {
          listPurchases: async (f: Rec) => ({ items: purchases.filter((p) => (f.checkout_id ? p.checkout_id === f.checkout_id : p.subscription_id === f.subscription_id)).slice(0, 1) }),
          cancelSubscription: async (sid: string, o: Rec) => { cancels.push([sid, o.at_period_end]); return { subscription_id: sid, status: o.at_period_end ? 'active' : 'canceled', cancel_at_period_end: o.at_period_end }; },
        },
      },
    }),
  };
  const entities = { Subscription: entity('Subscription'), Workspace: entity('Workspace') };
  return { tables, purchases, cancels, context, entities };
}
const ledgerApi = { creditFromPayment: (b: any) => gw.creditFromPayment(b) };
const balance = async () => (await gw.getBalance(T, `${T}-owner`)).available;

async function newSub(w: ReturnType<typeof world>, over: Rec = {}) {
  const rec = await w.entities.Subscription.create({ tenant_id: T, plan_id: 'plan-creator', plan_name: 'Creator', interval: 'month', amount_minor: 2000, currency: 'usd', monthly_credits: 100, status: 'pending', buyer_email: 'o@example.com', credited_months: 0, ...over });
  const checkout = `cs_${rec.id}`;
  await w.entities.Subscription.update(rec.id, { checkout_id: checkout });
  return { ...rec, checkout_id: checkout };
}
const paidPurchase = (rec: Rec, over: Rec = {}) => ({ checkout_id: rec.checkout_id, status: 'paid', amount_total: rec.amount_minor, currency: 'usd', subscription_id: `sub_${rec.id}`, metadata: { subscription_record_id: rec.id, tenant_id: T }, ...over });

beforeAll(async () => {
  db = await freshDb();
  gw = new CostGateway(db);
  await seedTenant(db, T, 0);
});
afterAll(async () => db.end());

describe('subscription sync', () => {
  it('stays pending until the provider reports the first payment, then activates and credits month one', async () => {
    const w = world();
    const rec = await newSub(w);
    const ws = w.tables.Workspace!.get(T)!;
    let r = await settleSubscription(w.context, w.entities, ws, rec, at('2027-01-10T00:00:00Z'), { ledgerApi });
    expect(r.status).toBe('pending');
    expect(await balance()).toBe(0);

    w.purchases.push(paidPurchase(rec));
    r = await settleSubscription(w.context, w.entities, ws, r, at('2027-01-10T00:00:00Z'), { ledgerApi });
    expect(r).toMatchObject({ status: 'active', subscription_id: `sub_${rec.id}`, credited_months: 1 });
    expect(w.tables.Workspace!.get(T)!.plan_id).toBe('plan-creator');
    expect(await balance()).toBe(100);

    // Checking again, or a month later with no renewal confirmed, adds nothing.
    r = await settleSubscription(w.context, w.entities, ws, r, at('2027-01-11T00:00:00Z'), { ledgerApi });
    r = await settleSubscription(w.context, w.entities, ws, r, at('2027-02-20T00:00:00Z'), { ledgerApi });
    expect(await balance()).toBe(100);

    // The provider confirms renewals through paid_until: those months are credited, once each.
    w.purchases[0]!.paid_until = '2027-04-10T00:00:00Z';
    r = await settleSubscription(w.context, w.entities, ws, r, at('2027-03-15T00:00:00Z'), { ledgerApi });
    expect(r.credited_months).toBe(3);
    expect(await balance()).toBe(300);
    // Plan credits don't roll over (pricing v2.1, Section 25): each month's expire at that month's end.
    // Month 2 (10 Feb to 10 Mar) was credited late, on 15 Mar, so it gets 7 days rather than none.
    expect(await gw.listLots({ tenantId: T, actorId: `${T}-owner` })).toEqual([
      { kind: 'subscription', remaining: 100, expires_at: '2027-02-10T00:00:00.000Z' },
      { kind: 'subscription', remaining: 100, expires_at: '2027-03-22T00:00:00.000Z' },
      { kind: 'subscription', remaining: 100, expires_at: '2027-04-10T00:00:00.000Z' },
    ]);
    r = await settleSubscription(w.context, w.entities, ws, { ...r, credited_months: 1 }, at('2027-03-15T00:00:00Z'), { ledgerApi });
    expect(await balance()).toBe(300); // a stale record can't add months twice: the ledger records each once
  });

  it('never activates a payment that does not match, and a failed checkout is recorded', async () => {
    const w = world();
    const ws = w.tables.Workspace!.get(T)!;
    const before = await balance();
    const rec = await newSub(w);
    w.purchases.push(paidPurchase(rec, { amount_total: 1 }));
    expect((await settleSubscription(w.context, w.entities, ws, rec, Date.now(), { ledgerApi })).status).toBe('pending');
    const rec2 = await newSub(w);
    w.purchases.push(paidPurchase(rec2, { status: 'failed' }));
    expect((await settleSubscription(w.context, w.entities, ws, rec2, Date.now(), { ledgerApi })).status).toBe('failed');
    expect(await balance()).toBe(before);
  });

  it('a cancelled plan stops at its end date and the workspace leaves the plan', async () => {
    const w = world();
    const ws = w.tables.Workspace!.get(T)!;
    const before = await balance();
    const rec = await newSub(w, { interval: 'year', amount_minor: 19200 });
    w.purchases.push(paidPurchase(rec));
    let r = await settleSubscription(w.context, w.entities, ws, rec, at('2027-01-10T00:00:00Z'), { ledgerApi });
    r = await w.entities.Subscription.update(r.id, { status: 'canceling', ended_at: '2028-01-10T00:00:00Z' });
    r = await settleSubscription(w.context, w.entities, ws, r, at('2027-06-10T00:00:00Z'), { ledgerApi });
    expect(r.credited_months).toBe(6);
    r = await settleSubscription(w.context, w.entities, w.tables.Workspace!.get(T)!, r, at('2028-02-01T00:00:00Z'), { ledgerApi });
    expect(r.status).toBe('ended');
    expect(r.credited_months).toBe(12);
    expect(await balance()).toBe(before + 1200);
    expect(w.tables.Workspace!.get(T)!.plan_id).toBeNull();
  });

  it('an upgrade ends the old plan only after the new payment is confirmed', async () => {
    const w = world();
    const ws = w.tables.Workspace!.get(T)!;
    const old = await newSub(w);
    w.purchases.push(paidPurchase(old));
    await settleSubscription(w.context, w.entities, ws, old, Date.now(), { ledgerApi });
    const up = await newSub(w, { plan_id: 'plan-pro', amount_minor: 5000, monthly_credits: 400, replaces_id: old.id });
    let r = await settleSubscription(w.context, w.entities, ws, up, Date.now(), { ledgerApi });
    expect(w.cancels).toEqual([]);
    expect(w.tables.Subscription!.get(old.id)!.status).toBe('active');
    w.purchases.push(paidPurchase(up));
    r = await settleSubscription(w.context, w.entities, ws, r, Date.now(), { ledgerApi });
    expect(r.status).toBe('active');
    expect(w.cancels).toEqual([[`sub_${old.id}`, false]]);
    expect(w.tables.Subscription!.get(old.id)!.status).toBe('replaced');
  });

  it('picks up a cancellation reported by the provider', async () => {
    const w = world();
    const ws = w.tables.Workspace!.get(T)!;
    const rec = await newSub(w);
    w.purchases.push(paidPurchase(rec));
    let r = await settleSubscription(w.context, w.entities, ws, rec, at('2027-01-10T00:00:00Z'), { ledgerApi });
    Object.assign(w.purchases[0]!, { subscription_status: 'canceled', paid_until: '2027-02-10T00:00:00Z' });
    r = await settleSubscription(w.context, w.entities, ws, r, at('2027-01-20T00:00:00Z'), { ledgerApi });
    expect(r).toMatchObject({ status: 'canceling', ended_at: '2027-02-10T00:00:00.000Z' });
  });
});
