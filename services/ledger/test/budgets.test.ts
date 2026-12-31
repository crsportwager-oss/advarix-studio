/** Budget rules shared by the Budgets screens (src/lib/budgets.js), Section 13. */
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript module from the Base44 app
import * as B from '../../../src/lib/budgets.js';

const lim = (over: Record<string, unknown> = {}) => ({ scope: 'tenant', scope_id: 'ws', period: 'daily', limit_credits: 100, spent_credits: 0, reserved_credits: 0, ...over });

describe('budget rules', () => {
  it('validates limits', () => {
    expect(B.checkLimit(null)).toEqual([]);
    expect(B.checkLimit(0)).toEqual([]);
    expect(B.checkLimit(500)).toEqual([]);
    for (const bad of [-1, 1.5, Number.NaN, B.MAX_LIMIT + 1]) expect(B.checkLimit(bad)).toHaveLength(1);
  });
  it('counts reserved credits as used and flags near and reached', () => {
    expect(B.usage(undefined)).toBeNull();
    expect(B.usage(lim({ spent_credits: 30, reserved_credits: 20 }))).toMatchObject({ used: 50, left: 50, state: 'ok' });
    expect(B.usage(lim({ spent_credits: 80 })).state).toBe('near');
    expect(B.usage(lim({ spent_credits: 100 }))).toMatchObject({ left: 0, state: 'reached', ratio: 1 });
    expect(B.usage(lim({ spent_credits: 130 }))).toMatchObject({ left: 0, ratio: 1 });
    expect(B.usage(lim({ limit_credits: 0 }))).toMatchObject({ state: 'reached', ratio: 1 });
  });
  it('reset times follow the ledger periods (UTC)', () => {
    const now = new Date('2027-01-31T23:30:00Z');
    expect(B.resetsAt('daily', now).toISOString()).toBe('2027-02-01T00:00:00.000Z');
    expect(B.resetsAt('monthly', now).toISOString()).toBe('2027-02-01T00:00:00.000Z');
    expect(B.resetsAt('monthly', new Date('2027-12-05T00:00:00Z')).toISOString()).toBe('2028-01-01T00:00:00.000Z');
    expect(B.resetsAt('lifetime', now)).toBeNull();
  });
  it('checks team names', () => {
    expect(B.checkTeamName('Design', [{ name: 'Video' }])).toEqual([]);
    expect(B.checkTeamName('  ')).toHaveLength(1);
    expect(B.checkTeamName('x'.repeat(61))).toHaveLength(1);
    expect(B.checkTeamName(' design ', [{ name: 'Design' }])).toHaveLength(1);
  });
});
