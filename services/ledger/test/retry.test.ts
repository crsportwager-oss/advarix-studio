/** Retrying brief provider failures (Section 34). */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript module from the Base44 app
import { isSafeToRepeat, isTransient, withRetry } from '../../../src/lib/retry.js';

const err = (o: Record<string, unknown>) => Object.assign(new Error(String(o.message ?? 'x')), o);
function clock() {
  let t = 0;
  const waits: number[] = [];
  return { waits, now: () => t, sleep: async (ms: number) => { waits.push(ms); t += ms; }, random: () => 0.5 };
}

describe('which errors are temporary', () => {
  it('retries rate limits, server errors and dropped connections, never refusals or bad requests', () => {
    for (const e of [err({ status: 429 }), err({ status: 503 }), err({ status: 504 }), err({ code: 'ECONNRESET' }), err({ name: 'AbortError', message: 'timed out' })]) expect(isTransient(e)).toBe(true);
    for (const e of [err({ status: 400 }), err({ status: 401 }), err({ status: 404 }), err({ kind: 'policy', status: 503 }), err({ message: 'bad prompt' })]) expect(isTransient(e)).toBe(false);
  });
  it('repeats a paid call only when it clearly was not carried out', () => {
    for (const e of [err({ status: 429 }), err({ status: 502 }), err({ status: 503 }), err({ code: 'ECONNREFUSED' }), err({ code: 'ENOTFOUND' })]) expect(isSafeToRepeat(e)).toBe(true);
    for (const e of [err({ status: 500 }), err({ status: 504 }), err({ code: 'ETIMEDOUT' }), err({ name: 'AbortError', message: 'timed out' }), err({ code: 'ECONNRESET' }), err({ kind: 'policy', status: 429 })]) expect(isSafeToRepeat(e)).toBe(false);
  });
});

describe('withRetry', () => {
  it('succeeds on a later try after waiting, with jitter around the base delay', async () => {
    const c = clock();
    let n = 0;
    const r = await withRetry(async () => { n += 1; if (n < 3) throw err({ status: 503 }); return 'ok'; }, c);
    expect(r).toBe('ok');
    expect(n).toBe(3);
    expect(c.waits).toEqual([1500, 4000]);
  });
  it('stops at once on an error that is not temporary', async () => {
    const c = clock();
    let n = 0;
    await expect(withRetry(async () => { n += 1; throw err({ status: 400, message: 'bad' }); }, c)).rejects.toThrow('bad');
    expect(n).toBe(1);
    expect(c.waits).toEqual([]);
  });
  it('gives up after the last try, and never starts a try the time budget cannot cover', async () => {
    const c = clock();
    let n = 0;
    await expect(withRetry(async () => { n += 1; throw err({ status: 503, message: 'down' }); }, { ...c, attempts: 3 })).rejects.toThrow('down');
    expect(n).toBe(3);
    const slow = clock();
    let m = 0;
    await expect(withRetry(async () => { m += 1; slow.waits.push(0); throw err({ status: 503 }); }, { ...slow, budgetMs: 1000 })).rejects.toBeTruthy();
    expect(m).toBe(1);
  });
  it('reports each retry', async () => {
    const c = clock();
    const seen: number[] = [];
    let n = 0;
    await withRetry(async () => { n += 1; if (n === 1) throw err({ status: 429 }); return 1; }, { ...c, onRetry: (a: number) => seen.push(a) });
    expect(seen).toEqual([1]);
  });
});

describe('image adapter', () => {
  it('retries generation only with the strict rule, and the download separately', () => {
    const src = readFileSync('../../src/lib/providers/base44-image.server.js', 'utf8');
    expect(src).toMatch(/GenerateImage\([\s\S]*?isSafeToRepeat\(error\)/);
    expect(src).not.toMatch(/isTransient/);
    expect(src).toMatch(/withRetry\(async \(\) => \{\s*const r = await fetch\(result\.url/);
  });
});

describe('image adapter with a fake image service', () => {
  const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, ...new Array(48).fill(0)]);
  const ctx = (generate: () => Promise<unknown>) => ({ getBase44: () => ({ asServiceRole: { integrations: { Core: { GenerateImage: generate } } } }) });
  const job = { id: 'j', state: 'running' };

  it('tries again after "temporarily unavailable" and delivers one image', async () => {
    // @ts-expect-error plain JavaScript module from the Base44 app
    const { generateImage } = await import('../../../src/lib/providers/base44-image.server.js');
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async () => new Response(PNG)) as typeof fetch;
    let calls = 0;
    try {
      const out = await generateImage(ctx(async () => { calls += 1; if (calls === 1) throw err({ status: 503, message: 'unavailable' }); return { url: 'https://files.example/x.png' }; }), job, { prompt: 'p' });
      expect(out.mime).toBe('image/png');
      expect(calls).toBe(2);
    } finally {
      globalThis.fetch = realFetch;
    }
  }, 10_000);

  it("doesn't repeat a generation that timed out, and reports a technical failure", async () => {
    // @ts-expect-error plain JavaScript module from the Base44 app
    const { generateImage } = await import('../../../src/lib/providers/base44-image.server.js');
    let calls = 0;
    await expect(generateImage(ctx(async () => { calls += 1; throw err({ status: 504, message: 'gateway timeout' }); }), job, { prompt: 'p' })).rejects.toMatchObject({ kind: 'technical' });
    expect(calls).toBe(1);
  });
});
