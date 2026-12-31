/**
 * Check a ledger database (Section 49): newest migration applied, append-only guards in place, and every
 * stored balance equal to a replay of the ledger. Prints counts and fingerprints only, never row contents.
 *
 *   DATABASE_URL=... npm run verify
 *
 * Exits 1 if anything is wrong. Run it after any restore, before pointing the ledger at the database.
 */
import { readdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPool, type Db } from './db.js';
import { CostGateway } from './gateway.js';

const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');
export const APPEND_ONLY = ['ledger_entries', 'audit_events', 'job_transitions'];

export interface Verification {
  ok: boolean;
  problems: string[];
  schema: string | null;
  tables: Record<string, { rows: number; fingerprint: string }>;
}

/** Row count and an order-independent checksum of every row, per table: equal between two copies only if their data is. */
export async function fingerprints(db: Db): Promise<Verification['tables']> {
  const names = (await db.query<{ t: string }>(
    `SELECT table_name AS t FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' ORDER BY 1`,
  )).rows.map((r) => r.t);
  const out: Verification['tables'] = {};
  for (const t of names) {
    const r = await db.query<{ n: string; h: string | null }>(
      `SELECT count(*) AS n, md5(coalesce(string_agg(md5(x::text), '' ORDER BY md5(x::text)), '')) AS h FROM "${t.replace(/"/g, '""')}" x`,
    );
    out[t] = { rows: Number(r.rows[0]!.n), fingerprint: r.rows[0]!.h ?? '' };
  }
  return out;
}

export async function verifyDatabase(db: Db): Promise<Verification> {
  const problems: string[] = [];
  const newest = readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql')).sort().at(-1) ?? null;
  let schema: string | null = null;
  try {
    schema = (await db.query<{ v: string }>('SELECT max(version) AS v FROM schema_migrations')).rows[0]?.v ?? null;
  } catch {
    problems.push('No schema_migrations table: this is not a ledger database, or the restore is incomplete.');
  }
  if (schema !== newest) problems.push(`Schema is on ${schema ?? 'nothing'}; the newest migration is ${newest}. Start the ledger once to apply migrations, then verify again.`);
  for (const table of APPEND_ONLY) {
    const t = await db.query(`SELECT 1 FROM pg_trigger WHERE tgname = $1 AND NOT tgisinternal AND tgenabled <> 'D'`, [`${table}_append_only`]);
    if (!t.rowCount) problems.push(`The append-only guard on ${table} is missing or disabled.`);
  }
  if (!problems.some((p) => p.startsWith('No schema_migrations'))) {
    const mismatches = await new CostGateway(db).verifyLedger();
    if (mismatches.length) problems.push(`${mismatches.length} workspace balance(s) don't match their ledger entries.`);
  }
  const tables = problems.some((p) => p.startsWith('No schema_migrations')) ? {} : await fingerprints(db);
  return { ok: problems.length === 0, problems, schema, tables };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const db = createPool();
  verifyDatabase(db)
    .then((v) => {
      console.log(JSON.stringify({ ok: v.ok, problems: v.problems, schema: v.schema, rows: Object.fromEntries(Object.entries(v.tables).map(([k, x]) => [k, x.rows])) }, null, 2));
      process.exitCode = v.ok ? 0 : 1;
    })
    .catch((e) => { console.error(String(e?.message ?? e)); process.exitCode = 1; })
    .finally(() => db.end());
}
