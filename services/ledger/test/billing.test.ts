/** Credit-pack rules (src/lib/billing.js), Section 42. */
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript module from the Base44 app
import { checkPack, checkProviderPurchase, creditPriceMicros, formatMoney } from '../../../src/lib/billing.js';

const record = { id: 'pur1', tenant_id: 'ws1', checkout_id: 'cs_1', credits: 1000, amount_minor: 1200, currency: 'usd', status: 'pending' };
const paid = (over: Record<string, unknown> = {}) => ({
  checkout_id: 'cs_1', status: 'paid', amount_total: 1200, currency: 'usd', metadata: { purchase_id: 'pur1', tenant_id: 'ws1' }, ...over,
});

describe('checkProviderPurchase', () => {
  it('credits a paid checkout that matches the purchase', () => {
    expect(checkProviderPurchase(record, paid())).toEqual({ credit: true, status: 'paid' });
  });
  it('waits while the payment is pending or not found yet', () => {
    expect(checkProviderPurchase(record, paid({ status: 'pending' }))).toEqual({ credit: false, status: 'pending' });
    expect(checkProviderPurchase(record, null)).toEqual({ credit: false, status: 'pending' });
    expect(checkProviderPurchase(record, paid({ status: 'unknown' }))).toEqual({ credit: false, status: 'pending' });
  });
  it('records failed, cancelled and refunded checkouts without crediting', () => {
    for (const s of ['failed', 'canceled', 'refunded']) expect(checkProviderPurchase(record, paid({ status: s }))).toEqual({ credit: false, status: s });
  });
  it("never credits a checkout that doesn't match this workspace, purchase, amount or currency", () => {
    const bad = [
      paid({ metadata: { purchase_id: 'pur1', tenant_id: 'other-ws' } }),
      paid({ metadata: { purchase_id: 'pur2', tenant_id: 'ws1' } }),
      paid({ metadata: null }),
      paid({ checkout_id: 'cs_other' }),
      paid({ amount_total: 120 }),
      paid({ currency: 'eur' }),
    ];
    for (const p of bad) {
      const r = checkProviderPurchase(record, p);
      expect(r.credit).toBe(false);
      expect(r.problem).toBeTruthy();
    }
  });
});

describe('credit packs', () => {
  it('works out the price of one credit in the ledger unit', () => {
    expect(creditPriceMicros({ price_minor: 1200, credits: 1000, currency: 'usd' })).toBe(12_000); // $0.012
    expect(() => creditPriceMicros({ price_minor: 1200, credits: 1000, currency: 'eur' })).toThrow();
  });
  it('checks pack limits', () => {
    const ok = { name: 'Starter', credits: 1000, price_minor: 1200, currency: 'usd' };
    expect(checkPack(ok)).toEqual([]);
    expect(checkPack({ ...ok, name: ' ' })).toHaveLength(1);
    expect(checkPack({ ...ok, credits: 0 })).toHaveLength(1);
    expect(checkPack({ ...ok, credits: 10.5 })).toHaveLength(1);
    expect(checkPack({ ...ok, price_minor: 49 })).toHaveLength(1);
    expect(checkPack({ ...ok, currency: 'cad' })).toHaveLength(1);
  });
  it('formats prices', () => {
    expect(formatMoney(1200)).toBe('$12.00');
    expect(formatMoney(99)).toBe('$0.99');
  });
});
