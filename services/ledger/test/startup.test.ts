/** The ledger process starts all its timers (regression: the app ticker's dynamic import used to hang forever). */
import { spawn } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { TEST_DB } from './helpers.js';

const ok = await (async () => { try { const { freshDb } = await import('./helpers.js'); const d = await freshDb(); await d.end(); return true; } catch { return false; } })();

describe.skipIf(!ok)('ledger start-up', () => {
  it('starts the server and the app ticker', async () => {
    const child = spawn(process.execPath, ['--import', 'tsx', 'src/server.ts'], {
      env: { ...process.env, DATABASE_URL: TEST_DB, LEDGER_SHARED_SECRET: 'x'.repeat(40), PORT: '8191', APP_URL: '' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    child.stdout.on('data', (d) => { out += String(d); });
    child.stderr.on('data', (d) => { out += String(d); });
    try {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`timed out; output so far: ${out}`)), 15000);
        const check = setInterval(() => { if (out.includes('app ticker off') && out.includes('ledger listening on 8191')) { clearTimeout(timer); clearInterval(check); resolve(); } }, 100);
      });
      const res = await fetch('http://127.0.0.1:8191/health');
      expect(res.status).toBe(200);
      expect((await res.json()).data).toMatchObject({ ok: true, database: 'ok' });
    } finally {
      child.kill();
    }
  }, 20000);
});
