/** Character identity (Section 23): references, rights and consent, drift scores, bounded corrections, review. */
import { existsSync, readFileSync } from 'node:fs';
import http from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '../src/db.js';
import { CostGateway } from '../src/gateway.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import * as I from '../../../src/lib/identity-rules.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { runCharacterJob } from '../../../src/lib/identity-runner.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { identitySummary } from '../../../src/lib/character.server.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { CREATE_KINDS, getModel } from '../../../src/lib/models.js';
import { freshDb, key, MODEL, PRICE, seedTenant } from './helpers.js';

const NOW = Date.parse('2027-01-02T12:00:00Z');
const ama = { id: 'c1', name: 'Ama', appearance: 'Late 20s, box braids', wardrobe: 'White hoodie', status: 'active', real_person: false };
const image = (extra = {}) => ({ id: 'a1', name: 'ama.jpg', type: 'image', status: 'ready', ...extra });
const licence = (extra = {}) => ({ id: 'l1', commercial_use: true, expires_at: null, ...extra });
const consent = (extra = {}) => ({ subject_name: 'Ama Mensah', scope: 'likeness', permitted_uses: ['ai_likeness'], evidence_asset_id: 'ev1', granted_at: '2026-01-01T00:00:00Z', withdrawn_at: null, expires_at: null, ...extra });

describe('rights and consent for references (Section 44)', () => {
  const ok = { character: ama, references: [{ asset: image(), licence: licence(), confirmed: true }], consent: null };
  it('a character with licensed, confirmed references is ready', () => {
    expect(I.characterProblems(ok, NOW)).toEqual([]);
  });
  it('each reference needs a commercial licence and the member\'s confirmation of rights', () => {
    const p = I.characterProblems({ ...ok, references: [{ asset: image(), licence: licence({ commercial_use: false }), confirmed: false }, { asset: image({ name: 'b.jpg' }), licence: licence({ expires_at: '2026-06-01T00:00:00Z' }), confirmed: true }] }, NOW);
    expect(p.map((x: { code: string; message: string }) => x.message)).toEqual([
      'ama.jpg needs a current licence that allows commercial use.',
      'Confirm you have the rights to use ama.jpg for Ama.',
      'b.jpg needs a current licence that allows commercial use.',
    ]);
    expect(p.every((x: { code: string }) => x.code === 'RIGHTS_UNVERIFIED')).toBe(true);
    expect(I.characterProblems({ ...ok, references: [] }, NOW)[0].message).toBe('Add at least one reference image to Ama.');
    expect(I.characterProblems({ ...ok, references: [{ asset: null, licence: null, confirmed: true }] }, NOW)[0].message).toMatch(/isn't a ready image/);
  });
  it('a character based on a real person needs their active consent to AI likeness', () => {
    const real = { ...ok, character: { ...ama, real_person: true } };
    expect(I.characterProblems({ ...real, consent: null }, NOW)[0]).toMatchObject({ code: 'CONSENT_REQUIRED' });
    expect(I.characterProblems({ ...real, consent: consent({ withdrawn_at: '2026-12-01T00:00:00Z' }) }, NOW)[0].message).toBe('Ama Mensah has withdrawn consent.');
    expect(I.characterProblems({ ...real, consent: consent({ permitted_uses: ['advertising'] }) }, NOW)[0].message).toMatch(/didn't consent to: AI-generated images/);
    expect(I.characterProblems({ ...real, consent: consent() }, NOW)).toEqual([]);
  });
  it('an archived character can\'t be used', () => {
    expect(I.characterProblems({ ...ok, character: { ...ama, status: 'archived' } }, NOW)[0].message).toBe('That character is archived.');
  });
});

describe('identity rules', () => {
  it('project settings default to a drift limit of 30 and 2 corrections, within bounds', () => {
    expect(I.identitySettings({})).toEqual({ threshold: 30, maxCorrections: 2 });
    expect(I.identitySettings({ identity_threshold: 200, identity_max_corrections: 9 })).toEqual({ threshold: 80, maxCorrections: 3 });
    expect(I.worstCaseAttempts(2, 2)).toBe(6);
  });
  it('reads the identity check\'s reply defensively', () => {
    expect(I.parseIdentityReply('Sure: {"contains_character": true, "drift": 22.6, "differences": ["Hair shorter", 5, "  "]}')).toEqual({ contains_character: true, drift: 23, differences: ['Hair shorter'] });
    expect(I.parseIdentityReply('{"contains_character": false, "drift": 10}')).toEqual({ contains_character: false, drift: 100, differences: ["The character isn't in the image."] });
    expect(I.parseIdentityReply('{"drift": 140}')!.drift).toBe(100);
    expect(I.parseIdentityReply('no json')).toBeNull();
    expect(I.parseIdentityReply('{"drift": "high"}')).toBeNull();
  });
  it('builds the character\'s description and a correction naming the differences', () => {
    expect(I.characterPrompt(ama)).toBe('Character "Ama", matching the reference images exactly: same face, build, skin tone and hair. Appearance: Late 20s, box braids. Wardrobe: White hoodie.');
    expect(I.correctivePrompt('Ama at a market.', ama, ['Braids missing', 'Hoodie is grey'], 1)).toBe('Ama at a market. Correction 1: keep Ama identical to the reference images. Fix these differences: Braids missing; Hoodie is grey.');
  });
  it('keeps a character with its model unless the change is confirmed (continuity rule)', () => {
    expect(I.modelLockProblem({ ...ama, locked_model_id: 'base44.generate-image' }, 'other.image')).toMatchObject({ code: 'MODEL_LOCKED' });
    expect(I.modelLockProblem({ ...ama, locked_model_id: 'base44.generate-image' }, 'other.image', true)).toBeNull();
    expect(I.modelLockProblem({ ...ama, locked_model_id: null }, 'other.image')).toBeNull();
  });
  it('the identity check is priced per check, runs inside character jobs only, and waits for launch', () => {
    const m = getModel(I.CHECK_MODEL);
    expect(m).toMatchObject({ kind: 'identity', unit: 'check', launched: false });
    expect(CREATE_KINDS.has('identity')).toBe(false);
  });
  it('(honest limits) no product text promises perfect or guaranteed consistency', () => {
    const files = ['src/lib/identity-rules.js', 'src/components/studio/CharactersPage.jsx', 'src/components/studio/CharacterParts.jsx', 'src/components/studio/GeneratePanel.jsx', 'src/components/studio/StoryboardPanel.jsx', 'docs/STATUS.md'];
    for (const f of files) {
      const text = readFileSync(new URL(`../../../${f}`, import.meta.url), 'utf8');
      expect(text, f).not.toMatch(/\b(perfect(ly)?|guaranteed?|100%)\s+(consisten|identity|likeness|match|character)/i);
    }
    expect(I.CONSISTENCY_NOTE).toMatch(/^Consistent characters, with honest limits/);
    expect(I.CONSISTENCY_NOTE).toMatch(/can still change/);
  });
});

// The runner against the real ledger: two jobs reserved at the worst case, settled for what was used.
describe('bounded corrective generation (real ledger)', () => {
  let db: Db;
  let gw: CostGateway;
  const T = 'tident';
  const api = () => ({
    complete: (id: string, b: { unitsUsed: number; providerEventId?: string; actorId?: string }) => gw.complete(id, b),
    partial: (id: string, b: { unitsSucceeded: number; providerEventId?: string; actorId?: string }) => gw.completePartial(id, b),
    failTechnical: (id: string, b: { errorCode: string; detail?: string; actorId?: string }) => gw.failTechnical(id, b),
    failPolicy: (id: string, b: { errorCode: string; detail?: string; actorId?: string }) => gw.failPolicy(id, b),
  });
  const start = async (units: number) => {
    const est = await gw.estimate({ tenantId: T, projectId: 'p', userId: `${T}-editor`, providerModelId: MODEL, unitsWorstCase: units, unitsExpected: 1, idempotencyKey: key() });
    await gw.reserve(est.id, `${T}-editor`);
    await gw.markQueued(est.id, 'system:queue', { exclusive: true });
    return gw.markRunning(est.id);
  };
  const balance = async () => gw.getBalance(T, `${T}-owner`);
  /** A character job for `count` images with up to `max` corrections; `drifts` are the scores in order. */
  async function run(count: number, max: number, scoreFn: (asset: string, i: number, attempt: number) => Promise<{ drift: number; differences: string[]; contains_character: boolean }>, gen?: (i: number, attempt: number) => Promise<string>) {
    const worst = I.worstCaseAttempts(count, max);
    const imageJob = await start(worst);
    const checkJob = await start(worst);
    const prompts: string[] = [];
    const r = await runCharacterJob({
      imageJob, checkJob, count, maxCorrections: max, threshold: 30, ledger: api(), eventId: key('gen'),
      generate: gen ?? (async (i: number, attempt: number, last: { differences: string[] } | null) => { prompts.push(attempt ? I.correctivePrompt('Ama at a market.', ama, last?.differences, attempt) : 'Ama at a market.'); return `img-${i}-${attempt}`; }),
      score: scoreFn,
    });
    return { r, prompts };
  }
  beforeAll(async () => {
    db = await freshDb();
    gw = new CostGateway(db);
    await seedTenant(db, T, 5000);
  });
  afterAll(async () => db.end());

  it('an image within the limit is kept after one try: one image and one check charged, the rest released', async () => {
    const before = await balance();
    const { r } = await run(1, 2, async () => ({ drift: 12, differences: [], contains_character: true }));
    expect(r.checks).toEqual([{ output: 0, attempt: 0, asset_id: 'img-0-0', drift: 12, differences: [], state: 'passed' }]);
    expect(r.outputs).toEqual(['img-0-0']);
    expect(r.imageJob.consumed_credits).toBe(PRICE);
    expect(r.checkJob.consumed_credits).toBe(PRICE);
    const after = await balance();
    expect(after.available).toBe(before.available - 2 * PRICE);
    expect(after.reserved).toBe(0);
    expect(r.message).toBeNull();
  });

  it('a drifting image is remade with its differences named, and kept once it passes', async () => {
    const scores = [{ drift: 55, differences: ['Braids missing'] }, { drift: 24, differences: [] }];
    let n = 0;
    const { r, prompts } = await run(1, 2, async () => ({ ...scores[n++]!, contains_character: true }));
    expect(r.checks.map((c: { attempt: number; drift: number; state: string }) => [c.attempt, c.drift, c.state])).toEqual([[0, 55, 'superseded'], [1, 24, 'passed']]);
    expect(prompts[1]).toMatch(/Correction 1: keep Ama identical .* Fix these differences: Braids missing\./);
    expect(r.outputs).toEqual(['img-0-1']);
    expect(r.imageJob.consumed_credits).toBe(2 * PRICE);
    expect(r.checkJob.consumed_credits).toBe(2 * PRICE);
  });

  it('(acceptance) corrective attempts stop at the limit and ask for manual review, within the approved credits', async () => {
    const before = await balance();
    const drifts = [70, 45, 52];
    let n = 0;
    const { r } = await run(1, 2, async () => ({ drift: drifts[n++]!, differences: ['Different face'], contains_character: true }));
    // 1 try + 2 corrections, then it stops: no fourth image.
    expect(r.checks.map((c: { attempt: number; state: string }) => [c.attempt, c.state])).toEqual([[0, 'superseded'], [1, 'review'], [2, 'superseded']]);
    expect(r.images).toBe(3);
    // The closest attempt (drift 45) is kept and flagged for review.
    expect(r.outputs).toEqual(['img-0-1']);
    expect(r.message).toBe('1 image still drifts from the character or couldn\'t be scored, so it needs your review.');
    expect(identitySummary(r.checks)).toEqual({ passed: 0, review: 1, corrections: 2 });
    // Charged exactly the approved worst case, never more.
    const after = await balance();
    expect(before.available - after.available).toBe(2 * 3 * PRICE);
    expect(r.imageJob.consumed_credits).toBe(r.imageJob.reserved_credits);
    expect(after.reserved).toBe(0);
  });

  it('with no corrections allowed, a drifting image goes straight to review', async () => {
    const { r } = await run(1, 0, async () => ({ drift: 90, differences: ['Someone else'], contains_character: true }));
    expect(r.checks.map((c: { state: string }) => c.state)).toEqual(['review']);
    expect(r.images).toBe(1);
  });

  it('an image the check can\'t score isn\'t corrected blindly: it\'s kept for review and the check isn\'t charged', async () => {
    const before = await balance();
    const { r } = await run(1, 2, async () => { throw new Error('gateway down'); });
    expect(r.checks).toEqual([{ output: 0, attempt: 0, asset_id: 'img-0-0', drift: null, differences: [], state: 'unscored' }]);
    expect(r.checkJob.state).toBe('failed_technical');
    expect(r.checkJob.consumed_credits ?? 0).toBe(0);
    expect((await balance()).available).toBe(before.available - PRICE);
  });

  it('several images are checked and corrected independently', async () => {
    const { r } = await run(2, 1, async (_a: string, i: number, attempt: number) => ({ drift: i === 0 ? 10 : attempt === 0 ? 60 : 20, differences: [], contains_character: true }));
    expect(r.outputs.sort()).toEqual(['img-0-0', 'img-1-1']);
    expect(r.images).toBe(3);
    expect(identitySummary(r.checks)).toEqual({ passed: 2, review: 0, corrections: 1 });
  });

  it('when no image can be made, nothing is charged', async () => {
    const before = await balance();
    const { r } = await run(1, 2, async () => ({ drift: 0, differences: [], contains_character: true }), async () => { throw Object.assign(new Error('The image service refused this request under its content rules.'), { kind: 'policy' }); });
    expect(r.imageJob.state).toBe('failed_policy');
    expect(r.checkJob.state).toBe('failed_technical');
    expect(r.code).toBe('POLICY_BLOCKED');
    expect((await balance()).available).toBe(before.available);
  });
});

describe('wiring', () => {
  const jobs = readFileSync(new URL('../../../src/lib/job-fns.js', import.meta.url), 'utf8');
  it('every image made with a character gets its drift score stored (per output)', () => {
    const approve = jobs.slice(jobs.indexOf('export const approveGeneration'), jobs.indexOf('export const cancelGeneration'));
    expect(approve).toMatch(/for \(const c of run\.checks\) \{\s*await entities\.IdentityCheck\.create\(/);
    expect(approve).toMatch(/characterProblems\(who\)/); // rights and consent checked again at approval
    expect(approve.indexOf('ledger.reserve(gen.check_job_id')).toBeLessThan(approve.indexOf('ledger.reserve(gen.ledger_job_id'));
  });
  it('the estimate reserves the worst case: every image with all its corrections, each checked', () => {
    const est = jobs.slice(jobs.indexOf('export const estimateGeneration'), jobs.indexOf('export const approveGeneration'));
    expect(est).toMatch(/const worst = identity \? worstCaseAttempts\(count, identity\.maxCorrections\) : count;/);
    expect(est).toMatch(/providerModelId: CHECK_MODEL,\s*unitsWorstCase: worst, unitsExpected: count/);
  });
  it('every Characters server function requires sign-in, validates input and checks the workspace role', () => {
    const src = readFileSync(new URL('../../../src/lib/character-fns.js', import.meta.url), 'utf8');
    const fns = src.split('createServerFn(').slice(1);
    expect(fns.length).toBe(6);
    for (const f of fns) {
      expect(f).toMatch(/\.middleware\(\[requireUser\]\)/);
      expect(f).toMatch(/\.validator\(z\.object/);
      expect(f).toMatch(/requireWorkspaceRole\(context, data\.tenantId/);
    }
    // Rights confirmations are recorded by membership, never by email inside the record.
    expect(src).toMatch(/confirmed_by: membership\.id/);
  });
});

const appPackages = existsSync(new URL('../../../node_modules/@tanstack/ai/package.json', import.meta.url));
describe.skipIf(!appPackages)('the identity check through the AI gateway (stand-in)', () => {
  async function standIn(reply: { status?: number; text?: string; error?: string }) {
    const seen: { messages: { role: string; content: unknown }[] }[] = [];
    const server = http.createServer(async (req, res) => {
      let raw = '';
      for await (const c of req) raw += c;
      seen.push(JSON.parse(raw || '{}'));
      if (reply.status && reply.status >= 400) {
        res.writeHead(reply.status, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ error: { message: reply.error ?? 'failed', type: 'invalid_request_error' } }));
        return;
      }
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write(`data: ${JSON.stringify({ id: 'c', object: 'chat.completion.chunk', created: 1, model: 'm', choices: [{ index: 0, delta: { role: 'assistant', content: reply.text ?? '' }, finish_reason: 'stop' }] })}\n\n`);
      res.end('data: [DONE]\n\n');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as { port: number };
    // @ts-ignore package from the Base44 app, present only where the app's packages are installed
    const { openaiCompatibleText } = await import('@tanstack/ai-openai/compatible');
    return { adapter: openaiCompatibleText('automatic', { name: 'base44', baseURL: `http://127.0.0.1:${port}/v1`, apiKey: 'test' }), seen, close: () => server.close() };
  }
  // @ts-expect-error plain JavaScript module from the Base44 app
  const load = async () => (await import('../../../src/lib/providers/base44-identity.server.js')).scoreIdentity;
  const input = { character: ama, referenceUrls: ['https://files.example/ref1.jpg', 'https://files.example/ref2.jpg'], imageUrl: 'https://files.example/new.png', callId: '0-0' };

  it('sends the references and the new image as image parts and reads the score', async () => {
    const scoreIdentity = await load();
    const gw = await standIn({ text: '{"contains_character": true, "drift": 18, "differences": ["Hoodie is cream"]}' });
    try {
      const r = await scoreIdentity({}, { id: 'j', state: 'running' }, input, { adapter: gw.adapter });
      expect(r).toEqual({ contains_character: true, drift: 18, differences: ['Hoodie is cream'] });
      const user = gw.seen[0]!.messages.find((m) => m.role === 'user')!.content as { type: string; image_url?: { url: string }; text?: string }[];
      expect(user.filter((p) => p.type === 'image_url').map((p) => p.image_url!.url)).toEqual([...input.referenceUrls, input.imageUrl]);
      expect(user[0]).toMatchObject({ type: 'text', text: 'Reference images of Ama:' });
      expect(gw.seen[0]!.messages[0]).toMatchObject({ role: 'system' });
    } finally {
      gw.close();
    }
  });
  it('refuses to run for a job that isn\'t running, and treats an unreadable answer as a technical failure', async () => {
    const scoreIdentity = await load();
    await expect(scoreIdentity({}, { state: 'reserved' }, input)).rejects.toMatchObject({ kind: 'technical' });
    const gw = await standIn({ text: 'Looks like her to me!' });
    const refusal = await standIn({ status: 400, error: 'blocked by content_filter' });
    try {
      await expect(scoreIdentity({}, { id: 'j', state: 'running' }, input, { adapter: gw.adapter })).rejects.toMatchObject({ kind: 'technical', failure: 'corrupt_output' });
      await expect(scoreIdentity({}, { id: 'j', state: 'running' }, input, { adapter: refusal.adapter })).rejects.toMatchObject({ kind: 'policy' });
    } finally {
      gw.close();
      refusal.close();
    }
  });
});
