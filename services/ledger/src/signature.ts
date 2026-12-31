/**
 * Request signing shared by the server (checks the app's calls) and the app ticker (signs calls to the app):
 * hex HMAC-SHA256 of `${timestamp}.${method}.${path}.${body}` with LEDGER_SHARED_SECRET.
 * Its own module so neither imports the other.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';

const MAX_SKEW_SECONDS = 300;

export function sign(secret: string, timestamp: string, method: string, path: string, body: string): string {
  return createHmac('sha256', secret).update(`${timestamp}.${method}.${path}.${body}`).digest('hex');
}

export function verifySignature(secret: string, req: { method: string; path: string; body: string; timestamp?: string; signature?: string }, nowSeconds = Math.floor(Date.now() / 1000)): boolean {
  if (!req.timestamp || !req.signature) return false;
  const ts = Number(req.timestamp);
  if (!Number.isFinite(ts) || Math.abs(nowSeconds - ts) > MAX_SKEW_SECONDS) return false;
  const expected = Buffer.from(sign(secret, req.timestamp, req.method, req.path, req.body), 'hex');
  const given = Buffer.from(req.signature, 'hex');
  return expected.length === given.length && timingSafeEqual(expected, given);
}
