/** Section 36: automatic circuit breaker tripping (src/breakerWatch.ts). */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { WATCH_DEFAULTS, adminSetBreaker, claimBreakerAlerts, listBreakers, watchBreakers, watchConfig } from '../src/breakerWatch.js';
import type { Db } from '../src/db.js';
import { CostGateway } from '../src/gateway.js';
import { freshDb, seedTenant } from './helpers.js';

const ok = await (async () => { try { const d = await freshDb(); await d.end(); return true; } catch { return false; } })();
const NOW = new Date('2027-03-08T12:00:00Z');
const minsAgo = (m: number) => new Date(NOW.getTime() - m * 60_000);
let n = 0;

describe.skipIf(!ok)('automatic circuit breakers', () => {
  let db: Db;
  let gw: CostGateway;
  beforeAll(async () => { db = await freshDb(); gw = new CostGateway(db); await seedTenant(db, 'ws-a', 0); await seedTenant(db, 'ws-b', 0); });
  afterAll(async () => { await db?.end(); });

  /** A finished job straight into the table (the watcher only reads jobs). */
  async function job(o: { tenant?: string; model?: string; state?: string; at: Date; created?: Date; credits?: number }) {
    n += 1;
    const credits = o.credits ?? 10;
    const state = o.state ?? 'succeeded';
    const consumed = state === 'failed_technical' ? 0 : credits;
    await db.query(
      `INSERT INTO jobs (id, tenant_id, project_id, user_id, provider_model_id, idempotency_key, state, unit, units_worst_case, units_expected,
         approved_credits_per_unit, estimated_credits, worst_case_credits, reserved_credits, consumed_credits, correlation_id, created_at, updated_at)
       VALUES ($1,$2,'p1','u1',$3,$1,$4,'image',1,1,$5,$5,$5,$5,$6,'c',$7,$8)`,
      [`job-${n}`, o.tenant ?? 'ws-a', o.model ?? 'model-x', state, credits, consumed, o.created ?? o.at, o.at],
    );
  }
  const state = async (scope: string, id: string) => (await db.query('SELECT state, changed_by FROM circuit_breakers WHERE scope = $1 AND scope_id = $2', [scope, id])).rows[0];

  it('reads its settings from the environment, keeping defaults for bad values', () => {
    expect(watchConfig({})).toEqual(WATCH_DEFAULTS);
    const c = watchConfig({ BREAKER_PROVIDER_MIN_JOBS: '4', BREAKER_PROVIDER_FAILURE_RATE: '0.3', BREAKER_TENANT_SPIKE_MIN_CREDITS: '0', BREAKER_PROVIDER_WINDOW_MINUTES: 'soon', BREAKER_TENANT_SPIKE_MULTIPLE: '-2' });
    expect(c).toMatchObject({ providerMinJobs: 4, providerFailureRate: 0.3, tenantSpikeMinCredits: 0, providerWindowMinutes: 15, tenantSpikeMultiple: 10 });
    expect(watchConfig({ BREAKER_PROVIDER_FAILURE_RATE: '1.5' }).providerFailureRate).toBe(0.5);
  });

  it('opens a provider breaker on a failure spike, not on a few failures or an old one', async () => {
    for (let i = 0; i < 3; i++) await job({ model: 'model-few', state: 'failed_technical', at: minsAgo(2) }); // too few jobs
    for (let i = 0; i < 10; i++) await job({ model: 'model-old', state: 'failed_technical', at: minsAgo(40) }); // outside the window
    for (let i = 0; i < 6; i++) await job({ model: 'model-x', state: 'failed_technical', at: minsAgo(5) });
    for (let i = 0; i < 4; i++) await job({ model: 'model-x', at: minsAgo(5) });
    await job({ model: 'model-x', state: 'failed_policy', at: minsAgo(5) }); // a refused prompt isn't a provider failure
    const r = await watchBreakers(db, gw, { now: NOW });
    expect(r.opened).toEqual(['provider_model:model-x']);
    expect(await state('provider_model', 'model-x')).toMatchObject({ state: 'open', changed_by: 'system:breaker-watch' });
    const audit = await db.query(`SELECT actor_type, action FROM audit_events WHERE target_id = 'provider_model:model-x'`);
    expect(audit.rows).toEqual([{ actor_type: 'system', action: 'breaker.open' }]);
    // Running again changes nothing.
    expect((await watchBreakers(db, gw, { now: NOW })).opened).toEqual([]);
  });

  it('half-opens after the cool-down, then closes on successes or opens again on failures', async () => {
    const later = new Date(NOW.getTime() + 31 * 60_000);
    expect((await watchBreakers(db, gw, { now: later })).halfOpened).toEqual(['provider_model:model-x']);
    const half = (await db.query(`SELECT changed_at FROM circuit_breakers WHERE scope_id = 'model-x'`)).rows[0].changed_at as Date;
    const after = (m: number) => new Date(half.getTime() + m * 60_000);
    for (let i = 0; i < 3; i++) await job({ model: 'model-x', at: after(1) });
    expect((await watchBreakers(db, gw, { now: after(2) })).closed).toEqual(['provider_model:model-x']);

    const Y0 = new Date(NOW.getTime() + 2 * 3600_000); // after model-x's story, so time only moves forward
    for (let i = 0; i < 10; i++) await job({ model: 'model-y', state: 'failed_technical', at: new Date(Y0.getTime() - 60_000) });
    expect((await watchBreakers(db, gw, { now: Y0 })).opened).toEqual(['provider_model:model-y']);
    const y = new Date(Y0.getTime() + 31 * 60_000);
    await watchBreakers(db, gw, { now: y });
    const yHalf = (await db.query(`SELECT changed_at FROM circuit_breakers WHERE scope_id = 'model-y'`)).rows[0].changed_at as Date;
    for (let i = 0; i < 3; i++) await job({ model: 'model-y', state: 'failed_technical', at: new Date(yHalf.getTime() + 60_000) });
    expect((await watchBreakers(db, gw, { now: new Date(yHalf.getTime() + 120_000) })).opened).toEqual(['provider_model:model-y']);
  });

  it("leaves a breaker an admin just changed, and never half-opens one an admin opened", async () => {
    for (let i = 0; i < 10; i++) await job({ model: 'model-z', state: 'failed_technical', at: new Date(Date.now() - 3 * 60_000) });
    await adminSetBreaker(gw, { scope: 'provider_model', scopeId: 'model-z', state: 'closed', reason: 'Provider says it is fixed', actorId: 'u-admin' });
    expect((await watchBreakers(db, gw, { now: new Date() })).opened).not.toContain('provider_model:model-z');
    await adminSetBreaker(gw, { scope: 'provider_model', scopeId: 'model-w', state: 'open', reason: 'Maintenance', actorId: 'u-admin' });
    await watchBreakers(db, gw, { now: new Date(Date.now() + 120 * 60_000) });
    expect(await state('provider_model', 'model-w')).toMatchObject({ state: 'open', changed_by: 'admin:u-admin' });
    await expect(adminSetBreaker(gw, { scope: 'platform', scopeId: 'x', state: 'open', reason: 'r', actorId: 'u' })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(adminSetBreaker(gw, { scope: 'tenant', scopeId: 'ws-a', state: 'half_open', reason: 'r', actorId: 'u' })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(adminSetBreaker(gw, { scope: 'tenant', scopeId: 'ws-a', state: 'open', reason: ' ', actorId: 'u' })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });

  it('opens a workspace breaker on a spending spike, and only then', async () => {
    const T = new Date(NOW.getTime() + 24 * 3600_000); // a day later, clear of the provider tests
    const ago = (m: number) => new Date(T.getTime() - m * 60_000);
    // ws-b usually spends ~100 credits an hour; ws-a spends steadily.
    for (let h = 2; h < 7 * 24; h += 6) { await job({ tenant: 'ws-b', model: 'm-spend', at: ago(h * 60), credits: 600 }); await job({ tenant: 'ws-a', model: 'm-spend', at: ago(h * 60), credits: 60000 }); }
    await job({ tenant: 'ws-b', model: 'm-spend', at: ago(10), credits: 12000 });
    await job({ tenant: 'ws-a', model: 'm-spend', at: ago(10), credits: 12000 });
    const r = await watchBreakers(db, gw, { now: T });
    expect(r.opened).toEqual(['tenant:ws-b']);
    const trip = (await db.query(`SELECT reason, detail FROM breaker_trips WHERE scope_id = 'ws-b'`)).rows[0];
    expect(trip.reason).toMatch(/^Spending spike: 12000 credits in the last hour, against about 101 in a usual hour$/);
    // Stays open: only an admin closes a workspace breaker.
    await watchBreakers(db, gw, { now: new Date(T.getTime() + 600 * 60_000) });
    expect(await state('tenant', 'ws-b')).toMatchObject({ state: 'open' });
    // Off when the floor is 0.
    await job({ tenant: 'ws-a', model: 'm-spend', at: ago(5), credits: 900000 });
    expect((await watchBreakers(db, gw, { now: T, config: { ...WATCH_DEFAULTS, tenantSpikeMinCredits: 0 } })).opened).toEqual([]);
  });

  it('lists breakers and hands each new opening to exactly one alert claim', async () => {
    const list = await listBreakers(db);
    expect(list.breakers.find((b) => b.scopeId === 'ws-b')).toMatchObject({ scope: 'tenant', state: 'open', automatic: true });
    expect(list.breakers.find((b) => b.scopeId === 'model-w')).toMatchObject({ changedBy: 'admin', automatic: false });
    expect(list.trips[0]!.id).toBeGreaterThan(list.trips.at(-1)!.id);
    const [a, b] = await Promise.all([claimBreakerAlerts(db), claimBreakerAlerts(db)]);
    const all = [...a, ...b];
    expect(all.every((t) => t.state === 'open')).toBe(true);
    expect(new Set(all.map((t) => t.id)).size).toBe(all.length);
    expect(all.map((t) => t.scopeId).sort()).toEqual(['model-x', 'model-y', 'model-y', 'ws-b']);
    expect(await claimBreakerAlerts(db)).toEqual([]);
  });
});

// ── The app side: alert emails to platform admins (src/lib/breakers.js, breaker-alerts.server.js) ──
// @ts-expect-error plain JavaScript module from the Base44 app
import { alertAddresses, breakerAlertEmail, scopePhrase } from '../../../src/lib/breakers.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { runBreakerAlerts } from '../../../src/lib/breaker-alerts.server.js';

describe('breaker alert emails', () => {
  const trip = (o: Record<string, unknown>) => ({ id: 1, scope: 'provider_model', scopeId: 'img-1', state: 'open', reason: 'Failure spike: 8 of 10 jobs failed in 15 minutes', detail: {}, createdAt: '2027-03-08T12:00:00.000Z', ...o });

  it('reads alert addresses and words each pause', () => {
    expect(alertAddresses(' Ops@Example.com, ops@example.com;bad, cto@example.co.uk ')).toEqual(['ops@example.com', 'cto@example.co.uk']);
    expect(alertAddresses(undefined)).toEqual([]);
    expect(scopePhrase('tenant', 'ws1', { ws1: 'Golden Touch' })).toBe('the workspace Golden Touch');
    expect(scopePhrase('platform', 'all')).toBe('everything');
    const one = breakerAlertEmail([trip({})], { appUrl: 'https://studio.example.com' });
    expect(one.subject).toBe('Advarix Studio paused the AI model img-1');
    expect(one.text).toContain('• Paused the AI model img-1\n  Failure spike: 8 of 10 jobs failed in 15 minutes');
    expect(one.text).toContain('Open Safety: https://studio.example.com/admin/safety');
    const two = breakerAlertEmail([trip({}), trip({ id: 2, scope: 'tenant', scopeId: 'ws1', reason: '<b>x</b>' })], { names: { ws1: 'Golden Touch' } });
    expect(two.subject).toBe('Advarix Studio paused 2 things automatically');
    expect(two.html).toContain('&lt;b&gt;x&lt;/b&gt;');
    expect(two.text).not.toContain('Open Safety');
  });

  it('claims new pauses and emails every address once; claims nothing without addresses', async () => {
    let claims = 0;
    const ledgerApi = { claimBreakerAlerts: async () => { claims += 1; return { alerts: [trip({ scope: 'tenant', scopeId: 'ws1', reason: 'Spending spike' })] }; } };
    const entities = { Workspace: { get: async () => ({ id: 'ws1', name: 'Golden Touch' }) } };
    const sent: Record<string, string>[] = [];
    const send = async (m: Record<string, string>) => { if (m.to === 'down@example.com') throw new Error('mail down for down@example.com'); sent.push(m); };
    expect(await runBreakerAlerts({ entities, send, appUrl: null, ledgerApi, addresses: [] })).toEqual({ alerts: 0, emails: 0, off: true });
    expect(claims).toBe(0);
    const r = await runBreakerAlerts({ entities, send, appUrl: null, ledgerApi, addresses: ['ops@example.com', 'down@example.com'] });
    expect(r).toEqual({ alerts: 1, emails: 1 });
    expect(sent[0]!.subject).toBe('Advarix Studio paused the workspace Golden Touch');
    const offline = { claimBreakerAlerts: async () => { const { LedgerError } = await import('../../../src/lib/ledger.server.js' as string); throw new LedgerError({ code: 'PROVIDER_UNAVAILABLE', message: 'x' }); } };
    expect(await runBreakerAlerts({ entities, send, appUrl: null, ledgerApi: offline, addresses: ['ops@example.com'] })).toEqual({ alerts: 0, emails: 0, off: true });
  });
});
