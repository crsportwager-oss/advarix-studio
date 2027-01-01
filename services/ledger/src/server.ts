/**
 * HTTP interface for the cost gateway. Base44 backend functions call this service;
 * browsers never do. Every request must carry an HMAC signature made with a shared
 * secret (LEDGER_SHARED_SECRET), so only our own backend can move credits.
 *
 * Signature: hex HMAC-SHA256 of `${timestamp}.${method}.${path}.${body}`
 * Headers:   x-advarix-timestamp (unix seconds), x-advarix-signature, x-correlation-id (optional)
 */
import { randomUUID } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { fileURLToPath } from 'node:url';
import { createPool, type Db } from './db.js';
import { AdvarixError, toAdvarixError } from './errors.js';
import { adminSetBreaker, claimBreakerAlerts, listBreakers } from './breakerWatch.js';
import { CostGateway } from './gateway.js';
import { sign, verifySignature } from './signature.js';
import { startAppTicker } from './appTicker.js';

// Kept here for callers that import them from the server.
export { sign, verifySignature };

const MAX_BODY_BYTES = 64 * 1024;


async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size > MAX_BODY_BYTES) throw new AdvarixError('VALIDATION_FAILED', 'Request body is too large.');
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function send(res: ServerResponse, status: number, body: unknown, correlationId: string): void {
  res.writeHead(status, { 'content-type': 'application/json', 'x-correlation-id': correlationId });
  res.end(JSON.stringify(body));
}

type Handler = (gw: CostGateway, params: Record<string, string>, body: any) => Promise<unknown>;

const routes: Array<{ method: string; pattern: RegExp; keys: string[]; handler: Handler }> = [];
function route(method: string, path: string, handler: Handler): void {
  const keys: string[] = [];
  const pattern = new RegExp('^' + path.replace(/:(\w+)/g, (_m, k: string) => { keys.push(k); return '([^/]+)'; }) + '$');
  routes.push({ method, pattern, keys, handler });
}

/**
 * Unsigned health check for the host and the app's setup page: says whether the database answers and
 * which migration it's on. Nothing secret. 503 when the database doesn't answer, so hosts restart or alert.
 */
export async function health(db: Db): Promise<{ status: number; body: { ok: boolean; database: 'ok' | 'unreachable'; schema: string | null; version: string } }> {
  try {
    const r = await Promise.race([
      db.query<{ version: string }>('SELECT version FROM schema_migrations ORDER BY version DESC LIMIT 1'),
      new Promise<never>((_r, reject) => setTimeout(() => reject(new Error('timeout')), 3000).unref()),
    ]);
    return { status: 200, body: { ok: true, database: 'ok', schema: r.rows[0]?.version ?? null, version: VERSION } };
  } catch {
    return { status: 503, body: { ok: false, database: 'unreachable', schema: null, version: VERSION } };
  }
}
const VERSION = '0.1.0';
route('POST', '/v1/balance', async (gw, _p, b) => gw.getBalance(b.tenantId, b.actorId));
route('POST', '/v1/jobs/estimate', async (gw, _p, b) => gw.estimate(b));
route('POST', '/v1/jobs/:id/reserve', async (gw, p, b) => gw.reserve(p.id!, b.actorId));
route('POST', '/v1/jobs/:id/queued', async (gw, p, b) => gw.markQueued(p.id!, 'system:queue', { exclusive: b.exclusive === true }));
route('POST', '/v1/jobs/:id/running', async (gw, p) => gw.markRunning(p.id!));
route('POST', '/v1/jobs/:id/complete', async (gw, p, b) => gw.complete(p.id!, b));
route('POST', '/v1/jobs/:id/partial', async (gw, p, b) => gw.completePartial(p.id!, b));
route('POST', '/v1/jobs/:id/fail-technical', async (gw, p, b) => gw.failTechnical(p.id!, b));
route('POST', '/v1/jobs/:id/fail-policy', async (gw, p, b) => gw.failPolicy(p.id!, b));
route('POST', '/v1/jobs/:id/cancel', async (gw, p, b) => gw.cancel(p.id!, b));
route('POST', '/v1/jobs/:id/restore', async (gw, p, b) => gw.restore(p.id!, b));
route('POST', '/v1/jobs/:id/overrun', async (gw, p, b) => gw.approveOverrun(p.id!, b));
route('POST', '/v1/payments/credit', async (gw, _p, b) => gw.creditFromPayment(b));
route('POST', '/v1/payments/reverse', async (gw, _p, b) => gw.reversePayment(b));
route('POST', '/v1/payments/usage', async (gw, _p, b) => gw.paymentUsage(b));
route('POST', '/v1/tenants', async (gw, _p, b) => gw.upsertTenant(b));
route('POST', '/v1/tenants/erase', async (gw, _p, b) => gw.eraseTenant(b));
route('POST', '/v1/people/erase', async (gw, _p, b) => gw.erasePerson(b));
route('POST', '/v1/memberships', async (gw, _p, b) => { await gw.upsertMembership(b); return { ok: true }; });
route('POST', '/v1/ledger/entries', async (gw, _p, b) => gw.listEntries(b));
route('POST', '/v1/prices', async (gw, _p, b) => gw.listPrices(b));
// Pricing registry (Section 21). Trusted calls: the app checks the caller is a platform admin first.
route('POST', '/v1/registry/list', async (gw) => ({ entries: await gw.listRegistry(), alerts: await gw.registryAlerts(), scheduled: await gw.listScheduled() }));
route('POST', '/v1/registry/history', async (gw, _p, b) => ({ entries: await gw.priceHistory(b) }));
route('POST', '/v1/registry/set', async (gw, _p, b) => gw.setPrice(b));
route('POST', '/v1/registry/rollback', async (gw, _p, b) => gw.rollbackPrice(b));
// Credits by type and expiry date (Section 25), and grants of subscription or promotional credits.
route('POST', '/v1/credits/lots', async (gw, _p, b) => ({ lots: await gw.listLots(b) }));
route('POST', '/v1/credits/project-spend', async (gw, _p, b) => ({ projects: await gw.projectSpend(b) }));
route('POST', '/v1/analytics/profitability', async (gw, _p, b) => gw.profitability(b));
route('POST', '/v1/credits/grant', async (gw, _p, b) => gw.grant(b));
route('POST', '/v1/prices/check-credit-price', async (gw, _p, b) => gw.checkCreditPrice(b));
route('POST', '/v1/budgets', async (gw, _p, b) => gw.upsertBudgetLimit(b));
route('POST', '/v1/audit/list', async (gw, _p, b) => gw.listAudit(b));
route('POST', '/v1/budgets/list', async (gw, _p, b) => gw.listBudgets(b));
route('POST', '/v1/jobs/list', async (gw, _p, b) => gw.listJobs(b));
route('POST', '/v1/jobs/get', async (gw, _p, b) => gw.getTenantJob(b));
// Section 36: platform admins see and change circuit breakers; the app claims new automatic trips to alert them.
route('POST', '/v1/breakers/list', async (gw, _p, b) => listBreakers(gw.db, typeof b.limit === 'number' ? b.limit : 50));
route('POST', '/v1/breakers/set', async (gw, _p, b) => adminSetBreaker(gw, b));
route('POST', '/v1/breakers/alerts/claim', async (gw) => ({ alerts: await claimBreakerAlerts(gw.db) }));

export function createApp(db: Db, secret: string) {
  if (!secret || secret.length < 32) throw new Error('LEDGER_SHARED_SECRET must be at least 32 characters');
  const gw = new CostGateway(db);
  return createServer(async (req, res) => {
    const correlationId = (req.headers['x-correlation-id'] as string) || `req_${randomUUID()}`;
    try {
      const url = new URL(req.url ?? '/', 'http://localhost');
      const method = req.method ?? 'GET';
      const body = await readBody(req);
      if (url.pathname === '/health' && method === 'GET') {
        const h = await health(db);
        send(res, h.status, { data: h.body }, correlationId);
        return;
      }
      if (url.pathname !== '/health') {
        const ok = verifySignature(secret, {
          method, path: url.pathname, body,
          timestamp: req.headers['x-advarix-timestamp'] as string | undefined,
          signature: req.headers['x-advarix-signature'] as string | undefined,
        });
        if (!ok) throw new AdvarixError('UNAUTHENTICATED', 'Missing or invalid request signature.');
      }
      const match = routes.find((r) => r.method === method && r.pattern.test(url.pathname));
      if (!match) throw new AdvarixError('NOT_FOUND', 'Route not found.');
      const values = match.pattern.exec(url.pathname)!.slice(1);
      const params = Object.fromEntries(match.keys.map((k, i) => [k, decodeURIComponent(values[i]!)]));
      let parsed: unknown = {};
      if (body) {
        try { parsed = JSON.parse(body); } catch { throw new AdvarixError('VALIDATION_FAILED', 'Body must be valid JSON.'); }
      }
      const result = await match.handler(gw, params, parsed);
      send(res, 200, { data: result }, correlationId);
    } catch (err) {
      const e = toAdvarixError(err);
      if (e.code === 'INTERNAL_ERROR') console.error(JSON.stringify({ level: 'error', correlationId, message: String(err) }));
      send(res, e.httpStatus, e.toBody(correlationId), correlationId);
    }
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const port = Number(process.env.PORT ?? 8080);
  const db = createPool();
  createApp(db, process.env.LEDGER_SHARED_SECRET ?? '').listen(port, () => {
    console.log(JSON.stringify({ level: 'info', message: `ledger listening on ${port}` }));
  });
  // Refund jobs that passed their deadline (a worker crashed or a request was cut off), once a minute.
  const gw = new CostGateway(db);
  setInterval(() => {
    gw.reconcileStuckJobs()
      .then((ids) => { if (ids.length) console.log(JSON.stringify({ level: 'warn', message: 'reconciled stuck jobs', ids })); })
      .catch((err) => console.error(JSON.stringify({ level: 'error', message: `reconciliation failed: ${String(err)}` })));
  }, 60_000).unref();
  // Expire credits whose date has passed (Section 25), once a minute. Reservations also expire first.
  setInterval(() => {
    gw.expireCredits()
      .then((r) => { if (r.credits) console.log(JSON.stringify({ level: 'info', message: 'expired credits', ...r })); })
      .catch((err) => console.error(JSON.stringify({ level: 'error', message: `credit expiry failed: ${String(err)}` })));
  }, 60_000).unref();
  // Trip circuit breakers on failure and spending spikes, once a minute (Section 36).
  const { watchBreakers, watchConfig } = await import('./breakerWatch.js');
  const watch = watchConfig();
  setInterval(() => {
    watchBreakers(db, gw, { config: watch })
      .then((r) => { if (r.opened.length || r.halfOpened.length || r.closed.length) console.log(JSON.stringify({ level: 'warn', message: 'circuit breakers changed', ...r })); })
      .catch((err) => console.error(JSON.stringify({ level: 'error', message: `breaker watch failed: ${String(err)}` })));
  }, 60_000).unref();
  // Wake the Studio app every 15 minutes for due-date reminder emails (needs APP_URL).
  // (A static import: appTicker used to import server.js, and a dynamic import from here never resolved.)
  startAppTicker(process.env);
}
