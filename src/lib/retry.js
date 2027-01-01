// Retrying brief provider failures (Section 34). Pure: the caller passes the clock and sleep.

// Three tries: at most two automatic retries per call, never charged (pricing v2.1, Section 27).
export const RETRY = { attempts: 3, delaysMs: [1500, 4000], budgetMs: 60_000 };

/**
 * Whether an error from the image service looks temporary: rate limiting, a server error, a timeout
 * or a dropped connection. Refusals and bad requests are never retried.
 */
export function isTransient(error) {
  if (error?.kind === "policy") return false;
  const status = Number(error?.status ?? error?.response?.status ?? 0);
  if (status === 408 || status === 425 || status === 429 || (status >= 500 && status <= 599)) return true;
  if (status >= 400 && status < 500) return false;
  const text = `${error?.code ?? ""} ${error?.name ?? ""} ${error?.message ?? ""}`;
  return /ECONNRESET|ECONNREFUSED|ETIMEDOUT|EAI_AGAIN|ENOTFOUND|socket hang up|network|timeout|timed out|AbortError|fetch failed/i.test(text);
}

/**
 * Runs fn up to `attempts` times while errors are transient, waiting between tries (with a little jitter),
 * and never starting a try that the remaining time budget can't cover. Rethrows the last error.
 * onRetry(attempt, error) is told about each retry (for counts in logs, never content).
 */
export async function withRetry(fn, { attempts = RETRY.attempts, delaysMs = RETRY.delaysMs, budgetMs = RETRY.budgetMs, retryable = isTransient, now = Date.now, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), random = Math.random, onRetry = () => {} } = {}) {
  const started = now();
  let last;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await fn(attempt);
    } catch (error) {
      last = error;
      if (attempt === attempts || !retryable(error)) throw error;
      const wait = Math.round((delaysMs[Math.min(attempt - 1, delaysMs.length - 1)] ?? 1000) * (0.8 + random() * 0.4));
      if (now() - started + wait >= budgetMs) throw error;
      onRetry(attempt, error);
      await sleep(wait);
    }
  }
  throw last;
}

/**
 * Stricter, for a call that costs money when it succeeds (generating an image): retry only when the
 * request clearly wasn't carried out — rate limited, the service saying it's temporarily unavailable,
 * or a connection that never reached it. A timeout or other server error might have made an image we
 * never received, so it isn't repeated.
 */
export function isSafeToRepeat(error) {
  if (error?.kind === "policy") return false;
  const status = Number(error?.status ?? error?.response?.status ?? 0);
  if (status) return status === 429 || status === 502 || status === 503;
  return /ECONNREFUSED|EAI_AGAIN|ENOTFOUND/i.test(`${error?.code ?? ""} ${error?.message ?? ""}`);
}

