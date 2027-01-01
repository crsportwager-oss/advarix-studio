/** The Runway client against a fake Runway: requests, statuses, refusals, retries and the download limit. */
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript module from the Base44 app
import { RUNWAY, runwayClient } from '../../../src/lib/providers/runway-client.js';

type Call = { url: string; method: string; headers: Record<string, string>; body: Record<string, unknown> | null };
function fake(answers: Array<(c: Call) => Response>) {
  const calls: Call[] = [];
  const fetchFn = async (url: string, init: RequestInit = {}) => {
    const c = { url, method: init.method ?? 'GET', headers: (init.headers ?? {}) as Record<string, string>, body: init.body ? JSON.parse(String(init.body)) : null };
    calls.push(c);
    const next = answers.shift();
    if (!next) throw new Error('unexpected call');
    return next(c);
  };
  return { calls, client: runwayClient({ apiKey: 'key_'.padEnd(40, 'x'), fetchFn, sleep: async () => {}, now: () => 0 }) };
}
const json = (status: number, body: unknown) => () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('starting', () => {
  it('sends text-only jobs to text_to_video with the key, version, model, shape and length', async () => {
    const { calls, client } = fake([json(200, { id: 'task-1' })]);
    expect(await client.start({ prompt: 'A bottle', seconds: 5, ratio: 'portrait' })).toBe('task-1');
    expect(calls[0]!.url).toBe(`${RUNWAY.base}/v1/text_to_video`);
    expect(calls[0]!.method).toBe('POST');
    expect(calls[0]!.headers.Authorization).toMatch(/^Bearer key_/);
    expect(calls[0]!.headers['X-Runway-Version']).toBe(RUNWAY.version);
    expect(calls[0]!.body).toEqual({ model: RUNWAY.model, promptText: 'A bottle', ratio: RUNWAY.ratios.portrait, duration: 5 });
  });
  it('sends jobs with a start image to image_to_video', async () => {
    const { calls, client } = fake([json(200, { id: 'task-2' })]);
    await client.start({ prompt: 'Bring it to life', imageUrl: 'https://files.example/a.png', seconds: 10, ratio: 'landscape' });
    expect(calls[0]!.url).toBe(`${RUNWAY.base}/v1/image_to_video`);
    expect(calls[0]!.body).toMatchObject({ promptImage: 'https://files.example/a.png', duration: 10, ratio: RUNWAY.ratios.landscape });
  });
  it('tries again when Runway is busy, but never repeats a start that timed out', async () => {
    const busy = fake([json(429, { error: 'Too many requests' }), json(200, { id: 'task-3' })]);
    expect(await busy.client.start({ prompt: 'x y z', seconds: 5, ratio: 'landscape' })).toBe('task-3');
    expect(busy.calls).toHaveLength(2);
    const slow = fake([json(504, { error: 'Gateway timeout' })]);
    await expect(slow.client.start({ prompt: 'x y z', seconds: 5, ratio: 'landscape' })).rejects.toMatchObject({ kind: 'technical', status: 504 });
    expect(slow.calls).toHaveLength(1);
  });
  it('treats a content refusal as policy, without retrying', async () => {
    const { calls, client } = fake([json(400, { error: 'Prompt failed content moderation' })]);
    await expect(client.start({ prompt: 'x y z', seconds: 5, ratio: 'landscape' })).rejects.toMatchObject({ kind: 'policy' });
    expect(calls).toHaveLength(1);
  });
  it('refuses to run without a key', () => {
    expect(() => runwayClient({ apiKey: '' })).toThrow(/isn't set up/);
  });
});

describe('checking', () => {
  it('maps Runway statuses to working, done and failed', async () => {
    const { client } = fake([
      json(200, { status: 'PENDING' }), json(200, { status: 'THROTTLED' }), json(200, { status: 'RUNNING', progress: 0.4 }),
      json(200, { status: 'SUCCEEDED', output: ['https://files.example/v.mp4'] }),
      json(200, { status: 'FAILED', failureCode: 'SAFETY.INPUT.TEXT', failure: 'blocked' }),
      json(200, { status: 'FAILED', failureCode: 'INTERNAL', failure: 'oops' }),
      json(200, { status: 'CANCELLED' }),
      json(200, { status: 'SUCCEEDED', output: [] }),
    ]);
    for (let i = 0; i < 3; i += 1) expect(await client.check('t')).toEqual({ state: 'working' });
    expect(await client.check('t')).toEqual({ state: 'done', url: 'https://files.example/v.mp4' });
    expect(await client.check('t')).toMatchObject({ state: 'failed', kind: 'policy' });
    expect(await client.check('t')).toMatchObject({ state: 'failed', kind: 'technical' });
    expect(await client.check('t')).toMatchObject({ state: 'failed', kind: 'technical' });
    expect(await client.check('t')).toMatchObject({ state: 'failed', kind: 'technical' });
  });
  it('asks for the task by id, retrying a brief outage', async () => {
    const { calls, client } = fake([json(503, {}), json(200, { status: 'RUNNING' })]);
    await client.check('task/1');
    expect(calls.map((c) => c.url)).toEqual([`${RUNWAY.base}/v1/tasks/task%2F1`, `${RUNWAY.base}/v1/tasks/task%2F1`]);
  });
  it('cancels with DELETE and ignores errors', async () => {
    const { calls, client } = fake([json(500, {})]);
    await client.cancel('t9');
    expect(calls[0]).toMatchObject({ method: 'DELETE', url: `${RUNWAY.base}/v1/tasks/t9` });
  });
});

describe('downloading', () => {
  it('returns the bytes of a finished video', async () => {
    const { client } = fake([() => new Response(new Uint8Array([1, 2, 3]))]);
    expect(new Uint8Array(await client.download('https://files.example/v.mp4'))).toEqual(new Uint8Array([1, 2, 3]));
  });
  it('refuses a video over the size limit, declared or not, and links that aren\'t https', async () => {
    const declared = fake([() => new Response('x', { headers: { 'content-length': String(RUNWAY.maxVideoBytes + 1) } })]);
    await expect(declared.client.download('https://x/v.mp4')).rejects.toThrow('too large');
    const chunk = new Uint8Array(1024 * 1024);
    let sent = 0;
    const stream = new ReadableStream<Uint8Array>({ pull(c) { if (sent++ < 60) c.enqueue(chunk); else c.close(); } });
    const undeclared = fake([() => new Response(stream)]);
    await expect(undeclared.client.download('https://x/v.mp4')).rejects.toThrow('too large');
    expect(sent).toBeLessThan(60);
    await expect(fake([]).client.download('http://x/v.mp4')).rejects.toThrow(/secure/);
  });
});
