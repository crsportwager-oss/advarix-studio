/** Acceptance records and checkout terms (legal framework, Phases 6 and 7). */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript module from the Base44 app
import { acceptanceDue, documentsFor } from '../../../src/lib/legal-docs.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { agreementLabel, checkoutLinks, packTerms, planTerms, termsText } from '../../../src/lib/checkout-terms.js';

const src = (p: string) => readFileSync(`../../${p}`, 'utf8');
const pub = (key: string, version: number, extra = {}) => ({ id: `pub_${key}`, document_key: key, title: key, version, sha256: 'a'.repeat(64), counsel_approved: true, ...extra });

describe('what people must accept', () => {
  it('asks nothing while no document is published after counsel review', () => {
    expect(acceptanceDue([], [])).toEqual([]);
    expect(acceptanceDue([pub('privacy', 1, { counsel_approved: false })], [])).toEqual([]);
  });
  it('asks for every published document on first sign-in, and nothing after accepting', () => {
    const pubs = [pub('terms', 1), pub('privacy', 2), pub('refunds', 1)];
    expect(acceptanceDue(pubs, []).map((d: { key: string }) => d.key)).toEqual(['terms', 'privacy']);
    const accepted = [{ documents: documentsFor(pubs, ['terms', 'privacy']) }];
    expect(acceptanceDue(pubs, accepted)).toEqual([]);
  });
  it('asks again only when the new version requires re-acceptance', () => {
    const accepted = [{ documents: [{ key: 'terms', version: 1 }, { key: 'privacy', version: 1 }] }];
    expect(acceptanceDue([pub('terms', 2), pub('privacy', 2)], accepted)).toEqual([]);
    const due = acceptanceDue([pub('terms', 2, { requires_reacceptance: true }), pub('privacy', 2)], accepted);
    expect(due).toMatchObject([{ key: 'terms', version: 2, reaccept: true, route: '/terms-of-service' }]);
  });
});

describe('checkout terms', () => {
  const pack = { name: 'Starter', credits: 500, price_minor: 900, currency: 'usd' };
  const plan = { name: 'Professional' };
  it('shows what is bought, price, tax and total, and never names unpublished documents', () => {
    const t = packTerms(pack, []);
    expect(t.lines.join(' ')).toContain('Price $9.00 USD. No sales tax is added at checkout: the price shown is the total you pay. Total $9.00 USD.');
    expect(t.lines.join(' ')).toContain("doesn't renew");
    expect(t.agreement).toBe('I agree to the price and purchase terms above.');
    expect(checkoutLinks([]).map((l: { href: string }) => l.href)).toEqual(['/privacy']);
    expect(agreementLabel(['terms', 'refunds'])).toBe('I agree to the Terms of Service and the Refund and Cancellation Policy, and to the purchase terms above.');
    expect(checkoutLinks(['terms', 'refunds']).map((l: { href: string }) => l.href)).toEqual(['/terms-of-service', '/refund-policy', '/privacy']);
  });
  it('tells plan buyers the frequency, automatic renewal and how to cancel', () => {
    const t = planTerms({ plan, interval: 'year', amountMinor: 99000, monthlyCredits: 6000 }, ['refunds']);
    const all = t.lines.join(' ');
    expect(all).toContain('Price $990.00 USD every year');
    expect(all).toContain('renews automatically every year');
    expect(all).toContain('cancel at any time on the Plan page');
    expect(all).toContain('6,000 credits');
    expect(all).toContain('Refunds and cancellations follow the Refund and Cancellation Policy.');
    expect(termsText(t).split('\n')[0]).toBe('Professional plan (yearly)');
  });
  it('checks on the server that the terms shown are the terms agreed, and records them', () => {
    for (const f of ['src/lib/billing-fns.js', 'src/lib/plan-fns.js']) {
      const s = src(f);
      expect(s).toContain('if (terms.sha256 !== data.termsSha256)');
      expect(s).toContain('await recordPurchaseAcceptance(entities,');
    }
    expect(src('base44/entities/AgreementAcceptance.jsonc')).toContain('No IP address or browser details are stored');
  });
  it('puts the acceptance prompt on every signed-in page, with no analytics or marketing consent', () => {
    expect(src('src/routes/_authed.jsx')).toContain('<AcceptanceGate />');
    expect(src("src/components/studio/AcceptanceGate.jsx")).not.toMatch(/newsletter|marketing emails|analytics cookies/i);
  });
});
