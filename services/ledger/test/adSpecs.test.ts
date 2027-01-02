/** Ad builder rules: platform text limits, creative shapes, rights, brand words and the ad sheet. */
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript module from the Base44 app
import { adFingerprint } from '../../../src/lib/ad-claims.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { AD_PLATFORMS, adSheet, adSheetName, checkAd, checkAdFor, creativeRights, isHttpsUrl, placementProblem, shapeOf } from '../../../src/lib/ad-specs.js';

const ok = { ok: true };
const img = (id: string, width: number, height: number, extra: Record<string, unknown> = {}) => ({ id, name: `${id}.png`, type: 'image', width, height, size_bytes: 500_000, rights: ok, ...extra });
const vid = (id: string, width: number, height: number, seconds: number) => ({ id, name: `${id}.mp4`, type: 'video', width, height, duration_seconds: seconds, size_bytes: 9_000_000, rights: ok });
const ad = (over: Record<string, unknown> = {}) => {
  const a = {
    name: 'Spring serum', platforms: ['meta', 'google', 'tiktok'], primary_text: 'Glow that lasts all day.', headline: 'Meet the serum',
    long_headline: 'Meet the Golden Touch serum, made for every skin tone', description: 'Light, fast-absorbing, fragrance free.',
    business_name: 'Golden Touch', cta: 'shop_now', destination_url: 'https://goldentouch.example/serum', ...over,
  };
  // Every export needs a brand approval of this exact version (Section 25).
  return { ...a, approval: { at: '2027-01-01T00:00:00Z', fingerprint: adFingerprint(a) } };
};
const msgs = (r: { errors: { message: string }[] }) => r.errors.map((e) => e.message);

describe('shapes and placements', () => {
  it('recognises each shape within 3%', () => {
    expect(shapeOf({ width: 1080, height: 1080 })).toBe('square');
    expect(shapeOf({ width: 1080, height: 1350 })).toBe('vertical45');
    expect(shapeOf({ width: 1080, height: 1920 })).toBe('vertical916');
    expect(shapeOf({ width: 1200, height: 628 })).toBe('landscape191');
    expect(shapeOf({ width: 1100, height: 1080 })).toBe('square');
    expect(shapeOf({ width: 1280, height: 720 })).toBeNull();
    expect(shapeOf({ width: null, height: 10 })).toBeNull();
  });
  it('explains why a file does not fit', () => {
    const [landscape] = AD_PLATFORMS.google.placements;
    expect(placementProblem(img('a', 1200, 628), landscape)).toBeNull();
    expect(placementProblem(img('a', 500, 262), landscape)).toBe('is 500×262, needs at least 600×314');
    expect(placementProblem(img('a', 1200, 628, { size_bytes: 6 * 1024 * 1024 }), landscape)).toBe('is over 5 MB');
    expect(placementProblem(vid('v', 1200, 628, 10), landscape)).toBe('needs an image');
    const [tiktok] = AD_PLATFORMS.tiktok.placements;
    expect(placementProblem(vid('v', 720, 1280, 10), tiktok)).toBeNull();
    expect(placementProblem(vid('v', 720, 1280, 3), tiktok)).toBe('is 3 seconds, needs 5 to 60');
    expect(placementProblem(vid('v', 1080, 1080, 10), tiktok)).toBe('is Square 1:1, needs Vertical 9:16');
  });
});

describe('checks per platform', () => {
  const files = [img('sq', 1200, 1200), img('wide', 1200, 628), vid('tall', 720, 1280, 10)];
  it('is ready everywhere with the right copy and files', () => {
    const r = checkAd(ad(), files);
    expect(Object.fromEntries(Object.entries(r).map(([k, v]: [string, any]) => [k, v.ready]))).toEqual({ meta: true, google: true, tiktok: true });
    expect(r.meta.placements).toEqual([{ id: 'feed', label: 'Feed', assets: ['sq'] }, { id: 'stories', label: 'Stories and Reels', assets: ['tall'] }]);
  });
  it('blocks Google and TikTok over their hard limits, and only warns for Meta', () => {
    const long = ad({ headline: 'x'.repeat(35), primary_text: 'y'.repeat(130) });
    expect(msgs(checkAdFor('google', long, files))).toEqual(['Headline is 35 characters; Google Ads allows 30.']);
    expect(msgs(checkAdFor('tiktok', long, files))).toEqual(['Ad text is 130 characters; TikTok allows 100.']);
    const meta = checkAdFor('meta', long, files);
    expect(meta.ready).toBe(true);
    expect(meta.warnings.map((w: { message: string }) => w.message)).toContain('Primary text is 130 characters; Meta may cut it off after 125.');
  });
  it('counts characters, not bytes, and refuses emoji on TikTok', () => {
    expect(checkAdFor('google', ad({ headline: 'é'.repeat(30) }), files).ready).toBe(true);
    expect(msgs(checkAdFor('tiktok', ad({ primary_text: 'Glow ✨' }), files))).toEqual(["TikTok doesn't allow emoji in the ad text."]);
  });
  it('needs copy, a call to action, an https address and files', () => {
    const r = checkAdFor('google', ad({ headline: '', cta: null, destination_url: 'http://x.example' }), []);
    expect(msgs(r)).toEqual(['Add the headline.', 'Choose a call to action.', 'Add the web address people go to, starting with https://.', 'Choose at least one image or video.']);
    expect(isHttpsUrl('https://localhost')).toBe(false);
  });
  it('needs both Google images, and says which files a platform will skip', () => {
    const r = checkAdFor('google', ad(), [img('sq', 1200, 1200), vid('tall', 720, 1280, 10)]);
    expect(msgs(r)).toEqual(['Google Ads needs a landscape image (Landscape 1.91:1).']);
    expect(r.warnings.map((w: { message: string }) => w.message)).toEqual(["tall.mp4 won't be used for Google Ads: it needs an image."]);
    expect(msgs(checkAdFor('tiktok', ad(), [img('sq', 1200, 1200)]))).toEqual([expect.stringMatching(/^None of the chosen files fit TikTok/)]);
    expect(checkAdFor('tiktok', ad(), files).warnings.map((w: { message: string }) => w.message)).toContain('TikTok videos need sound. Check each video has audio before uploading.');
  });
  it('blocks files without rights and the brand kit\'s banned words', () => {
    const noRights = [{ ...files[0], rights: { ok: false, reason: "The licence doesn't allow commercial use." } }];
    expect(msgs(checkAdFor('meta', ad(), noRights))).toEqual(["sq.png: The licence doesn't allow commercial use."]);
    expect(msgs(checkAdFor('meta', ad({ headline: 'A miracle cure' }), files, { bannedTerms: ['miracle', 'cheap'] }))).toEqual(['Your brand kit bans: miracle.', expect.stringMatching(/^"cure" is a health claim with no evidence linked/)]);
  });
});

describe('rights for ads', () => {
  const now = Date.parse('2027-01-01T00:00:00Z');
  const consent = (over: Record<string, unknown> = {}) => ({ id: 'c1', subject_name: 'Ama', scope: 'likeness', permitted_uses: ['advertising'], evidence_asset_id: 'ev', granted_at: '2026-01-01T00:00:00Z', ...over });
  it('needs a commercial licence for uploads', () => {
    const upload = { id: 'u', licence_id: 'l1' };
    expect(creativeRights(upload, { licence: { id: 'l1', commercial_use: true } }, now)).toEqual({ ok: true });
    expect(creativeRights(upload, { licence: { id: 'l1', commercial_use: false } }, now)).toEqual({ ok: false, reason: "The licence doesn't allow commercial use." });
    expect(creativeRights({ id: 'u' }, {}, now)).toEqual({ ok: false, reason: 'No licence is recorded for this asset.' });
  });
  it('needs advertising consent for each person a generated file shows', () => {
    const gen = { id: 'g', provenance: { job_id: 'j', consent_ids: ['c1'] } };
    expect(creativeRights({ id: 'g', provenance: { job_id: 'j', consent_ids: [] } }, {}, now)).toEqual({ ok: true });
    expect(creativeRights(gen, { consentById: new Map([['c1', consent()]]) }, now)).toEqual({ ok: true });
    expect(creativeRights(gen, { consentById: new Map([['c1', consent({ permitted_uses: ['social_media'] })]]) }, now))
      .toEqual({ ok: false, reason: "Ama didn't consent to: Advertising and paid ads." });
    expect(creativeRights(gen, { consentById: new Map([['c1', consent({ withdrawn_at: '2026-12-01T00:00:00Z' })]]) }, now).ok).toBe(false);
    expect(creativeRights(gen, {}, now)).toEqual({ ok: false, reason: 'No consent is recorded for this person.' });
  });
});

describe('ad sheet', () => {
  it('lists the settings and each file per placement, safe to open in a spreadsheet', () => {
    const files = [img('sq', 1200, 1200, { download_url: 'https://files.example/sq.png?sig=1' }), img('wide', 1200, 628, { download_url: 'https://files.example/w.png' })];
    const a = ad({ headline: '=HYPERLINK("x")', description: 'Light, "fast"\nabsorbing' });
    const csv = adSheet('google', a, files, checkAdFor('google', a, files));
    const lines = csv.trim().split('\r\n');
    expect(lines[0]).toBe('Field,Value');
    expect(lines[1]).toBe('Platform,Google Ads (responsive display)');
    expect(csv).toContain(`Headline,"'=HYPERLINK(""x"")"`);
    expect(csv).toContain('Description,"Light, ""fast"" absorbing"');
    expect(csv).toContain('Call to action,Shop now');
    expect(csv).toContain('Landscape image,wide.png,image,1200×628,,https://files.example/w.png');
    expect(csv).toContain('Square image,sq.png,image,1200×1200,,https://files.example/sq.png?sig=1');
    expect(adSheetName('google', { name: 'Spring / serum: launch!' })).toBe('Spring-serum-launch-google.csv');
  });
});
