/** Pricing v2.1, phase 4: failed-generation protection (Section 27) and profitability analytics (Section 28). */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '../src/db.js';
import { CostGateway } from '../src/gateway.js';
import { freshDb, key, MODEL, seedTenant } from './helpers.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { failureKindOf, failureReport, looksLikeTimeout, tagFailure } from '../../../src/lib/failures.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { runAndSettle, runSingleAndSettle } from '../../../src/lib/job-runner.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { advanceVideoJob } from '../../../src/lib/video-runner.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { buildProfitReport, dueAlerts, monthlyUsd, profitAlertEmail } from '../../../src/lib/profitability.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { RETRY } from '../../../src/lib/retry.js';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Rec = any;
let db: Db;
let gw: CostGateway;
beforeAll(async () => { db = await freshDb(); gw = new CostGateway(db); });
afterAll(async () => db.end());

// The seeded price: 10 credits per image, provider cost $0.003 (3,000 micro-dollars) per image.
async function running(tenant: string, units: number, projectId = 'p') {
  const job = await gw.estimate({ tenantId: tenant, projectId, userId: `${tenant}-editor`, providerModelId: MODEL, unitsWorstCase: units, unitsExpected: units, idempotencyKey: key(tenant) });
  await gw.reserve(job.id, `${tenant}-editor`);
  await gw.markQueued(job.id);
  return gw.markRunning(job.id);
}

const ledgerApi = () => ({
  complete: (id: string, i: Rec) => gw.complete(id, i),
  partial: (id: string, i: Rec) => gw.completePartial(id, i),
  failTechnical: (id: string, i: Rec) => gw.failTechnical(id, i),
  failPolicy: (id: string, i: Rec) => gw.failPolicy(id, i),
});

describe('job costs and failure kinds (Section 27)', () => {
  it("keeps the provider's cost from the estimate and records what delivered work cost", async () => {
    await seedTenant(db, 'cost', 1000);
    const job = await running('cost', 3);
    expect(job.cost_micros_per_unit).toBe(3000);
    // A later price change doesn't rewrite the cost of an approved job.
    await db.query(
      `INSERT INTO cost_config (provider_model_id, unit, credits_per_unit, direct_cost_micros_per_unit, effective_from) VALUES ($1, 'image', 10, 9999, now())`,
      [MODEL],
    );
    const done = await gw.complete(job.id, { unitsUsed: 3 });
    await db.query(
      `INSERT INTO cost_config (provider_model_id, unit, credits_per_unit, direct_cost_micros_per_unit, effective_from) VALUES ($1, 'image', 10, 3000, now() + interval '1 millisecond')`,
      [MODEL],
    );
    await new Promise((r) => setTimeout(r, 5));
    expect(done).toMatchObject({ state: 'succeeded', consumed_credits: 30, units_used: 3, provider_cost_micros: 9000, failure_kind: null });
  });

  it("never charges the customer for a failure, and counts what the provider charged as Studio's cost", async () => {
    await seedTenant(db, 'fail', 1000);
    const corrupt = await gw.failTechnical((await running('fail', 2)).id, { errorCode: 'PROVIDER_UNAVAILABLE', failureKind: 'corrupt_output', providerChargedUnits: 2 });
    expect(corrupt).toMatchObject({ state: 'failed_technical', consumed_credits: 0, units_used: 0, provider_cost_micros: 6000, failure_kind: 'corrupt_output' });
    const timeout = await gw.failTechnical((await running('fail', 1)).id, { errorCode: 'PROVIDER_TIMEOUT' });
    expect(timeout).toMatchObject({ failure_kind: 'timeout', provider_cost_micros: 0 });
    const plain = await gw.failTechnical((await running('fail', 1)).id, { errorCode: 'PROVIDER_UNAVAILABLE' });
    expect(plain.failure_kind).toBe('provider_error');
    // A content refusal is recorded apart from technical failures, whatever kind the caller sends.
    const blocked = await gw.failPolicy((await running('fail', 1)).id, { errorCode: 'POLICY_BLOCKED', failureKind: 'timeout' });
    expect(blocked).toMatchObject({ state: 'failed_policy', consumed_credits: 0, failure_kind: 'policy_blocked', provider_cost_micros: 0 });
    expect((await gw.getBalance('fail', 'fail-owner')).available).toBe(1000);
    await expect(gw.failTechnical((await running('fail', 1)).id, { errorCode: 'X', failureKind: 'made_up' as never })).rejects.toThrow('failureKind must be one of');
    await expect(gw.failTechnical((await running('fail', 1)).id, { errorCode: 'X', providerChargedUnits: -1 })).rejects.toThrow();
  });

  it('charges only delivered outputs of a batch, with unusable charged outputs as cost', async () => {
    await seedTenant(db, 'part', 1000);
    const job = await gw.completePartial((await running('part', 4)).id, { unitsSucceeded: 2, failedChargedUnits: 1 });
    expect(job).toMatchObject({ state: 'partially_succeeded', consumed_credits: 20, units_used: 2, provider_cost_micros: 9000 });
  });

  it('records units the provider charged for when a running job is cancelled', async () => {
    await seedTenant(db, 'cancel', 1000);
    const job = await gw.cancel((await running('cancel', 3)).id, { actorId: 'cancel-editor', providerChargedUnits: 1 });
    expect(job).toMatchObject({ state: 'cancelled', consumed_credits: 10, units_used: 1, provider_cost_micros: 3000 });
  });

  it('retries a failing call at most twice', () => {
    expect(RETRY.attempts).toBe(3);
  });
});

describe('failure reports from the providers', () => {
  it('reads the kind and whether the provider charged', () => {
    expect(failureKindOf({ kind: 'policy', failure: 'corrupt_output' })).toBe('policy_blocked');
    expect(failureKindOf(tagFailure(new Error('x'), 'empty_output'))).toBe('empty_output');
    expect(failureKindOf(Object.assign(new Error('The operation was aborted'), { name: 'AbortError' }))).toBe('timeout');
    expect(failureKindOf(new Error('boom'))).toBe('provider_error');
    expect(looksLikeTimeout({ code: 'ETIMEDOUT' })).toBe(true);
    expect(failureReport([tagFailure(new Error('a'), 'corrupt_output', true), new Error('b'), tagFailure(new Error('c'), 'other', true)]))
      .toEqual({ failureKind: 'corrupt_output', providerChargedUnits: 2 });
    expect(failureReport([])).toEqual({ failureKind: 'other', providerChargedUnits: 0 });
  });

  it('passes failure kinds and charged outputs through the image runner', async () => {
    await seedTenant(db, 'runner', 1000);
    let job = await running('runner', 3);
    let r = await runAndSettle({
      job, count: 3, ledger: ledgerApi(), eventId: key('e'),
      produce: async (i: number) => { if (i === 0) return 'asset-1'; throw tagFailure(new Error('bad file'), 'corrupt_output', i === 1); },
    });
    expect(r.job).toMatchObject({ state: 'partially_succeeded', consumed_credits: 10, provider_cost_micros: 6000 });

    job = await running('runner', 2);
    r = await runAndSettle({ job, count: 2, ledger: ledgerApi(), eventId: key('e'), produce: async () => { throw tagFailure(new Error('empty'), 'empty_output', true); } });
    expect(r.job).toMatchObject({ state: 'failed_technical', consumed_credits: 0, failure_kind: 'empty_output', provider_cost_micros: 6000 });

    job = await running('runner', 1);
    r = await runAndSettle({ job, count: 1, ledger: ledgerApi(), eventId: key('e'), produce: async () => { throw Object.assign(new Error('refused'), { kind: 'policy' }); } });
    expect(r.job).toMatchObject({ state: 'failed_policy', failure_kind: 'policy_blocked', provider_cost_micros: 0 });

    // A single output (a voice-over) that the provider charged for costs all its units.
    job = await running('runner', 4);
    r = await runSingleAndSettle({ job, units: 4, ledger: ledgerApi(), eventId: key('e'), produce: async () => { throw tagFailure(new Error('not audio'), 'corrupt_output', true); } });
    expect(r.job).toMatchObject({ state: 'failed_technical', failure_kind: 'corrupt_output', provider_cost_micros: 12000 });
  });

  it("records a video the provider finished but didn't deliver as Studio's cost", async () => {
    await seedTenant(db, 'video', 1000);
    const job = await running('video', 5);
    const gen = { id: 'g1', state: 'running', provider_task_id: 't1', ledger_job_id: job.id, count: 5 };
    const client = { check: async () => ({ state: 'failed', kind: 'technical', failure: 'empty_output', charged: true, message: 'Runway finished without a video.' }) };
    const changes = await advanceVideoJob({ gen, client, ledger: ledgerApi(), store: async () => 'x', now: new Date() });
    expect(changes).toMatchObject({ state: 'failed_technical', charged_credits: 0 });
    expect(await gw.getJob(job.id)).toMatchObject({ failure_kind: 'empty_output', provider_cost_micros: 15000 });
  });
});

describe('profitability report (Section 28)', () => {
  it('totals costs, credits, failures and credits held, platform-wide', async () => {
    const until = new Date(Date.now() + 60_000).toISOString();
    const since = new Date(Date.now() - 3600e3).toISOString();
    const r = await gw.profitability({ since, until });
    const model = r.models.find((m) => m.provider_model_id === MODEL)!;
    const jobs = (await db.query("SELECT * FROM jobs WHERE state IN ('succeeded','partially_succeeded','failed_technical','failed_policy','cancelled')")).rows;
    expect(model.cost_micros).toBe(jobs.reduce((a, j) => a + Number(j.provider_cost_micros), 0));
    expect(model.credits).toBe(jobs.reduce((a, j) => a + Number(j.consumed_credits) - Number(j.restored_credits), 0));
    expect(model.failed_cost_micros).toBe(jobs.filter((j) => j.state.startsWith('failed')).reduce((a, j) => a + Number(j.provider_cost_micros), 0));
    expect(model.failed_policy).toBe(jobs.filter((j) => j.state === 'failed_policy').length);
    expect(r.failures.find((f) => f.failure_kind === 'corrupt_output')).toMatchObject({ cost_micros: 6000 + 12000 }); // the batch's unusable output was a partial success, not a failure
    expect(r.tenants.find((t) => t.tenant_id === 'cost')).toMatchObject({ delivered: 1, credits: 30, cost_micros: 9000 });
    expect(r.projects[0]).toHaveProperty('project_id');
    const held = (await db.query('SELECT sum(remaining) AS s FROM credit_lots')).rows[0].s;
    expect(r.liabilities.purchased + r.liabilities.subscription + r.liabilities.promotional).toBe(Number(held));
    // Outside the period there's nothing.
    const old = await gw.profitability({ since: '2020-01-01', until: '2020-02-01' });
    expect(old.models).toEqual([]);
    await expect(gw.profitability({ since: 'nope' })).rejects.toThrow('since must be a date');
  });

  const report = {
    since: '2027-01-01T00:00:00.000Z', until: '2027-01-31T00:00:00.000Z', as_of: '2027-01-31T00:00:00.000Z',
    models: [
      { provider_model_id: 'img', unit: 'image', delivered: 900, failed_technical: 20, failed_policy: 5, cancelled: 0, units: 1000, credits: 50_000, restored: 0, absorbed: 0, cost_micros: 40_000_000, failed_cost_micros: 1_000_000 },
      { provider_model_id: 'vid', unit: 'second', delivered: 10, failed_technical: 2, failed_policy: 0, cancelled: 0, units: 100, credits: 14_400, restored: 0, absorbed: 0, cost_micros: 12_000_000, failed_cost_micros: 2_400_000 },
    ],
    tenants: [
      { tenant_id: 't1', delivered: 800, failed_technical: 0, failed_policy: 0, cancelled: 0, units: 900, credits: 50_000, restored: 0, absorbed: 0, cost_micros: 45_000_000, failed_cost_micros: 0 },
      { tenant_id: 't2', delivered: 110, failed_technical: 0, failed_policy: 0, cancelled: 0, units: 200, credits: 14_400, restored: 0, absorbed: 0, cost_micros: 7_000_000, failed_cost_micros: 0 },
    ],
    projects: [{ tenant_id: 't1', project_id: 'p1', delivered: 800, credits: 50_000, cost_micros: 45_000_000 }],
    failures: [{ failure_kind: 'empty_output', jobs: 3, cost_micros: 3_400_000 }],
    liabilities: { purchased: 10_000, subscription: 5_000, promotional: 1_000, reserved: 500 },
  };
  const now = Date.parse('2027-01-31T00:00:00Z');
  const subs = [
    { tenant_id: 't1', status: 'active', interval: 'month', amount_minor: 2000, currency: 'usd', plan_name: 'Creator', paid_until: '2027-02-20T00:00:00Z' },
    { tenant_id: 't2', status: 'canceling', interval: 'year', amount_minor: 24000, currency: 'usd', plan_name: 'Pro', paid_until: '2027-06-01T00:00:00Z' },
    { tenant_id: 't3', status: 'active', interval: 'month', amount_minor: 2000, currency: 'eur' },
    { tenant_id: 't4', status: 'ended', interval: 'month', amount_minor: 2000, currency: 'usd' },
  ];
  const purchases = [
    { tenant_id: 't2', status: 'paid', amount_minor: 3200, currency: 'usd', credited_at: '2027-01-10T00:00:00Z' },
    { tenant_id: 't2', status: 'paid', amount_minor: 900, currency: 'usd', credited_at: '2027-01-11T00:00:00Z', refunded_at: '2027-01-12T00:00:00Z' },
    { tenant_id: 't1', status: 'paid', amount_minor: 900, currency: 'usd', credited_at: '2026-12-01T00:00:00Z' },
  ];

  it('works out recurring revenue, gross profit, unit costs and margins from payments and costs', () => {
    expect(monthlyUsd(subs[0], now)).toBe(20);
    expect(monthlyUsd(subs[1], now)).toBe(20);
    expect(monthlyUsd(subs[2], now)).toBeNull();
    expect(monthlyUsd({ ...subs[0], paid_until: '2027-01-01T00:00:00Z' }, now)).toBeNull();
    const r = buildProfitReport({ report, subscriptions: subs, purchases, creditPriceMicros: 1400, settings: { infraMonthlyUsd: 30 }, names: { tenants: { t1: 'Golden', t2: 'Hoop' }, models: { img: 'Image' } }, now });
    const t = r.totals;
    expect(t).toMatchObject({ mrrUsd: 40, arrUsd: 480, subscriptionUsd: 40, packUsd: 32, revenueUsd: 72, payingCustomers: 2, revenuePerCustomerUsd: 36, providerUsd: 52, failedUsd: 3.4, infraUsd: 30, otherCurrency: 1, credits: 64_400, delivered: 910, liabilityCredits: 16_500, liabilityUsd: 23.1 });
    // Fees: two plans at 2.9% + 0.7% + $0.30 each on $20, and one $32 pack at 2.9% + $0.30.
    expect(t.feesUsd).toBeCloseTo(2 * (20 * 0.036 + 0.3) + (32 * 0.029 + 0.3), 2);
    expect(t.grossProfitUsd).toBeCloseTo(72 - 52 - t.feesUsd - 30, 2);
    expect(t.grossMargin).toBeCloseTo(t.grossProfitUsd / 72, 4);
    expect(t.costPerImageUsd).toBeCloseTo(0.04, 6);
    expect(t.costPerVideoSecondUsd).toBeCloseTo(0.12, 6);
    expect(t.costPerDeliveredJobUsd).toBeCloseTo(52 / 910, 6);
    const img = r.models.find((m: Rec) => m.id === 'img')!;
    expect(img).toMatchObject({ name: 'Image', revenueUsd: 70, costUsd: 40 });
    expect(img.margin).toBeCloseTo(30 / 70, 4);
    // Least profitable first: t1 paid $20 and cost $45.
    expect(r.customers[0]).toMatchObject({ id: 't1', name: 'Golden', plan: 'Creator', revenueUsd: 20, costUsd: 45, profitUsd: -25 });
    expect(r.customers[1]).toMatchObject({ id: 't2', revenueUsd: 52, costUsd: 7, profitUsd: 45 });
    expect(r.subscriptions.find((p: Rec) => p.name === 'Creator')).toMatchObject({ workspaces: 1, revenueUsd: 20, costUsd: 45 });
    expect(r.projects[0]).toMatchObject({ name: 'Project', tenant: 'Golden', costUsd: 45 });
    expect(r.failures).toEqual([{ kind: 'empty_output', jobs: 3, costUsd: 3.4 }]);
    const keys = r.alerts.map((a: Rec) => a.key);
    expect(keys).toEqual(expect.arrayContaining(['overall', 'model:img', 'model:vid', 'failed', 'customers']));
    expect(r.alerts.find((a: Rec) => a.key === 'overall')!.severity).toBe('critical');
  });

  it('leaves out margins it cannot work out, and stays quiet when costs are small', () => {
    const small = { ...report, models: [{ ...report.models[0], cost_micros: 100_000, failed_cost_micros: 50_000 }], tenants: [] };
    const r = buildProfitReport({ report: small, creditPriceMicros: null, now });
    expect(r.models[0].margin).toBeNull();
    expect(r.totals.liabilityUsd).toBeNull();
    expect(r.alerts).toEqual([]);
  });

  it('emails each alert at most once a day', () => {
    const alerts = [{ key: 'model:img', text: 'Image <b> is low', severity: 'warning' }, { key: 'failed', text: 'Failed jobs', severity: 'warning' }];
    const first = dueAlerts(alerts, { 'model:img': '2027-01-30' }, now);
    expect(first.due).toHaveLength(2);
    const again = dueAlerts(alerts, first.sent, now);
    expect(again.due).toEqual([]);
    const email = profitAlertEmail(alerts, { appUrl: 'https://studio.example.com/' });
    expect(email.subject).toBe('Profit alert: 2 issues');
    expect(email.html).toContain('Image &lt;b&gt; is low');
    expect(email.text).toContain('https://studio.example.com/admin/profit');
  });
});

describe('profit alert emails (Section 28)', () => {
  it('checks at most once an hour and emails each alert once a day', async () => {
    // @ts-expect-error plain JavaScript module from the Base44 app
    const { runProfitAlerts } = await import('../../../src/lib/profit-alerts.server.js');
    const settings: Rec[] = [];
    const entities = {
      PlatformSetting: {
        filter: async (q: Rec) => settings.filter((s) => s.key === q.key),
        create: async (d: Rec) => { const r = { id: `s${settings.length}`, ...d }; settings.push(r); return r; },
        update: async (id: string, d: Rec) => Object.assign(settings.find((s) => s.id === id)!, d),
      },
    };
    const report = {
      since: '2027-01-01T00:00:00.000Z', until: '2027-01-02T00:00:00.000Z', as_of: '2027-01-02T00:00:00.000Z',
      models: [{ provider_model_id: 'm', unit: 'image', delivered: 10, failed_technical: 0, failed_policy: 0, cancelled: 0, units: 100, credits: 1000, restored: 0, absorbed: 0, cost_micros: 3_000_000, failed_cost_micros: 0 }],
      tenants: [], projects: [], failures: [], liabilities: { purchased: 0, subscription: 0, promotional: 0, reserved: 0 },
    };
    let loads = 0;
    const load = async () => { loads += 1; return { report, subscriptions: [], purchases: [], creditPriceMicros: 1000, settings: {} }; };
    const sent: Rec[] = [];
    const send = async (m: Rec) => { sent.push(m); };
    const t0 = Date.parse('2027-01-02T00:00:00Z');
    const run = (now: number) => runProfitAlerts({ entities, send, appUrl: 'https://studio.example.com', addresses: ['ops@example.com'], now, load });
    // $1 of credits against $3 of cost: the model is below target.
    expect(await run(t0)).toEqual({ alerts: 1, emails: 1 });
    expect(sent[0].subject).toBe('Profit alert: 1 issue');
    expect(await run(t0 + 15 * 60_000)).toMatchObject({ skipped: true });
    expect(loads).toBe(1);
    expect(await run(t0 + 61 * 60_000)).toEqual({ alerts: 1, emails: 0 }); // checked again, already emailed today
    expect(loads).toBe(2);
    expect(await runProfitAlerts({ entities, send, addresses: [], load })).toMatchObject({ off: true });
  });
});
