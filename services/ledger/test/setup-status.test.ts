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
function facts(over: { secrets?: Record<string, string | undefined>; health?: () => Promise<Response>; prices?: () => Promise<unknown>; vapid?: () => Promise<unknown>; payments?: boolean } = {}) {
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
    expect(setupSummary(items)).toEqual({ done: 9, total: 9, problems: 0 });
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
});
