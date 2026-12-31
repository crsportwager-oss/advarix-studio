/** The 15-minute background run: each step on its own, recorded with counts only. */
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript module from the Base44 app
import { TICK_KEEP, countsOnly, tickHealth } from '../../../src/lib/tick-run.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { runTickSteps } from '../../../src/lib/tick-run.server.js';

type Rec = Record<string, any>;
function store(initial: Rec[] = []) {
  let rows = initial.map((r) => ({ ...r }));
  return {
    rows: () => rows,
    entities: { TickRun: {
      create: async (r: Rec) => { const x = { id: `t${rows.length + 1}`, ...r }; rows.push(x); return x; },
      filter: async (_q: Rec, _s: string, limit = 50, skip = 0) => [...rows].sort((a, b) => b.started_at.localeCompare(a.started_at)).slice(skip, skip + limit),
      delete: async (id: string) => { rows = rows.filter((r) => r.id !== id); },
    } },
  };
}
const quiet = { error: () => {} };

describe('step runner', () => {
  it('keeps going after a failing step and records which failed', async () => {
    const s = store();
    const ran: string[] = [];
    const errors: string[] = [];
    const r = await runTickSteps({
      entities: s.entities,
      log: { error: (...a: string[]) => errors.push(a.join(' ')) },
      steps: [
        ['reminders', async () => { ran.push('reminders'); return { sent: 2 }; }],
        ['digests', async () => { throw new Error('boom for ann@golden.example'); }],
        ['erasure', async () => { ran.push('erasure'); return { erased: 1 }; }],
      ],
    });
    expect(ran).toEqual(['reminders', 'erasure']);
    expect(r).toMatchObject({ ok: false, failed_steps: ['digests'], steps: { reminders: { sent: 2 }, digests: { failed: 1 }, erasure: { erased: 1 } } });
    expect(s.rows()).toHaveLength(1);
    expect(errors.join(' ')).not.toContain('ann@golden.example');
  });

  it('records counts only, never text', () => {
    expect(countsOnly({ sent: 3, names: ['Ann'], to: 'ann@x.com', nested: { emails: 2, who: 'x', deep: { n: 1, x: { y: 1 } } }, off: true })).toEqual({ sent: 3, nested: { emails: 2 }, off: true });
  });

  it('keeps about a day of runs', async () => {
    const old = Array.from({ length: TICK_KEEP + 3 }, (_, i) => ({ id: `o${i}`, started_at: new Date(Date.UTC(2027, 0, 1, 0, i)).toISOString(), ok: true }));
    const s = store(old);
    await runTickSteps({ entities: s.entities, log: quiet, steps: [] });
    expect(s.rows()).toHaveLength(TICK_KEEP);
  });

  it('still answers if recording fails', async () => {
    const r = await runTickSteps({ entities: { TickRun: { create: async () => { throw new Error('down'); } } }, log: quiet, steps: [['reminders', async () => ({ sent: 1 })]] });
    expect(r.ok).toBe(true);
  });
});

describe('health', () => {
  const now = Date.parse('2027-01-10T12:00:00Z');
  const at = (m: number) => new Date(now - m * 60000).toISOString();
  it('is ok when the last run was recent and clean', () => {
    expect(tickHealth([{ started_at: at(10), failed_steps: [] }, { started_at: at(25), failed_steps: ['quiet'] }], now)).toMatchObject({ status: 'ok', runs24: 2 });
  });
  it('flags late runs, failed steps, and none at all', () => {
    expect(tickHealth([], now).status).toBe('missing');
    expect(tickHealth([{ started_at: at(36), failed_steps: [] }], now).status).toBe('problem');
    expect(tickHealth([{ started_at: at(5 * 60), failed_steps: [] }], now).detail).toContain('5 hours ago');
    expect(tickHealth([{ started_at: at(2), failed_steps: ['accounts'] }], now)).toMatchObject({ status: 'problem', failed: ['Account erasure'] });
  });
});
