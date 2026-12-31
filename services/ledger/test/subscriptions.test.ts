/** Subscription rules (src/lib/subscriptions.js), Section 42. */
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript module from the Base44 app
import * as S from '../../../src/lib/subscriptions.js';

const at = (iso: string) => Date.parse(iso);
const sub = (over: Record<string, unknown> = {}) => ({ id: 's1', status: 'active', interval: 'month', started_at: '2027-01-31T10:00:00Z', credited_months: 0, ended_at: null, ...over });

describe('addMonths', () => {
  it('keeps the day, clamping to the end of shorter months', () => {
    expect(S.addMonths('2027-01-31T10:00:00Z', 1).toISOString()).toBe('2027-02-28T10:00:00.000Z');
    expect(S.addMonths('2028-01-31T10:00:00Z', 1).toISOString()).toBe('2028-02-29T10:00:00.000Z');
    expect(S.addMonths('2027-01-15T00:00:00Z', 12).toISOString()).toBe('2028-01-15T00:00:00.000Z');
  });
});

describe('monthsToCredit', () => {
  it('credits the first month at checkout and nothing unconfirmed after it (monthly, no paid_until)', () => {
    expect(S.monthsToCredit(sub(), at('2027-01-31T10:00:00Z'))).toEqual([0]);
    expect(S.monthsToCredit(sub(), at('2027-04-15T00:00:00Z'))).toEqual([0]);
    expect(S.monthsToCredit(sub({ credited_months: 1 }), at('2027-04-15T00:00:00Z'))).toEqual([]);
  });
  it('credits renewals the provider confirms with paid_until', () => {
    expect(S.monthsToCredit(sub({ credited_months: 1 }), at('2027-04-15T00:00:00Z'), '2027-04-30T10:00:00Z')).toEqual([1, 2]);
  });
  it('a yearly payment confirms twelve months, credited as each month starts', () => {
    const y = sub({ interval: 'year', started_at: '2027-01-10T00:00:00Z' });
    expect(S.monthsToCredit(y, at('2027-01-10T00:00:00Z'))).toEqual([0]);
    expect(S.monthsToCredit(y, at('2027-06-20T00:00:00Z'))).toEqual([0, 1, 2, 3, 4, 5]);
    expect(S.monthsToCredit(y, at('2029-01-01T00:00:00Z'))).toHaveLength(12);
  });
  it('stops at the end date, and credits nothing before activation', () => {
    expect(S.monthsToCredit(sub({ ended_at: '2027-03-01T00:00:00Z' }), at('2027-06-01T00:00:00Z'), '2027-12-31T00:00:00Z')).toEqual([0, 1]);
    expect(S.monthsToCredit(sub({ status: 'pending' }), at('2027-06-01T00:00:00Z'))).toEqual([]);
    expect(S.monthsToCredit(sub({ started_at: null }), at('2027-06-01T00:00:00Z'))).toEqual([]);
  });
});

describe('nextCreditDate', () => {
  it('shows the next credit date only when it is confirmed', () => {
    const y = sub({ interval: 'year', started_at: '2027-01-10T00:00:00Z', credited_months: 3 });
    expect(S.nextCreditDate(y)?.toISOString()).toBe('2027-04-10T00:00:00.000Z');
    expect(S.nextCreditDate(sub({ credited_months: 1 }))).toBeNull();
    expect(S.nextCreditDate(sub({ credited_months: 1 }), '2027-03-31T10:00:00Z')?.toISOString()).toBe('2027-02-28T10:00:00.000Z');
  });
});

describe('plans', () => {
  const plan = { name: 'Creator', monthly_price: 20, yearly_price: 192, included_credits: 1500 };
  it('prices and yearly saving', () => {
    expect(S.planPriceMinor(plan, 'month')).toBe(2000);
    expect(S.planPriceMinor(plan, 'year')).toBe(19200);
    expect(S.planPriceMinor({ ...plan, yearly_price: null }, 'year')).toBeNull();
    expect(S.yearlySavingPercent(plan)).toBe(20);
    expect(S.monthlyEquivalentMinor(plan, 'year')).toBe(1600);
  });
  it('checks plans', () => {
    expect(S.checkPlan(plan)).toEqual([]);
    expect(S.checkPlan({ ...plan, included_credits: 0 })).toHaveLength(1);
    expect(S.checkPlan({ ...plan, monthly_price: null, yearly_price: null })).toHaveLength(1);
    expect(S.checkPlan({ ...plan, monthly_price: 0 })).toHaveLength(1);
    expect(S.checkPlan({ ...plan, yearly_price: 240 })).toHaveLength(1);
  });
  it('works out the price per credit for each way the plan is sold', () => {
    expect(S.planCreditPricesMicros(plan)).toEqual([(2000 * 10_000) / 1500, (19200 * 10_000) / (1500 * 12)]);
  });
});

describe('checkProviderSubscription', () => {
  const record = { id: 'sr1', tenant_id: 'ws1', checkout_id: 'cs_1', amount_minor: 2000, currency: 'usd', status: 'pending' };
  const paid = (over: Record<string, unknown> = {}) => ({ checkout_id: 'cs_1', status: 'paid', amount_total: 2000, currency: 'usd', subscription_id: 'sub_1', metadata: { subscription_record_id: 'sr1', tenant_id: 'ws1' }, ...over });
  it('activates a paid first payment that matches', () => {
    expect(S.checkProviderSubscription(record, paid())).toEqual({ activate: true, status: 'active' });
  });
  it('never activates a mismatch', () => {
    for (const p of [paid({ metadata: { subscription_record_id: 'sr1', tenant_id: 'x' } }), paid({ amount_total: 1 }), paid({ currency: 'eur' }), paid({ subscription_id: null }), paid({ checkout_id: 'cs_2' })]) {
      expect(S.checkProviderSubscription(record, p).activate).toBe(false);
    }
  });
  it('records failed and cancelled checkouts', () => {
    expect(S.checkProviderSubscription(record, paid({ status: 'failed' }))).toEqual({ activate: false, status: 'failed' });
    expect(S.checkProviderSubscription(record, paid({ status: 'canceled' }))).toEqual({ activate: false, status: 'canceled' });
  });
});
