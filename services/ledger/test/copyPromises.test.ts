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
