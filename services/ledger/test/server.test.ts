/** The ledger HTTP service: signatures, error format, and an end-to-end job over HTTP. */
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '../src/db.js';
import { createApp, sign, verifySignature } from '../src/server.js';
import { MODEL, freshDb, key, seedTenant } from './helpers.js';

const SECRET = 'test-secret-that-is-at-least-32-characters-long';
let db: Db;
let server: Server;
let base: string;

beforeAll(async () => {
  db = await freshDb();
  await seedTenant(db, 't-http', 100);
  server = createApp(db, SECRET);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  await new Promise((r) => server?.close(r));
  await db?.end();
});

async function call(path: string, body: unknown, opts: { secret?: string; ts?: number } = {}) {
  const raw = JSON.stringify(body);
  const ts = String(opts.ts ?? Math.floor(Date.now() / 1000));
  const res = await fetch(base + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-advarix-timestamp': ts, 'x-advarix-signature': sign(opts.secret ?? SECRET, ts, 'POST', path, raw), 'x-correlation-id': 'corr-test' },
    body: raw,
  });
  return { status: res.status, json: (await res.json()) as any };
}

describe('ledger HTTP service', () => {
  it('rejects unsigned, wrongly signed and stale requests', async () => {
    const unsigned = await fetch(base + '/v1/balance', { method: 'POST', body: '{}' });
    expect(unsigned.status).toBe(401);
    expect((await call('/v1/balance', { tenantId: 't-http', actorId: 't-http-owner' }, { secret: 'x'.repeat(40) })).status).toBe(401);
    expect((await call('/v1/balance', { tenantId: 't-http', actorId: 't-http-owner' }, { ts: Math.floor(Date.now() / 1000) - 3600 })).status).toBe(401);
  });

  it('verifySignature uses the exact method, path and body', () => {
    const ts = String(Math.floor(Date.now() / 1000));
    const sig = sign(SECRET, ts, 'POST', '/a', '{}');
    expect(verifySignature(SECRET, { method: 'POST', path: '/a', body: '{}', timestamp: ts, signature: sig })).toBe(true);
    expect(verifySignature(SECRET, { method: 'POST', path: '/b', body: '{}', timestamp: ts, signature: sig })).toBe(false);
    expect(verifySignature(SECRET, { method: 'POST', path: '/a', body: '{"x":1}', timestamp: ts, signature: sig })).toBe(false);
  });

  it('runs a job end to end and returns Appendix F errors', async () => {
    const est = await call('/v1/jobs/estimate', {
      tenantId: 't-http', projectId: 'p', userId: 't-http-editor', providerModelId: MODEL, unitsWorstCase: 3, unitsExpected: 2, idempotencyKey: key(),
    });
    expect(est.status).toBe(200);
    const id = est.json.data.id;
    expect((await call(`/v1/jobs/${id}/reserve`, { actorId: 't-http-editor' })).json.data.state).toBe('reserved');
    await call(`/v1/jobs/${id}/queued`, {});
    await call(`/v1/jobs/${id}/running`, {});
    const done = await call(`/v1/jobs/${id}/complete`, { unitsUsed: 2, providerEventId: 'evt-http' });
    expect(done.json.data).toMatchObject({ state: 'succeeded', consumed_credits: 20 });

    const big = await call('/v1/jobs/estimate', {
      tenantId: 't-http', projectId: 'p', userId: 't-http-editor', providerModelId: MODEL, unitsWorstCase: 50, unitsExpected: 50, idempotencyKey: key(),
    });
    const denied = await call(`/v1/jobs/${big.json.data.id}/reserve`, { actorId: 't-http-editor' });
    expect(denied.status).toBe(402);
    expect(denied.json).toEqual({
      error: {
        code: 'INSUFFICIENT_CREDITS', message: 'This job needs up to 500 credits. Your balance is 80.', charged: false, retryable: false,
        correlation_id: 'corr-test', details: { needed: 500, available: 80 },
      },
    });
  });

  it('returns NOT_FOUND for unknown routes and VALIDATION_FAILED for bad JSON', async () => {
    expect((await call('/v1/nope', {})).json.error.code).toBe('NOT_FOUND');
    const ts = String(Math.floor(Date.now() / 1000));
    const res = await fetch(base + '/v1/balance', {
      method: 'POST', body: '{bad', headers: { 'x-advarix-timestamp': ts, 'x-advarix-signature': sign(SECRET, ts, 'POST', '/v1/balance', '{bad') },
    });
    expect(((await res.json()) as any).error.code).toBe('VALIDATION_FAILED');
  });
});
