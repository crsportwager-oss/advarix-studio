/** Disconnecting Meta also asks Meta to cancel Studio's access (DELETE /me/permissions), like Google and TikTok. */
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript module from the Base44 app
import { META, revokeMetaToken } from '../../../src/lib/providers/meta-ads.js';

const SECRET = 'meta-app-secret-for-tests-0123456789';
type Call = { url: URL; init: RequestInit };
const fake = (answer: () => Response | Promise<Response>) => {
  const calls: Call[] = [];
  const fetchFn = async (url: string, init: RequestInit = {}) => { calls.push({ url: new URL(url), init }); return answer(); };
  return { calls, fetchFn };
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

describe('revokeMetaToken', () => {
  it('sends DELETE /me/permissions with the token and its app secret proof in the address', async () => {
    const { calls, fetchFn } = fake(() => json({ success: true }));
    expect(await revokeMetaToken({ token: 'user-token', appSecret: SECRET, fetchFn })).toBe(true);
    expect(calls).toHaveLength(1);
    const [{ url, init }] = calls as [Call];
    expect(init.method).toBe('DELETE');
    expect(init.body).toBeUndefined();
    expect(`${url.origin}${url.pathname}`).toBe(`https://graph.facebook.com/${META.version}/me/permissions`);
    expect(url.searchParams.get('access_token')).toBe('user-token');
    expect(url.searchParams.get('appsecret_proof')).toBe(createHmac('sha256', SECRET).update('user-token').digest('hex'));
  });

  it('accepts a bare true, and reports anything else as not confirmed without throwing', async () => {
    expect(await revokeMetaToken({ token: 't', appSecret: SECRET, fetchFn: fake(() => json(true)).fetchFn })).toBe(true);
    expect(await revokeMetaToken({ token: 't', appSecret: SECRET, fetchFn: fake(() => json({ error: { code: 190, message: 'expired' } }, 400)).fetchFn })).toBe(false);
    expect(await revokeMetaToken({ token: 't', appSecret: SECRET, fetchFn: fake(() => json({ success: false })).fetchFn })).toBe(false);
    expect(await revokeMetaToken({ token: 't', appSecret: SECRET, fetchFn: fake(() => new Response('not json')).fetchFn })).toBe(false);
    expect(await revokeMetaToken({ token: 't', appSecret: SECRET, fetchFn: async () => { throw new Error('network'); } })).toBe(false);
  });

  it('makes no call without a token or app secret', async () => {
    const { calls, fetchFn } = fake(() => json({ success: true }));
    expect(await revokeMetaToken({ token: '', appSecret: SECRET, fetchFn })).toBe(false);
    expect(await revokeMetaToken({ token: 't', appSecret: '', fetchFn })).toBe(false);
    expect(calls).toHaveLength(0);
  });

  it('Disconnect asks Meta first, then erases the token whatever Meta answered', () => {
    const src = readFileSync(new URL('../../../src/lib/meta-fns.js', import.meta.url), 'utf8');
    const start = src.indexOf('export const disconnectMeta');
    const body = src.slice(start, src.indexOf('export const', start + 10));
    const revoke = body.indexOf('await revokeMetaToken(');
    const erase = body.indexOf('token_encrypted: ""');
    expect(revoke).toBeGreaterThan(0);
    expect(erase).toBeGreaterThan(revoke);
    expect(body).not.toMatch(/if \(!?\(?await revokeMetaToken/); // the erase never depends on Meta's answer
  });
});
