/** Customer-facing text makes no refund promises until the owner publishes refund terms (BLOCKERS 17). */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? files(p) : /\.(jsx|js)$/.test(f) ? [p] : [];
  });
}

describe('wording about money', () => {
  it('never promises a refund in screens or emails', () => {
    const promise = /(is|are|get|be) refunded(?! credits)|refunded automatically|we('ll| will) refund|money back/i;
    const hits = files('../../src/routes').concat(files('../../src/components'), ['../../src/lib/notify.js', '../../src/lib/help-articles.js', '../../src/lib/support.js'])
      .flatMap((f) => readFileSync(f, 'utf8').split('\n').map((line, i) => ({ f, i: i + 1, line })))
      .filter(({ line }) => promise.test(line) && !/aren't refunded|isn't refunded|not refunded/.test(line));
    expect(hits.map((h) => `${h.f}:${h.i}`)).toEqual([]);
  });
});

describe('landing page', () => {
  it('shows a format as available only while a launched model of that kind exists, and names planned APIs as planned', async () => {
    // @ts-expect-error plain JavaScript module from the Base44 app
    const { MODELS } = await import('../../../src/lib/models.js');
    // @ts-expect-error plain JavaScript module from the Base44 app
    const { FORMATS } = await import('../../../src/lib/formats.js');
    // Available only once a model of that kind is launched (tested with a real job), not merely added.
    const units = new Set(MODELS.filter((m: { launched?: boolean }) => m.launched).map((m: { kind: string }) => m.kind));
    // Ads need no model: the ad builder makes them available; sending to ad accounts works only once each is set up.
    // @ts-expect-error plain JavaScript module from the Base44 app
    const { AD_PLATFORMS } = await import('../../../src/lib/ad-specs.js');
    if (Object.keys(AD_PLATFORMS).length) units.add('ad');
    const adApi = FORMATS.find((f: { id: string }) => f.id === 'ad').api;
    for (const api of ['Meta Marketing API', 'Google Ads API', 'TikTok API for Business']) expect(adApi).toContain(api);
    expect(adApi).toMatch(/once set up$/);
    for (const f of FORMATS as { id: string; status: string; api: string }[]) {
      expect(f.status === 'available', f.id).toBe(units.has(f.id));
      if (f.status !== 'available') expect(f.api, f.id).toMatch(/\(planned\)$/);
    }
    expect(FORMATS.map((f: { id: string }) => f.id)).toEqual(['image', 'video', 'voice', 'ad']);
  });
  it('says "coming soon" wherever the page text mentions something that is not available', async () => {
    // @ts-expect-error plain JavaScript module from the Base44 app
    const { FORMATS } = await import('../../../src/lib/formats.js');
    const available = new Set(FORMATS.filter((f: { status: string }) => f.status === 'available').map((f: { id: string }) => f.id));
    // Words that promise each format; music has no format, so it may only ever be "coming soon".
    const terms: [string, RegExp][] = [['video', /\bvideos?\b/i], ['voice', /voice-?overs?|multilingual/i], ['music', /\bmusic\b/i]];
    const lines = readFileSync('../../src/routes/index.jsx', 'utf8').split('\n').filter((l) => !/^\s*(import|const FORMAT_ICONS)/.test(l));
    for (const [id, re] of terms) {
      if (available.has(id)) continue;
      for (const l of lines.filter((x) => re.test(x))) expect(l.trim(), id).toMatch(/coming soon/i);
    }
    // Sending to ad accounts works only once each platform is set up: the page must never promise it outright.
    for (const l of lines.filter((x) => /ad accounts?|publish(ing)? (ads|to)/i.test(x))) expect(l.trim()).toMatch(/coming soon|once (each is )?set up/i);
  });
});
