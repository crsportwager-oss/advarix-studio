/** Music studio (Section 28): original music only, no copied songs or artist voices, a licence record per track. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript module from the Base44 app
import * as M from '../../../src/lib/music-rules.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { ELEVEN, elevenLabsClient } from '../../../src/lib/providers/elevenlabs-client.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { getModel } from '../../../src/lib/models.js';

const ROOT = new URL('../../../', import.meta.url).pathname;
const src = (f: string) => readFileSync(join(ROOT, f), 'utf8');
const req = (over: Record<string, unknown> = {}) => M.cleanMusicRequest({ kind: 'jingle', title: 'Golden Touch sting', moods: ['uplifting'], bpm: 118, instruments: ['talking drum', 'claps'], description: 'Bright West African highlife feel for the logo', seconds: 15, ...over });
const kinds = (r: any) => M.musicRequestProblems(r).map((p: any) => p.kind);
const CONFIRMED = M.cleanMusicTerms({
  plan: 'Pro', terms_url: 'https://elevenlabs.io/eleven-music-model-specific-terms', terms_version: 'Music terms, 21 November 2025', commercial_use: true,
  permitted_uses: ['advertising', 'social_media', 'website'], allowed_exclusions: [], attribution_required: false, territory: 'Worldwide',
  confirmed_by: 'admin@example.com', confirmed_at: '2027-01-02T10:00:00.000Z',
});

describe('(acceptance) an unauthorized artist voice-clone request is blocked', () => {
  it.each([
    ["A jingle in Drake's voice"],
    ['Clone Rihanna\'s voice singing our slogan'],
    ['Use the voice of Whitney Houston'],
    ['Make it sound like Burna Boy'],
    ['Vocals like beyoncé over amapiano'],
    ['Imitate a famous singer\'s voice'],
    ['A deepfake of our founder singing'],
  ])('blocks %s', (description) => {
    const p = M.musicRequestProblems(req({ description, vocals: true, lyrics: 'Glow, glow', lyrics_confirmed: true }));
    expect(p.length).toBeGreaterThan(0);
    expect(p.every((x: any) => x.code === 'POLICY_BLOCKED')).toBe(true);
    expect(p.map((x: any) => x.kind).some((k: string) => ['artist_voice', 'voice_clone', 'artist_style'].includes(k))).toBe(true);
  });
  it('explains why, and what to write instead', () => {
    const [p] = M.musicRequestProblems(req({ description: "A jingle in Drake's voice" }));
    expect(p).toMatchObject({ code: 'POLICY_BLOCKED', kind: 'artist_voice', match: 'Drake' });
    expect(p.message).toMatch(/can't make music in Drake's voice.*written authorization.*Describe the kind of voice instead/);
  });
  it('blocks it in the lyrics and the name too, not only the description', () => {
    expect(kinds(req({ title: "Drake's vocals jingle" }))).toContain('artist_voice');
    expect(kinds(req({ vocals: true, lyrics: 'Sung by Adele, our brand song', lyrics_confirmed: true }))).toContain('artist_style');
  });
  it('the server refuses it before pricing and again before the job runs', () => {
    const s = src('src/lib/music-fns.js');
    const est = s.slice(s.indexOf('export const estimateMusic'), s.indexOf('export const approveMusic'));
    expect(est.indexOf('await checkRequest(req)')).toBeGreaterThan(-1);
    expect(est.indexOf('await checkRequest(req)')).toBeLessThan(est.indexOf('ledger.estimate('));
    const app = s.slice(s.indexOf('export const approveMusic'), s.indexOf('export const getMusicLicence'));
    expect(app.indexOf('await checkRequest(req)')).toBeLessThan(app.indexOf('ledger.reserve('));
    expect(s).toMatch(/async function checkRequest\(req\) \{\n\s+const problems = musicRequestProblems\(req\);\n\s+if \(problems\.length\) throw blocked\(problems\);/);
  });
  it("a refusal from the provider (an artist or song it recognises) is a policy failure, not retried, and isn't charged", async () => {
    let calls = 0;
    const client = elevenLabsClient({
      apiKey: 'xi_'.padEnd(40, 'k'), sleep: async () => {}, now: () => 0,
      fetchFn: async () => { calls++; return new Response(JSON.stringify({ detail: { status: 'bad_prompt', message: 'The prompt references an artist.', data: { prompt_suggestion: 'An upbeat pop jingle' } } }), { status: 400 }); },
    });
    await expect(client.compose({ prompt: 'x', seconds: 10, instrumental: true })).rejects.toMatchObject({ kind: 'policy' });
    expect(calls).toBe(1);
  });
});

describe('copying a specific song is blocked', () => {
  it.each([
    ['A cover of Happy Birthday for our anniversary'],
    ["Recreate 'Umbrella' with new words"],
    ['The same melody as Bohemian Rhapsody'],
    ['The theme from Jaws, but happier'],
    ['“Essence” by Wizkid vibes'],
    ['Use the lyrics from Let It Be'],
    ['in the style of Taylor Swift'],
  ])('blocks %s', (description) => {
    expect(M.musicRequestProblems(req({ description })).some((p: any) => p.code === 'POLICY_BLOCKED')).toBe(true);
  });
  it.each([
    ['An upbeat Afrobeats jingle with talking drum'],
    ["In a warm woman's voice"],
    ["A child's voice humming"],
    ['Sounds like rain on a tin roof'],
    ['In the style of 1970s West African highlife'],
    ['Inspired by Nigerian street parties'],
    ['A festive Christmas soundtrack'],
    ["The brand's voice should feel confident"],
    ['A remix feel with heavy bass'],
    ['Music for our Prince Street shop opening, ready by Friday'],
    ['A voice like a gentle grandmother'],
  ])('allows %s', (description) => {
    expect(M.musicRequestProblems(req({ description }))).toEqual([]);
  });
  it('sung lyrics must be confirmed as the member\'s own', () => {
    expect(kinds(req({ vocals: true, lyrics: 'Golden Touch, glow so much' }))).toEqual(['lyrics']);
    expect(M.musicRequestProblems(req({ vocals: true, lyrics: 'Golden Touch, glow so much', lyrics_confirmed: true }))).toEqual([]);
    expect(kinds(req({ vocals: true }))).toEqual(['lyrics']);
  });
});

describe('(acceptance) each generated track has a downloadable licence record', () => {
  const licence = { id: 'lic_m1', ...M.musicLicence({ terms: CONFIRMED, title: 'Golden Touch sting', jobId: 'job_42' }) };
  const asset = { id: 'as_m1', name: 'Golden Touch sting.mp3', type: 'audio', checksum: 'ab'.repeat(32), duration_seconds: 15, created_date: '2027-01-02T11:00:00.000Z', licence_id: 'lic_m1', provenance: { job_id: 'job_42', generation_id: 'gen_1', provider: 'ElevenLabs API', model: 'elevenlabs.music' } };
  const generation = { approved_by: 'owner@example.com', music_request: req() };
  const record = M.musicLicenceRecord({ asset, licence, generation, workspaceName: 'Golden Touch Cosmetics', issuedAt: '2027-01-02T12:00:00.000Z' });

  it('the licence is made from the terms the administrator confirmed', () => {
    expect(licence).toMatchObject({ source: 'provider', commercial_use: true, attribution_required: false, territory: 'Worldwide', reference: 'job_42', licensor: 'ElevenLabs (music generation provider)' });
    expect(licence.terms_text).toContain('on the Pro plan, under Music terms, 21 November 2025 (https://elevenlabs.io/eleven-music-model-specific-terms)');
    expect(licence.terms_text).toContain('Permitted: Advertising and paid ads; Social media posts; Website and e-commerce.');
    expect(licence.terms_text).toContain('Not permitted: Film, TV and radio broadcast; Video games;');
    expect(licence.terms_text).toContain('confirmed by admin@example.com on 2027-01-02');
  });
  it('the record names the exact file, how it was made and what it may be used for', () => {
    expect(record).toMatchObject({
      format: 'advarix-music-licence/1',
      track: { title: 'Golden Touch sting', asset_id: 'as_m1', sha256: 'ab'.repeat(32), seconds: 15 },
      made_with: { provider: 'ElevenLabs API', model: 'elevenlabs.music', job_id: 'job_42', approved_by: 'owner@example.com' },
      request: { kind: 'jingle', bpm: 118, vocals: false, prompt_checked: true },
      licence: { id: 'lic_m1', commercial_use: true, territory: 'Worldwide' },
    });
    const text = M.musicLicenceText(record);
    expect(text).toMatch(/^MUSIC LICENCE RECORD\n/);
    expect(text).toContain(`SHA-256: ${'ab'.repeat(32)}`);
    expect(text).toContain('Licence lic_m1: Eleven Music: Golden Touch sting');
    expect(text).toContain('Commercial use: yes · Territory: Worldwide');
    expect(text).toContain('it names no artist, asks for no one\'s voice and copies no song');
  });
  it('a credit required by the terms is carried into the licence and the record', () => {
    const t = M.cleanMusicTerms({ ...CONFIRMED, allowed_exclusions: ['games'], attribution_required: true, attribution_text: 'Music made with ElevenLabs' });
    const l = M.musicLicence({ terms: t, title: 'x', jobId: 'j' });
    expect(l).toMatchObject({ attribution_required: true, attribution_text: 'Music made with ElevenLabs' });
    expect(l.terms_text).not.toContain('Video games');
    expect(M.musicLicenceText(M.musicLicenceRecord({ asset, licence: { id: 'l', ...l }, generation, workspaceName: 'W', issuedAt: 'now' }))).toContain('Credit: Music made with ElevenLabs');
  });
  it('every generated track is saved with its own Licence, and anyone in the workspace can download it', () => {
    const s = src('src/lib/music-fns.js');
    const produce = s.slice(s.indexOf('produce: async () => {', s.indexOf('export const approveMusic')), s.indexOf('return asset.id;', s.indexOf('export const approveMusic')));
    expect(produce).toMatch(/entities\.Licence\.create\(\{ tenant_id: workspace\.id, \.\.\.musicLicence\(\{ terms, title: req\.title, jobId: job\.id \}\) \}\)/);
    expect(produce).toMatch(/entities\.Asset\.update\(asset\.id, \{ licence_id: licence\.id \}\)/);
    const dl = s.slice(s.indexOf('export const getMusicLicence'), s.indexOf('// --- Admin'));
    expect(dl).toMatch(/VIEW_ROLES/);
    expect(dl).toMatch(/getOwned\(entities, "Asset", data\.assetId, workspace\.id\)/);
    expect(dl).toMatch(/getOwned\(entities, "Licence", asset\.licence_id, workspace\.id\)/);
    expect(dl).toMatch(/text: musicLicenceText\(record\)/);
  });
});

describe('terms: music runs only under terms an administrator confirmed (Section 9)', () => {
  it('unconfirmed or incomplete terms read as not confirmed', () => {
    expect(M.cleanMusicTerms(null)).toBeNull();
    expect(M.cleanMusicTerms({ ...CONFIRMED, commercial_use: false })).toBeNull();
    expect(M.cleanMusicTerms({ ...CONFIRMED, permitted_uses: [] })).toBeNull();
    expect(M.cleanMusicTerms({ ...CONFIRMED, terms_url: 'http://example.com/terms' })).toBeNull();
    expect(M.cleanMusicTerms({ ...CONFIRMED, confirmed_at: null })).toBeNull();
    expect(CONFIRMED.excluded_uses).toEqual(['film_tv_radio', 'games', 'music_library', 'political']);
  });
  it('pricing and approving both need confirmed terms', () => {
    const s = src('src/lib/music-fns.js');
    const est = s.slice(s.indexOf('export const estimateMusic'), s.indexOf('export const approveMusic'));
    expect(est.indexOf('TERMS_UNCONFIRMED')).toBeLessThan(est.indexOf('ledger.estimate('));
    const app = s.slice(s.indexOf('export const approveMusic'), s.indexOf('export const getMusicLicence'));
    expect(app.indexOf('TERMS_UNCONFIRMED')).toBeLessThan(app.indexOf('ledger.reserve('));
  });
  it('the model is registered with its provider and isn\'t launched', () => {
    expect(getModel('elevenlabs.music')).toMatchObject({ kind: 'music', unit: 'second', provider: 'ElevenLabs API', launched: false, maxCount: 300 });
  });
  it('the terms are recorded in PROVIDERS, with their sources', () => {
    const doc = src('docs/PROVIDERS.md');
    expect(doc).toContain('Switching on music (Music tab)');
    for (const s of M.MUSIC_TERMS_SOURCES) expect(doc).toContain(s.url);
  });
});

describe('controls: kind, mood, tempo, instruments, length and vocals', () => {
  it('bounds every control', () => {
    const r = M.cleanMusicRequest({ kind: 'nope', moods: ['calm', 'angry', 'warm', 'dreamy', 'playful'], bpm: 999, instruments: ['Piano', 'piano', ...Array(9).fill(0).map((_, i) => `i${i}`)], seconds: 9999, vocals: true });
    expect(r).toMatchObject({ kind: 'jingle', moods: ['calm', 'warm', 'dreamy'], bpm: 200, seconds: 300, vocals: true });
    expect(r.instruments).toHaveLength(6);
    expect(r.instruments[0]).toBe('piano');
    expect(M.cleanMusicRequest({ kind: 'ambient', vocals: true, lyrics: 'x' })).toMatchObject({ vocals: false, lyrics: '' });
    expect(M.cleanMusicRequest({ kind: 'soundtrack' }).seconds).toBe(60);
  });
  it('builds the provider prompt from the controls', () => {
    expect(M.buildMusicPrompt(req())).toBe('Uplifting jingle. Bright West African highlife feel for the logo. 118 BPM. featuring talking drum, claps. instrumental only, no vocals. about 15 seconds long.');
    expect(M.buildMusicPrompt(req({ vocals: true, lyrics: 'Glow, glow', lyrics_confirmed: true }))).toMatch(/with an original sung vocal\. about 15 seconds long\.\nLyrics:\nGlow, glow$/);
  });
  it('sends the compose request the provider expects', async () => {
    const calls: any[] = [];
    const client = elevenLabsClient({
      apiKey: 'xi_'.padEnd(40, 'k'), sleep: async () => {}, now: () => 0,
      fetchFn: async (url: string, init: RequestInit) => { calls.push({ url, body: JSON.parse(String(init.body)), headers: init.headers }); return new Response(new Uint8Array([0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 0, ...new Array(54).fill(0)]), { status: 200 }); },
    });
    const out = await client.compose({ prompt: 'Calm piano', seconds: 12.5, instrumental: true });
    expect(out.mime).toBe('audio/mpeg');
    expect(calls[0].url).toBe(`${ELEVEN.base}/v1/music?output_format=mp3_44100_128`);
    expect(calls[0].body).toEqual({ prompt: 'Calm piano', music_length_ms: 12_500, model_id: 'music_v1', force_instrumental: true });
  });
});
