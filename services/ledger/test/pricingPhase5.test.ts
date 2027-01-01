/** Pricing v2.1, phase 5: annual plans (Section 16) and competitor monitoring (Section 29). */
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript module from the Base44 app
import * as S from '../../../src/lib/subscriptions.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { planMarginProblems, yearlyMargin } from '../../../src/lib/billing.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { planLiveChanges } from '../../../src/lib/live-change.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { PRESET_PLANS } from '../../../src/lib/pricing-preset.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { checkCompetitor, DOCUMENT_COMPETITORS, freshness, median, recommendations } from '../../../src/lib/competitors.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { PERSON_GLOBAL_CLEAR } from '../../../src/lib/account-deletion.js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Rec = any;
const creator = { name: 'Creator', monthly_price: 19.99, yearly_price: 199.9, included_credits: 6000, margin_target: 0.6 };

describe('annual plans (Section 16)', () => {
  it('sells yearly only once switched on; older plans with a yearly price keep selling it', () => {
    expect(S.yearlyOnSale({ ...creator, yearly_enabled: false })).toBe(false);
    expect(S.yearlyOnSale({ ...creator, yearly_enabled: true })).toBe(true);
    expect(S.yearlyOnSale({ ...creator })).toBe(true); // saved before the switch existed
    expect(S.yearlyOnSale({ ...creator, yearly_price: null, yearly_enabled: true })).toBe(false);
    expect(S.planPriceMinor({ ...creator, yearly_enabled: false }, 'year')).toBeNull();
    expect(S.planPriceMinor({ ...creator, yearly_enabled: true }, 'year')).toBe(19990);
    expect(S.planPriceMinor({ ...creator, yearly_enabled: false }, 'month')).toBe(1999);
    expect(S.yearlySavingPercent({ ...creator, yearly_enabled: false })).toBe(0);
  });

  it('gives yearly subscribers their own monthly credits, used in prices per credit', () => {
    expect(S.planCreditsFor({ ...creator, yearly_credits: 5000 }, 'year')).toBe(5000);
    expect(S.planCreditsFor({ ...creator, yearly_credits: 5000 }, 'month')).toBe(6000);
    expect(S.planCreditsFor(creator, 'year')).toBe(6000);
    const [monthly, yearly] = S.planCreditPricesMicros({ ...creator, yearly_enabled: true, yearly_credits: 5000 });
    expect(monthly).toBeCloseTo(1999 * 10_000 / 6000, 6);
    expect(yearly).toBeCloseTo(19990 * 10_000 / (5000 * 12), 6);
    expect(S.planCreditPricesMicros({ ...creator, yearly_enabled: false })).toHaveLength(1);
  });

  it('checks yearly fields when saving', () => {
    expect(S.checkPlan({ ...creator, yearly_credits: 0 })).toEqual(['Yearly credits per month must be a whole number from 1 to 10,000,000.']);
    expect(S.checkPlan({ ...creator, yearly_margin_target: 1.2 })).toEqual(['The yearly margin target must be between 0% and 100%.']);
    expect(S.checkPlan({ ...creator, yearly_price: null, yearly_enabled: true })).toEqual(['Set a yearly price before putting it on sale.']);
    expect(S.checkPlan({ ...creator, monthly_price: null, yearly_enabled: false })).toEqual(['A plan sold only yearly needs its yearly price on sale.']);
  });

  it("flags the document's yearly prices as too thin and checks yearly margins only when on sale", () => {
    for (const p of PRESET_PLANS) {
      expect(p.yearly_enabled).toBe(false);
      const y = yearlyMargin(p);
      // At the document's monthly credits the yearly price only just meets 60% (Section 16's table).
      expect(y.margin).toBeGreaterThanOrEqual(0.6);
      expect(y.thin).toBe(true);
    }
    expect(PRESET_PLANS.map((p: Rec) => p.yearly_price)).toEqual([99.9, 199.9, 399.9, 799.9]);
    // Fewer yearly credits leave room: 5,000 instead of 6,000 a month.
    expect(yearlyMargin({ ...creator, yearly_credits: 5000 }).thin).toBe(false);
    // Off sale: no yearly margin problem even if it would fail.
    const cheap = { ...creator, yearly_price: 120 };
    expect(planMarginProblems({ ...cheap, yearly_enabled: false })).toEqual([]);
    expect(planMarginProblems({ ...cheap, yearly_enabled: true })[0]).toMatch(/^The yearly price keeps \d+% after payment fees/);
    // A lower yearly target is the owner's choice and is used when set.
    expect(planMarginProblems({ ...cheap, yearly_enabled: true, yearly_credits: 5000, yearly_margin_target: 0.45 })).toEqual([]);
  });

  it('asks for a second confirmation when yearly sale or credits change on a live plan', () => {
    const live = { ...creator, status: 'active', yearly_enabled: false };
    expect(planLiveChanges(live, { ...live, yearly_enabled: true })).toEqual([{ field: 'yearly_enabled', before: false, after: true }]);
    expect(planLiveChanges(live, { ...live, yearly_credits: 5000 })).toEqual([{ field: 'yearly_credits', before: null, after: 5000 }]);
  });

  it('refunds only the months whose credits were never added', () => {
    expect(S.yearlyRefund({ amountMinor: 19990, creditedMonths: 3 })).toEqual({ usedMonths: 3, unusedMonths: 9, refundMinor: 14992, keptMinor: 4998 });
    expect(S.yearlyRefund({ amountMinor: 19990, creditedMonths: 12 })).toMatchObject({ refundMinor: 0 });
    expect(S.yearlyRefund({ amountMinor: 19990, creditedMonths: 0 })).toMatchObject({ refundMinor: 19990 });
    expect(S.yearlyRefund({ amountMinor: 19990, creditedMonths: 40 })).toMatchObject({ usedMonths: 12, refundMinor: 0 });
  });
});

describe('competitor monitoring (Section 29)', () => {
  const now = Date.parse('2027-01-01T00:00:00Z');
  const day = 86_400_000;
  const comp = (id: string, name: string, plans: Rec[], daysAgo: number | null = 10) => ({ id, name, plans, verified_at: daysAgo == null ? null : new Date(now - daysAgo * day).toISOString() });

  it("names the document's platforms without logos, and checks what's saved", () => {
    expect(DOCUMENT_COMPETITORS.map((c: Rec) => c.name)).toEqual(['OpenArt', 'Runway', 'Kling AI', 'Leonardo AI', 'Midjourney']);
    expect(JSON.stringify(DOCUMENT_COMPETITORS)).not.toMatch(/logo|\.png|\.svg/i);
    expect(checkCompetitor({ name: 'X' })).toEqual([]);
    expect(checkCompetitor({ name: 'X', plans: [{ name: 'Pro', monthly_usd: 20 }] })).toEqual(['Add the page the prices came from.', 'Say how the prices were collected: by hand, or from a source whose terms allow it.']);
    expect(checkCompetitor({ name: 'X', source_url: 'http://x.com', collection_method: 'manual', plans: [{ name: 'Pro', monthly_usd: -1 }] })).toEqual(['The source address must start with https://.', 'Pro: monthly usd must be a number from 0 to 1,000,000.']);
    expect(freshness(comp('a', 'A', [], 10), now)).toBe('fresh');
    expect(freshness(comp('a', 'A', [], 91), now)).toBe('stale');
    expect(freshness(comp('a', 'A', [], null), now)).toBe('unverified');
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 2, 3])).toBe(2.5);
    expect(median([])).toBeNull();
  });

  it('suggests reviews from comparable, recently checked plans, and never changes a price', () => {
    const plans = [{ id: 'p1', name: 'Creator', monthly_price: 19.99, included_credits: 6000 }, { id: 'p2', name: 'Studio', monthly_price: 79.99, included_credits: 24000 }];
    const competitors = [
      comp('a', 'Alpha', [{ name: 'Basic', monthly_usd: 10, images_per_month: 1000 }, { name: 'Pro', monthly_usd: 60, images_per_month: 4000 }]),
      comp('b', 'Beta', [{ name: 'Std', monthly_usd: 12, images_per_month: 900 }, { name: 'Max', monthly_usd: 120 }]),
      comp('c', 'Gamma', [{ name: 'Old', monthly_usd: 5 }], 200), // too old to compare, and needs checking
    ];
    const r = recommendations({ competitors, plans, imageCredits: 50, now });
    const texts = r.map((x: Rec) => x.text);
    expect(r.find((x: Rec) => x.kind === 'check')).toMatchObject({ competitorId: 'c' });
    // Creator $19.99 vs comparable $10, $12 (median $11): 82% above.
    expect(texts).toContain('Creator at $19.99 a month is 82% above the median of 2 comparable plans (Alpha, Beta), $11.00. Consider more credits or a lower price.');
    // Studio $79.99 vs $60 and $120 (median $90): within 25%, no price suggestion; but images per dollar is low:
    // ours 480 images / $79.99 = 6.0; theirs 4000/60 only (one with images) -> not enough to compare.
    expect(texts.some((t: string) => t.startsWith('Studio at'))).toBe(false);
    // Creator: 120 images / $19.99 = 6.0 per dollar; comparable median (100 + 75) / 2 = 87.5 -> suggest.
    expect(r.find((x: Rec) => x.kind === 'value')).toMatchObject({ planId: 'p1' });
    // Keys change when the figures change, so a dismissed suggestion comes back only if something moved.
    const again = recommendations({ competitors, plans: [{ ...plans[0], monthly_price: 17.99 }], imageCredits: 50, now });
    expect(again.find((x: Rec) => x.kind === 'price').key).not.toBe(r.find((x: Rec) => x.kind === 'price').key);
    // Below the median by more than 25%: room to raise.
    const low = recommendations({ competitors: [comp('a', 'A', [{ name: 'x', monthly_usd: 30 }, { name: 'y', monthly_usd: 34 }])], plans: [plans[0]], now });
    expect(low[0].text).toMatch(/Creator at \$19.99 a month is 38% below the median .* There may be room to raise it\./);
    // One comparable plan isn't enough.
    expect(recommendations({ competitors: [comp('a', 'A', [{ name: 'x', monthly_usd: 30 }])], plans: [plans[0]], now })).toEqual([]);
  });

  it("clears a deleted staff member's email from competitor records", () => {
    expect(PERSON_GLOBAL_CLEAR).toContainEqual(['Competitor', 'updated_by']);
  });
});
