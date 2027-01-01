/** Tax records (legal framework, Phase 2): records now, collection later. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  NOT_COLLECTED_REASON, REGISTERED_NOT_COLLECTED, TAX_DISCLOSURE, buildTaxRecords, collectionStatus, planPayments, registrationProblems, taxCsv, taxTotals,
  // @ts-expect-error plain JavaScript module from the Base44 app
} from '../../../src/lib/tax.js';

const src = (p: string) => readFileSync(`../../${p}`, 'utf8');
const reg = { country: 'US', region: 'NY', tax_type: 'Sales tax', status: 'active', registration_number: '123', effective_from: '2027-03-01', source_note: 'Certificate of authority letter' };

describe('tax rules', () => {
  it('never collects, and says why, with or without a registration', () => {
    expect(collectionStatus([], '2027-01-01T00:00:00Z')).toEqual({ collecting: false, registered: false, reason: NOT_COLLECTED_REASON });
    expect(collectionStatus([reg], '2027-02-01T00:00:00Z').registered).toBe(false); // not yet in force
    expect(collectionStatus([reg], '2027-03-02T00:00:00Z')).toEqual({ collecting: false, registered: true, reason: REGISTERED_NOT_COLLECTED });
    expect(collectionStatus([{ ...reg, ended_on: '2027-03-02' }], '2027-03-05T00:00:00Z').registered).toBe(false);
  });

  it('records a registration only with its source, number and date', () => {
    expect(registrationProblems(reg)).toEqual([]);
    expect(registrationProblems({ ...reg, region: '' })).toContain('Enter the US state.');
    expect(registrationProblems({ ...reg, registration_number: '', source_note: 'x' })).toEqual([
      'Enter the registration number from the tax authority.', 'Say where this comes from (e.g. the authority\'s letter, or your accountant), at least 10 characters.',
    ]);
    expect(registrationProblems({ ...reg, status: 'pending', registration_number: '', effective_from: '' })).toEqual([]);
  });

  it('finds every plan payment: monthly each month credited, yearly once a year', () => {
    expect(planPayments({ started_at: '2027-01-15T00:00:00Z', credited_months: 3, interval: 'month' }).map((p: { at: string }) => p.at.slice(0, 10))).toEqual(['2027-01-15', '2027-02-15', '2027-03-15']);
    expect(planPayments({ started_at: '2027-01-15T00:00:00Z', credited_months: 13, interval: 'year' }).map((p: { n: number }) => p.n)).toEqual([0, 1]);
    expect(planPayments({ credited_months: 3 })).toEqual([]);
  });

  it('records each sale and refund once, with refunds negative and no tax', () => {
    const records = buildTaxRecords({
      packs: [
        { id: 'cp1', tenant_id: 't', status: 'paid', credits: 500, pack_name: 'Starter', amount_minor: 900, currency: 'usd', checkout_id: 'cs_1', credited_at: '2027-01-02T00:00:00Z' },
        { id: 'cp2', tenant_id: 't', status: 'refunded', credits: 500, pack_name: 'Starter', amount_minor: 900, currency: 'usd', checkout_id: 'cs_2', credited_at: '2027-01-03T00:00:00Z', refunded_at: '2027-01-04T00:00:00Z' },
        { id: 'cp3', tenant_id: 't', status: 'refunded', credits: 500, pack_name: 'Starter', amount_minor: 900, currency: 'usd', checkout_id: 'cs_3', credited_at: '2027-01-03T00:00:00Z' },
        { id: 'cp4', tenant_id: 't', status: 'pending', amount_minor: 900 },
      ],
      subs: [{ id: 's1', tenant_id: 't', plan_name: 'Starter', interval: 'month', amount_minor: 4900, currency: 'usd', started_at: '2027-01-05T00:00:00Z', credited_months: 2, subscription_id: 'sub_1' }],
      refunds: [
        { id: 'rr1', tenant_id: 't', kind: 'credit_pack', purchase_ref: 'cp3', purchase_label: '500 credits', status: 'refunded', refund_amount_minor: 450, currency: 'usd', provider_refund_id: 're_1', confirmed_at: '2027-01-06T00:00:00Z' },
        { id: 'rr2', tenant_id: 't', kind: 'credits_issue', status: 'credits_restored' },
      ],
    });
    expect(records.map((r: { key: string }) => r.key).sort()).toEqual([
      'credit-pack-refund:cp2', 'credit-pack:cp1', 'credit-pack:cp2', 'credit-pack:cp3', 'refund-request:rr1', 'subscription:s1:payment:0', 'subscription:s1:payment:1',
    ]);
    expect(records.every((r: { tax_minor: number; tax_collected: boolean }) => r.tax_minor === 0 && !r.tax_collected)).toBe(true);
    const refund = records.find((r: { key: string }) => r.key === 'refund-request:rr1');
    expect(refund).toMatchObject({ type: 'refund', net_minor: -450, total_minor: -450, processor_reference: 're_1' });
    // Refunded in Stripe without a request: the amount is left for Stripe, never guessed.
    expect(records.find((r: { key: string }) => r.key === 'credit-pack-refund:cp2')).toMatchObject({ net_minor: null });
    expect(taxTotals(records).usd).toMatchObject({ sales: 5, sales_minor: 900 * 3 + 4900 * 2, refunds: 2, refunds_minor: -450, unknown_refunds: 1, net_minor: 2700 + 9800 - 450, tax_minor: 0 });
  });

  it('exports CSV safely, without spreadsheet formulas', () => {
    const csv = taxCsv([{ occurred_at: '2027-01-02', type: 'sale', description: '=HYPERLINK("x")', tax_class: 'c', tenant_id: 't', currency: 'usd', net_minor: -450, tax_minor: 0, total_minor: -450, tax_collected: false, jurisdiction: 'j', tax_note: 'n', processor_reference: 'cs_"1"', key: 'k' }]);
    const [head, line] = csv.trim().split('\r\n');
    expect(head).toContain('"net"'.replace(/"/g, ''));
    expect(line).toContain(`"'=HYPERLINK(""x"")"`);
    expect(line).toContain('"-4.50"');
    expect(line).toContain('"cs_""1"""');
  });
});

describe('tax in the app', () => {
  it('tells customers no tax is added, next to every price', () => {
    expect(TAX_DISCLOSURE).toBe('No sales tax is added at checkout: the price shown is the total you pay.');
    expect(src('src/components/studio/BuyCredits.jsx')).toContain('{TAX_DISCLOSURE}');
    expect(src('src/routes/_authed/w/$tenantId/plan.jsx')).toContain('{TAX_DISCLOSURE}');
  });
  it('lets finance read and export, only administrators record registrations, and records in the background', () => {
    const fns = src('src/lib/tax-fns.js');
    for (const f of ['getTaxOverview', 'exportTaxRecords', 'syncTaxRecords']) expect(fns.slice(fns.indexOf(`export const ${f}`)).split('export const')[1]).toContain('requireStaff(context, "tax.view")');
    for (const f of ['saveTaxRegistration', 'saveTaxExemption']) expect(fns.slice(fns.indexOf(`export const ${f}`)).split('export const')[1]).toContain('requireStaff(context, "admin.only")');
    expect(src('src/routes/api/public-routes/tick/reminders.js')).toContain('["taxRecords", () => runTaxRecords(');
    for (const e of ['TaxRecord', 'TaxRegistration', 'TaxExemption']) expect(src(`base44/entities/${e}.jsonc`).match(/"role": "admin"/g)).toHaveLength(4);
  });
});
