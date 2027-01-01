/**
 * Appendix C — cost gateway and ledger test plan (C1–C13, C15–C20).
 * C14 (no provider calls outside the gateway) is in providerIsolation.test.ts.
 * These tests use a real PostgreSQL database and never call any paid provider.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '../src/db.js';
import { AdvarixError } from '../src/errors.js';
import { CostGateway } from '../src/gateway.js';
import { MODEL, PRICE, freshDb, key, seedTenant } from './helpers.js';

let db: Db;
let gw: CostGateway;

beforeAll(async () => {
  db = await freshDb();
  gw = new CostGateway(db);
});
afterAll(async () => {
  await db?.end();
});

async function expectCode(p: Promise<unknown>, code: string): Promise<AdvarixError> {
  try {
    await p;
  } catch (err) {
    expect(err).toBeInstanceOf(AdvarixError);
    expect((err as AdvarixError).code).toBe(code);
    return err as AdvarixError;
  }
  throw new Error(`Expected ${code} but the call succeeded`);
}

function estimateFor(tenant: string, units = 1, extra: Partial<Parameters<CostGateway['estimate']>[0]> = {}) {
  return gw.estimate({
    tenantId: tenant, projectId: `${tenant}-p1`, userId: `${tenant}-editor`, teamId: `${tenant}-team`,
    providerModelId: MODEL, unitsWorstCase: units, unitsExpected: units, idempotencyKey: key(tenant), ...extra,
  });
}

async function runningJob(tenant: string, units = 1) {
  const job = await estimateFor(tenant, units);
  await gw.reserve(job.id, `${tenant}-editor`);
  await gw.markQueued(job.id);
  return gw.markRunning(job.id);
}

async function ledgerTypes(jobId: string): Promise<string[]> {
  const r = await db.query('SELECT type FROM ledger_entries WHERE job_id = $1 ORDER BY id', [jobId]);
  return r.rows.map((x) => x.type);
}

describe('Appendix C — cost gateway', () => {
  it('C1: 100 concurrent reservations against a balance that covers exactly 10', async () => {
    const t = 't-c1';
    await seedTenant(db, t, 10 * PRICE);
    const jobs = await Promise.all(Array.from({ length: 100 }, () => estimateFor(t)));
    const results = await Promise.allSettled(jobs.map((j) => gw.reserve(j.id, `${t}-editor`)));
    const ok = results.filter((r) => r.status === 'fulfilled');
    const denied = results.filter((r) => r.status === 'rejected') as PromiseRejectedResult[];
    expect(ok).toHaveLength(10);
    expect(denied).toHaveLength(90);
    for (const d of denied) expect((d.reason as AdvarixError).code).toBe('INSUFFICIENT_CREDITS');
    const bal = await gw.getBalance(t, `${t}-owner`);
    expect(bal.available).toBe(0);
    expect(bal.reserved).toBe(10 * PRICE);
    expect(await gw.verifyLedger()).toEqual([]);
  });

  it('C2: the same idempotency key sent 5 times creates one job and one charge', async () => {
    const t = 't-c2';
    await seedTenant(db, t, 100);
    const k = key('c2');
    const input = { tenantId: t, projectId: `${t}-p1`, userId: `${t}-editor`, providerModelId: MODEL, unitsWorstCase: 2, unitsExpected: 1, idempotencyKey: k };
    const estimates = await Promise.all(Array.from({ length: 5 }, () => gw.estimate(input)));
    expect(new Set(estimates.map((e) => e.id)).size).toBe(1);
    const reserves = await Promise.all(Array.from({ length: 5 }, () => gw.reserve(estimates[0]!.id, `${t}-editor`)));
    expect(new Set(reserves.map((r) => r.id)).size).toBe(1);
    expect(await ledgerTypes(estimates[0]!.id)).toEqual(['reserve']);
    expect((await gw.getBalance(t, `${t}-owner`)).available).toBe(100 - 2 * PRICE);
    // Reusing the key for a different request is refused.
    await expectCode(gw.estimate({ ...input, unitsWorstCase: 9, unitsExpected: 9 }), 'IDEMPOTENCY_CONFLICT');
  });

  it('C3: a job that uses less than its reserve is charged the actual cost and the rest is released', async () => {
    const t = 't-c3';
    await seedTenant(db, t, 100);
    const job = await runningJob(t, 4); // reserves 40
    const done = await gw.complete(job.id, { unitsUsed: 3 });
    expect(done.state).toBe('succeeded');
    expect(done.consumed_credits).toBe(30);
    expect(await gw.getBalance(t, `${t}-owner`)).toEqual({ tenant_id: t, available: 70, reserved: 0 });
    expect(await ledgerTypes(job.id)).toEqual(['reserve', 'consume', 'release']);
  });

  it('C4 (v2.1): a cost above the approved charge is absorbed by Studio and logged, never charged', async () => {
    const t = 't-c4';
    await seedTenant(db, t, 100);
    const job = await runningJob(t, 2); // reserves 20
    const done = await gw.complete(job.id, { unitsUsed: 3 }); // used 30
    expect(done).toMatchObject({ state: 'succeeded', consumed_credits: 20, absorbed_credits: 10 });
    expect(await gw.getBalance(t, `${t}-owner`)).toEqual({ tenant_id: t, available: 80, reserved: 0 });
    const logged = await db.query("SELECT detail FROM audit_events WHERE action = 'job.cost_absorbed' AND target_id = $1", [job.id]);
    expect(logged.rows[0].detail).toEqual({ used: 30, approved: 20, absorbed: 10 });
  });

  it('C4: an approved overrun raises the approved charge before the job finishes', async () => {
    const t = 't-c4b';
    await seedTenant(db, t, 100);
    const job = await runningJob(t, 2); // reserves 20
    await gw.approveOverrun(job.id, { amount: 10, reason: 'extra frame', requestedBy: `${t}-editor`, approverId: `${t}-owner` });
    const done = await gw.complete(job.id, { unitsUsed: 3 });
    expect(done.consumed_credits).toBe(30);
    expect(await gw.getBalance(t, `${t}-owner`)).toEqual({ tenant_id: t, available: 70, reserved: 0 });
  });

  it('C5: a provider timeout after retries charges nothing', async () => {
    const t = 't-c5';
    await seedTenant(db, t, 100);
    const job = await runningJob(t, 5);
    const failed = await gw.failTechnical(job.id, { errorCode: 'PROVIDER_TIMEOUT' });
    expect(failed.state).toBe('failed_technical');
    expect(failed.consumed_credits).toBe(0);
    expect(await gw.getBalance(t, `${t}-owner`)).toEqual({ tenant_id: t, available: 100, reserved: 0 });
  });

  it('C6: a corrupt output caught by quality control is a technical failure, with nothing charged', async () => {
    const t = 't-c6';
    await seedTenant(db, t, 100);
    const job = await runningJob(t, 1);
    const failed = await gw.failTechnical(job.id, { errorCode: 'CORRUPT_OUTPUT', detail: 'QC: file could not be decoded' });
    expect(failed.error_code).toBe('CORRUPT_OUTPUT');
    expect((await gw.getBalance(t, `${t}-owner`)).available).toBe(100);
  });

  it('C7: a duplicate provider callback is processed once', async () => {
    const t = 't-c7';
    await seedTenant(db, t, 100);
    const job = await runningJob(t, 2);
    await Promise.all([
      gw.complete(job.id, { unitsUsed: 2, providerEventId: 'evt-1' }),
      gw.complete(job.id, { unitsUsed: 2, providerEventId: 'evt-1' }),
      gw.complete(job.id, { unitsUsed: 2, providerEventId: 'evt-1' }),
    ]);
    expect(await ledgerTypes(job.id)).toEqual(['reserve', 'consume']);
    expect((await gw.getBalance(t, `${t}-owner`)).available).toBe(80);
  });

  it('C8: a duplicate payment webhook grants credits once', async () => {
    const t = 't-c8';
    await seedTenant(db, t, 0);
    const evt = { provider: 'stripe', eventId: 'evt_pay_1', type: 'checkout.session.completed', tenantId: t, credits: 500, payloadHash: 'abc' };
    const results = await Promise.all([gw.creditFromPayment(evt), gw.creditFromPayment(evt), gw.creditFromPayment(evt)]);
    expect(results.filter((r) => !r.duplicate)).toHaveLength(1);
    expect((await gw.getBalance(t, `${t}-owner`)).available).toBe(500);
  });

  it('C9: credits can only be restored once per job', async () => {
    const t = 't-c9';
    await seedTenant(db, t, 100);
    const job = await runningJob(t, 3);
    await gw.complete(job.id, { unitsUsed: 3 });
    expect((await gw.getBalance(t, `${t}-owner`)).available).toBe(70);
    await gw.restore(job.id, { reasonCode: 'verified_technical_failure', actorId: `${t}-admin` });
    await expectCode(gw.restore(job.id, { reasonCode: 'verified_technical_failure', actorId: `${t}-admin` }), 'IDEMPOTENCY_CONFLICT');
    expect((await gw.getBalance(t, `${t}-owner`)).available).toBe(100);
    const r = await db.query(`SELECT count(*)::int AS n FROM ledger_entries WHERE job_id = $1 AND type = 'restore'`, [job.id]);
    expect(r.rows[0].n).toBe(1);
  });

  it('C10: cancelling a queued job releases everything', async () => {
    const t = 't-c10';
    await seedTenant(db, t, 100);
    const job = await estimateFor(t, 4);
    await gw.reserve(job.id, `${t}-editor`);
    await gw.markQueued(job.id);
    const c = await gw.cancel(job.id, { actorId: `${t}-editor` });
    expect(c.state).toBe('cancelled');
    expect(await gw.getBalance(t, `${t}-owner`)).toEqual({ tenant_id: t, available: 100, reserved: 0 });
  });

  it('C11: cancelling a running job keeps only what the provider already charged', async () => {
    const t = 't-c11';
    await seedTenant(db, t, 100);
    const job = await runningJob(t, 5); // 50 reserved
    const c = await gw.cancel(job.id, { actorId: `${t}-editor`, providerChargedUnits: 2 });
    expect(c.consumed_credits).toBe(20);
    expect(await gw.getBalance(t, `${t}-owner`)).toEqual({ tenant_id: t, available: 80, reserved: 0 });
  });

  it('C12: daily, monthly, team and project limits each block spending at their exact threshold', async () => {
    const cases: Array<{ scope: string; period: string; scopeId: (t: string) => string }> = [
      { scope: 'tenant', period: 'daily', scopeId: (t) => t },
      { scope: 'tenant', period: 'monthly', scopeId: (t) => t },
      { scope: 'team', period: 'monthly', scopeId: (t) => `${t}-team` },
      { scope: 'project', period: 'lifetime', scopeId: (t) => `${t}-p1` },
      { scope: 'user', period: 'daily', scopeId: (t) => `${t}-editor` },
    ];
    for (const c of cases) {
      const t = `t-c12-${c.scope}-${c.period}`;
      await seedTenant(db, t, 1000);
      await db.query(
        `INSERT INTO budget_limits (tenant_id, scope, scope_id, period, limit_credits) VALUES ($1,$2,$3,$4,30)`,
        [t, c.scope, c.scopeId(t), c.period],
      );
      for (let i = 0; i < 3; i++) await gw.reserve((await estimateFor(t, 1)).id, `${t}-editor`); // exactly 30
      const err = await expectCode(gw.reserve((await estimateFor(t, 1)).id, `${t}-editor`), 'BUDGET_LIMIT_REACHED');
      expect(err.details).toMatchObject({ scope: c.scope, period: c.period, limit: 30 });
    }
  });

  it('C12b: released credits free up budget again', async () => {
    const t = 't-c12b';
    await seedTenant(db, t, 1000);
    await db.query(`INSERT INTO budget_limits (tenant_id, scope, scope_id, period, limit_credits) VALUES ($1,'tenant',$1,'daily',20)`, [t]);
    const a = await runningJob(t, 2);
    await expectCode(gw.reserve((await estimateFor(t, 1)).id, `${t}-editor`), 'BUDGET_LIMIT_REACHED');
    await gw.complete(a.id, { unitsUsed: 1 }); // 10 spent, 10 released
    await gw.reserve((await estimateFor(t, 1)).id, `${t}-editor`);
  });

  it('C13: a reviewer cannot approve an overrun, and the denial is audited', async () => {
    const t = 't-c13';
    await seedTenant(db, t, 100);
    const job = await runningJob(t, 1);
    await expectCode(
      gw.approveOverrun(job.id, { amount: 10, reason: 'more', requestedBy: `${t}-editor`, approverId: `${t}-reviewer` }),
      'FORBIDDEN',
    );
    const a = await db.query(`SELECT outcome FROM audit_events WHERE action = 'overrun.approve' AND target_id = $1`, [job.id]);
    expect(a.rows.map((r) => r.outcome)).toEqual(['denied']);
    // Viewers and reviewers cannot spend either.
    await expectCode(gw.reserve((await estimateFor(t, 1)).id, `${t}-viewer`), 'FORBIDDEN');
  });

  it('C15: a worker that crashes and restarts resumes without a second reservation or charge', async () => {
    const t = 't-c15';
    await seedTenant(db, t, 100);
    const job = await runningJob(t, 2);
    // Worker restarts: it repeats the same steps with the same job.
    await gw.reserve(job.id, `${t}-editor`);
    await gw.markQueued(job.id).catch(() => undefined);
    await gw.markRunning(job.id);
    await gw.complete(job.id, { unitsUsed: 2, providerEventId: 'evt-c15' });
    await gw.complete(job.id, { unitsUsed: 2, providerEventId: 'evt-c15' });
    expect(await ledgerTypes(job.id)).toEqual(['reserve', 'consume']);
    expect((await gw.getBalance(t, `${t}-owner`)).available).toBe(80);
  });

  it('C16: a price change after approval does not change the approved charge', async () => {
    const t = 't-c16';
    await seedTenant(db, t, 1000);
    const job = await runningJob(t, 2); // approved at PRICE per unit
    await db.query(
      `INSERT INTO cost_config (provider_model_id, unit, credits_per_unit, direct_cost_micros_per_unit, effective_from) VALUES ($1,'image',$2,9000, now())`,
      [MODEL, PRICE * 3],
    );
    const done = await gw.complete(job.id, { unitsUsed: 2 });
    expect(done.consumed_credits).toBe(2 * PRICE);
    const next = await estimateFor(t, 1);
    expect(next.approved_credits_per_unit).toBe(PRICE * 3); // new jobs get the new price
    // Prices are append-only: put the old price back with a newer entry.
    await db.query(
      `INSERT INTO cost_config (provider_model_id, unit, credits_per_unit, direct_cost_micros_per_unit, effective_from) VALUES ($1,'image',$2,3000, now())`,
      [MODEL, PRICE],
    );
  });

  it('C17: an open circuit breaker blocks new reservations for that provider', async () => {
    const t = 't-c17';
    await seedTenant(db, t, 100);
    const inFlight = await runningJob(t, 1);
    await gw.setBreaker({ scope: 'provider_model', scopeId: MODEL, state: 'open', reason: 'failure spike', actorId: 'admin-1' });
    const err = await expectCode(gw.reserve((await estimateFor(t, 1)).id, `${t}-editor`), 'CIRCUIT_OPEN');
    expect(err.charged).toBe(false);
    // In-flight work can still finish safely.
    await gw.complete(inFlight.id, { unitsUsed: 1 });
    await gw.setBreaker({ scope: 'provider_model', scopeId: MODEL, state: 'closed', reason: 'recovered', actorId: 'admin-1' });
    await gw.reserve((await estimateFor(t, 1)).id, `${t}-editor`);
    const audit = await db.query(`SELECT action FROM audit_events WHERE target_type = 'circuit_breaker' ORDER BY id`);
    expect(audit.rows.map((r) => r.action)).toEqual(['breaker.open', 'breaker.closed']);
  });

  it('C18: replaying the ledger reproduces every stored balance exactly', async () => {
    expect(await gw.verifyLedger()).toEqual([]);
  });

  it('C18b: the ledger and audit log are append-only at the database level', async () => {
    await expect(db.query(`UPDATE ledger_entries SET amount = 0`)).rejects.toThrow(/append-only/);
    await expect(db.query(`DELETE FROM ledger_entries`)).rejects.toThrow(/append-only/);
    await expect(db.query(`DELETE FROM audit_events`)).rejects.toThrow(/append-only/);
  });

  it('C19: a user from another workspace cannot spend this workspace’s credits', async () => {
    const a = 't-c19-a';
    const b = 't-c19-b';
    await seedTenant(db, a, 100);
    await seedTenant(db, b, 100);
    const job = await estimateFor(a, 1);
    await expectCode(gw.reserve(job.id, `${b}-owner`), 'FORBIDDEN');
    await expectCode(gw.getBalance(a, `${b}-owner`), 'FORBIDDEN');
    await expectCode(
      gw.estimate({ tenantId: a, projectId: 'x', userId: `${b}-editor`, providerModelId: MODEL, unitsWorstCase: 1, unitsExpected: 1, idempotencyKey: key() }),
      'FORBIDDEN',
    );
    const denied = await db.query(`SELECT count(*)::int AS n FROM audit_events WHERE tenant_id = $1 AND outcome = 'denied'`, [a]);
    expect(denied.rows[0].n).toBeGreaterThanOrEqual(3);
    expect((await gw.getBalance(a, `${a}-owner`)).available).toBe(100);
  });

  it('C20: API jobs and UI jobs obey the same budget', async () => {
    const t = 't-c20';
    await seedTenant(db, t, 1000);
    await db.query(`INSERT INTO budget_limits (tenant_id, scope, scope_id, period, limit_credits) VALUES ($1,'tenant',$1,'monthly',20)`, [t]);
    await gw.reserve((await estimateFor(t, 1, { channel: 'ui' })).id, `${t}-editor`);
    await gw.reserve((await estimateFor(t, 1, { channel: 'api' })).id, `${t}-editor`);
    await expectCode(gw.reserve((await estimateFor(t, 1, { channel: 'api' })).id, `${t}-editor`), 'BUDGET_LIMIT_REACHED');
    await expectCode(gw.reserve((await estimateFor(t, 1, { channel: 'ui' })).id, `${t}-editor`), 'BUDGET_LIMIT_REACHED');
  });
});

describe('Section 11 and 34 extras', () => {
  it('refuses to estimate a model with no confirmed price (restrict uncertain charges)', async () => {
    const t = 't-noprice';
    await seedTenant(db, t, 100);
    await expectCode(estimateFor(t, 1, { providerModelId: 'unpriced-model' }), 'PROVIDER_UNAVAILABLE');
  });

  it('rejects state changes the state machine does not allow', async () => {
    const t = 't-sm';
    await seedTenant(db, t, 100);
    const job = await estimateFor(t, 1);
    await expectCode(gw.markRunning(job.id), 'INVALID_STATE_TRANSITION'); // must be reserved and queued first
    await expectCode(gw.complete(job.id, { unitsUsed: 1 }), 'INVALID_STATE_TRANSITION');
  });

  it('the deadline starts when the job is approved, and an approved job that never starts is refunded', async () => {
    let now = new Date();
    const clockGw = new CostGateway(db, () => now);
    const t = 't-late';
    await seedTenant(db, t, 100);
    const job = await clockGw.estimate({
      tenantId: t, projectId: `${t}-p1`, userId: `${t}-editor`, providerModelId: MODEL, unitsWorstCase: 1, unitsExpected: 1,
      idempotencyKey: key(), deadlineSeconds: 60,
    });
    now = new Date(now.getTime() + 10 * 60_000); // approved ten minutes after the estimate
    await clockGw.reserve(job.id, `${t}-editor`);
    now = new Date(now.getTime() + 30_000);
    expect(await clockGw.reconcileStuckJobs()).not.toContain(job.id);
    now = new Date(now.getTime() + 60_000); // never queued: the worker died before starting
    expect(await clockGw.reconcileStuckJobs()).toContain(job.id);
    expect((await clockGw.getBalance(t, `${t}-owner`)).available).toBe(100);
  });

  it('fails stuck jobs past their deadline without charging (reconciliation)', async () => {
    let now = new Date();
    const clockGw = new CostGateway(db, () => now);
    const t = 't-stuck';
    await seedTenant(db, t, 100);
    const job = await clockGw.estimate({
      tenantId: t, projectId: `${t}-p1`, userId: `${t}-editor`, providerModelId: MODEL, unitsWorstCase: 2, unitsExpected: 2,
      idempotencyKey: key(), deadlineSeconds: 60,
    });
    await clockGw.reserve(job.id, `${t}-editor`);
    await clockGw.markQueued(job.id);
    await clockGw.markRunning(job.id);
    expect(await clockGw.reconcileStuckJobs()).not.toContain(job.id);
    now = new Date(now.getTime() + 120_000);
    expect(await clockGw.reconcileStuckJobs()).toContain(job.id);
    const after = await clockGw.getJob(job.id);
    expect(after.state).toBe('failed_technical');
    expect(after.error_code).toBe('PROVIDER_TIMEOUT');
    expect((await clockGw.getBalance(t, `${t}-owner`)).available).toBe(100);
  });

  it('records every state transition', async () => {
    const t = 't-trans';
    await seedTenant(db, t, 100);
    const job = await runningJob(t, 1);
    await gw.complete(job.id, { unitsUsed: 1 });
    const r = await db.query('SELECT to_state FROM job_transitions WHERE job_id = $1 ORDER BY id', [job.id]);
    expect(r.rows.map((x) => x.to_state)).toEqual(['estimated', 'reserved', 'queued', 'running', 'succeeded']);
  });

  it('keeps the books balanced after every test above', async () => {
    expect(await gw.verifyLedger()).toEqual([]);
  });
});

describe('Workspace sync and credit history (used by the app UI)', () => {
  it('registers a workspace and its members idempotently', async () => {
    await gw.upsertTenant({ tenantId: 'ws-sync', name: 'First name' });
    await gw.upsertTenant({ tenantId: 'ws-sync', name: 'Renamed' });
    await gw.upsertMembership({ tenantId: 'ws-sync', userId: 'owner@example.com', role: 'owner' });
    await gw.upsertMembership({ tenantId: 'ws-sync', userId: 'owner@example.com', role: 'owner' });
    expect(await gw.getBalance('ws-sync', 'owner@example.com')).toEqual({ tenant_id: 'ws-sync', available: 0, reserved: 0 });
    const t = await db.query(`SELECT name FROM tenants WHERE id = 'ws-sync'`);
    expect(t.rows[0].name).toBe('Renamed');
  });

  it('revoking a member removes their access', async () => {
    await gw.upsertMembership({ tenantId: 'ws-sync', userId: 'gone@example.com', role: 'editor' });
    await gw.upsertMembership({ tenantId: 'ws-sync', userId: 'gone@example.com', role: 'editor', status: 'revoked' });
    await expectCode(gw.getBalance('ws-sync', 'gone@example.com'), 'FORBIDDEN');
  });

  it('lists credit history newest first, only for members', async () => {
    const t = 't-history';
    await seedTenant(db, t, 100);
    const job = await runningJob(t, 2);
    await gw.complete(job.id, { unitsUsed: 1 });
    const entries = await gw.listEntries({ tenantId: t, actorId: `${t}-viewer` });
    expect(entries.map((e) => e.type)).toEqual(['release', 'consume', 'reserve', 'grant']);
    expect(entries[1]).toMatchObject({ amount: 10, provider_model_id: MODEL, job_state: 'succeeded' });
    await expectCode(gw.listEntries({ tenantId: t, actorId: 'stranger' }), 'FORBIDDEN');
  });
});

describe('credit lots stay in step with balances (Section 25)', () => {
  it('after every scenario above, each account equals its lots and open holds', async () => {
    expect(await gw.verifyLots()).toEqual([]);
  });
});
