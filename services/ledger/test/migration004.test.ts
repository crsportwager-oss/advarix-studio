/** Upgrading a ledger that already holds balances (pricing v2.1, Section 30: never devalue existing credits). */
import { readFileSync, readdirSync } from 'node:fs';
import { afterAll, describe, expect, it } from 'vitest';
import { createPool, type Db } from '../src/db.js';
import { CostGateway } from '../src/gateway.js';
import { migrate } from '../src/migrate.js';
import { TEST_DB } from './helpers.js';

let db: Db;
afterAll(async () => db?.end());

describe('migration 004', () => {
  it('turns existing balances into purchased credits that never expire, and running jobs settle normally', async () => {
    if (/prod|production/i.test(TEST_DB)) throw new Error('Refusing to run against a production-looking DATABASE_URL');
    db = createPool(TEST_DB);
    await db.query('DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;');
    // The ledger as it was before: migrations 001 to 003 only.
    await db.query('CREATE TABLE schema_migrations (version TEXT PRIMARY KEY, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())');
    const dir = new URL('../migrations/', import.meta.url);
    for (const f of readdirSync(dir).filter((x) => x < '004').sort()) {
      await db.query(readFileSync(new URL(f, dir), 'utf8'));
      await db.query('INSERT INTO schema_migrations (version) VALUES ($1)', [f]);
    }
    await db.query("INSERT INTO tenants (id, name) VALUES ('old', 'old')");
    for (const role of ['owner', 'editor']) await db.query("INSERT INTO memberships (tenant_id, user_id, role) VALUES ('old', $1, $2)", [`old-${role}`, role]);
    await db.query("INSERT INTO credit_accounts (tenant_id, available, reserved) VALUES ('old', 80, 20)");
    await db.query("INSERT INTO cost_config (provider_model_id, unit, credits_per_unit, direct_cost_micros_per_unit, effective_from) VALUES ('m', 'image', 10, 3000, now() - interval '1 day')");
    await db.query(
      `INSERT INTO jobs (id, tenant_id, project_id, user_id, provider_model_id, idempotency_key, state, unit, units_worst_case, units_expected,
         approved_credits_per_unit, estimated_credits, worst_case_credits, reserved_credits, correlation_id)
       VALUES ('job-old', 'old', 'p', 'old-editor', 'm', 'k', 'running', 'image', 2, 2, 10, 20, 20, 20, 'c')`,
    );

    expect(await migrate(db)).toEqual(['004_pricing_registry_and_credit_lots.sql', '005_job_costs_and_failures.sql']);
    const gw = new CostGateway(db);
    expect(await gw.verifyLots()).toEqual([]);
    expect(await gw.listLots({ tenantId: 'old', actorId: 'old-owner' })).toEqual([{ kind: 'purchased', remaining: 80, expires_at: null }]);
    // The old price is still the current registry entry, active, with the default 20% allowance.
    expect((await gw.listRegistry())[0]).toMatchObject({ provider_model_id: 'm', credits_per_unit: 10, status: 'active', allowance: 0.2 });

    // The job that was running when the ledger was upgraded settles against its hold.
    // Migration 005 copied the job's provider cost from the price in force when it was made.
    expect(await gw.getJob('job-old')).toMatchObject({ cost_micros_per_unit: 3000, units_used: 0, provider_cost_micros: 0, failure_kind: null });
    expect(await gw.complete('job-old', { unitsUsed: 1 })).toMatchObject({ units_used: 1, provider_cost_micros: 3000 });
    expect(await gw.getBalance('old', 'old-owner')).toEqual({ tenant_id: 'old', available: 90, reserved: 0 });
    expect(await gw.listLots({ tenantId: 'old', actorId: 'old-owner' })).toEqual([{ kind: 'purchased', remaining: 90, expires_at: null }]);
    expect(await gw.verifyLots()).toEqual([]);
  });
});
