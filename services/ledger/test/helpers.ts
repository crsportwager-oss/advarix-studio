import { createPool, type Db } from '../src/db.js';
import { CostGateway } from '../src/gateway.js';
import { migrate } from '../src/migrate.js';

export const TEST_DB = process.env.DATABASE_URL ?? 'postgres://postgres@localhost:5432/advarix_test';

/** Fresh, empty schema for each test file. Never point this at a real database. */
export async function freshDb(): Promise<Db> {
  if (/prod|production/i.test(TEST_DB)) throw new Error('Refusing to run tests against a production-looking DATABASE_URL');
  const db = createPool(TEST_DB);
  await db.query('DROP SCHEMA IF EXISTS public CASCADE; CREATE SCHEMA public;');
  await migrate(db);
  return db;
}

export const MODEL = 'test-image-model';
export const PRICE = 10; // credits per image

/** A tenant with one member of each role, a credit account, and a price for MODEL. */
export async function seedTenant(db: Db, tenantId: string, credits: number): Promise<void> {
  await db.query('INSERT INTO tenants (id, name) VALUES ($1, $1)', [tenantId]);
  for (const role of ['owner', 'admin', 'editor', 'reviewer', 'viewer', 'billing']) {
    await db.query('INSERT INTO memberships (tenant_id, user_id, role, team_id) VALUES ($1, $2, $3, $4)', [tenantId, `${tenantId}-${role}`, role, `${tenantId}-team`]);
  }
  await db.query('INSERT INTO credit_accounts (tenant_id) VALUES ($1)', [tenantId]);
  await db.query(
    `INSERT INTO cost_config (provider_model_id, unit, credits_per_unit, direct_cost_micros_per_unit, effective_from)
     SELECT $1, 'image', $2, 3000, now() - interval '1 day'
     WHERE NOT EXISTS (SELECT 1 FROM cost_config WHERE provider_model_id = $1)`,
    [MODEL, PRICE],
  );
  if (credits > 0) {
    await new CostGateway(db).grant({ tenantId, credits, reason: 'test_seed', key: `seed:${tenantId}`, actorId: 'system:test' });
  }
}

let n = 0;
export function key(prefix = 'k'): string {
  n += 1;
  return `${prefix}-${process.pid}-${Date.now()}-${n}`;
}
