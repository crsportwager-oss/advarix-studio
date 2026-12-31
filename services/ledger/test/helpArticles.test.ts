/** Help articles (Section 43): well formed, searchable, and in step with the app's rules. */
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript module from the Base44 app
import { HELP_ARTICLES, getArticle, searchArticles } from '../../../src/lib/help-articles.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { REVIEW } from '../../../src/lib/review-links.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { ROLE_LABELS } from '../../../src/lib/roles.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { DELETION_GRACE_DAYS } from '../../../src/lib/workspace-deletion.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { BILLING_ROLES } from '../../../src/lib/billing.js';

type Article = { slug: string; title: string; summary: string; keywords: string; sections: { heading: string; body: string[] }[] };
const text = (a: Article) => [a.title, a.summary, ...a.sections.flatMap((s) => [s.heading, ...s.body])].join('\n');

describe('help articles', () => {
  it('are well formed with unique, URL-safe slugs', () => {
    const slugs = HELP_ARTICLES.map((a: Article) => a.slug);
    expect(new Set(slugs).size).toBe(slugs.length);
    for (const a of HELP_ARTICLES as Article[]) {
      expect(a.slug).toMatch(/^[a-z0-9-]+$/);
      expect(a.sections.length).toBeGreaterThan(0);
      for (const s of a.sections) expect(s.body.every((p) => typeof p === 'string' && p.length > 10)).toBe(true);
    }
    expect(getArticle('credits')?.title).toMatch(/credits/i);
    expect(getArticle('nope')).toBeNull();
  });

  it('quote the rules the app enforces', () => {
    const review = text(getArticle('review-links'));
    for (const d of REVIEW.EXPIRY_DAYS) expect(review).toContain(`${d} day`);
    expect(review).toContain(`after ${REVIEW.MAX_FAILED} wrong passwords`);
    expect(review).toContain(`${REVIEW.LOCK_MINUTES} minutes`);
    const roles = text(getArticle('roles'));
    for (const label of Object.values(ROLE_LABELS)) expect(roles).toContain(`${label}:`);
    expect(text(getArticle('deleting'))).toContain(`${DELETION_GRACE_DAYS} days`);
    expect(BILLING_ROLES).toEqual(['owner', 'admin', 'billing']); // "Owners, admins and billing members can also buy credits"
  });

  it("don't promise prices, refunds or terms that haven't been decided", () => {
    const all = (HELP_ARTICLES as Article[]).map(text).join('\n').toLowerCase();
    expect(all).not.toMatch(/\$\d|usd|per credit costs|refund policy|money back|guarantee/);
  });
});

describe('search', () => {
  it('finds by title, words in the text, and needs every word', () => {
    expect(searchArticles('')).toHaveLength(HELP_ARTICLES.length);
    expect(searchArticles('credits')[0].slug).toBe('credits');
    expect(searchArticles('password client').map((a: Article) => a.slug)).toEqual(['review-links']);
    expect(searchArticles('withdraw').map((a: Article) => a.slug)).toContain('consent-and-licences');
    expect(searchArticles('quiet hours')[0].slug).toBe('notifications');
    expect(searchArticles('zebra')).toEqual([]);
  });
});
