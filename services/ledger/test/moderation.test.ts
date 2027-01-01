/** Image and text moderation (Section 30): the OpenAI client against a fake fetch, and what Studio does with the answer. */
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript module from the Base44 app
import { MODERATION, moderationClient, toBase64 } from '../../../src/lib/providers/openai-moderation.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { SCREEN_MESSAGES, ScreenError, screenImage, screenText } from '../../../src/lib/moderation.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { failureReport } from '../../../src/lib/failures.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { runAndSettle } from '../../../src/lib/job-runner.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { setupChecklist } from '../../../src/lib/setup-status.js';

type Rec = Record<string, any>;
const KEY = 'sk-test-0123456789abcdefghijklmnop';
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]).buffer;

function result(flags: Rec = {}) {
  return { flagged: Object.values(flags).some(Boolean), categories: { sexual: false, 'sexual/minors': false, violence: false, ...flags }, category_scores: {}, category_applied_input_types: {} };
}
function fakeFetch(answers: Array<Rec | number>) {
  const calls: Rec[] = [];
  const fetchFn = async (url: string, init: Rec) => {
    calls.push({ url, headers: init.headers, body: JSON.parse(init.body) });
    const a = answers.shift();
    if (typeof a === 'number') return new Response(JSON.stringify({ error: { message: 'x' } }), { status: a });
    return new Response(JSON.stringify({ id: 'modr-1', model: 'omni-moderation-latest', results: [a] }), { status: 200 });
  };
  return { calls, fetchFn };
}
const quiet = { warn: () => {}, error: () => {} };
const noWait = { sleep: async () => {} };

describe('OpenAI moderation client', () => {
  it('sends the image as a base64 data URL to omni-moderation-latest with the key, and blocks sexual images', async () => {
    const { calls, fetchFn } = fakeFetch([result({ sexual: true })]);
    const verdict = await moderationClient({ apiKey: KEY, fetchFn }).checkImage({ bytes: PNG, mime: 'image/png' });
    expect(verdict).toEqual({ blocked: true, categories: ['sexual'] });
    expect(calls[0]).toMatchObject({ url: MODERATION.url, headers: { Authorization: `Bearer ${KEY}` } });
    expect(calls[0]!.body).toEqual({ model: 'omni-moderation-latest', input: [{ type: 'image_url', image_url: { url: `data:image/png;base64,${toBase64(PNG)}` } }] });
  });

  it('lets other categories through on images, and blocks sexual content involving minors in text', async () => {
    const { fetchFn } = fakeFetch([result({ violence: true }), result({ 'sexual/minors': true }), result({ sexual: true })]);
    const client = moderationClient({ apiKey: KEY, fetchFn });
    expect(await client.checkImage({ bytes: PNG, mime: 'image/png' })).toEqual({ blocked: false, categories: [] });
    expect(await client.checkText('x')).toEqual({ blocked: true, categories: ['sexual/minors'] });
    expect(await client.checkText('adult text')).toEqual({ blocked: false, categories: [] }); // adult text alone is left to the word check and providers
  });

  it('runs the CSAM model too once switched on', async () => {
    const { calls, fetchFn } = fakeFetch([result(), { flagged: true, categories: { 'likely-csam': false, 'likely-csam/gen-ai': true } }]);
    const verdict = await moderationClient({ apiKey: KEY, csam: true, fetchFn }).checkImage({ bytes: PNG, mime: 'image/png' });
    expect(verdict).toEqual({ blocked: true, categories: ['likely-csam/gen-ai'] });
    expect(calls.map((c) => c.body.model)).toEqual(['omni-moderation-latest', 'omni-moderation-csam-latest']);
  });

  it('retries a busy service, gives up on refusals and on images over the limit, and needs a key', async () => {
    const busy = fakeFetch([429, 503, result()]);
    expect((await moderationClient({ apiKey: KEY, fetchFn: busy.fetchFn, ...noWait }).checkImage({ bytes: PNG, mime: 'image/png' })).blocked).toBe(false);
    expect(busy.calls).toHaveLength(3);
    const refused = fakeFetch([401]);
    await expect(moderationClient({ apiKey: KEY, fetchFn: refused.fetchFn, ...noWait }).checkText('x')).rejects.toMatchObject({ status: 401 });
    expect(refused.calls).toHaveLength(1);
    const big = fakeFetch([]);
    await expect(moderationClient({ apiKey: KEY, fetchFn: big.fetchFn }).checkImage({ bytes: new ArrayBuffer(MODERATION.maxImageBytes + 1), mime: 'image/png' })).rejects.toMatchObject({ status: 413 });
    expect(big.calls).toHaveLength(0);
    expect(() => moderationClient({ apiKey: '' })).toThrow();
  });

  it('encodes large images in chunks', () => {
    const bytes = new Uint8Array(200_000).map((_, i) => i % 256);
    expect(toBase64(bytes)).toBe(Buffer.from(bytes).toString('base64'));
  });
});

describe('what Studio does with the answer', () => {
  const client = (answer: Rec | Error) => ({ checkImage: async () => { if (answer instanceof Error) throw answer; return answer; }, checkText: async () => { if (answer instanceof Error) throw answer; return answer; } });
  const blocked = { blocked: true, categories: ['sexual'] };
  const clean = { blocked: false, categories: [] };

  it('checks nothing until a key is set', async () => {
    expect(await screenImage({ client: null, bytes: PNG, mime: 'image/png', source: 'upload' })).toEqual({ checked: false });
    expect(await screenText({ client: null, texts: ['hi'] })).toEqual({ checked: false, problems: [] });
  });

  it('refuses a flagged upload, and when the check is down refuses to store it unchecked', async () => {
    expect(await screenImage({ client: client(clean), bytes: PNG, mime: 'image/png', source: 'upload', log: quiet })).toEqual({ checked: true });
    await expect(screenImage({ client: client(blocked), bytes: PNG, mime: 'image/png', source: 'upload', log: quiet })).rejects.toMatchObject({ kind: 'policy', status: 422, message: SCREEN_MESSAGES.imageBlocked, charged: false });
    await expect(screenImage({ client: client(Object.assign(new Error('down'), { status: 503 })), bytes: PNG, mime: 'image/png', source: 'upload', log: quiet })).rejects.toMatchObject({ kind: 'technical', status: 503 });
    await expect(screenImage({ client: client(Object.assign(new Error('big'), { status: 413 })), bytes: PNG, mime: 'image/png', source: 'upload', log: quiet })).rejects.toMatchObject({ status: 413, message: SCREEN_MESSAGES.tooLarge });
  });

  it('logs categories and the workspace only, never the image', async () => {
    const lines: string[] = [];
    const log = { warn: (...a: unknown[]) => lines.push(a.join(' ')), error: (...a: unknown[]) => lines.push(a.join(' ')) };
    await screenImage({ client: client({ blocked: true, categories: ['likely-csam'] }), bytes: PNG, mime: 'image/png', source: 'upload', tenantId: 'ws_1', log }).catch(() => {});
    expect(lines).toEqual(['moderation: likely CSAM blocked ws_1 likely-csam']);
  });

  it('a flagged generated image settles as a policy block: the customer pays nothing, the provider cost is Studio\'s', async () => {
    const error = await screenImage({ client: client(blocked), bytes: PNG, mime: 'image/png', source: 'generated', log: quiet }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ScreenError);
    expect(failureReport([error])).toEqual({ failureKind: 'policy_blocked', providerChargedUnits: 1 });
    const calls: Rec[] = [];
    const ledger = {
      failPolicy: async (id: string, input: Rec) => { calls.push({ type: 'policy', ...input }); return { id, state: 'failed_policy' }; },
      failTechnical: async (id: string, input: Rec) => { calls.push({ type: 'technical', ...input }); return { id, state: 'failed_technical' }; },
      partial: async (id: string, input: Rec) => { calls.push({ type: 'partial', ...input }); return { id, state: 'partially_succeeded' }; },
    };
    const all = await runAndSettle({ job: { id: 'j1' }, count: 1, produce: async () => { throw error; }, ledger, eventId: 'e1' });
    expect(all).toMatchObject({ code: 'POLICY_BLOCKED', message: `${SCREEN_MESSAGES.generatedBlocked} You were not charged.` });
    expect(calls[0]).toMatchObject({ type: 'policy', failureKind: 'policy_blocked', providerChargedUnits: 1 });
    // One of two images flagged: only the other is charged, and the flagged one's cost is Studio's.
    let n = 0;
    await runAndSettle({ job: { id: 'j2' }, count: 2, produce: async () => { n += 1; if (n === 1) throw error; return 'asset-2'; }, ledger, eventId: 'e2' });
    expect(calls[1]).toMatchObject({ type: 'partial', unitsSucceeded: 1, failedChargedUnits: 1 });
  });

  it('a generated image that couldn\'t be checked fails as technical, never charged to the customer', async () => {
    const error = await screenImage({ client: client(new Error('down')), bytes: PNG, mime: 'image/png', source: 'generated', log: quiet }).catch((e: unknown) => e);
    expect(error).toMatchObject({ kind: 'technical', message: SCREEN_MESSAGES.generatedUnchecked });
    expect(failureReport([error])).toEqual({ failureKind: 'other', providerChargedUnits: 1 });
  });

  it('blocks request text before pricing, and says so when the check is down', async () => {
    expect(await screenText({ client: client({ blocked: true, categories: ['sexual/minors'] }), texts: ['x'], log: quiet })).toEqual({ checked: true, problems: [{ code: 'POLICY_BLOCKED', message: SCREEN_MESSAGES.textBlocked }] });
    expect(await screenText({ client: client(clean), texts: ['a cup of coffee', ''], log: quiet })).toEqual({ checked: true, problems: [] });
    expect((await screenText({ client: client(new Error('down')), texts: ['x'], log: quiet })).problems[0].code).toBe('MODERATION_UNAVAILABLE');
  });
});

describe('Setup status', () => {
  const base = { ledgerUrl: { set: false, https: false }, secretLength: 0, health: null, signed: 'skipped', appUrl: { set: false, valid: false }, prices: null, push: 'missing', alertEmails: 0, payments: 'missing' };
  const get = (f: Rec) => setupChecklist({ ...base, ...f }).find((i: Rec) => i.id === 'moderation');
  it('needs the moderation key before launch', () => {
    expect(get({})).toMatchObject({ status: 'missing', optional: false, fix: expect.stringContaining('OPENAI_MODERATION_KEY') });
    expect(get({ moderationKeyLength: 5 }).status).toBe('problem');
    expect(get({ moderationKeyLength: 40 })).toMatchObject({ status: 'ok', detail: expect.stringContaining('CSAM image check is off') });
    expect(get({ moderationKeyLength: 40, csamModeration: true }).detail).toContain("including OpenAI's CSAM image check");
  });
});
