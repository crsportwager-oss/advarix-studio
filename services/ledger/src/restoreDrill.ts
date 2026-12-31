/**
 * Restore drill (Section 49): back up a ledger database with pg_dump, restore it into a brand-new database,
 * and prove the copy is complete: same rows and checksums in every table, and the restored copy passes
 * `verify`. The scratch database is dropped afterwards. Nothing in the source is changed.
 *
 *   DATABASE_URL=<source> npm run restore-drill
 *   DATABASE_URL=<source> npm run restore-drill -- --keep-dump ./ledger-2027-01-01.dump
 *
 * DRILL_ADMIN_URL: a connection allowed to CREATE DATABASE (defaults to DATABASE_URL).
 * PG_DOCKER_IMAGE: run pg_dump / pg_restore from this image (e.g. postgres:16) when the local client is a
 *   different major version from the server.
 */
import { execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, copyFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createPool } from './db.js';
import { verifyDatabase } from './verify.js';

/** Run pg_dump / pg_restore locally, or from a Docker image with the work folder mounted at /work. */
function pg(tool: 'pg_dump' | 'pg_restore', args: string[], work: string): void {
  const image = process.env.PG_DOCKER_IMAGE;
  if (!image) { execFileSync(tool, args, { stdio: ['ignore', 'ignore', 'inherit'] }); return; }
  const mapped = args.map((a) => a.split(work).join('/work'));
  execFileSync('docker', ['run', '--rm', '--network', 'host', '-v', `${work}:/work`, image, tool, ...mapped], { stdio: ['ignore', 'ignore', 'inherit'] });
}

/** The same server and credentials, another database name. */
export function withDatabase(url: string, name: string): string {
  const u = new URL(url);
  u.pathname = `/${name}`;
  return u.toString();
}

export interface DrillResult { ok: boolean; problems: string[]; tables: number; rows: number; dumpBytes: number; dumpSha256: string; seconds: number }

export async function restoreDrill(sourceUrl: string, opts: { adminUrl?: string; keepDump?: string } = {}): Promise<DrillResult> {
  const started = Date.now();
  const work = mkdtempSync(join(tmpdir(), 'advarix-drill-'));
  const dump = join(work, 'ledger.dump');
  const scratch = `advarix_drill_${randomBytes(4).toString('hex')}`;
  const admin = createPool(opts.adminUrl ?? sourceUrl);
  const source = createPool(sourceUrl);
  const problems: string[] = [];
  let created = false;
  try {
    const before = await verifyDatabase(source);
    if (!before.ok) problems.push(...before.problems.map((p) => `Source: ${p}`));

    pg('pg_dump', ['--format=custom', '--no-owner', '--no-privileges', `--file=${dump}`, `--dbname=${sourceUrl}`], work);
    const bytes = statSync(dump).size;
    const sha = createHash('sha256').update(readFileSync(dump)).digest('hex');
    if (opts.keepDump) copyFileSync(dump, resolve(opts.keepDump));

    await admin.query(`CREATE DATABASE ${scratch}`);
    created = true;
    const scratchUrl = withDatabase(opts.adminUrl ?? sourceUrl, scratch);
    pg('pg_restore', ['--no-owner', '--no-privileges', '--exit-on-error', `--dbname=${scratchUrl}`, dump], work);

    const copy = createPool(scratchUrl);
    try {
      const after = await verifyDatabase(copy);
      problems.push(...after.problems.map((p) => `Restored copy: ${p}`));
      // Compare with what the source holds now; a busy source can only have gained rows since the dump.
      const names = new Set([...Object.keys(before.tables), ...Object.keys(after.tables)]);
      for (const t of names) {
        const a = before.tables[t];
        const b = after.tables[t];
        if (!a || !b) problems.push(`Table ${t} is only in the ${a ? 'source' : 'restored copy'}.`);
        else if (a.rows !== b.rows || a.fingerprint !== b.fingerprint) problems.push(`Table ${t} differs (${a.rows} rows in the source, ${b.rows} restored). If the ledger was busy during the drill, run it again while it's quiet.`);
      }
      const rows = Object.values(after.tables).reduce((n, t) => n + t.rows, 0);
      return { ok: problems.length === 0, problems, tables: Object.keys(after.tables).length, rows, dumpBytes: bytes, dumpSha256: sha, seconds: Math.round((Date.now() - started) / 100) / 10 };
    } finally {
      await copy.end();
    }
  } finally {
    await source.end();
    if (created) await admin.query(`DROP DATABASE IF EXISTS ${scratch} WITH (FORCE)`).catch(() => {});
    await admin.end();
    rmSync(work, { recursive: true, force: true });
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const { values } = parseArgs({ args: process.argv.slice(2), options: { 'keep-dump': { type: 'string' } } });
  const url = process.env.DATABASE_URL;
  if (!url) { console.error('DATABASE_URL is not set'); process.exit(1); }
  restoreDrill(url, { adminUrl: process.env.DRILL_ADMIN_URL, keepDump: values['keep-dump'] })
    .then((r) => { console.log(JSON.stringify(r, null, 2)); process.exitCode = r.ok ? 0 : 1; })
    .catch((e) => { console.error(`Restore drill failed: ${String(e?.message ?? e)}`); process.exitCode = 1; });
}
