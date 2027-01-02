/** Multilingual production (Section 29): transcripts, translations, subtitles, dubbing and language exports. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { Mp3Encoder } from '@breezystack/lamejs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript module from the Base44 app
import * as L from '../../../src/lib/localize-rules.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { buildLanguageExport } from '../../../src/lib/localize-export.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { buildTranslatePrompt, parseTranslation, translateUnits } from '../../../src/lib/localize-prompt.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { readZip, parseWav } from '../../../src/lib/audio-files.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { captionBox } from '../../../src/lib/burn-in.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { ELEVEN, elevenLabsClient } from '../../../src/lib/providers/elevenlabs-client.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { getModel } from '../../../src/lib/models.js';

const ROOT = new URL('../../../', import.meta.url).pathname;
const src = (f: string) => readFileSync(join(ROOT, f), 'utf8');
const FS = 48_000;
const AT = '2027-01-02T12:00:00.000Z';
const TERMS = ['Whipped Shea Butter', 'Golden Touch'];

// A transcript as the provider returns it: two speakers, one unsure word.
const WORDS = [
  ...'Welcome to Golden Touch.'.split(' ').map((t, i) => ({ text: t, start: i * 0.4, end: i * 0.4 + 0.35, speaker_id: 'speaker_0', logprob: Math.log(0.97), type: 'word' })),
  ...'Our Whipped Shea Butter costs 25 dollars.'.split(' ').map((t, i) => ({ text: t, start: 2.5 + i * 0.4, end: 2.5 + i * 0.4 + 0.35, speaker_id: 'speaker_0', logprob: t === 'Shea' ? Math.log(0.3) : Math.log(0.96), type: 'word' })),
  { text: ' ', start: 5.3, end: 5.4, type: 'spacing' },
  ...'Thank you so much!'.split(' ').map((t, i) => ({ text: t, start: 6 + i * 0.35, end: 6 + i * 0.35 + 0.3, speaker_id: 'speaker_1', logprob: Math.log(0.95), type: 'word' })),
];
let n = 0;
const mk = () => `s${++n}`;
function project() {
  n = 0;
  const segments = L.segmentsFromWords(WORDS, { makeId: mk });
  return { id: 'loc_1', project_id: 'proj_1', title: 'Winter launch', source_asset_id: 'vid_1', source_language: 'en', segments, speakers: L.speakersFrom(segments), variants: {} as Record<string, any> };
}
// A translator's answer: right, except French loses the brand term and Portuguese is unsure.
const ANSWERS: Record<string, Record<string, any>> = {
  fr: { s1: { text: 'Bienvenue chez ⟦1⟧.', confidence: 'high' }, s2: { text: 'Notre beurre de karité fouetté coûte 25 dollars.', confidence: 'high' }, s3: { text: 'Merci beaucoup !', confidence: 'high' } },
  es: { s1: { text: 'Bienvenidos a ⟦1⟧.', confidence: 'high' }, s2: { text: 'Nuestra ⟦1⟧ cuesta 25 dólares.', confidence: 'high' }, s3: { text: '¡Muchas gracias!', confidence: 'high' } },
  pt: { s1: { text: 'Bem-vindos à ⟦1⟧.', confidence: 'high' }, s2: { text: 'A nossa ⟦1⟧ custa 25 dólares.', confidence: 'high' }, s3: { text: 'Muito obrigado!', confidence: 'medium', note: 'Obrigado/obrigada depends on the speaker.' } },
};
function translate(loc: any, lang: string) {
  const prompt = buildTranslatePrompt({ segments: loc.segments, from: 'en', to: lang, terms: TERMS });
  const reply = JSON.stringify({ lines: loc.segments.map((s: any) => ({ id: s.id, ...ANSWERS[lang]![s.id] })) });
  loc.variants[lang] = { lines: parseTranslation(reply, loc.segments, prompt.placeholders), dub: { voices: {}, clips: {} } };
}
const tone = (seconds: number, f = 220) => Float32Array.from({ length: Math.round(seconds * FS) }, (_, i) => 0.3 * Math.sin((2 * Math.PI * f * i) / FS));
const prepared = { seconds: 8, terms: TERMS, target: { id: 'social_video', lufs: -14, truePeak: -1 }, at: AT, workspaceName: 'Golden Touch', exportedBy: 'owner@example.com' };

describe('(acceptance) one project exports three language variants with subtitles and dubbing, and flagged segments can be corrected', () => {
  it('end to end: transcript → review → translate → correct flagged lines → dub → export fr, es, pt', () => {
    const loc = project();
    // The unsure word is highlighted; translation waits for the transcript to be checked.
    expect(loc.segments.map((s: any) => s.text)).toEqual(['Welcome to Golden Touch.', 'Our Whipped Shea Butter costs 25 dollars.', 'Thank you so much!']);
    const flagged = loc.segments.filter((s: any) => L.needsReview(L.sourceFlags(s), s));
    expect(flagged.map((s: any) => s.id)).toEqual(['s2']);
    expect(L.sourceFlags(flagged[0]).map((f: any) => f.message).join(' ')).toMatch(/Check this word: Shea/);
    loc.segments[1] = { ...loc.segments[1], reviewed: true };

    for (const lang of ['fr', 'es', 'pt']) translate(loc, lang);
    // French lost "Whipped Shea Butter"; Portuguese is unsure of one line. Both are flagged, and block export.
    const fr = L.variantStatus(loc, 'fr', TERMS);
    expect(fr.waiting).toBe(1);
    expect(fr.flagsById.s2.map((f: any) => f.code)).toContain('glossary_missing');
    const pt = L.variantStatus(loc, 'pt', TERMS);
    expect(pt.flagsById.s3.map((f: any) => f.code)).toEqual(['translator_unsure']);
    expect(L.variantStatus(loc, 'es', TERMS).subtitlesReady).toBe(true);
    expect(() => buildLanguageExport({ loc, langs: ['fr', 'es', 'pt'], buffers: new Map(), prepared })).toThrow(/French isn't ready: 1 flagged lines are waiting for review/);

    // A reviewer corrects the French line and confirms the Portuguese one.
    const frLines = loc.variants.fr.lines;
    frLines[1] = L.correctLine(frLines[1], { text: 'Notre Whipped Shea Butter coûte 25 dollars.', by: 'reviewer@example.com', at: AT }, loc.segments[1]);
    loc.variants.pt.lines[2] = L.correctLine(loc.variants.pt.lines[2], { text: null, by: 'reviewer@example.com', at: AT }, loc.segments[2]);
    expect(frLines[1]).toMatchObject({ reviewed: true, edited: true, reviewed_by: 'reviewer@example.com' });
    expect(loc.variants.pt.lines[2]).toMatchObject({ reviewed: true, edited: false });
    for (const lang of ['fr', 'es', 'pt']) expect(L.variantStatus(loc, lang, TERMS)).toMatchObject({ subtitlesReady: true, waiting: 0 });

    // Dubbing: each line gets a clip, in stock voices.
    const buffers = new Map<string, any>();
    for (const lang of ['fr', 'es', 'pt']) {
      loc.variants[lang].dub.voices = { speaker_0: { type: 'stock', voice_id: 'voiceAAAAAAAA', name: 'Aria' }, speaker_1: { type: 'stock', voice_id: 'voiceBBBBBBBB', name: 'Kofi' } };
      const plan = L.dubPlan(loc, lang);
      expect(plan.todo).toHaveLength(3);
      for (const t of plan.todo) {
        const id = `dub_${lang}_${t.id}`;
        buffers.set(id, { sampleRate: FS, channels: [tone(1.2)] });
        loc.variants[lang].dub.clips[t.id] = { asset_id: id, text: t.text };
      }
      expect(L.variantStatus(loc, lang, TERMS)).toMatchObject({ dubReady: true, dubbed: 3 });
      expect(L.dubPlan(loc, lang).todo).toHaveLength(0);
    }

    const x = buildLanguageExport({ loc, langs: ['fr', 'es', 'pt'], buffers, prepared, formats: ['wav', 'mp3'], Mp3Encoder });
    const files = readZip(x.zip);
    const names = files.map((f: any) => f.name).sort();
    for (const lang of ['fr', 'es', 'pt']) {
      for (const ext of ['srt', 'vtt', 'dub.wav', 'dub.mp3']) expect(names).toContain(`${lang}/Winter-launch-${lang}${ext.startsWith('dub') ? '-' : '.'}${ext}`);
    }
    expect(names).toContain('en/Winter-launch-en.srt');
    expect(x.manifest.variants).toHaveLength(3);
    expect(x.manifest.variants.find((v: any) => v.language === 'fr')).toMatchObject({ corrected: 1, lines: 3, dub: { lines: 3 } });
    const text = (name: string) => new TextDecoder().decode(files.find((f: any) => f.name === name).data).replace(/(\S)\n(?!\n|\d)/g, '$1 ');
    expect(text('fr/Winter-launch-fr.srt')).toContain('Notre Whipped Shea Butter coûte 25 dollars.');
    expect(text('es/Winter-launch-es.vtt')).toMatch(/^WEBVTT Language: es/);
    expect(text('es/Winter-launch-es.vtt')).toContain('Nuestra Whipped Shea Butter cuesta 25 dólares.');
    // The dub track is on the original timeline: silent before the first line, sound where lines are.
    const wav = parseWav(files.find((f: any) => f.name === 'pt/Winter-launch-pt-dub.wav').data);
    expect(wav.sampleRate).toBe(FS);
    expect(wav.channels[0].length).toBe(8 * FS);
    const rms = (a: Float32Array, from: number, to: number) => Math.sqrt(a.slice(from * FS, to * FS).reduce((s, v) => s + v * v, 0) / ((to - from) * FS));
    expect(rms(wav.channels[0], 0.2, 1)).toBeGreaterThan(0.01);
    expect(rms(wav.channels[0], 4.5, 5.9)).toBeLessThan(0.001);
  });

  it('the server blocks an export while flagged lines wait for review, and records who corrected what', () => {
    const s = src('src/lib/localize-fns.js');
    const exp = s.slice(s.indexOf('export const prepareLanguageExport'), s.indexOf('export const getLocalizationMedia'));
    expect(exp).toMatch(/variantStatus\(v, l, terms\)/);
    expect(exp).toMatch(/flagged lines are waiting for review/);
    expect(exp.indexOf('REVIEW_REQUIRED')).toBeLessThan(exp.indexOf('signedUrl('));
    const cor = s.slice(s.indexOf('export const correctLines'), s.indexOf('export const setDubVoices'));
    expect(cor).toMatch(/correctLine\(line, \{ text: e\.text, by: email \}/);
    expect(cor).toMatch(/REVIEW_ROLES/);
    expect(cor).toMatch(/screenText/);
  });

  it('a change to the original line flags its translation again', () => {
    const loc = project();
    loc.segments[1].reviewed = true;
    translate(loc, 'es');
    expect(L.variantStatus(loc, 'es', TERMS).waiting).toBe(0);
    loc.segments[0] = { ...loc.segments[0], text: 'Welcome back to Golden Touch.' };
    expect(L.variantStatus(loc, 'es', TERMS).flagsById.s1.map((f: any) => f.code)).toContain('source_changed');
  });
});

describe('voice preservation needs the speaker\'s consent (Section 44)', () => {
  const sp = { id: 'speaker_0', name: 'Ama', consent_id: 'c1', preserved_voice_id: null };
  const consent = (over: Record<string, unknown> = {}) => ({ id: 'c1', subject_name: 'Ama', scope: 'voice', permitted_uses: ['dubbing'], evidence_asset_id: 'doc1', granted_at: '2026-01-01T00:00:00Z', ...over });
  it('is allowed with active consent for dubbing in their voice', () => {
    expect(L.voicePreservation(sp, consent()).ok).toBe(true);
    expect(L.voicePreservation(sp, consent({ scope: 'both' })).ok).toBe(true);
  });
  it.each([
    ['no consent linked', { ...sp, consent_id: null }, consent(), /Link Ama's consent/],
    ['consent for other uses only', sp, consent({ permitted_uses: ['advertising'] }), /didn't consent to/],
    ['likeness only', sp, consent({ scope: 'likeness' }), /likeness only, not their voice/],
    ['withdrawn', sp, consent({ withdrawn_at: '2026-06-01T00:00:00Z' }), /withdrawn/],
    ['expired', sp, consent({ expires_at: '2026-06-01T00:00:00Z' }), /expired/],
    ['no signed document', sp, consent({ evidence_asset_id: null }), /signed consent document/],
  ])('is refused: %s', (_label, speaker, c, reason) => {
    const r = L.voicePreservation(speaker, c, Date.parse(AT));
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(reason);
  });
  it('the server checks consent before cloning, before every dub batch, and deletes the voice when consent fails', () => {
    const s = src('src/lib/localize-fns.js');
    const pv = s.slice(s.indexOf('export const preserveVoice'), s.indexOf('export const removePreservedVoice'));
    expect(pv.indexOf('voicePreservation(')).toBeGreaterThan(-1);
    expect(pv.indexOf('voicePreservation(')).toBeLessThan(pv.indexOf('addVoice('));
    const check = s.slice(s.indexOf('async function checkDubVoices'), s.indexOf('export const continueDub'));
    expect(check).toMatch(/if \(!ok\.ok\) \{[\s\S]*deletePreserved\(sp\.preserved_voice_id\)[\s\S]*CONSENT_REQUIRED/);
    const cont = s.slice(s.indexOf('export const continueDub'), s.indexOf('export const prepareLanguageExport'));
    expect(cont.indexOf('checkDubVoices(')).toBeLessThan(cont.indexOf('client.speak('));
    // Changing the linked consent ends the old preserved voice.
    expect(s).toMatch(/if \(changed && s\.preserved_voice_id\) await deletePreserved/);
  });
  it('the preserved voice is recorded against the consent on each dubbed clip', () => {
    expect(src('src/lib/localize-fns.js')).toMatch(/consent_ids: choice\.type === "preserved" \? \[/);
  });
});

describe('transcription: segments, speakers and confidence', () => {
  it('breaks segments at speaker changes, pauses and sentence ends, and skips spacing', () => {
    const loc = project();
    expect(loc.segments.map((s: any) => [s.speaker, s.start, s.end])).toEqual([['speaker_0', 0, 1.55], ['speaker_0', 2.5, 5.25], ['speaker_1', 6, 7.35]]);
    expect(loc.speakers.map((s: any) => s.name)).toEqual(['Speaker 1', 'Speaker 2']);
  });
  it('keeps subtitles within two lines', () => {
    const words = Array.from({ length: 40 }, (_, i) => ({ text: 'word', start: i * 0.2, end: i * 0.2 + 0.15, speaker_id: 'a' }));
    for (const s of L.segmentsFromWords(words)) expect(s.text.length).toBeLessThanOrEqual(84);
  });
  it('a low-confidence line is flagged; without probabilities, nothing is', () => {
    const low = L.segmentsFromWords([{ text: 'Hmm', start: 0, end: 1, logprob: Math.log(0.4) }]);
    expect(L.sourceFlags(low[0]).map((f: any) => f.code)).toEqual(['low_confidence', 'unsure_words']);
    expect(L.sourceFlags(L.segmentsFromWords([{ text: 'Hi', start: 0, end: 1 }])[0])).toEqual([]);
  });
  it('speakers keep their names and consent when segments change', () => {
    const kept = L.speakersFrom([{ speaker: 'a' }, { speaker: 'b' }], [{ id: 'a', name: 'Ama', consent_id: 'c1' }]);
    expect(kept).toMatchObject([{ id: 'a', name: 'Ama', consent_id: 'c1' }, { id: 'b', name: 'Speaker 2', consent_id: null }]);
  });
  it('sends the speech-to-text request the provider expects, with a link to the file', async () => {
    const seen: any[] = [];
    const client = elevenLabsClient({
      apiKey: 'xi_'.padEnd(40, 'k'), sleep: async () => {}, now: () => 0,
      fetchFn: async (url: string, init: any) => { seen.push({ url, init }); return new Response(JSON.stringify({ language_code: 'en', words: WORDS })); },
    });
    const t = await client.transcribe({ sourceUrl: 'https://files.example.com/v.mp4', language: 'en' });
    expect(seen[0].url).toBe(`${ELEVEN.base}/v1/speech-to-text`);
    const form = seen[0].init.body as FormData;
    expect(Object.fromEntries(form.entries())).toMatchObject({ model_id: ELEVEN.transcribeModel, source_url: 'https://files.example.com/v.mp4', diarize: 'true', language_code: 'en' });
    expect(t.words).toHaveLength(WORDS.length);
  });
  it('clones and deletes a voice with the calls the provider expects', async () => {
    const seen: any[] = [];
    const client = elevenLabsClient({
      apiKey: 'xi_'.padEnd(40, 'k'), sleep: async () => {}, now: () => 0,
      fetchFn: async (url: string, init: any) => { seen.push({ url, method: init.method }); return new Response(JSON.stringify({ voice_id: 'vclone123', requires_verification: false })); },
    });
    expect((await client.addVoice({ name: 'Ama', bytes: new Uint8Array(10), mime: 'audio/mpeg' })).voiceId).toBe('vclone123');
    await client.deleteVoice('vclone123');
    expect(seen).toEqual([{ url: `${ELEVEN.base}/v1/voices/add`, method: 'POST' }, { url: `${ELEVEN.base}/v1/voices/vclone123`, method: 'DELETE' }]);
  });
});

describe('subtitles: SRT and VTT, exported and imported', () => {
  const segs = [{ start: 0, end: 1.5, text: 'Hello.' }, { start: 3661.25, end: 3663, text: 'A much longer caption line that needs to wrap onto two lines.' }];
  it('writes SRT and VTT with the right timestamps and wrapped lines', () => {
    expect(L.toSrt(segs)).toBe('1\n00:00:00,000 --> 00:00:01,500\nHello.\n\n2\n01:01:01,250 --> 01:01:03,000\nA much longer caption line that\nneeds to wrap onto two lines.\n');
    expect(L.toVtt(segs)).toMatch(/^WEBVTT\n\n1\n00:00:00\.000 --> 00:00:01\.500\nHello\./);
  });
  it('reads both back, ignoring cue settings, tags and notes', () => {
    const vtt = 'WEBVTT\n\nNOTE made elsewhere\n\n00:01.000 --> 00:02.500 align:start\n<v Ama>Hi <i>there</i>\n\n00:03.000 --> 00:04.000\nBye\n';
    expect(L.parseSubtitles(vtt).map((s: any) => [s.start, s.end, s.text, s.speaker])).toEqual([[1, 2.5, 'Hi there', 'ama'], [3, 4, 'Bye', 'speaker_0']]);
    expect(L.parseSubtitles(L.toSrt(segs)).map((s: any) => s.text)).toEqual(['Hello.', 'A much longer caption line that needs to wrap onto two lines.']);
    expect(L.parseSubtitles('not subtitles')).toEqual([]);
  });
  it('never splits a brand term across two lines', () => {
    expect(L.wrapCaption('Nuestra Whipped Shea Butter cuesta 25 dólares.')).toEqual(['Nuestra Whipped Shea', 'Butter cuesta 25 dólares.']);
    expect(L.wrapCaption('Nuestra Whipped Shea Butter cuesta 25 dólares.', 42, 2, TERMS)).toEqual(['Nuestra Whipped Shea Butter', 'cuesta 25 dólares.']);
    expect(L.toSrt([{ start: 0, end: 3, text: 'Nuestra Whipped Shea Butter cuesta 25 dólares.' }], { terms: TERMS })).toContain('Nuestra Whipped Shea Butter\ncuesta 25');
  });
  it('lays a burned-in caption out in the lower part of the frame, sized to it', () => {
    const box = captionBox(['Line one', 'Line two'], 1920, 1080);
    expect(box.font).toBe(49);
    expect(box.lines.every((l: any) => l.x === 960 && l.y > 800 && l.y < 1080)).toBe(true);
    expect(L.captionAt(segs, 1)?.text).toBe('Hello.');
    expect(L.captionAt(segs, 2)).toBeNull();
  });
});

describe('the brand glossary is protected from translation (Section 31)', () => {
  it('replaces terms with placeholders, longest first, and restores them', () => {
    const p = L.protectTerms('Golden Touch makes Whipped Shea Butter. golden touch!', TERMS);
    expect(p.text).toBe('⟦2⟧ makes ⟦1⟧. ⟦2⟧!');
    expect(L.restoreTerms('⟦2⟧ fabrique ⟦1⟧. ⟦2⟧ !', p.terms)).toEqual({ text: 'Golden Touch fabrique Whipped Shea Butter. Golden Touch !', missing: [] });
  });
  it('reports a term the translation lost, and flags a term that was translated', () => {
    expect(L.restoreTerms('fabrique du beurre', ['Whipped Shea Butter']).missing).toEqual(['Whipped Shea Butter']);
    const flags = L.translationFlags({ text: 'Bienvenue chez Golden Tooch', confidence: 'high', missing_terms: [] }, { text: 'Welcome to Golden Touch', start: 0, end: 3 }, TERMS);
    expect(flags.map((f: any) => f.code)).toEqual(['glossary_changed']);
  });
  it('the prompt tells the translator to keep placeholders, and never sends the raw terms', () => {
    const { system, user } = buildTranslatePrompt({ segments: [{ id: 'a', start: 0, end: 2, text: 'Try Golden Touch today' }], from: 'en', to: 'fr', terms: TERMS });
    expect(system).toMatch(/Keep every placeholder like ⟦1⟧ exactly/);
    expect(user).toContain('Try ⟦1⟧ today');
    expect(user).not.toContain('Golden Touch');
  });
  it('the glossary is edited in the brand kit and read from the project\'s brand', () => {
    expect(src('src/lib/server-fns.js')).toMatch(/glossary: z\.array\(z\.object\(\{ term: z\.string\(\)\.trim\(\)\.min\(1\)\.max\(80\)/);
    expect(src('src/routes/_authed/w/$tenantId/brands.jsx')).toMatch(/Never translate/);
    expect(src('src/lib/localize-fns.js')).toMatch(/glossaryTerms\(brand\)/);
  });
});

describe('translation flags for review', () => {
  const source = { text: 'Only 25 dollars today', start: 0, end: 2 };
  const flags = (line: any) => L.translationFlags({ confidence: 'high', missing_terms: [], ...line }, source).map((f: any) => f.code);
  it('flags what a reviewer should check', () => {
    expect(flags({ text: 'Seulement 25 dollars' })).toEqual([]);
    expect(flags({ text: 'Seulement vingt dollars' })).toEqual(['numbers']);
    expect(flags({ text: '' })).toEqual(['empty']);
    expect(flags({ text: 'Seulement 25 dollars', confidence: 'low', note: 'pun' })).toEqual(['translator_unsure']);
    expect(flags({ text: 'Seulement 25 dollars aujourd\'hui, avec une très longue phrase qui ne tient pas' })).toEqual(['too_fast']);
  });
  it('a line the translator skipped or garbled is kept, empty and flagged', () => {
    const out = parseTranslation('```json\n{"lines":[{"id":"a","text":"Salut","confidence":"high"}]}\n```', [{ id: 'a', text: 'Hi' }, { id: 'b', text: 'Bye' }], {});
    expect(out.map((l: any) => [l.id, l.text, l.confidence])).toEqual([['a', 'Salut', 'high'], ['b', '', 'low']]);
    expect(() => parseTranslation('sorry', [], {})).toThrow(/couldn't be read/);
  });
  it('is priced per 1,000 characters', () => {
    expect(translateUnits([{ text: 'x'.repeat(1001) }])).toBe(2);
  });
});

describe('dubbing', () => {
  it('only languages the voice model speaks are dubbed; the rest get subtitles', () => {
    expect(L.LANGUAGES.fr.dub).toBe(true);
    expect(L.LANGUAGES.yo.dub).toBe(false);
    const loc = project();
    loc.segments[1].reviewed = true;
    loc.variants.yo = { lines: loc.segments.map((s: any) => ({ id: s.id, text: `yo ${s.text}`, confidence: 'high', missing_terms: [], source_text: s.text })) };
    expect(L.variantStatus(loc, 'yo')).toMatchObject({ dubbable: false, subtitlesReady: true, dubReady: false });
  });
  it('a line corrected after dubbing needs dubbing again', () => {
    const loc = project();
    loc.variants.es = { lines: loc.segments.map((s: any) => ({ id: s.id, text: 'hola', source_text: s.text })), dub: { clips: Object.fromEntries(loc.segments.map((s: any) => [s.id, { asset_id: `a${s.id}`, text: 'hola' }])) } };
    expect(L.dubPlan(loc, 'es').todo).toHaveLength(0);
    loc.variants.es.lines[0].text = 'buenas';
    expect(L.dubPlan(loc, 'es')).toMatchObject({ todo: [{ id: 's1', text: 'buenas' }], characters: 6 });
  });
  it('flags a dubbed line that runs into the next', () => {
    const loc = project();
    loc.variants.es = { dub: { clips: { s1: { asset_id: 'x' } } } };
    expect(L.dubOverruns(loc, 'es', () => 3.5).s1.message).toMatch(/runs 1 s past its slot/);
  });
  it('is charged only for the characters read, in batches under one approved price', () => {
    const s = src('src/lib/localize-fns.js');
    expect(s).toMatch(/const units = Math\.ceil\(\(gen\.localize_request\.characters_done \?\? 0\) \/ 100\)/);
    expect(s).toMatch(/slice\(0, LOCALIZE_LIMITS\.dubBatch\)/);
  });
});

describe('models and wiring', () => {
  it('registers transcription and translation, not launched until tested with a real key', () => {
    expect(getModel('elevenlabs.transcribe')).toMatchObject({ unit: 'minute', launched: false });
    expect(getModel('base44.translate')).toMatchObject({ unit: '1000_characters', launched: false });
  });
  it('every paid step is priced before it runs', () => {
    const s = src('src/lib/localize-fns.js');
    const est = s.slice(s.indexOf('export const estimateLocalize'), s.indexOf('async function startJob'));
    expect(est.indexOf('PRICE_MISSING')).toBeLessThan(est.indexOf('ledger.estimate('));
    expect(s).toMatch(/await ledger\.reserve\(gen\.ledger_job_id, email\)/);
  });
  it('lip sync is listed as a blocker, not claimed', () => {
    expect(src('docs/BLOCKERS.md')).toMatch(/[Ll]ip sync/);
  });
});
