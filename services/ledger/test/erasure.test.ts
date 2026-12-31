/** Erasing a deleted workspace's people while keeping its money records (migration 003, eraseTenant). */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '../src/db.js';
import { CostGateway } from '../src/gateway.js';
import { freshDb, key, MODEL, seedTenant } from './helpers.js';

let db: Db;
let gw: CostGateway;
const T = 'terase';
const OTHER = 'tkeep';
const OWNER = 'owner@golden.example';
const EDITOR = 'editor@golden.example';

/** Every text value in the workspace's rows, to search for emails. */
async function workspaceText(tenantId: string): Promise<string> {
  const q = async (sql: string) => JSON.stringify((await db.query(sql, [tenantId])).rows);
  return [
    await q('SELECT * FROM tenants WHERE id = $1'),
    await q('SELECT * FROM memberships WHERE tenant_id = $1'),
    await q('SELECT * FROM jobs WHERE tenant_id = $1'),
    await q('SELECT * FROM ledger_entries WHERE tenant_id = $1'),
    await q('SELECT * FROM audit_events WHERE tenant_id = $1'),
    await q('SELECT jt.* FROM job_transitions jt JOIN jobs j ON j.id = jt.job_id WHERE j.tenant_id = $1'),
    await q('SELECT o.* FROM overrun_approvals o JOIN jobs j ON j.id = o.job_id WHERE j.tenant_id = $1'),
  ].join('\n');
}
const money = async (tenantId: string) => (await db.query(
  'SELECT id, type, amount, available_after, reserved_after, job_id, reason_code, created_at FROM ledger_entries WHERE tenant_id = $1 ORDER BY id', [tenantId])).rows;

beforeAll(async () => {
  db = await freshDb();
  gw = new CostGateway(db);
  for (const t of [T, OTHER]) {
    await seedTenant(db, t, 1000);
    await db.query(`UPDATE tenants SET name = 'Golden Touch' WHERE id = $1`, [t]);
    await gw.upsertMembership({ tenantId: t, userId: OWNER, role: 'owner' });
    await gw.upsertMembership({ tenantId: t, userId: EDITOR, role: 'editor' });
    // A finished paid job by the editor, so jobs, transitions, ledger entries and audit events carry the email.
    const est = await gw.estimate({ tenantId: t, projectId: 'p', userId: EDITOR, providerModelId: MODEL, unitsWorstCase: 2, unitsExpected: 2, idempotencyKey: key() });
    await gw.reserve(est.id, EDITOR);
    await gw.markQueued(est.id, 'system:queue', { exclusive: true });
    await gw.markRunning(est.id);
    await gw.complete(est.id, { unitsUsed: 2, actorId: EDITOR });
    await db.query(
      `INSERT INTO audit_events (tenant_id, actor_id, actor_type, action, target_type, target_id, outcome, detail, correlation_id)
       VALUES ($1, $2, 'user', 'member.invite', 'member', 'm1', 'done', $3, 'c1')`,
      [t, OWNER, JSON.stringify({ invited: EDITOR, note: 'welcome' })],
    );
  }
});
afterAll(async () => db.end());

describe('workspace erasure in the ledger', () => {
  it('removes every email and the name, keeps every money record and balance exactly', async () => {
    const before = await money(T);
    const balanceBefore = await gw.getBalance(T, OWNER);
    expect(await workspaceText(T)).toContain(EDITOR);

    const r = await gw.eraseTenant({ tenantId: T });
    expect(r.erased).toBe(true);
    expect(r.replaced).toBeGreaterThan(5);

    const text = await workspaceText(T);
    expect(text).not.toMatch(/@golden\.example/);
    expect(text).not.toContain('Golden Touch');
    expect(await money(T)).toEqual(before);
    const acct = (await db.query('SELECT available, reserved FROM credit_accounts WHERE tenant_id = $1', [T])).rows[0];
    expect(Number(acct.available)).toBe(balanceBefore.available);
    const tenant = (await db.query('SELECT name, status, erased_at FROM tenants WHERE id = $1', [T])).rows[0];
    expect(tenant).toMatchObject({ name: 'Erased workspace', status: 'closed' });
    expect(tenant.erased_at).toBeTruthy();
    // Audit details keep their other fields.
    const detail = (await db.query(`SELECT detail FROM audit_events WHERE tenant_id = $1 AND action = 'member.invite'`, [T])).rows[0].detail;
    expect(detail).toEqual({ invited: 'erased', note: 'welcome' });
  });

  it('uses one pseudonym per person, so history still lines up, and none looks like the email', async () => {
    const jobUser = (await db.query('SELECT user_id FROM jobs WHERE tenant_id = $1', [T])).rows[0].user_id;
    const entryActors = (await db.query(`SELECT DISTINCT actor_id FROM ledger_entries WHERE tenant_id = $1 AND actor_id LIKE 'erased-%'`, [T])).rows.map((x) => x.actor_id);
    expect(jobUser).toMatch(/^erased-[0-9a-f]{16}$/);
    expect(entryActors).toContain(jobUser);
    const members = (await db.query('SELECT user_id, status FROM memberships WHERE tenant_id = $1 AND user_id LIKE $2', [T, 'erased-%'])).rows;
    expect(members).toHaveLength(2);
    expect(new Set(members.map((m) => m.user_id)).size).toBe(2);
    expect(members.every((m) => m.status === 'revoked')).toBe(true);
  });

  it('leaves other workspaces untouched', async () => {
    expect(await workspaceText(OTHER)).toContain(EDITOR);
    expect((await db.query('SELECT name, status FROM tenants WHERE id = $1', [OTHER])).rows[0]).toEqual({ name: 'Golden Touch', status: 'active' });
  });

  it('nobody can act in the erased workspace, and the app cannot reopen it', async () => {
    await expect(gw.getBalance(T, OWNER)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(gw.upsertTenant({ tenantId: T, name: 'Golden Touch' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(gw.upsertMembership({ tenantId: T, userId: OWNER, role: 'owner' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('is idempotent', async () => {
    const before = await workspaceText(T);
    const r = await gw.eraseTenant({ tenantId: T });
    expect(r).toMatchObject({ erased: true, replaced: 0 });
    expect((await workspaceText(T)).replace(/"created_at":"[^"]+"/g, '')).toContain('Erased workspace');
    expect(before).not.toMatch(/@/);
  });

  it('does nothing for a workspace the ledger never saw', async () => {
    expect(await gw.eraseTenant({ tenantId: 'never-synced' })).toEqual({ erased: false, replaced: 0 });
  });

  it('waits while a job is still holding credits', async () => {
    await seedTenant(db, 'tbusy', 1000);
    await gw.upsertMembership({ tenantId: 'tbusy', userId: EDITOR, role: 'editor' });
    const est = await gw.estimate({ tenantId: 'tbusy', projectId: 'p', userId: EDITOR, providerModelId: MODEL, unitsWorstCase: 1, unitsExpected: 1, idempotencyKey: key() });
    await gw.reserve(est.id, EDITOR);
    await expect(gw.eraseTenant({ tenantId: 'tbusy' })).rejects.toMatchObject({ code: 'INVALID_STATE_TRANSITION' });
    expect(await workspaceText('tbusy')).toContain(EDITOR);
  });

  it('keeps the ledger append-only outside erasure, and even inside it amounts cannot change', async () => {
    await expect(db.query(`UPDATE ledger_entries SET actor_id = 'x' WHERE tenant_id = $1`, [OTHER])).rejects.toThrow(/append-only/);
    await expect(db.query(`DELETE FROM audit_events WHERE tenant_id = $1`, [OTHER])).rejects.toThrow(/append-only/);
    const c = await db.connect();
    try {
      await c.query('BEGIN');
      await c.query("SET LOCAL advarix.erasure = 'on'");
      await expect(c.query(`UPDATE ledger_entries SET amount = amount + 1 WHERE tenant_id = $1`, [OTHER])).rejects.toThrow(/append-only/);
      await c.query('ROLLBACK');
      await c.query('BEGIN');
      await c.query("SET LOCAL advarix.erasure = 'on'");
      await expect(c.query(`DELETE FROM ledger_entries WHERE tenant_id = $1`, [OTHER])).rejects.toThrow(/append-only/);
      await c.query('ROLLBACK');
      // SET LOCAL ends with the transaction.
      await expect(c.query(`UPDATE ledger_entries SET actor_id = 'x' WHERE tenant_id = $1`, [OTHER])).rejects.toThrow(/append-only/);
    } finally {
      c.release();
    }
  });
});

describe('person erasure in the ledger', () => {
  const P = 'leaver@golden.example';
  const STAY = 'stayer@golden.example';
  it('removes one person from every workspace, keeps money rows, leaves everyone else', async () => {
    for (const t of ['tp1', 'tp2']) {
      await seedTenant(db, t, 500);
      for (const u of [P, STAY]) await gw.upsertMembership({ tenantId: t, userId: u, role: 'editor' });
      const est = await gw.estimate({ tenantId: t, projectId: 'p', userId: P, providerModelId: MODEL, unitsWorstCase: 1, unitsExpected: 1, idempotencyKey: key() });
      await gw.reserve(est.id, P);
      await gw.markQueued(est.id, 'system:queue', { exclusive: true });
      await gw.markRunning(est.id);
      await gw.complete(est.id, { unitsUsed: 1, actorId: P });
      await db.query(`INSERT INTO audit_events (tenant_id, actor_id, actor_type, action, target_type, target_id, outcome, detail, correlation_id)
        VALUES ($1, $2, 'user', 'member.invite', 'member', 'm', 'done', $3, 'c')`, [t, STAY, JSON.stringify({ invited: 'Leaver@Golden.example' })]);
    }
    const before = [await money('tp1'), await money('tp2')];
    const r = await gw.erasePerson({ userId: P });
    expect(r.replaced).toBeGreaterThan(6);
    for (const t of ['tp1', 'tp2']) {
      const text = await workspaceText(t);
      expect(text.toLowerCase()).not.toContain(P);
      expect(text).toContain(STAY);
      const m = (await db.query(`SELECT user_id, status FROM memberships WHERE tenant_id = $1 AND user_id LIKE 'erased-%'`, [t])).rows;
      expect(m).toHaveLength(1);
      expect(m[0].status).toBe('revoked');
      expect((await db.query('SELECT status FROM tenants WHERE id = $1', [t])).rows[0].status).toBe('active');
    }
    expect([await money('tp1'), await money('tp2')]).toEqual(before);
    // One pseudonym across workspaces, so their history still lines up.
    const aliases = (await db.query(`SELECT DISTINCT user_id FROM jobs WHERE tenant_id IN ('tp1','tp2') AND user_id LIKE 'erased-%'`)).rows;
    expect(aliases).toHaveLength(1);
    expect(await gw.erasePerson({ userId: P })).toEqual({ replaced: 0 });
  });

  it('waits while one of their jobs holds credits, and needs an email-style id', async () => {
    await seedTenant(db, 'tp3', 500);
    await gw.upsertMembership({ tenantId: 'tp3', userId: 'busy@golden.example', role: 'editor' });
    const est = await gw.estimate({ tenantId: 'tp3', projectId: 'p', userId: 'busy@golden.example', providerModelId: MODEL, unitsWorstCase: 1, unitsExpected: 1, idempotencyKey: key() });
    await gw.reserve(est.id, 'busy@golden.example');
    await expect(gw.erasePerson({ userId: 'busy@golden.example' })).rejects.toMatchObject({ code: 'INVALID_STATE_TRANSITION' });
    await expect(gw.erasePerson({ userId: '' })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
    await expect(gw.erasePerson({ userId: 'system' })).rejects.toMatchObject({ code: 'VALIDATION_FAILED' });
  });
});
