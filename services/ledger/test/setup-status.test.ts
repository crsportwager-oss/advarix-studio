/** Setup status page (src/lib/setup-status.js and .server.js). Never shows secret values. */
import { readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript module from the Base44 app
import { LEDGER_SCHEMA, STATUS_ORDER, setupChecklist, setupSummary } from '../../../src/lib/setup-status.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { googleFacts, tiktokFacts, metaFacts, setupFacts } from '../../../src/lib/setup-status.server.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { LedgerError } from '../../../src/lib/ledger.server.js';

const SECRET = 'a-very-long-shared-secret-value-123456';
const healthy = { data: { ok: true, database: 'ok', schema: LEDGER_SCHEMA, version: '0.1.0' } };
const context = (paymentsOk = true) => ({ getBase44: () => ({ asServiceRole: { payments: { listPurchases: async () => { if (!paymentsOk) throw new Error('not connected'); return []; } } } }) });
const allSet: Record<string, string> = {
  LEDGER_URL: 'https://ledger.example.com/', LEDGER_SHARED_SECRET: SECRET, APP_URL: 'https://studio.example.com',
  VAPID_PUBLIC_KEY: 'pub', VAPID_PRIVATE_KEY: 'priv', ADMIN_ALERT_EMAILS: 'ops@example.com, owner@example.com',
  OPENAI_MODERATION_KEY: 'sk-moderation-0123456789abcdef',
};
const minutesAgo = (m: number) => new Date(Date.now() - m * 60000).toISOString();
function facts(over: { secrets?: Record<string, string | undefined>; health?: () => Promise<Response>; prices?: () => Promise<unknown>; vapid?: () => Promise<unknown>; payments?: boolean; tickRuns?: () => Promise<unknown[]>; legalPages?: Record<string, { raw: string }> } = {}) {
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
      legalPages: over.legalPages ?? { privacy: { raw: 'Our policy.' }, terms: { raw: 'Our terms.' } },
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
    const required = items.filter((i: any) => !i.optional);
    expect(required.every((i: any) => i.status === 'ok')).toBe(true);
    expect(required.every((i: any) => i.fix === null)).toBe(true);
    // Optional formats and Meta are "off", not gaps.
    expect(items.filter((i: any) => i.optional).map((i: any) => [i.id, i.status])).toEqual([['stripe_renewals', 'off'], ['go_live_legal', 'waiting'], ['video_key', 'off'], ['voice_key', 'off'], ['meta_app', 'off'], ['google_ads', 'off'], ['tiktok', 'off']]);
    expect(setupSummary(items)).toEqual({ done: 13, total: 14, problems: 0, off: 6 });
    expect(f.calls).toEqual(['https://ledger.example.com/health']);
  });

  it('never puts secret values in the result', async () => {
    const out = JSON.stringify([await facts().run(), setupChecklist(await facts().run())]);
    for (const k of ['LEDGER_SHARED_SECRET', 'VAPID_PRIVATE_KEY', 'OPENAI_MODERATION_KEY']) expect(out).not.toContain(allSet[k]);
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
    expect(items.ledger_url.fix).toMatch(/add LEDGER_URL \(its https address\) in Base44's Secrets/);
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

describe('optional formats and Meta in setup status', () => {
  const NOW = Date.parse('2027-01-01T12:00:00Z');
  const base = { ledgerUrl: { set: true, https: true }, secretLength: 40, health: { reached: true, ok: true, database: 'ok', schema: LEDGER_SCHEMA }, signed: 'ok', appUrl: { set: true, valid: true }, prices: [], push: 'ok', alertEmails: 1, payments: 'ok', tickRuns: [{ started_at: new Date(NOW - 60_000).toISOString(), ok: true, failed_steps: [] }] };
  const meta = (over: Record<string, unknown> = {}) => ({ appIdSet: true, appIdValid: true, secretLength: 32, tokenKeyLength: 48, appCheck: 'ok', connected: 2, expired: 0, expiringSoon: 1, failedSends7d: 0, ...over });
  const get = (f: Record<string, unknown>) => byId(setupChecklist({ ...base, ...f }, NOW));

  it('shows provider keys as optional, and flags a key too short to be real', () => {
    expect(get({}).video_key).toMatchObject({ status: 'off', optional: true, fix: expect.stringMatching(/RUNWAY_API_KEY/) });
    expect(get({ runwayKeyLength: 8 }).video_key.status).toBe('problem');
    expect(get({ runwayKeyLength: 40, elevenLabsKeyLength: 40 })).toMatchObject({ video_key: { status: 'ok', fix: null }, voice_key: { status: 'ok' } });
  });

  it('checks the Meta app settings together, and reports connections and failed sends', () => {
    expect(get({ meta: meta() }).meta_app).toMatchObject({ status: 'ok', detail: expect.stringMatching(/accepted the app ID and secret/) });
    expect(get({ meta: meta() }).meta_sends).toMatchObject({ status: 'ok', detail: '2 workspaces connected, 1 expiring within a week, 0 failed sends in the last 7 days.' });
    expect(get({ meta: meta({ failedSends7d: 3, expired: 1 }) }).meta_sends).toMatchObject({ status: 'problem', detail: expect.stringMatching(/1 expired.*3 failed sends/), fix: expect.stringMatching(/meta publish failed/) });
    expect(get({ meta: meta({ tokenKeyLength: 10, appIdValid: false }) }).meta_app).toMatchObject({ status: 'problem', detail: "META_APP_ID isn't a Meta app ID (digits only); META_TOKEN_KEY is shorter than 32 characters." });
    expect(get({ meta: meta({ appCheck: 'mismatch' }) }).meta_app.detail).toMatch(/different apps/);
    expect(get({ meta: meta(), appUrl: { set: true, valid: false } }).meta_app.detail).toMatch(/APP_URL/);
    expect(get({ meta: meta({ appCheck: 'mismatch' }) }).meta_sends).toBeUndefined();
    expect(STATUS_ORDER.problem).toBeLessThan(STATUS_ORDER.off);
  });

  it('asks Meta about the app without revealing the secret anywhere else, and counts connections', async () => {
    const env: Record<string, string> = { META_APP_ID: '1234567890', META_APP_SECRET: 's'.repeat(32), META_TOKEN_KEY: 'k'.repeat(48) };
    const seen: string[] = [];
    const rows: Record<string, any[]> = {
      AdAccountConnection: [
        { platform: 'meta', status: 'connected', token_expires_at: new Date(NOW + 30 * 86_400_000).toISOString() },
        { platform: 'meta', status: 'connected', token_expires_at: new Date(NOW - 1).toISOString() },
        { platform: 'meta', status: 'connected', token_expires_at: new Date(NOW + 2 * 86_400_000).toISOString() },
      ],
      AdPublish: [{ platform: 'meta', status: 'failed', finished_at: new Date(NOW - 86_400_000).toISOString() }, { platform: 'meta', status: 'failed', finished_at: new Date(NOW - 10 * 86_400_000).toISOString() }],
    };
    const entities = new Proxy({}, { get: (_t, name: string) => ({ filter: async (q: Record<string, unknown>) => (rows[name] ?? []).filter((r) => Object.entries(q).every(([k, v]) => r[k] === v)) }) });
    const f = await metaFacts({ read: (k: string) => env[k], entities, now: NOW, fetchImpl: async (u: string) => { seen.push(u); return new Response(JSON.stringify({ id: '1234567890' })); } });
    expect(f).toEqual({ appIdSet: true, appIdValid: true, secretLength: 32, tokenKeyLength: 48, appCheck: 'ok', connected: 3, expired: 1, expiringSoon: 1, failedSends7d: 1 });
    expect(seen).toHaveLength(1);
    expect(new URL(seen[0]!).origin).toBe('https://graph.facebook.com');
    expect(JSON.stringify(f)).not.toContain('sss');
    const wrong = await metaFacts({ read: (k: string) => env[k], entities, now: NOW, fetchImpl: async () => new Response(JSON.stringify({ error: { code: 190 } }), { status: 400 }) });
    expect(wrong.appCheck).toBe('mismatch');
    const none = await metaFacts({ read: () => undefined, entities: () => { throw new Error('no entities'); }, now: NOW, fetchImpl: async () => { throw new Error('should not call'); } });
    expect(none).toMatchObject({ appIdSet: false, appCheck: 'skipped', connected: 0 });
  });
});

describe('Google Ads in setup status', () => {
  const NOW = Date.parse('2027-01-01T12:00:00Z');
  const base = { ledgerUrl: { set: true, https: true }, secretLength: 40, health: { reached: true, ok: true, database: 'ok', schema: LEDGER_SCHEMA }, signed: 'ok', appUrl: { set: true, valid: true }, prices: [], push: 'ok', alertEmails: 1, payments: 'ok', tickRuns: [] };
  const g = (over: Record<string, unknown> = {}) => ({ developerTokenLength: 22, clientIdSet: true, clientIdValid: true, clientSecretLength: 35, tokenKeyLength: 48, connected: 1, failedSends7d: 0, ...over });
  const item = (f: Record<string, unknown>) => byId(setupChecklist({ ...base, ...f }, NOW)).google_ads;

  it('is optional until set, then checks each setting and recent failures', () => {
    expect(item({})).toMatchObject({ status: 'off', optional: true, fix: expect.stringMatching(/GOOGLE_ADS_DEVELOPER_TOKEN/) });
    expect(item({ google: g() })).toMatchObject({ status: 'ok', fix: null, detail: expect.stringMatching(/1 workspace connected, 0 failed sends/) });
    expect(item({ google: g({ clientIdValid: false, tokenKeyLength: 5 }) })).toMatchObject({ status: 'problem', detail: expect.stringMatching(/apps\.googleusercontent\.com.*shorter than 32/) });
    expect(item({ google: g({ failedSends7d: 2 }) })).toMatchObject({ status: 'problem', fix: expect.stringMatching(/google publish failed.*test accounts/) });
    expect(item({ google: g(), appUrl: { set: true, valid: false } }).detail).toMatch(/APP_URL/);
  });

  it('reads the settings without their values, and counts only Google records', async () => {
    const env: Record<string, string> = { GOOGLE_ADS_DEVELOPER_TOKEN: 'd'.repeat(22), GOOGLE_ADS_CLIENT_ID: 'x.apps.googleusercontent.com', GOOGLE_ADS_CLIENT_SECRET: 's'.repeat(35), GOOGLE_ADS_TOKEN_KEY: 'k'.repeat(48) };
    const rows: Record<string, any[]> = {
      AdAccountConnection: [{ platform: 'google', status: 'connected' }, { platform: 'meta', status: 'connected' }],
      AdPublish: [{ platform: 'google', status: 'failed', finished_at: new Date(NOW - 3600_000).toISOString() }, { platform: 'meta', status: 'failed', finished_at: new Date(NOW - 3600_000).toISOString() }],
    };
    const entities = new Proxy({}, { get: (_t, name: string) => ({ filter: async (q: Record<string, unknown>) => (rows[name] ?? []).filter((r) => Object.entries(q).every(([k, v]) => r[k] === v)) }) });
    const f = await googleFacts({ read: (k: string) => env[k], entities, now: NOW });
    expect(f).toEqual({ developerTokenLength: 22, clientIdSet: true, clientIdValid: true, clientSecretLength: 35, tokenKeyLength: 48, connected: 1, failedSends7d: 1 });
    expect(JSON.stringify(f)).not.toMatch(/ddd|sss|kkk/);
    const m = await metaFacts({ read: () => undefined, entities, now: NOW, fetchImpl: async () => new Response('{}') });
    expect(m.failedSends7d).toBe(1);
  });
});

describe('TikTok in setup status', () => {
  const NOW = Date.parse('2027-01-01T12:00:00Z');
  const base = { ledgerUrl: { set: true, https: true }, secretLength: 40, health: { reached: true, ok: true, database: 'ok', schema: LEDGER_SCHEMA }, signed: 'ok', appUrl: { set: true, valid: true }, prices: [], push: 'ok', alertEmails: 1, payments: 'ok', tickRuns: [] };
  const t = (over: Record<string, unknown> = {}) => ({ appIdSet: true, appIdValid: true, appSecretLength: 40, tokenKeyLength: 48, connected: 2, failedUploads7d: 0, ...over });
  const item = (f: Record<string, unknown>) => byId(setupChecklist({ ...base, ...f }, NOW)).tiktok;

  it('is optional until set, then checks each setting and recent failures', () => {
    expect(item({})).toMatchObject({ status: 'off', optional: true, fix: expect.stringMatching(/TIKTOK_APP_ID.*tiktok\/callback|tiktok\/callback.*TIKTOK_APP_ID/) });
    expect(item({ tiktok: t() })).toMatchObject({ status: 'ok', fix: null, detail: expect.stringMatching(/2 workspaces connected, 0 failed uploads/) });
    expect(item({ tiktok: t({ appIdValid: false, appSecretLength: 3 }) })).toMatchObject({ status: 'problem', detail: expect.stringMatching(/digits only.*too short/) });
    expect(item({ tiktok: t({ failedUploads7d: 1 }) })).toMatchObject({ status: 'problem', fix: expect.stringMatching(/tiktok upload failed/) });
  });

  it('reads the settings without their values, and counts only TikTok records', async () => {
    const env: Record<string, string> = { TIKTOK_APP_ID: '7123456789', TIKTOK_APP_SECRET: 's'.repeat(40), TIKTOK_TOKEN_KEY: 'k'.repeat(48) };
    const rows: Record<string, any[]> = {
      AdAccountConnection: [{ platform: 'tiktok', status: 'connected' }, { platform: 'google', status: 'connected' }],
      AdPublish: [{ platform: 'tiktok', status: 'failed', finished_at: new Date(NOW - 3600_000).toISOString() }, { platform: 'tiktok', status: 'failed', finished_at: new Date(NOW - 9 * 86400_000).toISOString() }, { platform: 'google', status: 'failed', finished_at: new Date(NOW).toISOString() }],
    };
    const entities = new Proxy({}, { get: (_t, name: string) => ({ filter: async (q: Record<string, unknown>) => (rows[name] ?? []).filter((r) => Object.entries(q).every(([k, v]) => r[k] === v)) }) });
    const f = await tiktokFacts({ read: (k: string) => env[k], entities, now: NOW });
    expect(f).toEqual({ appIdSet: true, appIdValid: true, appSecretLength: 40, tokenKeyLength: 48, connected: 1, failedUploads7d: 1 });
    expect(JSON.stringify(f)).not.toMatch(/sss|kkk/);
    expect(await tiktokFacts({ read: () => undefined, entities: () => { throw new Error('not used'); }, now: NOW })).toMatchObject({ appIdSet: false, connected: 0 });
  });
});

describe('legal pages in setup status', () => {
  it('asks for the privacy policy and terms until both are published, naming the addresses', async () => {
    const none = setupChecklist(await facts({ legalPages: { privacy: { raw: '<!-- placeholder -->' }, terms: { raw: '' } } }).run());
    expect(byId(none).legal_pages).toMatchObject({ status: 'missing', optional: false, detail: "The privacy policy and terms of service aren't published yet.", fix: expect.stringMatching(/Admin > Legal review.*<APP_URL>\/privacy and <APP_URL>\/terms-of-service/) });
    const one = setupChecklist(await facts({ legalPages: { privacy: { raw: 'Policy' }, terms: { raw: '<!-- x -->' } } }).run());
    expect(byId(one).legal_pages.detail).toBe("The terms of service isn't published yet.");
  });
});

describe('tax setup check', () => {
  it('is fine with no registration, and a problem when one is in force but tax can\'t be collected', async () => {
    const base = await facts().run();
    const tax = (over: object) => setupChecklist({ ...base, ...over }).find((i: { id: string }) => i.id === 'tax');
    expect(tax({})).toMatchObject({ status: 'ok', fix: null });
    expect(tax({ tax: { activeRegistrations: 1 } })).toMatchObject({ status: 'problem' });
    expect(tax({ tax: { activeRegistrations: 1 } }).detail).toContain("can't add tax");
  });
});

describe('going live with published terms', () => {
  it("waits in test mode, is a problem in live mode, and is fine once both are counsel-approved", async () => {
    const base = await facts().run();
    const live = (over: object) => setupChecklist({ ...base, ...over }).find((i: { id: string }) => i.id === 'go_live_legal');
    expect(live({})).toMatchObject({ status: 'waiting' });
    expect(live({}).detail).toContain("Don't switch Stripe to live mode yet");
    expect(live({ stripe: { secret: 'ok', livemode: true } })).toMatchObject({ status: 'problem' });
    expect(live({ legal: { policy: true, terms: true, refunds: true, counselApproved: ['terms', 'refunds'] }, stripe: { secret: 'ok', livemode: true } })).toMatchObject({ status: 'ok' });
  });
});
