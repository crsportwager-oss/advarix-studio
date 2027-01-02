/** Audio studio (Section 27): tracks with rights records, loudness targets, mixing, and WAV/MP3 mix and stem exports. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript module from the Base44 app
import * as R from '../../../src/lib/audio-rules.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import * as E from '../../../src/lib/audio-engine.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import * as F from '../../../src/lib/audio-files.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { buildAudioExport } from '../../../src/lib/audio-export.js';
// @ts-expect-error plain JavaScript module from the app's dependencies
import { Mp3Encoder } from '../../../node_modules/@breezystack/lamejs/dist/lamejs.js';

const ROOT = new URL('../../../', import.meta.url).pathname;
const FS = 48_000;
const NOW = Date.parse('2027-01-02T12:00:00Z');
const sine = (f: number, amp: number, seconds: number, rate = FS) => Float32Array.from({ length: Math.round(seconds * rate) }, (_, i) => amp * Math.sin((2 * Math.PI * f * i) / rate));
const noise = (amp: number, seconds: number) => { let s = 7; return Float32Array.from({ length: Math.round(seconds * FS) }, () => { s = (s * 1103515245 + 12345) % 2 ** 31; return amp * ((s / 2 ** 31) * 2 - 1); }); };
const text = (b: Uint8Array) => new TextDecoder().decode(b);

// A workspace's library: a generated stock-voice narration, a licensed music upload, a recorded interview
// with the speaker's voice consent, and an unlicensed sound effect.
const assets: Record<string, any> = {
  narr: { id: 'narr', name: 'Narration.mp3', type: 'audio', checksum: 'c1', duration_seconds: 3, provenance: { job_id: 'job_1', provider: 'ElevenLabs API', model: 'elevenlabs.voice', voice: 'Rachel', consent_ids: [] } },
  music: { id: 'music', name: 'Bed.wav', type: 'audio', checksum: 'c2', duration_seconds: 4, licence_id: 'lic_music', provenance: { source: 'upload' } },
  talk: { id: 'talk', name: 'Interview.wav', type: 'audio', checksum: 'c3', duration_seconds: 2, licence_id: 'lic_talk', provenance: { source: 'upload' } },
  door: { id: 'door', name: 'Door.wav', type: 'audio', checksum: 'c4', duration_seconds: 1, provenance: { source: 'upload' } },
};
const licences: Record<string, any> = {
  lic_music: { id: 'lic_music', type: 'royalty_free', commercial_use: true, attribution_required: true, attribution_text: 'Music by Kofi Beats' },
  lic_talk: { id: 'lic_talk', type: 'owned', commercial_use: true },
};
const consent = { id: 'con_ada', subject_name: 'Ada Obi', scope: 'voice', permitted_uses: ['advertising', 'social_media'], granted_at: '2026-06-01T00:00:00Z', evidence_asset_id: 'ev1', withdrawn_at: null, expires_at: null };
const rightsOf = (t: any, use = 'advertising', c: any = consent) => R.trackRights(t, assets[t.asset_id], { licence: licences[assets[t.asset_id]?.licence_id] ?? null, consent: t.consent_id === c?.id ? c : null, use, now: NOW });
let n = 0;
const track = (over: Record<string, unknown>) => R.cleanTrack({ kind: 'music', start: 0, ...over }, () => `t${++n}`);

describe('(acceptance) a multi-track project exports a correct mix and stems, with each track\'s rights record attached', () => {
  const tracks = [
    track({ id: 'nar', asset_id: 'narr', name: 'Narration', kind: 'narration', start: 0.5, fade_out: 0.2 }),
    track({ id: 'bed', asset_id: 'music', name: 'Music bed', kind: 'music', gain_db: -8, fade_in: 0.5, fade_out: 0.5, pan: -0.2 }),
    track({ id: 'int', asset_id: 'talk', name: 'Interview', kind: 'dialogue', start: 1.5, consent_id: 'con_ada', cleanup: true }),
    track({ id: 'off', asset_id: 'narr', name: 'Alt take', kind: 'narration', mute: true }),
  ];
  const mix = { id: 'mix_1', title: 'Winter shea spot', use: 'advertising', target_id: 'social_video', length_seconds: 4, tracks };
  const buffers = new Map<string, any>([
    ['narr', { sampleRate: FS, channels: [sine(220, 0.4, 3)] }],
    ['music', { sampleRate: 44_100, channels: [sine(110, 0.3, 4, 44_100), sine(165, 0.3, 4, 44_100)] }],
    ['talk', { sampleRate: FS, channels: [sine(330, 0.3, 2)] }],
  ]);
  const rights = Object.fromEntries(R.audibleTracks(tracks).map((t: any) => [t.id, rightsOf(t)]));
  const target = { id: 'social_video', ...R.loudnessTargets()['social_video'] };
  const prepared = { rights, target, seconds: 4, workspaceName: 'Golden Touch', exportedBy: 'owner@example.com', at: '2027-01-02T12:00:00.000Z' };
  const x = buildAudioExport({ mix, buffers, prepared, formats: ['wav', 'mp3'], Mp3Encoder });
  const files = F.readZip(x.zip);
  const get = (name: string) => files.find((f: any) => f.name === name)!;

  it('every audible track passes its rights check; the muted take is left out', () => {
    expect(R.mixProblems(mix, { rightsOf: (t: any) => rights[t.id], durationOf: (id: string) => assets[id].duration_seconds }).ready).toBe(true);
    expect(Object.keys(rights)).toEqual(['nar', 'bed', 'int']);
  });
  it('the ZIP holds the mix and one stem per audible track, in WAV and MP3, with rights.json and CREDITS.txt', () => {
    expect(files.map((f: any) => f.name)).toEqual([
      'Winter-shea-spot-mix.wav', 'Winter-shea-spot-mix.mp3',
      'stems/01-Narration.wav', 'stems/01-Narration.mp3', 'stems/02-Music-bed.wav', 'stems/02-Music-bed.mp3', 'stems/03-Interview.wav', 'stems/03-Interview.mp3',
      'rights.json', 'CREDITS.txt',
    ]);
    expect(files.every((f: any) => f.crcOk)).toBe(true);
  });
  it('the mix is 4 s of 24-bit 48 kHz stereo at the target loudness, under the peak ceiling', () => {
    const w = F.parseWav(get('Winter-shea-spot-mix.wav').data);
    expect([w.sampleRate, w.bits, w.channels.length, w.channels[0].length]).toEqual([48_000, 24, 2, 4 * FS]);
    expect(E.integratedLoudness(w.channels, FS).lufs).toBeCloseTo(-14, 1);
    expect(E.truePeak(w.channels)).toBeLessThanOrEqual(-1 + 0.05);
    expect(x.loudness.finalLufs).toBe(-14);
  });
  it('the stems add up to the mix, sample for sample, and each stem holds only its own track', () => {
    const mixWav = F.parseWav(get('Winter-shea-spot-mix.wav').data).channels;
    const stems = ['01-Narration', '02-Music-bed', '03-Interview'].map((s) => F.parseWav(get(`stems/${s}.wav`).data).channels);
    let err = 0;
    for (let c = 0; c < 2; c++) for (let i = 0; i < mixWav[c].length; i++) err = Math.max(err, Math.abs(stems.reduce((a, s) => a + s[c][i], 0) - mixWav[c][i]));
    expect(err).toBeLessThan(1e-5);
    // Narration starts at 0.5 s and the interview at 1.5 s: silent before then.
    expect(Math.max(...stems[0][0].subarray(0, 0.49 * FS).map(Math.abs))).toBe(0);
    expect(Math.max(...stems[2][0].subarray(0, 1.49 * FS).map(Math.abs))).toBe(0);
    expect(Math.max(...stems[2][0].subarray(1.6 * FS, 3.4 * FS).map(Math.abs))).toBeGreaterThan(0.05);
  });
  it('the MP3s are real MP3 with an ID3 tag naming the sources and credits', () => {
    const mp3 = get('Winter-shea-spot-mix.mp3').data;
    expect(text(mp3.subarray(0, 3))).toBe('ID3');
    const size = ((mp3[6] << 21) | (mp3[7] << 14) | (mp3[8] << 7) | mp3[9]) + 10;
    expect(mp3[size]).toBe(0xff);
    expect(mp3[size + 1] & 0xe0).toBe(0xe0);
    expect(text(mp3.subarray(0, size))).toContain('Music by Kofi Beats');
    expect(text(get('stems/03-Interview.mp3').data.subarray(0, 800))).toContain('consent con_ada from Ada Obi');
  });
  it('each WAV names its own sources and licences in its metadata', () => {
    const mixInfo = F.parseWav(get('Winter-shea-spot-mix.wav').data).info;
    expect(mixInfo.INAM).toBe('Winter shea spot (full mix)');
    expect(mixInfo.ICOP).toBe('Music by Kofi Beats');
    expect(mixInfo.ICMT).toContain('Narration [Narration]: generated by ElevenLabs API (elevenlabs.voice), voice Rachel');
    expect(mixInfo.ICMT).toContain('Interview [Dialogue]: uploaded; licence lic_talk (owned); consent con_ada from Ada Obi');
    expect(F.parseWav(get('stems/02-Music-bed.wav').data).info.ICMT).toBe('Source: Music bed [Music]: uploaded; licence lic_music (royalty_free); credit: Music by Kofi Beats');
  });
  it('rights.json attaches each track\'s source, provider, licence and consent record, and its stem files', () => {
    const m = JSON.parse(text(get('rights.json').data));
    expect(m.format).toBe('advarix-audio-rights/1');
    expect(m.files).toEqual(['Winter-shea-spot-mix.wav', 'Winter-shea-spot-mix.mp3']);
    expect(m.loudness).toMatchObject({ target: 'social_video', target_lufs: -14, true_peak_ceiling_dbtp: -1, final_lufs: -14 });
    expect(m.tracks.map((t: any) => t.id)).toEqual(['nar', 'bed', 'int']);
    const [nar, bed, int] = m.tracks;
    expect(nar.rights).toMatchObject({ source: 'generated', provider: 'ElevenLabs API', model: 'elevenlabs.voice', voice: 'Rachel', licence: null, consent: null, ok: true });
    expect(bed.rights).toMatchObject({ source: 'upload', provider: null, licence: { id: 'lic_music', commercial_use: true, attribution: 'Music by Kofi Beats' }, ok: true });
    expect(int.rights).toMatchObject({ source: 'upload', licence: { id: 'lic_talk' }, consent: { id: 'con_ada', subject: 'Ada Obi', scope: 'voice', status: 'active' }, ok: true });
    expect(int.stems).toEqual(['stems/03-Interview.wav', 'stems/03-Interview.mp3']);
    expect(m.credits).toEqual(['Music by Kofi Beats']);
    expect(text(get('CREDITS.txt').data)).toContain('Credits to show: Music by Kofi Beats');
  });
  it('exports WAV only or MP3 only when asked', () => {
    const wavOnly = F.readZip(buildAudioExport({ mix, buffers, prepared, formats: ['wav'] }).zip).map((f: any) => f.name);
    expect(wavOnly.filter((f: string) => f.endsWith('.mp3'))).toEqual([]);
    expect(wavOnly).toContain('stems/03-Interview.wav');
    expect(() => buildAudioExport({ mix, buffers, prepared, formats: ['mp3'] })).toThrow(/MP3 encoder/);
  });
});

describe('rights records: source, provider, licence and consent per track', () => {
  it('an upload without a licence, or whose licence bars commercial use, is blocked', () => {
    expect(rightsOf(track({ asset_id: 'door', kind: 'sfx' }))).toMatchObject({ ok: false, reason: 'No licence is recorded for this asset.', source: 'upload' });
    licences.lic_nc = { id: 'lic_nc', type: 'cc-by-nc', commercial_use: false };
    assets.nc = { ...assets.door, id: 'nc', licence_id: 'lic_nc' };
    expect(rightsOf(track({ asset_id: 'nc', kind: 'sfx' })).reason).toMatch(/commercial use/);
  });
  it("a recording of someone's voice needs their voice consent, for this use", () => {
    expect(rightsOf(track({ asset_id: 'talk', kind: 'dialogue' })).reason).toMatch(/Link their voice consent/);
    expect(rightsOf(track({ asset_id: 'talk', kind: 'dialogue', consent_id: 'con_ada' }), 'website').reason).toMatch(/didn't consent to: Website/);
    expect(rightsOf(track({ asset_id: 'talk', kind: 'dialogue', consent_id: 'con_ada' }), 'advertising', { ...consent, withdrawn_at: '2026-12-01T00:00:00Z' }).reason).toMatch(/withdrawn/);
    expect(rightsOf(track({ asset_id: 'talk', kind: 'dialogue', consent_id: 'con_ada' }), 'advertising', { ...consent, scope: 'likeness' }).reason).toMatch(/likeness only/);
    // The same file as music needs no voice consent, only its licence.
    expect(rightsOf(track({ asset_id: 'talk', kind: 'music' })).ok).toBe(true);
  });
  it('a generated stock voice needs no licence or consent; a missing or non-audio file is blocked', () => {
    expect(rightsOf(track({ asset_id: 'narr', kind: 'narration' }))).toMatchObject({ ok: true, source: 'generated', provider: 'ElevenLabs API' });
    expect(R.trackRights(track({ asset_id: 'gone' }), null).ok).toBe(false);
    expect(R.trackRights(track({ asset_id: 'img' }), { id: 'img', name: 'x.png', type: 'image', provenance: { job_id: 'j' } }).reason).toMatch(/isn't an audio file/);
  });
  it('a mix with a blocked track can\'t be exported; muting it lets the rest through', () => {
    const tracks = [track({ id: 'a', asset_id: 'narr', kind: 'narration' }), track({ id: 'b', asset_id: 'door', name: 'Door', kind: 'sfx' })];
    const p = R.mixProblems({ tracks }, { rightsOf, durationOf: (id: string) => assets[id].duration_seconds });
    expect(p.ready).toBe(false);
    expect(p.errors[0]).toMatchObject({ code: 'RIGHTS_UNVERIFIED', track_id: 'b' });
    tracks[1].mute = true;
    expect(R.mixProblems({ tracks }, { rightsOf, durationOf: (id: string) => assets[id].duration_seconds }).ready).toBe(true);
  });
  it('the server works rights out again before every export, and stores them on each track', () => {
    const s = readFileSync(join(ROOT, 'src/lib/audio-fns.js'), 'utf8');
    const prep = s.slice(s.indexOf('export const prepareAudioExport'), s.indexOf('// --- Sound effects'));
    expect(prep).toMatch(/rightsFor\(view\.tracks, lib, view\.use\)/);
    expect(prep).toMatch(/mixProblems\(/);
    expect(prep.indexOf('if (errors.length) throw')).toBeLessThan(prep.indexOf('urlsFor('));
    expect(prep).toMatch(/CAN\.edit/);
  });
});

describe('loudness targets per channel are configurable', () => {
  it('has the published channel targets', () => {
    const t = R.loudnessTargets();
    expect([t.streaming.lufs, t.podcast.lufs, t.broadcast_ebu.lufs, t.broadcast_atsc.lufs]).toEqual([-14, -16, -23, -24]);
    expect([t.broadcast_ebu.truePeak, t.broadcast_atsc.truePeak]).toEqual([-1, -2]);
    expect(t.none.lufs).toBeNull();
  });
  it('an admin change applies, bounded: out-of-range values keep the built-in figure', () => {
    const t = R.loudnessTargets({ podcast: { lufs: -19, truePeak: -1.5 }, streaming: { lufs: 3, truePeak: 4 } });
    expect(t.podcast).toMatchObject({ lufs: -19, truePeak: -1.5, changed: true });
    expect(t.streaming).toMatchObject({ lufs: -14, truePeak: -1, changed: false });
    expect(R.cleanTargetChange({ lufs: -40 })).toBeNull();
    expect(R.cleanTargetChange({ lufs: -18.04, source: 'javascript:x' })).toEqual({ lufs: -18 });
  });
  it('normalizes to the chosen target, holding back to stay under the true-peak ceiling', () => {
    const quiet = { tracks: [track({ id: 'q', asset_id: 'q' })], buffers: new Map([['q', { sampleRate: FS, channels: [noise(0.05, 3)] }]]), seconds: 3 };
    for (const [id, lufs] of [['broadcast_ebu', -23], ['podcast', -16]] as const) {
      const out = E.normalize(E.renderMix(quiet), R.loudnessTargets()[id]);
      expect(E.integratedLoudness(out.mix, FS).lufs).toBeCloseTo(lufs, 1);
    }
    // A spiky signal can't reach -14 LUFS without passing -1 dBTP: the gain is held back.
    const spiky = Float32Array.from(noise(0.01, 3), (v, i) => (i % 4800 === 0 ? 0.9 : v));
    const out = E.normalize(E.renderMix({ ...quiet, buffers: new Map([['q', { sampleRate: FS, channels: [spiky] }]]) }), { lufs: -14, truePeak: -1 });
    expect(out.loudness.heldBack).toBe(true);
    expect(E.truePeak(out.mix)).toBeLessThanOrEqual(-0.95);
    // "Don't normalize" leaves the level alone.
    expect(E.normalize(E.renderMix(quiet), R.loudnessTargets().none).loudness.gainDb).toBe(0);
  });
});

describe('loudness and peak measurement (ITU-R BS.1770-4)', () => {
  it('matches the standard K-weighting coefficients at 48 kHz', () => {
    const [shelf, hp] = E.kWeighting(48_000);
    expect(shelf.b.map((v: number) => +v.toFixed(8))).toEqual([1.53512486, -2.69169619, 1.19839281]);
    expect(shelf.a.map((v: number) => +v.toFixed(8))).toEqual([-1.69065929, 0.73248077]);
    expect(hp.a.map((v: number) => +v.toFixed(8))).toEqual([-1.99004745, 0.99007225]);
  });
  it('a full-scale 1 kHz sine reads about -3.01 LUFS per channel (0 LUFS in stereo)', () => {
    const s = sine(1000, 1, 5);
    expect(E.integratedLoudness([s], FS).lufs).toBeCloseTo(-3.01, 1);
    expect(E.integratedLoudness([s, s], FS).lufs).toBeCloseTo(0, 1);
    expect(E.integratedLoudness([sine(1000, 0.1, 5), sine(1000, 0.1, 5)], FS).lufs).toBeCloseTo(-20, 1);
  });
  it('the gates ignore silence: adding silence barely changes the reading', () => {
    const s = sine(1000, 0.1, 3);
    const padded = new Float32Array(FS * 9);
    padded.set(s, FS * 3);
    // Only the blocks that straddle the edges are partly silent; ungated, the reading would fall by 4.8 dB.
    expect(Math.abs(E.integratedLoudness([padded, padded], FS).lufs - E.integratedLoudness([s, s], FS).lufs)).toBeLessThan(0.5);
    expect(E.integratedLoudness([new Float32Array(FS)], FS).lufs).toBe(-Infinity);
  });
  it('true peak finds peaks between samples', () => {
    const x = Float32Array.from({ length: 4800 }, (_, i) => Math.sin((2 * Math.PI * 12_000 * i) / FS + Math.PI / 4));
    expect(Math.max(...x.map(Math.abs))).toBeCloseTo(0.707, 2);
    expect(E.truePeak([x])).toBeGreaterThan(-0.5);
  });
});

describe('the mixing timeline: sync, trim, gain, pan, fades, mute and solo', () => {
  const buffers = new Map([['a', { sampleRate: FS, channels: [new Float32Array(FS * 2).fill(0.5)] }]]);
  const one = (over: Record<string, unknown>) => E.renderMix({ tracks: [track({ id: 'x', asset_id: 'a', ...over })], buffers, seconds: 3 }).stems[0].channels;
  it('places a track at its start time and plays its trimmed part', () => {
    const [L] = one({ start: 1, trim_in: 0.5, trim_out: 1 });
    expect(L[FS - 1]).toBe(0);
    expect(L[FS + 10]).toBeGreaterThan(0);
    expect(L[Math.round(1.5 * FS) + 10]).toBe(0);
  });
  it('applies gain in dB and pans with equal power', () => {
    const [L, R2] = one({ gain_db: -6 });
    expect(L[100]).toBeCloseTo(0.5 * 10 ** (-6 / 20), 4);
    expect(L[100]).toBeCloseTo(R2[100], 6);
    const [pl, pr] = one({ pan: -1 });
    expect(pr[100]).toBeCloseTo(0, 6);
    expect(pl[100] ** 2 + pr[100] ** 2).toBeCloseTo(2 * 0.25, 4);
  });
  it('fades in and out', () => {
    const [L] = one({ fade_in: 1, fade_out: 0.5 });
    expect(L[0]).toBe(0);
    expect(L[FS / 2]).toBeCloseTo(0.25, 2);
    expect(L[2 * FS - 1]).toBeLessThan(0.01);
  });
  it('muted tracks are left out; soloed tracks are the only ones in', () => {
    const tracks = [track({ id: 'm', asset_id: 'a', mute: true }), track({ id: 's', asset_id: 'a', solo: true }), track({ id: 'o', asset_id: 'a' })];
    expect(R.audibleTracks(tracks).map((t: any) => t.id)).toEqual(['s']);
    expect(R.audibleTracks(tracks.map((t: any) => ({ ...t, solo: false }))).map((t: any) => t.id)).toEqual(['s', 'o']);
  });
  it('the mix length comes from the synced video, else the end of the last track', () => {
    const tracks = [track({ asset_id: 'narr', start: 2 }), track({ asset_id: 'music', start: 0.5, trim_out: 1 })];
    expect(R.mixSeconds({ tracks }, (id: string) => assets[id].duration_seconds)).toBe(5);
    expect(R.mixSeconds({ tracks, length_seconds: 12 }, () => 0)).toBe(12);
    const p = R.mixProblems({ tracks: [track({ asset_id: 'narr', kind: 'narration', start: 14 })], length_seconds: 12 }, { rightsOf, durationOf: () => 3 });
    expect(p.warnings.map((w: any) => w.message).join(' ')).toMatch(/after the end of the video/);
  });
  it('clean-up cuts low rumble and quiets noise between words', () => {
    const rumble = Float32Array.from(sine(30, 0.3, 2), (v, i) => v + (i > FS ? 0.002 * Math.sin(i) : 0));
    const b = new Map([['r', { sampleRate: FS, channels: [rumble] }]]);
    const [raw] = E.renderMix({ tracks: [track({ id: 'r', asset_id: 'r' })], buffers: b, seconds: 2 }).stems[0].channels;
    const [clean] = E.renderMix({ tracks: [track({ id: 'r', asset_id: 'r', cleanup: true })], buffers: b, seconds: 2 }).stems[0].channels;
    const rms = (x: Float32Array) => Math.sqrt(x.reduce((a, v) => a + v * v, 0) / x.length);
    expect(rms(clean)).toBeLessThan(rms(raw) * 0.3);
  });
  it('a track is bounded when stored', () => {
    const t = R.cleanTrack({ asset_id: 'a', kind: 'weird', gain_db: 99, pan: -7, trim_in: 3, trim_out: 2, start: -4, name: '  x  '.repeat(50) }, () => 'id');
    expect(t).toMatchObject({ kind: 'narration', gain_db: 12, pan: -1, trim_in: 3, trim_out: null, start: 0 });
    expect(t.name.length).toBeLessThanOrEqual(R.AUDIO_LIMITS.name);
  });
});

describe('files: WAV, ZIP and ID3', () => {
  it('WAV round-trips at 16 and 24 bits, with INFO metadata', () => {
    const x = [sine(440, 0.5, 0.1), sine(660, -0.25, 0.1)];
    for (const bits of [16, 24]) {
      const w = F.parseWav(F.encodeWav(x, FS, { bits, info: { INAM: 'Tëst', ICMT: 'odd' } }));
      expect(w.bits).toBe(bits);
      expect(w.info).toEqual({ INAM: 'Tëst', ICMT: 'odd' });
      expect(Math.abs(w.channels[1][37] - x[1]![37]!)).toBeLessThan(bits === 16 ? 1e-4 : 1e-6);
    }
  });
  it('ZIP CRCs match the standard value', () => {
    expect(F.crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
    const z = F.readZip(F.zipFiles([{ name: 'a/é.txt', data: 'hi' }, { name: 'b.bin', data: new Uint8Array([1, 2, 3]) }]));
    expect(z.map((f: any) => [f.name, f.data.length, f.crcOk])).toEqual([['a/é.txt', 2, true], ['b.bin', 3, true]]);
  });
  it('the MP3 encoder is loaded only when someone exports', () => {
    const panel = readFileSync(join(ROOT, 'src/components/studio/AudioPanel.jsx'), 'utf8');
    expect(panel).not.toMatch(/^import .*lamejs/m);
    expect(panel).toMatch(/import\("@breezystack\/lamejs"\)/);
  });
});
