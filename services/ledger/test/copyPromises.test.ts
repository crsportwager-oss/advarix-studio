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
  it("advertises only media types that have a model, apart from the line saying what isn't available", async () => {
    // @ts-expect-error plain JavaScript module from the Base44 app
    const { MODELS } = await import('../../../src/lib/models.js');
    const units = new Set(MODELS.map((m: { unit: string }) => m.unit));
    const lines = readFileSync('../../src/routes/index.jsx', 'utf8').split('\n').filter((l) => !/aren't available yet/.test(l));
    // "voice" alone is fine (a brand's tone of voice, consent for a person's voice); making voice isn't.
    const claims: Record<string, RegExp> = { video: /\bvideos?\b/i, music: /\bmusic\b/i, multilingual: /multilingual|translat/i, voice: /voice-?overs?|voice generation|generat\w* voices?|voices? and music/i };
    for (const [kind, re] of Object.entries(claims)) {
      if (!units.has(kind)) expect(lines.filter((l) => re.test(l)), kind).toEqual([]);
    }
  });
});
