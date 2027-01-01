/**
 * Section 30 (v2.1): the measurable launch pass conditions, one test each, run through the ledger's HTTP
 * service the way the app calls it. A real PostgreSQL database; no paid provider is called.
 * docs/LAUNCH_VALIDATION.md lists these with the other Section 30 checks and where each is tested.
 */
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '../src/db.js';
import { CostGateway } from '../src/gateway.js';
import { createApp, sign } from '../src/server.js';
import { freshDb, key, seedTenant } from './helpers.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { MARGIN_TARGET, PAYMENT_FEES, planMarginProblems } from '../../../src/lib/billing.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { PRESET_PACKS, PRESET_PLANS } from '../../../src/lib/pricing-preset.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { lowestCreditPriceMicros } from '../../../src/lib/pricing-admin.js';

type Rec = Record<string, any>;
const SECRET = 'launch-acceptance-secret-at-least-32-chars';
let db: Db;
let gw: CostGateway;
let server: Server;
let base: string;
const ACCOUNTS = ['acc-a', 'acc-b', 'acc-c'];
const MODEL = 'acceptance.image';

beforeAll(async () => {
  db = await freshDb();
  gw = new CostGateway(db);
  server = createApp(db, SECRET);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  for (const t of ACCOUNTS) await seedTenant(db, t, 0);
  // A realistic price: $0.039 an image at the standard formula, 47 credits rounded to 50.
  const res = await call('/v1/registry/set', { providerModelId: MODEL, unit: 'image', directCostMicrosPerUnit: 39_000, lowestCreditPriceMicros: 3333, actorId: 'staff:finance' });
  expect(res.json.data.creditsPerUnit).toBe(50);
});
afterAll(async () => {
  await new Promise((r) => server?.close(r));
  await db?.end();
});

async function call(path: string, body: unknown): Promise<{ status: number; json: Rec }> {
  const raw = JSON.stringify(body);
  const ts = String(Math.floor(Date.now() / 1000));
  const res = await fetch(base + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-advarix-timestamp': ts, 'x-advarix-signature': sign(SECRET, ts, 'POST', path, raw) },
    body: raw,
  });
  return { status: res.status, json: (await res.json()) as Rec };
}
const balance = async (t: string) => (await call('/v1/balance', { tenantId: t, actorId: `${t}-owner` })).json.data as { available: number; reserved: number };
const pay = (t: string, eventId: string, credits: number) =>
  call('/v1/payments/credit', { provider: 'stripe', eventId, type: 'credit_pack', tenantId: t, credits, payloadHash: `h-${eventId}` });
const estimate = (t: string, units = 1, model = MODEL) =>
  call('/v1/jobs/estimate', { tenantId: t, projectId: `${t}-p`, userId: `${t}-editor`, providerModelId: model, unitsWorstCase: units, unitsExpected: units, idempotencyKey: key(t) });

describe('Section 30 pass conditions', () => {
  it('1. no balance goes below zero when 100 generation requests arrive at the same time', async () => {
    const t = 'acc-a';
    expect((await pay(t, 'evt_a_seed', 1000)).status).toBe(200); // covers 20 images at 50 credits
    const results = await Promise.all(Array.from({ length: 100 }, async () => {
      const est = await estimate(t);
      if (est.status !== 200) return est.json.error?.code ?? est.status;
      const r = await call(`/v1/jobs/${est.json.data.id}/reserve`, { actorId: `${t}-editor` });
      return r.status === 200 ? 'reserved' : r.json.error.code;
    }));
    expect(results.filter((r) => r === 'reserved')).toHaveLength(20);
    expect(results.filter((r) => r !== 'reserved').every((r) => r === 'INSUFFICIENT_CREDITS')).toBe(true);
    expect(await balance(t)).toEqual(expect.objectContaining({ available: 0, reserved: 1000 }));
    const low = await db.query('SELECT count(*)::int AS n FROM credit_accounts WHERE available < 0 OR reserved < 0');
    expect(low.rows[0].n).toBe(0);
  });

  it('2. the same payment webhook sent repeatedly grants credits once', async () => {
    const t = 'acc-b';
    const at = await Promise.all(Array.from({ length: 10 }, () => pay(t, 'evt_b_pack', 500)));
    const again = [await pay(t, 'evt_b_pack', 500), await pay(t, 'evt_b_pack', 500)];
    const granted = [...at, ...again].filter((r) => r.status === 200 && r.json.data.duplicate === false);
    expect(granted).toHaveLength(1);
    expect((await balance(t)).available).toBe(500);
  });

  it('3. the ledger total equals the displayed balance for every test account', async () => {
    // Some activity on each account: a delivered job, a technical failure (credits restored), a refund.
    for (const t of ACCOUNTS) {
      await pay(t, `evt_${t}_more`, 400);
      for (const outcome of ['complete', 'fail-technical']) {
        const est = await estimate(t);
        if (est.status !== 200) continue;
        const id = est.json.data.id;
        if ((await call(`/v1/jobs/${id}/reserve`, { actorId: `${t}-editor` })).status !== 200) continue;
        await call(`/v1/jobs/${id}/queued`, {});
        await call(`/v1/jobs/${id}/running`, {});
        await call(`/v1/jobs/${id}/${outcome}`, outcome === 'complete' ? { unitsUsed: 1 } : { errorCode: 'PROVIDER_ERROR', detail: 'test', actorId: 'system:test' });
      }
    }
    await call('/v1/payments/reverse', { provider: 'stripe', eventId: 'evt_acc-c_more', tenantId: 'acc-c', credits: 400, reason: 'refund', actorId: 'staff:finance' });
    for (const t of ACCOUNTS) {
      const shown = await balance(t);
      const sums = await db.query(
        `SELECT
           COALESCE(sum(CASE WHEN type IN ('grant','purchase','restore','release') THEN amount
                             WHEN type IN ('reserve','refund','expire') THEN -amount
                             WHEN type = 'adjust' AND reason_code LIKE 'debit:%' THEN -amount
                             WHEN type = 'adjust' THEN amount ELSE 0 END), 0)::bigint AS available,
           COALESCE(sum(CASE WHEN type = 'reserve' THEN amount WHEN type IN ('consume','release') THEN -amount ELSE 0 END), 0)::bigint AS reserved
         FROM ledger_entries WHERE tenant_id = $1`,
        [t],
      );
      expect({ account: t, available: shown.available, reserved: shown.reserved }).toEqual({ account: t, available: Number(sums.rows[0].available), reserved: Number(sums.rows[0].reserved) });
    }
    expect(await gw.verifyLedger()).toEqual([]);
    expect(await gw.verifyLots()).toEqual([]);
  });

  it('4. every monthly plan meets the margin target with 100% credit use, including payment fees', async () => {
    // The plans in the pricing document, at the $0.001-a-credit ceiling the plan check assumes.
    for (const p of PRESET_PLANS) expect(planMarginProblems(p), p.name).toEqual([]);
    // And whatever staff price a model at: the cheapest price the ledger accepts, with every credit of
    // every plan spent on that one model, still leaves each plan at its target after fees.
    const lowest = lowestCreditPriceMicros(PRESET_PLANS.map((p: Rec) => ({ ...p, status: 'active' })), PRESET_PACKS.map((p: Rec) => ({ ...p, status: 'active' })));
    expect(lowest).toBeGreaterThan(0);
    const costs: Array<[string, number]> = [['image', 1_000], ['image', 8_300], ['image', 39_000], ['image', 134_000], ['second', 50_000], ['second', 120_000], ['character', 180]];
    for (const [unit, cost] of costs) {
      const model = `sweep.${unit}.${cost}`;
      const tooLow = await call('/v1/registry/set', { providerModelId: model, unit, creditsPerUnit: 1, directCostMicrosPerUnit: cost, lowestCreditPriceMicros: lowest, actorId: 'staff:finance' });
      const floor = cost <= 1000 ? 1 : tooLow.json.error.details.floor_credits_per_unit;
      expect((await call('/v1/registry/set', { providerModelId: model, unit, creditsPerUnit: floor, directCostMicrosPerUnit: cost, lowestCreditPriceMicros: lowest, actorId: 'staff:finance' })).status).toBe(200);
      for (const p of PRESET_PLANS) {
        const fees = p.monthly_price * (PAYMENT_FEES.percent + PAYMENT_FEES.recurringPercent) + PAYMENT_FEES.fixedUsd;
        const providerCost = Math.floor(p.included_credits / floor) * cost / 1e6;
        const margin = (p.monthly_price - fees - providerCost) / p.monthly_price;
        expect(margin, `${p.name}, all credits on ${model} at ${floor} credits`).toBeGreaterThanOrEqual(p.margin_target ?? MARGIN_TARGET);
      }
    }
  });

  it('5. a price change in the admin dashboard takes effect without redeployment and can be rolled back', async () => {
    const t = 'acc-b';
    const before = (await estimate(t)).json.data;
    expect(before.approved_credits_per_unit).toBe(50);
    const changed = await call('/v1/registry/set', { providerModelId: MODEL, unit: 'image', creditsPerUnit: 60, directCostMicrosPerUnit: 39_000, lowestCreditPriceMicros: 3333, actorId: 'staff:finance' });
    expect(changed.status).toBe(200);
    expect((await estimate(t)).json.data.approved_credits_per_unit).toBe(60);
    // The job estimated before the change keeps the price it was shown.
    expect((await call('/v1/jobs/get', { tenantId: t, actorId: `${t}-owner`, jobId: before.id })).json.data.approved_credits_per_unit).toBe(50);
    const history = (await call('/v1/registry/history', { providerModelId: MODEL })).json.data.entries as Rec[];
    const original = history.find((e) => e.credits_per_unit === 50)!;
    expect((await call('/v1/registry/rollback', { entryId: original.id, lowestCreditPriceMicros: 3333, actorId: 'staff:finance' })).status).toBe(200);
    expect((await estimate(t)).json.data.approved_credits_per_unit).toBe(50);
  });

  it("6. one customer cannot open another customer's jobs, credit history, balance or credits", async () => {
    const [a, b] = ACCOUNTS as [string, string];
    const theirJob = (await estimate(a)).json.data.id;
    const asB = { tenantId: a, actorId: `${b}-owner` };
    const denied = await Promise.all([
      call('/v1/balance', asB),
      call('/v1/ledger/entries', asB),
      call('/v1/credits/lots', asB),
      call('/v1/jobs/list', asB),
      call('/v1/jobs/get', { ...asB, jobId: theirJob }),
      call(`/v1/jobs/${theirJob}/reserve`, { actorId: `${b}-owner` }),
    ]);
    for (const r of denied) expect(r.json.error?.code).toBe('FORBIDDEN');
    // B's own view of its jobs never includes A's.
    const mine = (await call('/v1/jobs/list', { tenantId: b, actorId: `${b}-owner` })).json.data as Rec[];
    expect(mine.some((j) => j.id === theirJob || j.tenant_id === a)).toBe(false);
  });
});
