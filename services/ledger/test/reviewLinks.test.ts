/** Review link rules and secrets (src/lib/review-links.js, src/lib/review-crypto.js), Section 39. */
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript module from the Base44 app
import * as C from '../../../src/lib/review-crypto.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import * as R from '../../../src/lib/review-links.js';

const now = Date.parse('2027-03-01T12:00:00Z');
describe('review link rules', () => {
  it('an expired link fails, a revoked link fails, a link without an expiry fails', () => {
    expect(R.linkStatus({ expires_at: '2027-03-02T00:00:00Z' }, now)).toBe('active');
    expect(R.linkStatus({ expires_at: '2027-03-01T12:00:00Z' }, now)).toBe('expired');
    expect(R.linkStatus({ expires_at: '2027-03-02T00:00:00Z', revoked_at: '2027-03-01T00:00:00Z' }, now)).toBe('revoked');
    expect(R.linkStatus({}, now)).toBe('expired');
    expect(R.linkStatus(null, now)).toBe('missing');
  });
  it('locks after repeated wrong passwords', () => {
    let link: any = { failed_attempts: 0 };
    for (let i = 0; i < R.REVIEW.MAX_FAILED - 1; i += 1) link = { ...link, ...R.afterFailedPassword(link, now) };
    expect(link.failed_attempts).toBe(R.REVIEW.MAX_FAILED - 1);
    expect(R.isLocked(link, now)).toBe(false);
    link = { ...link, ...R.afterFailedPassword(link, now) };
    expect(R.isLocked(link, now)).toBe(true);
    expect(R.isLocked(link, now + R.REVIEW.LOCK_MINUTES * 60_000 + 1)).toBe(false);
  });
  it('checks new links and comments', () => {
    const ok = { title: 'Spring launch', assetIds: ['a'], expiresInDays: 7 };
    expect(R.checkNewLink(ok)).toEqual([]);
    expect(R.checkNewLink({ ...ok, title: ' ' })).toHaveLength(1);
    expect(R.checkNewLink({ ...ok, assetIds: [] })).toHaveLength(1);
    expect(R.checkNewLink({ ...ok, assetIds: Array.from({ length: 51 }, (_, i) => `a${i}`) })).toHaveLength(1);
    expect(R.checkNewLink({ ...ok, expiresInDays: 365 })).toHaveLength(1);
    expect(R.checkNewLink({ ...ok, password: 'short' })).toHaveLength(1);
    expect(R.checkComment({ name: 'Ada', body: 'Love it', decision: 'comment' })).toEqual([]);
    expect(R.checkComment({ name: 'Ada', body: '', decision: 'approved' })).toEqual([]);
    expect(R.checkComment({ name: '', body: 'x', decision: 'comment' })).toHaveLength(1);
    expect(R.checkComment({ name: 'Ada', body: '', decision: 'changes_requested' })).toHaveLength(1);
    expect(R.checkComment({ name: 'Ada', body: 'x', decision: 'delete' })).toHaveLength(1);
    expect(R.isWellFormedToken(C.newToken())).toBe(true);
    expect(R.isWellFormedToken('../../etc')).toBe(false);
  });
  it('summarises the latest decision per asset', () => {
    const c = (asset_id: string, decision: string, t: string, extra = {}) => ({ asset_id, decision, created_date: t, author_name: 'Ada', author_type: 'reviewer', ...extra });
    const comments = [c('a', 'changes_requested', '2027-03-01T10:00:00Z'), c('a', 'approved', '2027-03-01T11:00:00Z'), c('b', 'changes_requested', '2027-03-01T09:00:00Z'), c('b', 'comment', '2027-03-01T12:00:00Z')];
    expect(R.latestDecisions(comments)).toMatchObject({ a: { decision: 'approved' }, b: { decision: 'changes_requested' } });
    expect(R.reviewSummary({ asset_ids: ['a', 'b', 'c'] }, comments)).toEqual({ assets: 3, comments: 4, approved: 1, changes: 1, open: 3 });
  });
});

describe('review link secrets', () => {
  it('stores only a hash of the token', async () => {
    const t = C.newToken();
    expect(await C.hashToken(t)).toMatch(/^[0-9a-f]{64}$/);
    expect(await C.hashToken(t)).toBe(await C.hashToken(t));
    expect(await C.hashToken(t)).not.toBe(await C.hashToken(C.newToken()));
  });
  it('verifies passwords against a salted hash', async () => {
    const { salt, hash } = await C.hashPassword('correct horse');
    const link = { id: 'l1', password_salt: salt, password_hash: hash };
    expect(await C.verifyPassword('correct horse', link)).toBe(true);
    expect(await C.verifyPassword('wrong horse!', link)).toBe(false);
    expect((await C.hashPassword('correct horse')).hash).not.toBe(hash); // new salt each time
  });
  it('sessions expire and stop working when the password changes', async () => {
    const link = { id: 'l1', ...(await C.hashPassword('correct horse')) };
    const l = { id: link.id, password_hash: link.hash, password_salt: link.salt };
    const s = await C.makeSession(l, now);
    expect(await C.checkSession(l, s, now)).toBe(true);
    expect(await C.checkSession(l, s, now + C.SESSION_HOURS * 3600_000 + 1000)).toBe(false);
    expect(await C.checkSession({ ...l, id: 'l2' }, s, now)).toBe(false);
    expect(await C.checkSession({ ...l, password_hash: (await C.hashPassword('new password')).hash }, s, now)).toBe(false);
    expect(await C.checkSession(l, `${Math.floor(now / 1000) + 99999}.forged`, now)).toBe(false);
  });
});
