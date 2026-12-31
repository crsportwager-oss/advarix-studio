/**
 * Wakes the Studio app on a timer so it can do scheduled work (due-date reminder emails). Base44
 * apps can't run timers of their own, so the ledger, which already runs one, calls a public app
 * endpoint every 15 minutes. The call is signed exactly like the app's calls to the ledger:
 * hex HMAC-SHA256 of `${timestamp}.POST.${path}.${body}` with LEDGER_SHARED_SECRET.
 */
import { sign } from './signature.js';

export const TICK_PATH = '/api/public-routes/tick/reminders';
export const TICK_INTERVAL_MS = 15 * 60_000;

type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

/** The app's https origin from APP_URL, or null when it isn't set or isn't https. */
export function appOrigin(value: string | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
    if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) return null;
    return url.origin;
  } catch {
    return null;
  }
}

/** One signed call to the app. Resolves to the app's summary; never throws. */
export async function tickApp(opts: { appUrl: string; secret: string; fetchImpl?: FetchLike; nowSeconds?: number }): Promise<{ ok: boolean; status: number; summary?: unknown; error?: string }> {
  const body = '{}';
  const ts = String(opts.nowSeconds ?? Math.floor(Date.now() / 1000));
  const fetchImpl = opts.fetchImpl ?? (fetch as unknown as FetchLike);
  try {
    const res = await fetchImpl(opts.appUrl + TICK_PATH, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-advarix-timestamp': ts, 'x-advarix-signature': sign(opts.secret, ts, 'POST', TICK_PATH, body) },
      body,
      signal: AbortSignal.timeout(60_000),
    });
    const summary = await res.json().catch(() => null);
    return { ok: res.ok, status: res.status, summary };
  } catch (err) {
    return { ok: false, status: 0, error: String(err).slice(0, 200) };
  }
}

/** Start the timer if APP_URL and the shared secret are set. Returns a stop function. */
export function startAppTicker(env: { APP_URL?: string; LEDGER_SHARED_SECRET?: string }, log = (line: object) => console.log(JSON.stringify(line))): () => void {
  const appUrl = appOrigin(env.APP_URL);
  const secret = env.LEDGER_SHARED_SECRET ?? '';
  if (!appUrl || secret.length < 32) {
    log({ level: 'info', message: 'app ticker off: set APP_URL (https) and LEDGER_SHARED_SECRET to send due-date reminders' });
    return () => {};
  }
  let running = false;
  const run = async () => {
    if (running) return; // never overlap two sweeps
    running = true;
    const r = await tickApp({ appUrl, secret });
    running = false;
    if (!r.ok) log({ level: 'error', message: 'app tick failed', status: r.status, error: r.error });
    else log({ level: 'info', message: 'app tick', summary: r.summary });
  };
  const timer = setInterval(run, TICK_INTERVAL_MS);
  timer.unref();
  void run();
  return () => clearInterval(timer);
}
