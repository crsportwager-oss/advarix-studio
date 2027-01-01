/** Voice-overs: the ElevenLabs client against a fake ElevenLabs, the one-output runner against the real ledger, and the rules. */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '../src/db.js';
import { CostGateway } from '../src/gateway.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { ELEVEN, elevenLabsClient } from '../../../src/lib/providers/elevenlabs-client.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { runSingleAndSettle } from '../../../src/lib/job-runner.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { checkGenerationRequest } from '../../../src/lib/job-rules.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { getModel, voiceUnits } from '../../../src/lib/models.js';
import { freshDb, key, MODEL, PRICE, seedTenant } from './helpers.js';

const MP3 = new Uint8Array([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 0, ...new Array(54).fill(0)]);
type Call = { url: string; method: string; headers: Record<string, string>; body: Record<string, unknown> | null };
function fake(answers: Array<() => Response>) {
  const calls: Call[] = [];
  const fetchFn = async (url: string, init: RequestInit = {}) => {
    calls.push({ url, method: init.method ?? 'GET', headers: (init.headers ?? {}) as Record<string, string>, body: init.body ? JSON.parse(String(init.body)) : null });
    const next = answers.shift();
    if (!next) throw new Error('unexpected call');
    return next();
  };
  return { calls, client: elevenLabsClient({ apiKey: 'xi_'.padEnd(40, 'k'), fetchFn, sleep: async () => {}, now: () => 0 }) };
}
const json = (status: number, body: unknown) => () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('ElevenLabs client', () => {
  it('lists stock voices only, sorted, with safe sample links', async () => {
    const { calls, client } = fake([json(200, { voices: [
      { voice_id: 'v2', name: 'Rachel', category: 'premade', labels: { accent: 'american', gender: 'female' }, preview_url: 'https://cdn.example/r.mp3' },
      { voice_id: 'v1', name: 'Adam', category: 'premade', labels: {}, preview_url: 'javascript:alert(1)' },
      { voice_id: 'v3', name: 'My clone', category: 'cloned' },
      { voice_id: 'v4', name: 'Pro clone', category: 'professional' },
    ] })]);
    expect(await client.listVoices()).toEqual([
      { id: 'v1', name: 'Adam', description: '', preview_url: null },
      { id: 'v2', name: 'Rachel', description: 'american, female', preview_url: 'https://cdn.example/r.mp3' },
    ]);
    expect(calls[0]!.url).toBe(`${ELEVEN.base}/v1/voices`);
    expect(calls[0]!.headers['xi-api-key']).toMatch(/^xi_/);
  });
  it('reads the script with the chosen voice and model, and returns MP3 bytes', async () => {
    const { calls, client } = fake([() => new Response(MP3)]);
    const audio = await client.speak({ voiceId: 'v/2', text: 'Meet the serum.' });
    expect(audio).toMatchObject({ mime: 'audio/mpeg', ext: 'mp3' });
    expect(calls[0]!.url).toBe(`${ELEVEN.base}/v1/text-to-speech/v%2F2?output_format=${ELEVEN.outputFormat}`);
    expect(calls[0]!.method).toBe('POST');
    expect(calls[0]!.body).toEqual({ text: 'Meet the serum.', model_id: ELEVEN.model });
  });
  it('treats a content refusal as policy, retries only requests that clearly failed, and rejects non-audio', async () => {
    const refused = fake([json(400, { detail: { message: 'Text violates our content policy' } })]);
    await expect(refused.client.speak({ voiceId: 'v', text: 'x' })).rejects.toMatchObject({ kind: 'policy' });
    expect(refused.calls).toHaveLength(1);
    const busy = fake([json(429, {}), () => new Response(MP3)]);
    await expect(busy.client.speak({ voiceId: 'v', text: 'x' })).resolves.toMatchObject({ ext: 'mp3' });
    expect(busy.calls).toHaveLength(2);
    const slow = fake([json(504, {})]);
    await expect(slow.client.speak({ voiceId: 'v', text: 'x' })).rejects.toMatchObject({ kind: 'technical' });
    expect(slow.calls).toHaveLength(1);
    const html = fake([() => new Response('<html>oops</html>')]);
    await expect(html.client.speak({ voiceId: 'v', text: 'x' })).rejects.toThrow(/isn't audio/);
    expect(() => elevenLabsClient({ apiKey: '' })).toThrow(/isn't set up/);
  });
});

describe('voice rules and pricing', () => {
  const voice = getModel('elevenlabs.voice');
  it('prices a script per 100 characters, rounded up', () => {
    expect(voiceUnits('x'.repeat(1))).toBe(1);
    expect(voiceUnits('x'.repeat(100))).toBe(1);
    expect(voiceUnits('x'.repeat(101))).toBe(2);
    expect(voiceUnits('  ' + 'x'.repeat(250) + '  ')).toBe(3);
  });
  it('needs a voice and a count matching the script, and no references or person', () => {
    const script = 'Meet the Golden Touch serum, light and fast-absorbing.';
    const ok = { model: voice, prompt: script, count: voiceUnits(script), voiceId: 'v1' };
    expect(checkGenerationRequest(ok)).toEqual([]);
    expect(checkGenerationRequest({ ...ok, voiceId: null }).map((p: { message: string }) => p.message)).toEqual(['Choose a voice.']);
    expect(checkGenerationRequest({ ...ok, count: 5 }).map((p: { message: string }) => p.message)).toEqual(["The script's length and its price don't match. Get a new price."]);
    expect(checkGenerationRequest({ ...ok, references: [{ asset: { type: 'image', status: 'ready', name: 'a' }, licence: null }] }).map((p: { message: string }) => p.message)).toContain("Voice-overs don't use reference images.");
    expect(checkGenerationRequest({ ...ok, prompt: 'bad word here', brand: { name: 'GT', banned_terms: ['bad word'] }, count: 1 }).map((p: { code: string }) => p.code)).toContain('POLICY_BLOCKED');
    expect(voice.launched).toBe(true); // launched after the owner's live test (2027-01-01)
  });
});

let db: Db;
let gw: CostGateway;
const T = 'tvoice';
const ledger = () => ({
  complete: (id: string, b: { unitsUsed: number; providerEventId?: string; actorId?: string }) => gw.complete(id, b),
  failTechnical: (id: string, b: { errorCode: string; detail?: string; actorId?: string }) => gw.failTechnical(id, b),
  failPolicy: (id: string, b: { errorCode: string; detail?: string; actorId?: string }) => gw.failPolicy(id, b),
});
async function running(units: number) {
  const est = await gw.estimate({ tenantId: T, projectId: 'p', userId: `${T}-editor`, providerModelId: MODEL, unitsWorstCase: units, unitsExpected: units, idempotencyKey: key() });
  await gw.reserve(est.id, `${T}-editor`);
  await gw.markQueued(est.id, 'system:queue', { exclusive: true });
  return gw.markRunning(est.id);
}
const bal = () => gw.getBalance(T, `${T}-owner`);
beforeAll(async () => { db = await freshDb(); gw = new CostGateway(db); await seedTenant(db, T, 1000); });
afterAll(async () => db.end());

describe('one-output runner (real ledger)', () => {
  it('charges every unit of a delivered voice-over', async () => {
    const before = await bal();
    const job = await running(3);
    const r = await runSingleAndSettle({ job, units: 3, produce: async () => 'asset-a', ledger: ledger(), eventId: key('ev') });
    expect(r.job.state).toBe('succeeded');
    expect(r.outputs).toEqual(['asset-a']);
    expect((await bal()).available).toBe(before.available - 3 * PRICE);
  });
  it('charges nothing for a refusal or an outage', async () => {
    for (const [err, state] of [[Object.assign(new Error('Refused under content rules.'), { kind: 'policy' }), 'failed_policy'], [new Error('socket'), 'failed_technical']] as const) {
      const before = await bal();
      const job = await running(2);
      const r = await runSingleAndSettle({ job, units: 2, produce: async () => { throw err; }, ledger: ledger(), eventId: key('ev') });
      expect(r.job.state).toBe(state);
      expect(r.message).toMatch(/You were not charged\.$/);
      expect(await bal()).toEqual(before);
    }
  });
});
