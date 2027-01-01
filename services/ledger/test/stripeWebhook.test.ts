/** Stripe renewal events (src/lib/stripe-webhook.server.js) against the real ledger, with fake Base44 records. */
import { readFileSync } from 'node:fs';
import { createHmac } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '../src/db.js';
import { CostGateway } from '../src/gateway.js';
import { freshDb, seedTenant } from './helpers.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { handleStripeEvent, runSubscriptionSettle, verifyStripeSignature } from '../../../src/lib/stripe-webhook.server.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { invoicePaidThrough, parseStripeSignature, stripeSubscriptionRef, subscriptionChanges } from '../../../src/lib/stripe-events.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { settleSubscription } from '../../../src/lib/subscription-sync.server.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { addMonths } from '../../../src/lib/subscriptions.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { stripeItem } from '../../../src/lib/setup-status.js';

type Rec = Record<string, any>;
let db: Db;
let gw: CostGateway;
const T = 'tstripe';
const SECRET = 'whsec_test_0123456789abcdefghijklmnop';
const sec = (ms: number) => Math.floor(ms / 1000);

beforeAll(async () => { db = await freshDb(); gw = new CostGateway(db); await seedTenant(db, T, 0); });
afterAll(async () => db.end());

function signed(body: string, { t = sec(Date.now()), secret = SECRET, extra = '' } = {}) {
  const v1 = createHmac('sha256', secret).update(`${t}.${body}`).digest('hex');
  return new Request('https://app.example.com/api/public-routes/stripe/webhook', { method: 'POST', headers: { 'stripe-signature': `t=${t},v1=${v1}${extra}` }, body });
}

describe("Stripe's signature", () => {
  const body = JSON.stringify({ id: 'evt_1', type: 'invoice.paid', data: { object: {} } });
  it('accepts a correctly signed, recent event and refuses everything else', async () => {
    expect(await verifyStripeSignature({ request: signed(body), secret: SECRET })).toMatchObject({ source: 'stripe', event: { id: 'evt_1' } });
    // Stripe sends one v1 per active secret while a secret is being rolled.
    expect(await verifyStripeSignature({ request: signed(body, { extra: `,v1=${'0'.repeat(64)}` }), secret: SECRET })).not.toBeNull();
    expect(await verifyStripeSignature({ request: signed(body, { secret: 'whsec_other_0123456789abcdef' }), secret: SECRET })).toBeNull();
    expect(await verifyStripeSignature({ request: signed(body, { t: sec(Date.now()) - 301 }), secret: SECRET })).toBeNull();
    const tampered = signed(body);
    const forged = new Request(tampered.url, { method: 'POST', headers: tampered.headers, body: body.replace('evt_1', 'evt_2') });
    expect(await verifyStripeSignature({ request: forged, secret: SECRET })).toBeNull();
    expect(await verifyStripeSignature({ request: signed(body), secret: 'not-a-signing-secret-at-all' })).toBeNull();
    expect(await verifyStripeSignature({ request: signed(body), secret: undefined })).toBeNull();
    const huge = 'x'.repeat(600 * 1024);
    expect(await verifyStripeSignature({ request: signed(huge), secret: SECRET })).toBeNull();
    expect(parseStripeSignature('t=abc,v1=zz')).toBeNull();
  });

  it('the public route only reaches the service role through the signature check', () => {
    const src = readFileSync(new URL('../../../src/routes/api/public-routes/stripe/webhook.js', import.meta.url), 'utf8');
    expect(src).toMatch(/middleware: \[verifyCaller\(verify\)\]/);
    expect(src).toMatch(/secrets\.get\("STRIPE_WEBHOOK_SECRET"\)/);
    expect(src).not.toMatch(/headers/);
  });
});

describe('reading events', () => {
  it('finds the subscription in old and 2025 API shapes, and the paid period', () => {
    const old = { object: 'invoice', subscription: 'sub_1', subscription_details: { metadata: { subscription_record_id: 'r1', tenant_id: 't1' } } };
    const v2025 = { object: 'invoice', parent: { subscription_details: { subscription: 'sub_2', metadata: { subscription_record_id: 'r2', tenant_id: 't2' } } } };
    expect(stripeSubscriptionRef({ data: { object: old } })).toEqual({ subscriptionId: 'sub_1', recordId: 'r1', tenantId: 't1' });
    expect(stripeSubscriptionRef({ data: { object: v2025 } })).toEqual({ subscriptionId: 'sub_2', recordId: 'r2', tenantId: 't2' });
    expect(stripeSubscriptionRef({ data: { object: { object: 'subscription', id: 'sub_3', metadata: {} } } })).toEqual({ subscriptionId: 'sub_3', recordId: null, tenantId: null });
    expect(invoicePaidThrough({ lines: { data: [{ period: { end: 1800000000 } }, { proration: true, period: { end: 1900000000 } }] } })).toBe(new Date(1800000000e3).toISOString());
    expect(invoicePaidThrough({ lines: { data: [] } })).toBeNull();
  });

  it('only moves the paid date forward, checks currency, and ignores stale status events', () => {
    const now = Date.parse('2027-02-10T12:00:00Z');
    const rec = { status: 'active', currency: 'usd', paid_until: '2027-02-10T00:00:00.000Z', provider_event_at: '2027-02-01T00:00:00.000Z' };
    const paid = (end: string, over: Rec = {}) => ({ type: 'invoice.paid', created: sec(now), data: { object: { object: 'invoice', currency: 'usd', lines: { data: [{ period: { end: sec(Date.parse(end)) } }] }, ...over } } });
    expect(subscriptionChanges(paid('2027-03-10T00:00:00Z'), rec, now)).toEqual({ paid_until: '2027-03-10T00:00:00.000Z' });
    expect(subscriptionChanges(paid('2027-02-10T00:00:00Z'), rec, now)).toBeNull();
    expect(subscriptionChanges(paid('2027-03-10T00:00:00Z', { currency: 'eur' }), rec, now)).toBeNull();
    expect(subscriptionChanges(paid('2029-01-01T00:00:00Z'), rec, now)).toBeNull();
    expect(subscriptionChanges(paid('2027-03-10T00:00:00Z'), { ...rec, status: 'ended' }, now)).toBeNull();
    const upd = (created: string, obj: Rec) => ({ type: 'customer.subscription.updated', created: sec(Date.parse(created)), data: { object: { object: 'subscription', status: 'active', ...obj } } });
    expect(subscriptionChanges(upd('2027-02-05T00:00:00Z', { cancel_at_period_end: true, items: { data: [{ current_period_end: sec(Date.parse('2027-03-10T00:00:00Z')) }] } }), rec, now))
      .toEqual({ status: 'canceling', ended_at: '2027-03-10T00:00:00.000Z', canceled_by: 'stripe', provider_event_at: '2027-02-05T00:00:00.000Z' });
    expect(subscriptionChanges(upd('2027-01-20T00:00:00Z', { cancel_at_period_end: true, current_period_end: 1 }), rec, now)).toBeNull();
    expect(subscriptionChanges(upd('2027-02-06T00:00:00Z', {}), { ...rec, status: 'canceling' }, now)).toEqual({ status: 'active', ended_at: null, provider_event_at: '2027-02-06T00:00:00.000Z' });
    expect(subscriptionChanges({ type: 'customer.subscription.deleted', created: sec(now), data: { object: { object: 'subscription', status: 'canceled', ended_at: sec(now) } } }, rec, now))
      .toMatchObject({ status: 'canceling', ended_at: new Date(sec(now) * 1000).toISOString() });
  });
});

describe('renewals credit plan months (Blockers #18)', () => {
  it('credits each month Stripe confirms, once, ends cancelled plans, and records matching for Setup status', async () => {
    const tables: Record<string, Map<string, Rec>> = { Subscription: new Map(), Workspace: new Map([[T, { id: T, plan_id: null }]]), PlatformSetting: new Map() };
    let n = 0;
    const entity = (name: string) => ({
      get: async (id: string) => tables[name]!.get(id) ?? null,
      update: async (id: string, c: Rec) => { const r = { ...tables[name]!.get(id), ...c }; tables[name]!.set(id, r); return r; },
      create: async (d: Rec) => { n += 1; const r = { id: `${name}-${n}`, created_date: new Date().toISOString(), ...d }; tables[name]!.set(r.id, r); return r; },
      filter: async (q: Rec) => [...tables[name]!.values()].filter((r) => Object.entries(q).every(([k, v]) => r[k] === v)),
    });
    const entities = { Subscription: entity('Subscription'), Workspace: entity('Workspace'), PlatformSetting: entity('PlatformSetting') };
    // Stripe through Base44: no paid_until, no subscription_status.
    const purchases: Rec[] = [];
    const context = { getBase44: () => ({ asServiceRole: { payments: { listPurchases: async (f: Rec) => ({ items: purchases.filter((p) => (f.checkout_id ? p.checkout_id === f.checkout_id : p.subscription_id === f.subscription_id)) }) } } }) };
    const ledgerApi = { creditFromPayment: (b: any) => gw.creditFromPayment(b) };
    const settle = (c: any, e: any, w: any, r: any, now: number) => settleSubscription(c, e, w, r, now, { ledgerApi });
    const balance = async () => (await gw.getBalance(T, `${T}-owner`)).available;

    const start = Date.now();
    const rec = await entities.Subscription.create({ tenant_id: T, plan_id: 'p', plan_name: 'Creator', interval: 'month', amount_minor: 1999, currency: 'usd', monthly_credits: 100, status: 'pending', checkout_id: 'cs_s1', credited_months: 0 });
    purchases.push({ checkout_id: 'cs_s1', status: 'paid', amount_total: 1999, currency: 'usd', subscription_id: 'sub_s1', metadata: { subscription_record_id: rec.id, tenant_id: T }, paid_until: null, subscription_status: null });
    await settle(context, entities, tables.Workspace!.get(T), rec, start);
    expect(await balance()).toBe(100);

    const month1 = addMonths(new Date(start).toISOString(), 1).getTime();
    const month2 = addMonths(new Date(start).toISOString(), 2).getTime();
    const later = month1 + 3600e3;
    // Without Stripe's event, the second month can't be confirmed.
    expect(await runSubscriptionSettle({ context, entities, now: later, settle })).toMatchObject({ due: 0 });
    expect(await balance()).toBe(100);

    const paid = { id: 'evt_a', type: 'invoice.paid', created: sec(later), livemode: false, data: { object: { object: 'invoice', currency: 'usd', parent: { subscription_details: { subscription: 'sub_s1', metadata: { subscription_record_id: rec.id, tenant_id: T } } }, lines: { data: [{ period: { start: sec(month1), end: sec(month2) } }] } } } };
    expect(await handleStripeEvent({ context, entities, event: paid, now: later, settle })).toEqual({ applied: true });
    expect(await balance()).toBe(200);
    expect(await handleStripeEvent({ context, entities, event: paid, now: later, settle })).toEqual({ applied: false });
    expect(await balance()).toBe(200);

    const cancel = { id: 'evt_b', type: 'customer.subscription.updated', created: sec(later) + 60, data: { object: { object: 'subscription', id: 'sub_s1', status: 'active', cancel_at_period_end: true, current_period_end: sec(month2) } } };
    await handleStripeEvent({ context, entities, event: cancel, now: later, settle });
    expect(tables.Subscription!.get(rec.id)).toMatchObject({ status: 'canceling', ended_at: new Date(sec(month2) * 1000).toISOString() });
    const stale = { ...cancel, id: 'evt_c', created: sec(later) - 60, data: { object: { object: 'subscription', id: 'sub_s1', status: 'active', cancel_at_period_end: false } } };
    expect(await handleStripeEvent({ context, entities, event: stale, now: later, settle })).toEqual({ applied: false });

    expect(await runSubscriptionSettle({ context, entities, now: month2 + 60e3, settle })).toMatchObject({ due: 1, settled: 1 });
    expect(tables.Subscription!.get(rec.id)!.status).toBe('ended');
    expect(await balance()).toBe(200);

    expect(await handleStripeEvent({ context, entities, event: { type: 'invoice.paid', created: sec(later), data: { object: { object: 'invoice', subscription: 'sub_other', lines: { data: [] } } } }, now: later, settle })).toEqual({ ignored: 'unknown_subscription' });
    expect(await handleStripeEvent({ context, entities, event: { type: 'charge.succeeded', data: { object: {} } }, now: later, settle })).toEqual({ ignored: 'event_type' });
    const status = [...tables.PlatformSetting!.values()][0]!.value;
    expect(status).toMatchObject({ last_type: 'invoice.paid', unmatched: 1, livemode: false });
    expect(status.last_matched_at).toBeTruthy();
    // Metadata naming another workspace's record is refused.
    const wrong = { ...paid, data: { object: { ...paid.data.object, parent: { subscription_details: { subscription: 'sub_x', metadata: { subscription_record_id: rec.id, tenant_id: 'someone-else' } } } } } };
    expect(await handleStripeEvent({ context, entities, event: wrong, now: later, settle })).toEqual({ ignored: 'unknown_subscription' });
  });

  it('shows on Setup status', () => {
    expect(stripeItem({ secret: 'missing' })).toMatchObject({ status: 'off', optional: true });
    expect(stripeItem({ secret: 'invalid' }).status).toBe('problem');
    expect(stripeItem({ secret: 'ok', lastEventAt: null }).status).toBe('waiting');
    expect(stripeItem({ secret: 'ok', lastEventAt: 'x', lastMatchedAt: null, unmatched: 3 })).toMatchObject({ status: 'problem', detail: expect.stringMatching(/3 Stripe events have arrived, but none matched/) });
    expect(stripeItem({ secret: 'ok', lastEventAt: 'x', lastMatchedAt: 'x', unmatched: 0, livemode: false }).detail).toMatch(/test mode so far/);
  });
});
