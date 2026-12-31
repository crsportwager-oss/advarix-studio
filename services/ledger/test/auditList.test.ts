/** The spending audit reader (gateway.listAudit), Sections 13 and 39. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '../src/db.js';
import { CostGateway } from '../src/gateway.js';
import { MODEL, freshDb, key, seedTenant } from './helpers.js';

let db: Db;
let gw: CostGateway;
beforeAll(async () => { db = await freshDb(); gw = new CostGateway(db); });
afterAll(async () => db?.end());

describe('spending audit list', () => {
  it('returns this workspace only, newest first, pages backwards, and includes denials', async () => {
    const t = 't-audit';
    await seedTenant(db, t, 1000);
    await seedTenant(db, 't-audit-other', 1000);
    for (let i = 0; i < 3; i += 1) await gw.upsertBudgetLimit({ tenantId: t, scope: 'tenant', scopeId: t, period: 'daily', limitCredits: 100 + i, actorId: 'owner@x' });
    await gw.upsertBudgetLimit({ tenantId: 't-audit-other', scope: 'tenant', scopeId: 't-audit-other', period: 'daily', limitCredits: 5, actorId: 'other@x' });
    const job = await gw.estimate({ tenantId: t, projectId: 'p', userId: `${t}-editor`, providerModelId: MODEL, unitsWorstCase: 1, unitsExpected: 1, idempotencyKey: key(t) });
    await gw.reserve(job.id, `${t}-viewer`).catch(() => null); // denied: viewers can't spend

    const first = await gw.listAudit({ tenantId: t, actorId: `${t}-billing`, limit: 2 });
    expect(first.events).toHaveLength(2);
    expect(first.events[0]).toMatchObject({ action: 'job.reserve', outcome: 'denied', actor_id: `${t}-viewer` });
    expect(first.nextBeforeId).toBe(first.events[1]!.id);
    const rest = await gw.listAudit({ tenantId: t, actorId: `${t}-owner`, limit: 50, beforeId: first.nextBeforeId });
    expect(rest.nextBeforeId).toBeNull();
    const all = [...first.events, ...rest.events];
    expect(all.every((e, i) => i === 0 || (e.id as number) < (all[i - 1]!.id as number))).toBe(true);
    expect(all.filter((e) => e.action === 'budget.set')).toHaveLength(3);
    expect(all.some((e) => e.actor_id === 'other@x')).toBe(false);
  });

  it('is refused for editors, reviewers, viewers and outsiders', async () => {
    const t = 't-audit2';
    await seedTenant(db, t, 0);
    for (const who of ['editor', 'reviewer', 'viewer']) {
      await expect(gw.listAudit({ tenantId: t, actorId: `${t}-${who}` })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    }
    await expect(gw.listAudit({ tenantId: t, actorId: 't-audit-owner' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
});
