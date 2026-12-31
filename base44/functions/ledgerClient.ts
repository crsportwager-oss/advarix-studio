/**
 * TEMPLATE — Base44 backend function helper for calling the Advarix ledger service.
 * Status: not yet verified against a real Base44 app (see docs/BASE44_LAYOUT.md).
 *
 * Base44 backend functions run on the server, so the shared secret never reaches the browser.
 * Required Base44 Secrets (names only — set the values in Base44, never in this repository):
 *   LEDGER_URL             e.g. https://ledger.example.com
 *   LEDGER_SHARED_SECRET   at least 32 random characters, same value as the ledger service
 */

async function hmacHex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(message));
  return Array.from(new Uint8Array(sig)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

export async function callLedger<T>(path: string, body: unknown, correlationId?: string): Promise<T> {
  const base = Deno.env.get('LEDGER_URL');
  const secret = Deno.env.get('LEDGER_SHARED_SECRET');
  if (!base || !secret) {
    throw new Error('The ledger service is not connected yet (LEDGER_URL / LEDGER_SHARED_SECRET missing). No credits were charged.');
  }
  const raw = JSON.stringify(body);
  const ts = String(Math.floor(Date.now() / 1000));
  const res = await fetch(base + path, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-advarix-timestamp': ts,
      'x-advarix-signature': await hmacHex(secret, `${ts}.POST.${path}.${raw}`),
      ...(correlationId ? { 'x-correlation-id': correlationId } : {}),
    },
    body: raw,
  });
  const json = await res.json();
  if (!res.ok) throw Object.assign(new Error(json?.error?.message ?? 'Ledger error'), { ledgerError: json?.error });
  return json.data as T;
}
