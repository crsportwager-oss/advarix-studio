/** Activity log (src/lib/activity.js, src/lib/activity.server.js), Section 39. */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript module from the Base44 app
import * as A from '../../../src/lib/activity.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { logActivity } from '../../../src/lib/activity.server.js';

const SRC = join(__dirname, '../../../src');
const files = (dir: string): string[] => readdirSync(dir).flatMap((f) => { const p = join(dir, f); return statSync(p).isDirectory() ? files(p) : /\.(js|jsx)$/.test(f) ? [p] : []; });

describe('activity catalog', () => {
  it('every action the app logs is in the catalog, with a known category', () => {
    const used = new Set<string>();
    for (const f of files(SRC)) {
      const text = readFileSync(f, 'utf8');
      for (const m of text.matchAll(/logActivity\(\{[^]*?action: ([^,]+),/g)) {
        for (const s of m[1]!.matchAll(/"([a-z_]+\.[a-z_]+)"/g)) used.add(s[1]!);
      }
      for (const m of text.matchAll(/"(review\.(?:approve|changes|comment))"/g)) used.add(m[1]!);
    }
    expect(used.size).toBeGreaterThan(35);
    for (const action of used) expect(A.ACTIONS[action], action).toBeDefined();
    for (const [, [category]] of Object.entries(A.ACTIONS) as Array<[string, [string]]>) expect(A.CATEGORIES[category]).toBeDefined();
  });
  it('describes events', () => {
    expect(A.describe({ action: 'member.invite', actor_name: 'Ada', actor_email: 'a@x', target_name: 'sam@x' })).toEqual({ who: 'Ada', phrase: 'invited', target: 'sam@x' });
    expect(A.describe({ action: 'review.comment', actor_type: 'reviewer', actor_name: 'Maya', target_name: 'Round 1' }).who).toBe('Maya');
    expect(A.describe({ action: 'unknown.thing', actor_email: 'a@x' })).toMatchObject({ who: 'a@x', phrase: 'unknown.thing' });
  });
  it('keeps details small and plain', () => {
    const d = A.cleanDetail({ a: 'x'.repeat(500), b: 3, c: true, d: { nested: 1 }, ...Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`k${i}`, i])) });
    expect(Object.keys(d)).toHaveLength(12);
    expect(d.a).toHaveLength(200);
    expect(d.d).toBe('[object Object]');
  });
  it('CSV cells are quoted and spreadsheet formulas are defused', () => {
    expect(A.csvCell('=HYPERLINK("http://evil")')).toBe(`"'=HYPERLINK(""http://evil"")"`);
    for (const bad of ['+1', '-1', '@SUM(A1)', '\tx']) expect(A.csvCell(bad).startsWith(`"'`)).toBe(true);
    expect(A.toCsv([['a', 'b,c'], [null, 'say "hi"']])).toBe('"a","b,c"\r\n"","say ""hi"""');
  });
});

describe('logActivity', () => {
  const fake = (fail = false) => { const rows: any[] = []; return { rows, entities: { ActivityEvent: { create: async (r: any) => { if (fail) throw new Error('down'); rows.push(r); return r; } } } }; };
  it('records the member, category and a cleaned detail', async () => {
    const f = fake();
    await logActivity({ context: { user: { email: ' Ada@Example.com ', full_name: 'Ada Lovelace' } }, entities: f.entities, tenantId: 'ws1', action: 'project.create', target: { type: 'project', id: 'p1', name: 'Spring' }, detail: { cap: 500 } });
    expect(f.rows[0]).toEqual({ tenant_id: 'ws1', actor_type: 'member', actor_email: 'ada@example.com', actor_name: 'Ada Lovelace', action: 'project.create', category: 'projects', target_type: 'project', target_id: 'p1', target_name: 'Spring', detail: { cap: 500 } });
  });
  it('records outside reviewers without an email, and never throws', async () => {
    const f = fake();
    await logActivity({ entities: f.entities, tenantId: 'ws1', action: 'review.approve', actor: { type: 'reviewer', name: 'Maya' }, target: { type: 'review_link', id: 'l1', name: 'Round 1' } });
    expect(f.rows[0]).toMatchObject({ actor_type: 'reviewer', actor_email: null, actor_name: 'Maya', category: 'reviews' });
    await expect(logActivity({ entities: fake(true).entities, tenantId: 'ws1', action: 'asset.upload' })).resolves.toBeUndefined();
  });
});
