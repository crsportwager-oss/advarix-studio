/** Budget limits set from the app (Section 13): listing usage, audit, late limits, and team limits from the membership. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '../src/db.js';
import { AdvarixError } from '../src/errors.js';
import { CostGateway } from '../src/gateway.js';
import { MODEL, freshDb, key, seedTenant } from './helpers.js';

let db: Db;
let gw: CostGateway;
beforeAll(async () => { db = await freshDb(); gw = new CostGateway(db); });
afterAll(async () => db?.end());

const est = (t: string, units = 1, user = `${t}-editor`) =>
  gw.estimate({ tenantId: t, projectId: `${t}-p1`, userId: user, providerModelId: MODEL, unitsWorstCase: units, unitsExpected: units, idempotencyKey: key(t) });
async function spend(t: string, units: number, user = `${t}-editor`) {
  const job = await est(t, units, user);
  await gw.reserve(job.id, user);
  await gw.markQueued(job.id);
  await gw.markRunning(job.id);
  return gw.complete(job.id, { unitsUsed: units });
}
async function blocked(p: Promise<unknown>) {
  const err = await p.then(() => null, (e) => e);
  expect(err).toBeInstanceOf(AdvarixError);
  expect(err.code).toBe('BUDGET_LIMIT_REACHED');
  return err as AdvarixError;
}

describe('team budgets', () => {
  it('jobs take the team from the membership, so team limits apply without the app passing it', async () => {
    const t = 't-tb1';
    await seedTenant(db, t, 1000);
    expect((await est(t)).team_id).toBe(`${t}-team`);
    await gw.upsertBudgetLimit({ tenantId: t, scope: 'team', scopeId: `${t}-team`, period: 'monthly', limitCredits: 20, actorId: 'owner@x' });
    await spend(t, 2);
    const err = await blocked(gw.reserve((await est(t)).id, `${t}-editor`));
    expect(err.details).toMatchObject({ scope: 'team', limit: 20 });
    // Moving the member out of the team takes them out of its limit.
    await gw.upsertMembership({ tenantId: t, userId: `${t}-editor`, role: 'editor', teamId: null });
    await gw.reserve((await est(t)).id, `${t}-editor`);
  });

  it('a limit added late counts what was already spent this period', async () => {
    const t = 't-tb2';
    await seedTenant(db, t, 1000);
    await spend(t, 3); // 30 credits before any limit
    await gw.upsertBudgetLimit({ tenantId: t, scope: 'user', scopeId: `${t}-editor`, period: 'daily', limitCredits: 40 });
    const { limits } = await gw.listBudgets({ tenantId: t });
    expect(limits).toEqual([expect.objectContaining({ scope: 'user', scope_id: `${t}-editor`, period: 'daily', limit_credits: 40, spent_credits: 30, reserved_credits: 0 })]);
    await gw.reserve((await est(t)).id, `${t}-editor`); // 40
    await blocked(gw.reserve((await est(t)).id, `${t}-editor`));
    // Other members aren't affected by this member's limit.
    await gw.reserve((await est(t, 1, `${t}-admin`)).id, `${t}-admin`);
  });

  it('lists reserved credits, and editing a limit keeps its usage', async () => {
    const t = 't-tb3';
    await seedTenant(db, t, 1000);
    await gw.upsertBudgetLimit({ tenantId: t, scope: 'tenant', scopeId: t, period: 'monthly', limitCredits: 100 });
    await gw.reserve((await est(t, 2)).id, `${t}-editor`);
    await gw.upsertBudgetLimit({ tenantId: t, scope: 'tenant', scopeId: t, period: 'monthly', limitCredits: 25 });
    const [lim] = (await gw.listBudgets({ tenantId: t })).limits;
    expect(lim).toMatchObject({ limit_credits: 25, reserved_credits: 20, spent_credits: 0 });
    await blocked(gw.reserve((await est(t)).id, `${t}-editor`));
  });

  it('removing a limit stops it applying and hides it; every change is audited', async () => {
    const t = 't-tb4';
    await seedTenant(db, t, 1000);
    await gw.upsertBudgetLimit({ tenantId: t, scope: 'tenant', scopeId: t, period: 'daily', limitCredits: 0, actorId: 'billing@x' });
    await blocked(gw.reserve((await est(t)).id, `${t}-editor`));
    await gw.upsertBudgetLimit({ tenantId: t, scope: 'tenant', scopeId: t, period: 'daily', limitCredits: null, actorId: 'billing@x' });
    await gw.upsertBudgetLimit({ tenantId: t, scope: 'tenant', scopeId: t, period: 'daily', limitCredits: null, actorId: 'billing@x' }); // no-op
    expect((await gw.listBudgets({ tenantId: t })).limits).toEqual([]);
    await gw.reserve((await est(t)).id, `${t}-editor`);
    const a = await db.query(`SELECT action, actor_id, target_id, detail FROM audit_events WHERE tenant_id = $1 AND target_type = 'budget' ORDER BY id`, [t]);
    expect(a.rows.map((r) => [r.action, r.actor_id, r.target_id, r.detail.limit_credits])).toEqual([
      ['budget.set', 'billing@x', `tenant:${t}:daily`, 0],
      ['budget.remove', 'billing@x', `tenant:${t}:daily`, null],
    ]);
  });

  it('rejects a workspace limit for another workspace and bad values', async () => {
    const t = 't-tb5';
    await seedTenant(db, t, 0);
    for (const bad of [
      { scope: 'tenant' as const, scopeId: 'other', limitCredits: 5 },
      { scope: 'team' as const, scopeId: 'x', limitCredits: -1 },
      { scope: 'team' as const, scopeId: 'x', limitCredits: 1.5 },
    ]) {
      await expect(gw.upsertBudgetLimit({ tenantId: t, period: 'daily', ...bad })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    }
  });
});
