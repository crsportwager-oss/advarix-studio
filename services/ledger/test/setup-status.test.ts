/** Setup status page (src/lib/setup-status.js and .server.js). Never shows secret values. */
import { readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript module from the Base44 app
import { LEDGER_SCHEMA, setupChecklist, setupSummary } from '../../../src/lib/setup-status.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { setupFacts } from '../../../src/lib/setup-status.server.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { LedgerError } from '../../../src/lib/ledger.server.js';

const SECRET = 'a-very-long-shared-secret-value-123456';
const healthy = { data: { ok: true, database: 'ok', schema: LEDGER_SCHEMA, version: '0.1.0' } };
const context = (paymentsOk = true) => ({ getBase44: () => ({ asServiceRole: { payments: { listPurchases: async () => { if (!paymentsOk) throw new Error('not connected'); return []; } } } }) });
const allSet: Record<string, string> = {
  LEDGER_URL: 'https://ledger.example.com/', LEDGER_SHARED_SECRET: SECRET, APP_URL: 'https://studio.example.com',
  VAPID_PUBLIC_KEY: 'pub', VAPID_PRIVATE_KEY: 'priv', ADMIN_ALERT_EMAILS: 'ops@example.com, owner@example.com',
};
const minutesAgo = (m: number) => new Date(Date.now() - m * 60000).toISOString();
function facts(over: { secrets?: Record<string, string | undefined>; health?: () => Promise<Response>; prices?: () => Promise<unknown>; vapid?: () => Promise<unknown>; payments?: boolean; tickRuns?: () => Promise<unknown[]> } = {}) {
  const env: Record<string, string | undefined> = { ...allSet, ...over.secrets };
  const calls: string[] = [];
  return {
    calls,
    run: () => setupFacts({
      context: context(over.payments ?? true),
      read: (k: string) => env[k],
      fetchImpl: async (u: string) => { calls.push(u); return over.health ? over.health() : new Response(JSON.stringify(healthy)); },
      ledgerApi: { prices: over.prices ?? (async () => [{ provider_model_id: 'base44.generate-image', credits_per_unit: 5 }]) },
      vapid: over.vapid ?? (async () => ({ publicKey: 'pub' })),
      appUrl: () => (env.APP_URL?.startsWith('https://') ? env.APP_URL : null),
      tickRuns: over.tickRuns ?? (async () => [{ started_at: minutesAgo(4), ok: true, failed_steps: [] }]),
    }),
  };
}
const byId = (items: any[]) => Object.fromEntries(items.map((i) => [i.id, i]));

describe('setup status', () => {
  it('expects the newest ledger migration', () => {
    const newest = readdirSync('migrations').filter((f) => f.endsWith('.sql')).sort().at(-1);
    expect(LEDGER_SCHEMA).toBe(newest);
  });

  it('is all done when everything is connected', async () => {
    const f = facts();
    const items = setupChecklist(await f.run());
    expect(items.every((i: any) => i.status === 'ok')).toBe(true);
    expect(items.every((i: any) => i.fix === null)).toBe(true);
    expect(setupSummary(items)).toEqual({ done: 10, total: 10, problems: 0 });
    expect(f.calls).toEqual(['https://ledger.example.com/health']);
  });

  it('never puts secret values in the result', async () => {
    const out = JSON.stringify([await facts().run(), setupChecklist(await facts().run())]);
    for (const k of ['LEDGER_SHARED_SECRET', 'VAPID_PRIVATE_KEY']) expect(out).not.toContain(allSet[k]);
    expect(out).not.toContain('ops@example.com');
  });

  it('with nothing set, says what is missing and makes no network calls', async () => {
    const none = Object.fromEntries(Object.keys(allSet).map((k) => [k, undefined]));
    const f = facts({ secrets: none, payments: false });
    const items = byId(setupChecklist(await f.run()));
    expect(f.calls).toEqual([]);
    expect(items.ledger_url.status).toBe('missing');
    expect(items.ledger_health.status).toBe('waiting');
    expect(items.ledger_signed.status).toBe('waiting');
    expect(items.prices.status).toBe('waiting');
    expect(items.push.status).toBe('missing');
    expect(items.alerts.status).toBe('missing');
    expect(items.payments.status).toBe('missing');
    expect(items.ledger_url.fix).toMatch(/base44 secrets set LEDGER_URL/);
    expect(items.ledger_health.fix).toBeNull();
  });

  it('flags a non-https ledger address and a short secret without calling out', async () => {
    const f = facts({ secrets: { LEDGER_URL: 'http://ledger.example.com', LEDGER_SHARED_SECRET: 'short' } });
    const items = byId(setupChecklist(await f.run()));
    expect(f.calls).toEqual([]);
    expect(items.ledger_url.status).toBe('problem');
    expect(items.ledger_secret.status).toBe('problem');
  });

  it('tells apart: not answering, database down, old migration, secret mismatch', async () => {
    let items = byId(setupChecklist(await facts({ health: async () => { throw new Error('ECONNREFUSED'); } }).run()));
    expect(items.ledger_health.detail).toMatch(/didn't answer/);
    expect(items.ledger_signed.status).toBe('waiting');

    items = byId(setupChecklist(await facts({ health: async () => new Response(JSON.stringify({ data: { ok: false, database: 'unreachable', schema: null } }), { status: 503 }) }).run()));
    expect(items.ledger_health.detail).toMatch(/can't reach its database/);
    expect(items.ledger_health.fix).toMatch(/DATABASE_URL/);

    items = byId(setupChecklist(await facts({ health: async () => new Response(JSON.stringify({ data: { ok: true, database: 'ok', schema: '001_init.sql' } })) }).run()));
    expect(items.ledger_health.status).toBe('problem');
    expect(items.ledger_health.detail).toContain('001_init.sql');

    items = byId(setupChecklist(await facts({ prices: async () => { throw new LedgerError({ code: 'UNAUTHENTICATED', message: 'bad signature' }); } }).run()));
    expect(items.ledger_signed.status).toBe('problem');
    expect(items.ledger_signed.detail).toMatch(/shared secrets differ/);
    expect(items.prices.status).toBe('waiting');
  });

  it('lists models with no confirmed price', async () => {
    const items = byId(setupChecklist(await facts({ prices: async () => [] }).run()));
    expect(items.prices.status).toBe('missing');
    expect(items.prices.detail).toContain('Image');
  });

  it('spots push keys that are set but broken', async () => {
    const items = byId(setupChecklist(await facts({ vapid: async () => null }).run()));
    expect(items.push.status).toBe('problem');
  });

  it('checks the background run: waiting before setup, then missing, late or failing', async () => {
    const none = async () => [];
    expect(byId(setupChecklist(await facts({ tickRuns: none, secrets: { APP_URL: undefined } }).run())).background_run.status).toBe('waiting');
    expect(byId(setupChecklist(await facts({ tickRuns: none }).run())).background_run).toMatchObject({ status: 'missing', fix: expect.stringContaining('APP_URL on the ledger host') });
    const late = byId(setupChecklist(await facts({ tickRuns: async () => [{ started_at: minutesAgo(50), ok: true, failed_steps: [] }] }).run())).background_run;
    expect(late).toMatchObject({ status: 'problem', detail: expect.stringContaining('50 min ago') });
    const failing = byId(setupChecklist(await facts({ tickRuns: async () => [{ started_at: minutesAgo(3), ok: false, failed_steps: ['digests', 'erasure'] }] }).run())).background_run;
    expect(failing).toMatchObject({ status: 'problem', detail: expect.stringContaining('Summary emails, Workspace erasure'), fix: expect.stringContaining('step failed') });
    const broken = byId(setupChecklist(await facts({ tickRuns: async () => { throw new Error('db'); } }).run())).background_run;
    expect(broken.status).toBe('missing');
  });
});

describe('video in setup status', () => {
  it('checks the video price only once a Runway key is set', async () => {
    // @ts-expect-error plain JavaScript module from the Base44 app
    const { setupFacts } = await import('../../../src/lib/setup-status.server.js');
    const base: Record<string, string> = { LEDGER_URL: 'https://ledger.example.com', LEDGER_SHARED_SECRET: 's'.repeat(40) };
    const run = (extra: Record<string, string>) => setupFacts({
      context: {}, read: (k: string) => ({ ...base, ...extra })[k], tickRuns: async () => [],
      fetchImpl: async () => new Response(JSON.stringify({ data: { ok: true, database: 'ok' } })),
      ledgerApi: { prices: async (ids: string[]) => ids.filter((i) => i === 'base44.generate-image').map((i) => ({ provider_model_id: i })) },
      vapid: async () => null, appUrl: () => null,
    });
    expect((await run({})).prices.map((p: { id: string }) => p.id)).toEqual(['base44.generate-image']);
    const withKey = await run({ RUNWAY_API_KEY: 'key_'.padEnd(40, 'x') });
    expect(withKey.prices).toEqual([
      { id: 'base44.generate-image', label: 'Image', priced: true },
      { id: 'runway.video', label: 'Video', priced: false },
    ]);
    const both = await run({ RUNWAY_API_KEY: 'key_'.padEnd(40, 'x'), ELEVENLABS_API_KEY: 'xi_'.padEnd(40, 'k') });
    expect(both.prices.map((p: { id: string }) => p.id)).toEqual(['base44.generate-image', 'runway.video', 'elevenlabs.voice']);
  });
});
