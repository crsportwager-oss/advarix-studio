/** The Base44-side helper (src/lib/ledger.server.js) talks to the real ledger server. */
import type { AddressInfo } from 'node:net';
import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript module from the Base44 app, no type declarations
import { LedgerError, callLedger, ledger } from '../../../src/lib/ledger.server.js';
import type { Db } from '../src/db.js';
import { createApp } from '../src/server.js';
import { setSecret } from './fakes/base44-runtime.js';
import { MODEL, freshDb, key, seedTenant } from './helpers.js';

const SECRET = 'base44-client-secret-at-least-32-characters';
let db: Db;
let server: Server;

beforeAll(async () => {
  db = await freshDb();
  await seedTenant(db, 't-b44', 50);
  server = createApp(db, SECRET);
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  setSecret('LEDGER_URL', `http://127.0.0.1:${(server.address() as AddressInfo).port}/`);
  setSecret('LEDGER_SHARED_SECRET', SECRET);
});
afterAll(async () => {
  await new Promise((r) => server?.close(r));
  await db?.end();
});

describe('Base44 ledger helper', () => {
  it('signs requests the ledger accepts and returns data', async () => {
    expect(await ledger.balance('t-b44', 't-b44-owner')).toEqual({ tenant_id: 't-b44', available: 50, reserved: 0 });
    const job = await ledger.estimate({
      tenantId: 't-b44', projectId: 'p', userId: 't-b44-editor', providerModelId: MODEL, unitsWorstCase: 2, unitsExpected: 2, idempotencyKey: key(),
    });
    expect((await ledger.reserve(job.id, 't-b44-editor')).state).toBe('reserved');
  });

  it('turns ledger errors into LedgerError with the charged flag', async () => {
    const job = await ledger.estimate({
      tenantId: 't-b44', projectId: 'p', userId: 't-b44-editor', providerModelId: MODEL, unitsWorstCase: 99, unitsExpected: 99, idempotencyKey: key(),
    });
    const err = await ledger.reserve(job.id, 't-b44-editor').catch((e: unknown) => e);
    expect(err).toBeInstanceOf(LedgerError);
    expect(err).toMatchObject({ code: 'INSUFFICIENT_CREDITS', charged: false });
  });

  it('is rejected when its secret does not match the ledger', async () => {
    setSecret('LEDGER_SHARED_SECRET', 'wrong-secret-wrong-secret-wrong-secret');
    await expect(callLedger('/v1/balance', { tenantId: 't-b44', actorId: 't-b44-owner' })).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
    setSecret('LEDGER_SHARED_SECRET', SECRET);
  });

  it('switches paid features off, without charging, when billing is not connected', async () => {
    setSecret('LEDGER_URL', undefined);
    await expect(callLedger('/v1/balance', {})).rejects.toMatchObject({ code: 'PROVIDER_UNAVAILABLE', charged: false });
  });
});
