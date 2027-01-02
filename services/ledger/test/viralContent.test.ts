/** Viral content engine (Section 26): variants state hypotheses, results link to variants and teach, no promises of reach. */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript module from the Base44 app
import * as W from '../../../src/lib/viral-copy.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import * as V from '../../../src/lib/viral-rules.js';

const ROOT = new URL('../../../', import.meta.url).pathname;
const src = (f: string) => readFileSync(join(ROOT, 'src/lib', f), 'utf8');
let n = 0;
const makeId = () => `v${++n}`;
const beats = (...s: number[]) => s.map((seconds, i) => ({ seconds, shows: `Shot ${i + 1}`, says: '' }));
const variant = (over: Record<string, unknown> = {}) => V.cleanVariant({
  name: 'Question', hook_type: 'question', hook_text: 'Why does your skin crack every January?', beats: beats(2, 3, 5, 5), captions: [{ at: 0, text: 'Why every January?' }],
  cta: 'Shop the bar', hypothesis: { change: 'A question hook', direction: 'raise', metric: 'retention_3s', because: 'It opens a loop' }, ...over,
}, makeId);
const mkTest = (id: string, variants: unknown[], over: Record<string, unknown> = {}) => ({ id, code: id.toUpperCase().padEnd(4, 'X').slice(0, 4), title: `Test ${id}`, idea: 'Whipped shea for winter hands', platforms: ['tiktok', 'reels'], target_seconds: 15, primary_metric: 'retention_3s', variants, ...over });

describe('(acceptance) variants store their hypotheses', () => {
  it('a variant keeps its hypothesis, and reads it as one sentence', () => {
    const v = variant();
    expect(v.hypothesis).toEqual({ change: 'A question hook', direction: 'raise', metric: 'retention_3s', because: 'It opens a loop' });
    expect(V.hypothesisText(v)).toBe('A question hook will raise 3-second retention. Why: It opens a loop');
    expect(V.hypothesisText(variant({ hypothesis: { change: 'a faster cut', direction: 'lower', metric: 'avg_watch_pct' } }))).toBe('A faster cut will lower average watch time (% of the video).');
  });
  it('a variant without one can be saved as a draft but not exported or storyboarded', () => {
    const v = variant({ hypothesis: { change: '', metric: null } });
    const r = V.variantProblems(v, mkTest('t', [v]));
    expect(r.ready).toBe(false);
    expect(r.errors[0]).toMatchObject({ code: 'HYPOTHESIS_REQUIRED' });
    const fns = src('viral-fns.js');
    const ready = fns.slice(fns.indexOf('async function readyVariant'), fns.indexOf('export const exportVariant'));
    expect(ready).toMatch(/variantProblems\(v, view/);
    expect(ready).toMatch(/if \(errors\.length\) throw invalid/);
    expect(fns.slice(fns.indexOf('export const exportVariant'), fns.indexOf('export const makeVariantStoryboard'))).toMatch(/await readyVariant\(/);
    expect(fns.slice(fns.indexOf('export const makeVariantStoryboard'))).toMatch(/await readyVariant\(/);
  });
  it('the server stores what cleanVariant keeps, hypothesis included, and the schema says so', () => {
    const fns = src('viral-fns.js');
    expect(fns.slice(fns.indexOf('export const saveVariant'), fns.indexOf('export const deleteVariant'))).toMatch(/const v = cleanVariant\(\{ \.\.\.data\.variant/);
    expect(readFileSync(join(ROOT, 'base44/entities/ViralTest.jsonc'), 'utf8')).toMatch(/hypothesis \{change, direction, metric, because\}/);
  });
  it('AI-written variants without a hypothesis are dropped, not saved', () => {
    const reply = JSON.stringify({ variants: [
      { name: 'A', hook_type: 'story', hook_text: 'I almost closed the shop.', beats: [{ seconds: 3, shows: 'Empty shop' }], hypothesis: { change: 'A story hook', direction: 'raise', metric: 'completion' } },
      { name: 'B', hook_type: 'question', hook_text: 'Dry hands?', beats: [{ seconds: 3, shows: 'Hands' }] },
    ] });
    const out = W.parseViralVariants(`Here you go: ${reply}`, 3, makeId);
    expect(out.map((v: { name: string }) => v.name)).toEqual(['A']);
    expect(out[0]).toMatchObject({ source: 'ai', is_control: false, hypothesis: { change: 'A story hook', metric: 'completion', direction: 'raise' } });
  });
});

describe('(acceptance) imported results link to the variant and update future recommendations', () => {
  const a = variant({ id: 'qa', hook_type: 'question' });
  const b = variant({ id: 'ra', hook_type: 'result_first', is_control: true, hypothesis: { change: 'Showing the result first', metric: 'retention_3s' } });
  const t1 = mkTest('k7q2', [a, b]);
  it('rows are linked to variants by the code in the file, or the variant chosen', () => {
    const csv = 'Variant,Video views,Average watch time,3-second retention,Shares,Saves,Video link\nK7Q2-A,"1,200",0:07,62%,30,12,https://www.tiktok.com/@gt/video/1\nb,1000,6.1,48%,10,5,\nZ9,10,1,1,1,1,\n';
    const r = V.readResults(csv, t1);
    expect(r.error).toBeNull();
    expect(r.rows.map((x: { variant_id: string; views: number; retention_3s: number }) => [x.variant_id, x.views, x.retention_3s])).toEqual([['qa', 1200, 0.62], ['ra', 1000, 0.48]]);
    expect(r.rows[0]).toMatchObject({ avg_watch_seconds: 7, shares: 30, saves: 12, post_ref: 'https://www.tiktok.com/@gt/video/1' });
    expect(r.skipped).toEqual(['Row 4: no variant with the code "Z9".']);
    const one = V.readResults('Date;Views;Average view duration;Subscribers gained\n2027-01-01;4 500;0:12;9\n', t1, { variantId: 'ra' });
    expect(one.rows).toEqual([expect.objectContaining({ variant_id: 'ra', views: 4500, avg_watch_seconds: 12, follows: 9, posted_on: '2027-01-01' })]);
    expect(V.readResults('Views\n100\n', t1).error).toMatch(/Choose which variant these results are for, or add a Variant column/);
    expect(V.readResults('Likes\n100\n', t1, { variantId: 'qa' }).error).toMatch(/needs a Views column/);
  });
  it('each stored row carries the test, the variant, the import and who authorized it', () => {
    const fns = src('viral-fns.js');
    const store = fns.slice(fns.indexOf('async function storeResults'), fns.indexOf('export const importResults'));
    expect(store).toMatch(/test_id: test\.id, import_id: importId, \.\.\.meta, \.\.\.r,/);
    expect(store).toMatch(/authorized_by: membership\.id, authorized_at: at/);
    expect(readFileSync(join(ROOT, 'base44/entities/PerformanceResult.jsonc'), 'utf8')).toMatch(/"required": \["tenant_id", "test_id", "variant_id", "views"\]/);
  });
  it('a verdict per hypothesis, once each side has enough views', () => {
    const rows = V.readResults('Variant,Views,3-second retention\nA,1200,62%\nB,1000,48%\n', t1).rows.map((r: object) => ({ ...r, test_id: 'k7q2' }));
    const e = V.evaluateTest(t1, rows);
    expect(e.map((x: { verdict: string }) => x.verdict)).toEqual(['supported', 'baseline']);
    expect(e[0].lift).toBeCloseTo(0.2917, 3);
    const few = V.evaluateTest(t1, rows.map((r: { views: number }) => ({ ...r, views: 100 })));
    expect(few[0].verdict).toBe('not_enough_data');
    const flat = V.evaluateTest(t1, [{ ...rows[0], retention_3s: 0.5 }, rows[1]]);
    expect(flat[0].verdict).toBe('no_clear_difference');
    const worse = V.evaluateTest(t1, [{ ...rows[0], retention_3s: 0.3 }, rows[1]]);
    expect(worse[0].verdict).toBe('not_supported');
  });
  it('recommendations come only from results, need two tests, and change as results are imported', () => {
    const c = variant({ id: 'qb', hook_type: 'question' });
    const d = variant({ id: 'sb', hook_type: 'story', hypothesis: { change: 'A story hook', metric: 'retention_3s' } });
    const t2 = mkTest('m3p8', [c, d]);
    const rows1 = [{ test_id: 'k7q2', variant_id: 'qa', views: 1200, retention_3s: 0.62 }, { test_id: 'k7q2', variant_id: 'ra', views: 1000, retention_3s: 0.48 }];
    expect(V.recommendations([t1, t2], [])).toEqual([]);
    expect(V.recommendations([t1, t2], rows1)).toEqual([]); // one test isn't a pattern
    const rows2 = [...rows1, { test_id: 'm3p8', variant_id: 'qb', views: 900, retention_3s: 0.55 }, { test_id: 'm3p8', variant_id: 'sb', views: 800, retention_3s: 0.5 }];
    const recs = V.recommendations([t1, t2], rows2);
    const q = recs.find((r: { attr: string; value: string }) => r.attr === 'hook_type' && r.value === 'question');
    expect(q).toMatchObject({ metric: 'retention_3s', tests: 2, variants: 2 });
    expect(q.lift).toBeCloseTo((0.62 / 0.48 - 1 + 0.55 / 0.5 - 1) / 2, 5);
    expect(recs[0]).toBe(q);
    expect(V.recommendationText(q)).toBe('Question hooks: +20% 3-s retention against the rest of their test, across 2 variants in 2 of your tests.');
    expect(V.hookHint(recs, 'question')).toBe('+20% 3-s retention in 2 of your tests');
    // A new import that goes the other way changes the recommendation straight away.
    const rows3 = [...rows2, { test_id: 'm3p8', variant_id: 'qb', views: 5000, retention_3s: 0.2 }];
    const after = V.recommendations([t1, t2], rows3).find((r: { attr: string; value: string }) => r.attr === 'hook_type' && r.value === 'question');
    expect(after.lift).toBeLessThan(q.lift);
  });
  it('the variant writer is told what worked, and the Shorts tab gets recommendations from every test in the workspace', () => {
    const recs = [{ metric: 'retention_3s', attr: 'hook_type', value: 'question', lift: 0.2, variants: 2, tests: 2, views: 3900 }];
    const { user } = W.buildViralPrompt({ test: mkTest('k7q2', []), count: 2, recs });
    expect(user).toContain("WHAT HAS WORKED IN THIS WORKSPACE'S OWN RESULTS (patterns, not rules):\n- Question hooks: +20% 3-s retention");
    expect(src('viral-copy-fns.js')).toMatch(/const \[brand, recs\] = await Promise\.all\(\[brandOf\(entities, workspace, project\), workspaceLearning\(entities, workspace\)\]\);/);
    expect(src('viral-fns.js')).toMatch(/recommendations: recommendations\(tests, views\)/);
  });
});

describe('(acceptance) no "guaranteed viral" claims anywhere in the product', () => {
  const files = (dir: string): string[] => readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) return f === 'node_modules' ? [] : files(p);
    return /\.(jsx?|tsx?|md|jsonc?|html|css)$/.test(f) ? [p] : [];
  });
  it('no source file, screen, help page, email, legal page, doc or schema promises reach', () => {
    const scanned = ['src', 'docs', 'base44', 'public'].flatMap((d) => { try { return files(join(ROOT, d)); } catch { return []; } });
    expect(scanned.length).toBeGreaterThan(200);
    const hits = scanned.flatMap((f) => V.guaranteePhrases(readFileSync(f, 'utf8').split('\n')).map((p: string) => `${f.slice(ROOT.length)}: ${p}`));
    expect(hits).toEqual([]);
  });
  it('knows a promise of reach from ordinary words', () => {
    expect(V.guaranteePhrases(['Guaranteed to go viral!', 'This will go viral', 'guaranteed views and followers', '100% viral', 'It can\'t flop', 'Followers guaranteed', 'viral every time'])).toHaveLength(7);
    expect(V.guaranteePhrases(['A viral moment from our market stall', 'We guarantee fresh shea', 'Results vary', 'Satisfaction guaranteed or your money back'])).toEqual([]);
  });
  it('is blocked in variants, test ideas and requests to the writer, and AI variants that promise it are dropped', () => {
    const v = variant({ captions: [{ at: 1, text: 'Guaranteed to go viral' }] });
    expect(V.variantProblems(v, mkTest('t', [v])).errors.map((e: { code: string }) => e.code)).toEqual(['GUARANTEE_LANGUAGE']);
    expect(W.viralRequestProblems({ test: mkTest('t', []), count: 1, instructions: 'make sure it will go viral' })[0].code).toBe('GUARANTEE_LANGUAGE');
    const reply = JSON.stringify({ variants: [{ name: 'X', hook_type: 'question', hook_text: 'This will go viral', beats: [{ seconds: 3, shows: 'x' }], hypothesis: { change: 'A bold hook', metric: 'retention_3s' } }] });
    expect(W.parseViralVariants(reply, 1, makeId)).toBeNull();
    const fns = src('viral-fns.js');
    expect(fns.slice(fns.indexOf('export const saveViralTest'), fns.indexOf('const text ='))).toMatch(/guaranteePhrases\(\[data\.test\.title, data\.test\.idea\]\)/);
    expect(fns.slice(fns.indexOf('export const saveVariant'), fns.indexOf('export const deleteVariant'))).toMatch(/if \(promise\.length\) throw invalid\(/);
    const { system } = W.buildViralPrompt({ test: mkTest('t', []), count: 1 });
    expect(system).toMatch(/Never promise or imply reach\. Don't predict how a video will perform, and make no promises about virality, trending, views, followers or engagement\./);
  });
});

describe('performance data and publishing', () => {
  it('results come only from the member\'s own files or numbers, confirmed as authorized; Studio reads nothing itself', () => {
    const fns = src('viral-fns.js');
    expect(fns.match(/confirmAuthorized: z\.literal\(true\)/g)).toHaveLength(2);
    expect(fns).not.toMatch(/\bfetch\(|fetchPublicPage|safe-fetch/);
    expect(fns).toMatch(/csv: z\.string\(\)\.min\(1\)\.max\(VIRAL_LIMITS\.importBytes\)/);
    expect(V.readResults(`Variant,Views\n${'A,10\n'.repeat(V.VIRAL_LIMITS.importRows + 1)}`, mkTest('t', [variant()])).error).toMatch(/more than 500 rows/);
  });
  it('nothing in the viral engine posts; exports say to post from your own account', () => {
    for (const f of ['viral-fns.js', 'viral-copy-fns.js', 'viral-rules.js']) expect(src(f)).not.toMatch(/export const publish|\/publish|video\/upload|media_publish/);
    const t = mkTest('k7q2', [variant()]);
    expect(V.productionPlan(t, t.variants[0], 0)).toMatch(/Studio doesn't post: post it from your own account\.\n$/);
  });
});

describe('vertical video plans', () => {
  it('checks length against each platform and gives honest advice on hooks and captions', () => {
    const long = variant({ beats: beats(15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15, 15) });
    expect(V.variantProblems(long, mkTest('t', [long], { platforms: ['reels', 'tiktok'] })).errors.map((e: { message: string }) => e.message)).toEqual(['It runs 195 seconds; Instagram and Facebook Reels takes up to 180.']);
    const wordy = variant({ hook_text: 'So today I want to tell you all about the reasons why your hands crack in winter', captions: [{ at: 20, text: 'Late' }, { at: 1, text: 'x'.repeat(50) }] });
    const w = V.variantProblems(wordy, mkTest('t', [wordy])).warnings.map((x: { message: string }) => x.message);
    expect(w).toContain('The hook takes about 6.8 seconds to say. Viewers often decide in the first 3; a shorter hook may hold more of them.');
    expect(w).toContain('The caption "Late" starts at 20 s, after the video ends (15 s).');
    expect(w).toContain(`"${'x'.repeat(50)}" is 50 characters; over 42 is hard to read on a phone. Split it.`);
    const claim = variant({ hook_text: 'Clinically proven to heal dry skin' });
    expect(V.variantProblems(claim, mkTest('t', [claim])).warnings.some((x: { message: string }) => /performance claim\. Only post it if you can back it up/.test(x.message))).toBe(true);
  });
  it('pacing, captions (.srt) and a portrait storyboard of 5- and 10-second panels', () => {
    const v = variant();
    expect([V.variantSeconds(v), V.cutsPer10(v), V.pacingBand(v)]).toEqual([15, 2.7, 'steady']);
    expect(V.captionsSrt(variant({ captions: [{ at: 0, text: 'One' }, { at: 1.5, text: 'Two' }] }))).toBe('1\n00:00:00,000 --> 00:00:01,500\nOne\n\n2\n00:00:01,500 --> 00:00:05,500\nTwo\n');
    const panels = V.panelsFromVariant(v);
    expect(panels.map((p: { duration_seconds: number }) => p.duration_seconds)).toEqual([10, 5]);
    expect(panels[0].heading).toBe('Hook: Why does your skin crack every January?');
    expect(src('viral-fns.js')).toMatch(/ratio: "portrait"/);
  });
  it('test advice: two variants, one control', () => {
    expect(V.testProblems(mkTest('t', [variant()]))).toEqual(['A test needs at least two variants to compare.']);
    expect(V.testProblems(mkTest('t', [variant(), variant()]))).toEqual(['No variant is marked as the control, so each one is compared with the average of the others.']);
  });
});

describe('server functions', () => {
  it('every one requires sign-in, validates input and checks the workspace role', () => {
    for (const [file, count] of [['viral-fns.js', 10], ['viral-copy-fns.js', 2]] as const) {
      const fns = src(file).split('createServerFn(').slice(1);
      expect(fns.length, file).toBe(count);
      for (const f of fns) {
        expect(f).toMatch(/\.middleware\(\[requireUser\]\)/);
        expect(f).toMatch(/\.validator\(z\.object\(/);
        expect(f).toMatch(/requireWorkspaceRole\(context, data\.tenantId/);
      }
    }
  });
  it('the writer refuses before pricing and is charged only for the variants it adds', () => {
    const fns = src('viral-copy-fns.js');
    const est = fns.slice(fns.indexOf('export const estimateViralVariants'), fns.indexOf('export const approveViralVariants'));
    expect(est.indexOf('viralRequestProblems(')).toBeLessThan(est.indexOf('ledger.estimate('));
    expect(fns).toMatch(/unitsOf: \(out\) => out\.ids\.length/);
    expect(src('providers/base44-viral.server.js')).toMatch(/if \(job\?\.state !== "running"\) throw/);
  });
});
