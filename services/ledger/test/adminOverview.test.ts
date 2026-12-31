/** Platform admin overview (Section 46): numbers and what needs attention. */
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript module from the Base44 app
import { READ_CAP, buildOverview } from '../../../src/lib/admin-overview.js';

const now = Date.parse('2027-01-10T12:00:00Z');
const ago = (h: number) => new Date(now - h * 3600000).toISOString();
const okTick = [{ started_at: ago(0.1), failed_steps: [] }];
const okSetup = [{ id: 'a', status: 'ok' }, { id: 'b', status: 'ok' }];

describe('admin overview', () => {
  it('counts the last 7 days of jobs and the last 30 days of sales, by currency', () => {
    const o = buildOverview({
      workspaces: [{ status: 'active', created_date: ago(2) }, { status: 'active', created_date: ago(24 * 20) }, { status: 'deleting', created_date: ago(5) }, { status: 'erased', created_date: ago(1) }],
      generations: [
        { state: 'succeeded', created_date: ago(3), output_asset_ids: ['a', 'b'], charged_credits: 10 },
        { state: 'partially_succeeded', created_date: ago(30), output_asset_ids: ['c'], charged_credits: 5 },
        { state: 'failed_technical', created_date: ago(40), output_asset_ids: [], charged_credits: 0 },
        { state: 'succeeded', created_date: ago(24 * 9), output_asset_ids: ['old'], charged_credits: 99 },
      ],
      purchases: [
        { status: 'paid', credited_at: ago(5), amount_minor: 1500, currency: 'usd' },
        { status: 'paid', credited_at: ago(24 * 10), amount_minor: 2500, currency: 'USD' },
        { status: 'paid', credited_at: ago(24 * 40), amount_minor: 9999, currency: 'usd' },
        { status: 'pending', credited_at: null, created_date: ago(1), amount_minor: 1000, currency: 'usd' },
        { status: 'paid', credited_at: ago(2), amount_minor: 800, currency: 'cad' },
      ],
      tickRuns: okTick, setupItems: okSetup, breakers: { breakers: [] },
    }, now);
    expect(o.workspaces).toMatchObject({ live: 2, newThisWeek: 1, deleting: 1, capped: false });
    expect(o.generations).toMatchObject({ jobs: 3, succeeded: 1, partial: 1, failed: 1, images: 3, credits: 15 });
    expect(o.generations.failureRate).toBeCloseTo(1 / 3);
    expect(o.sales).toMatchObject({ purchases: 3, revenue: { usd: 4000, cad: 800 } });
    expect(o.attention).toEqual([expect.objectContaining({ level: 'info', text: expect.stringContaining('1 workspace is in the 7-day undo') })]);
  });

  it('puts problems first: setup, background run, breakers, then old support requests', () => {
    const o = buildOverview({
      setupItems: [{ status: 'problem' }, { status: 'ok' }],
      tickRuns: [{ started_at: ago(3), failed_steps: [] }],
      breakers: { breakers: [{ state: 'open' }, { state: 'closed' }] },
      support: [{ status: 'open', last_message_at: ago(50) }, { status: 'open', last_message_at: ago(2) }, { status: 'answered', last_message_at: ago(1) }],
    }, now);
    expect(o.attention.map((a: { level: string }) => a.level)).toEqual(['problem', 'problem', 'problem', 'warning']);
    expect(o.attention[0].to).toBe('/admin/setup');
    expect(o.attention[2].text).toBe('1 circuit breaker is paused.');
    expect(o.attention[3].text).toBe('2 support requests are waiting; the oldest for 2 days.');
    expect(o.support).toMatchObject({ waiting: 2, answered: 1, oldestWaitHours: 50 });
    expect(o.breakers).toBe(1);
  });

  it('warns about a high failure rate only with enough jobs, and about an offline ledger', () => {
    const fail = (k: number) => Array.from({ length: k }, () => ({ state: 'failed_technical', created_date: ago(1) }));
    const win = (k: number) => Array.from({ length: k }, () => ({ state: 'succeeded', created_date: ago(1) }));
    expect(buildOverview({ generations: [...fail(3), ...win(2)], tickRuns: okTick, setupItems: okSetup, breakers: { breakers: [] } }, now).attention).toEqual([]);
    const busy = buildOverview({ generations: [...fail(3), ...win(9)], tickRuns: okTick, setupItems: okSetup, breakers: { offline: true } }, now);
    expect(busy.breakers).toBeNull();
    expect(busy.attention.map((a: { text: string }) => a.text)).toEqual([expect.stringContaining("ledger isn't answering"), '25% of image jobs failed in the last 7 days.']);
  });

  it('marks counts that hit the read limit', () => {
    const many = Array.from({ length: READ_CAP }, () => ({ status: 'active', created_date: ago(24 * 30) }));
    expect(buildOverview({ workspaces: many }, now).workspaces).toMatchObject({ live: READ_CAP, capped: true });
  });
});
