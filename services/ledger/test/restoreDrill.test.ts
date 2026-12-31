/** Backups (Section 49): verify catches damage, and a real pg_dump → pg_restore drill proves a full copy. */
import { execFileSync } from 'node:child_process';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '../src/db.js';
import { CostGateway } from '../src/gateway.js';
import { restoreDrill, withDatabase } from '../src/restoreDrill.js';
import { fingerprints, verifyDatabase } from '../src/verify.js';
import { TEST_DB, freshDb, key, MODEL, seedTenant } from './helpers.js';

let db: Db;
let gw: CostGateway;
const hasPgDump = (() => { try { execFileSync('pg_dump', ['--version']); return true; } catch { return Boolean(process.env.PG_DOCKER_IMAGE); } })();

beforeAll(async () => {
  db = await freshDb();
  gw = new CostGateway(db);
  await seedTenant(db, 'bk1', 500);
  await gw.upsertMembership({ tenantId: 'bk1', userId: 'ann@golden.example', role: 'editor' });
  const est = await gw.estimate({ tenantId: 'bk1', projectId: 'p', userId: 'ann@golden.example', providerModelId: MODEL, unitsWorstCase: 2, unitsExpected: 2, idempotencyKey: key() });
  await gw.reserve(est.id, 'ann@golden.example');
  await gw.markQueued(est.id, 'system:queue', { exclusive: true });
  await gw.markRunning(est.id);
  await gw.complete(est.id, { unitsUsed: 1, actorId: 'ann@golden.example' });
});
afterAll(async () => { await db.end(); });

describe('verify', () => {
  it('passes a healthy ledger and reports counts', async () => {
    const v = await verifyDatabase(db);
    expect(v).toMatchObject({ ok: true, problems: [], schema: expect.stringMatching(/^\d{3}_.*\.sql$/) });
    expect(v.tables.ledger_entries!.rows).toBeGreaterThan(2);
  });

  it('changes a table fingerprint when any value changes', async () => {
    const a = await fingerprints(db);
    await db.query(`UPDATE tenants SET name = 'changed' WHERE id = 'bk1'`);
    const b = await fingerprints(db);
    expect(b.tenants!.fingerprint).not.toBe(a.tenants!.fingerprint);
    expect(b.ledger_entries).toEqual(a.ledger_entries);
    await db.query(`UPDATE tenants SET name = 'bk1' WHERE id = 'bk1'`);
  });

  it('catches a balance that no longer matches the ledger', async () => {
    await db.query(`UPDATE credit_accounts SET available = available + 7 WHERE tenant_id = 'bk1'`);
    const v = await verifyDatabase(db);
    expect(v.ok).toBe(false);
    expect(v.problems.join(' ')).toMatch(/1 workspace balance/);
    await db.query(`UPDATE credit_accounts SET available = available - 7 WHERE tenant_id = 'bk1'`);
  });

  it('catches a missing append-only guard and an old schema', async () => {
    await db.query('ALTER TABLE audit_events DISABLE TRIGGER audit_events_append_only');
    await db.query(`INSERT INTO schema_migrations (version) VALUES ('000_older.sql')`);
    const last = (await db.query(`SELECT max(version) AS v FROM schema_migrations`)).rows[0].v;
    await db.query(`UPDATE schema_migrations SET version = version || '.held' WHERE version = $1`, [last]);
    const v = await verifyDatabase(db);
    expect(v.problems.join(' ')).toMatch(/append-only guard on audit_events/);
    await db.query(`UPDATE schema_migrations SET version = $1 WHERE version = $2`, [last, `${last}.held`]);
    await db.query(`DELETE FROM schema_migrations WHERE version = '000_older.sql'`);
    await db.query('ALTER TABLE audit_events ENABLE TRIGGER audit_events_append_only');
    expect((await verifyDatabase(db)).ok).toBe(true);
  });
});

describe.skipIf(!hasPgDump)('restore drill', () => {
  it('backs up, restores into a new database, matches every table, and cleans up', async () => {
    const r = await restoreDrill(TEST_DB);
    expect(r.problems).toEqual([]);
    expect(r.ok).toBe(true);
    expect(r.tables).toBeGreaterThan(10);
    expect(r.dumpBytes).toBeGreaterThan(1000);
    const left = await db.query(`SELECT datname FROM pg_database WHERE datname LIKE 'advarix_drill_%'`);
    expect(left.rows).toEqual([]);
  });

  it('refuses to call a broken source healthy', async () => {
    await db.query(`UPDATE credit_accounts SET reserved = reserved + 1 WHERE tenant_id = 'bk1'`);
    const r = await restoreDrill(TEST_DB);
    expect(r.ok).toBe(false);
    expect(r.problems.some((p) => p.startsWith('Source:'))).toBe(true);
    await db.query(`UPDATE credit_accounts SET reserved = reserved - 1 WHERE tenant_id = 'bk1'`);
  });

  it('keeps the connection settings when switching database', () => {
    expect(withDatabase('postgres://u:p@h:5/a?host=/tmp', 'b')).toBe('postgres://u:p@h:5/b?host=/tmp');
  });
});
