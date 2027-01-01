/** Meta's data deletion callback: the signature check, what is erased, retries, and the status page. */
import { createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript module from the Base44 app
import { deletionStatusHtml, deletionStatusUrl, isWellFormedCode, newConfirmationCode, parseSignedRequest } from '../../../src/lib/meta-deletion.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { deletionRequestByCode, receiveMetaDeletion, runMetaDeletions, verifyMetaDeletion } from '../../../src/lib/meta-deletion.server.js';

type Rec = Record<string, any>;
const NOW = Date.parse('2027-01-02T10:00:00Z');
const SECRET = 'meta-app-secret-for-tests-0123456789';

/** A signed_request made the way Meta documents it, independently of the code under test. */
function signedRequest(payload: Rec, secret = SECRET): string {
  const body = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = createHmac('sha256', secret).update(body).digest('base64url');
  return `${sig}.${body}`;
}
const PAYLOAD = { algorithm: 'HMAC-SHA256', expires: 1798800000, issued_at: 1798790000, user_id: '1029384756' };

function fakeEntities(seed: Record<string, Rec[]> = {}, failOnce: string | null = null) {
  const store: Record<string, Rec[]> = Object.fromEntries(Object.entries(seed).map(([k, v]) => [k, v.map((r) => ({ ...r }))]));
  let n = 0;
  let failed = false;
  const matches = (r: Rec, q: Rec) => Object.entries(q).every(([k, v]) => r[k] === v);
  const handler = (name: string) => ({
    filter: async (q: Rec, _s?: string, limit = 50) => (store[name] ?? []).filter((r) => matches(r, q)).slice(0, limit).map((r) => ({ ...r })),
    create: async (r: Rec) => { const rec = { id: `${name}_${++n}`, ...r }; (store[name] ??= []).push(rec); return { ...rec }; },
    update: async (id: string, patch: Rec) => {
      if (failOnce === name && !failed) { failed = true; throw new Error('temporary'); }
      const r = (store[name] ?? []).find((x) => x.id === id)!; Object.assign(r, patch); return { ...r };
    },
  });
  return { store: store as Rec, entities: new Proxy({}, { get: (_t, name: string) => handler(name) }) as Rec };
}

const seed = () => ({
  AdAccountConnection: [
    { id: 'c1', tenant_id: 'ws1', platform: 'meta', status: 'connected', token_encrypted: 'enc', provider_user_id: '1029384756', provider_user_name: 'Pat Meta', ad_account_id: 'act_1', ad_account_name: 'Pat Ads', page_id: 'p1', page_name: 'Pat Page', currency: 'USD', connected_by_email: 'pat@example.com' },
    { id: 'c2', tenant_id: 'ws2', platform: 'meta', status: 'disconnected', token_encrypted: '', provider_user_id: '1029384756', provider_user_name: 'Pat Meta', ad_account_id: 'act_2', ad_account_name: 'Pat Two', page_id: 'p2', page_name: 'Two' },
    { id: 'c3', tenant_id: 'ws3', platform: 'meta', status: 'connected', token_encrypted: 'keep', provider_user_id: '555', provider_user_name: 'Someone Else', ad_account_id: 'act_1', ad_account_name: 'Other' },
  ],
  AdPublish: [
    { id: 'p1', tenant_id: 'ws1', platform: 'meta', ad_account_id: 'act_1', status: 'paused', campaign_id: 'cmp1', adset_id: 'as1', ad_ids: ['ad1'], sent_by_email: 'pat@example.com' },
    { id: 'p2', tenant_id: 'ws1', platform: 'meta', ad_account_id: 'act_1', status: 'sending', campaign_id: 'cmp2', pending_videos: [{ asset_id: 'a', video_id: 'v' }] },
    { id: 'p3', tenant_id: 'ws3', platform: 'meta', ad_account_id: 'act_1', status: 'paused', campaign_id: 'other' },
    { id: 'p4', tenant_id: 'ws1', platform: 'google', ad_account_id: 'act_1', status: 'paused', campaign_id: 'g1' },
  ],
  ActivityEvent: [
    { id: 'e1', tenant_id: 'ws1', target_type: 'ad_account', target_id: 'act_1', target_name: 'Pat Ads', action: 'adaccount.disconnect' },
    { id: 'e2', tenant_id: 'ws3', target_type: 'ad_account', target_id: 'act_1', target_name: 'Other', action: 'adaccount.disconnect' },
  ],
});

describe('signed_request check', () => {
  it('accepts a request signed with the app secret and returns the Meta user id', async () => {
    expect(await parseSignedRequest(signedRequest(PAYLOAD), SECRET)).toEqual({ userId: '1029384756' });
    expect(await parseSignedRequest(signedRequest({ ...PAYLOAD, algorithm: 'hmac-sha256' }), SECRET)).toEqual({ userId: '1029384756' });
  });

  it('refuses anything else', async () => {
    const good = signedRequest(PAYLOAD);
    const [sig] = good.split('.');
    const forged = `${sig}.${Buffer.from(JSON.stringify({ ...PAYLOAD, user_id: '1' })).toString('base64url')}`;
    for (const bad of [
      signedRequest(PAYLOAD, 'another-secret-entirely-0000000000'), forged, `${good}.x`, good.replace('.', ''), '', 'a.b',
      signedRequest({ ...PAYLOAD, algorithm: 'none' }), signedRequest({ ...PAYLOAD, user_id: 'abc' }), signedRequest({ ...PAYLOAD, user_id: '' }),
      signedRequest({ ...PAYLOAD, pad: 'x'.repeat(9000) }), `${sig}.not json!`,
    ]) expect(await parseSignedRequest(bad, SECRET)).toBeNull();
    expect(await parseSignedRequest(good, '')).toBeNull();
    expect(await parseSignedRequest(undefined, SECRET)).toBeNull();
  });

  it('reads the form Meta posts, and needs POST and a real app secret', async () => {
    const post = (body: string) => new Request('https://studio.example/api/public-routes/meta/deletion', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body });
    const form = `signed_request=${encodeURIComponent(signedRequest(PAYLOAD))}`;
    expect(await verifyMetaDeletion({ request: post(form), appSecret: SECRET })).toEqual({ userId: '1029384756' });
    expect(await verifyMetaDeletion({ request: post(form), appSecret: 'short' })).toBeNull();
    expect(await verifyMetaDeletion({ request: post('other=1'), appSecret: SECRET })).toBeNull();
    expect(await verifyMetaDeletion({ request: post('signed_request=' + 'a'.repeat(20000)), appSecret: SECRET })).toBeNull();
    expect(await verifyMetaDeletion({ request: new Request('https://studio.example/x'), appSecret: SECRET })).toBeNull();
  });
});

describe('deleting the data', () => {
  it("erases every connection that person made, Meta's ids on ads sent through it, and the account name in activity; nobody else's", async () => {
    const { store, entities } = fakeEntities(seed());
    const { code } = await receiveMetaDeletion({ entities, userId: '1029384756', now: NOW });
    expect(isWellFormedCode(code)).toBe(true);

    const conn = (id: string) => store.AdAccountConnection.find((c: Rec) => c.id === id);
    for (const id of ['c1', 'c2']) {
      expect(conn(id)).toMatchObject({ status: 'disconnected', token_encrypted: '', provider_user_id: null, provider_user_name: null, ad_account_id: '', ad_account_name: '', page_id: '', page_name: '', currency: '' });
    }
    expect(conn('c3')).toMatchObject({ token_encrypted: 'keep', provider_user_id: '555', ad_account_id: 'act_1', ad_account_name: 'Other' });

    const pub = (id: string) => store.AdPublish.find((p: Rec) => p.id === id);
    expect(pub('p1')).toMatchObject({ status: 'paused', campaign_id: '', adset_id: '', ad_ids: [], ad_account_id: '', sent_by_email: 'pat@example.com' });
    expect(pub('p2')).toMatchObject({ status: 'failed', campaign_id: '', pending_videos: [], finished_at: new Date(NOW).toISOString() });
    expect(pub('p3').campaign_id).toBe('other');
    expect(pub('p4').campaign_id).toBe('g1');

    expect(store.ActivityEvent.find((e: Rec) => e.id === 'e1')).toMatchObject({ target_id: '', target_name: 'Meta ad account', action: 'adaccount.disconnect' });
    expect(store.ActivityEvent.find((e: Rec) => e.id === 'e2')).toMatchObject({ target_id: 'act_1', target_name: 'Other' });

    const [request] = store.DataDeletionRequest;
    expect(request).toMatchObject({ platform: 'meta', confirmation_code: code, status: 'completed', meta_user_id: '', connections_cleared: 2, attempts: 1, completed_at: new Date(NOW).toISOString() });
    expect(await deletionRequestByCode({ entities, code })).toMatchObject({ status: 'completed' });
  });

  it('still gives Meta a code when deleting fails, and the background run finishes the job', async () => {
    const { store, entities } = fakeEntities(seed(), 'AdPublish');
    const { code } = await receiveMetaDeletion({ entities, userId: '1029384756', now: NOW });
    expect(store.DataDeletionRequest[0]).toMatchObject({ confirmation_code: code, status: 'received', meta_user_id: '1029384756', attempts: 1 });
    expect(store.AdAccountConnection.find((c: Rec) => c.id === 'c1').provider_user_id).toBe('1029384756'); // kept, so the retry can find the rest

    expect(await runMetaDeletions({ entities, now: NOW + 900_000 })).toEqual({ pending: 1, completed: 1, failed: 0 });
    expect(store.DataDeletionRequest[0]).toMatchObject({ status: 'completed', meta_user_id: '', connections_cleared: 2, attempts: 2 });
    expect(store.AdPublish.find((p: Rec) => p.id === 'p1').campaign_id).toBe('');
    expect(await runMetaDeletions({ entities, now: NOW })).toEqual({ pending: 0, completed: 0, failed: 0 });
  });

  it('completes a request for someone Studio holds nothing for', async () => {
    const { store, entities } = fakeEntities(seed());
    await receiveMetaDeletion({ entities, userId: '42', now: NOW });
    expect(store.DataDeletionRequest[0]).toMatchObject({ status: 'completed', connections_cleared: 0 });
    expect(store.AdAccountConnection.every((c: Rec) => c.provider_user_id !== null)).toBe(true);
  });
});

describe('confirmation codes and the status page', () => {
  it('makes unguessable, readable codes and a status address', () => {
    const codes = new Set(Array.from({ length: 200 }, () => newConfirmationCode()));
    expect(codes.size).toBe(200);
    for (const c of codes) expect(isWellFormedCode(c)).toBe(true);
    for (const bad of ['', 'abc', 'A'.repeat(19), 'A'.repeat(21), 'O'.repeat(20), '../../etc/passwdXXXX', undefined]) expect(isWellFormedCode(bad)).toBe(false);
    expect(deletionStatusUrl('https://studio.example/', 'ABCDEFGHJKLMNPQRSTUV')).toBe('https://studio.example/api/public-routes/meta/deletion-status/ABCDEFGHJKLMNPQRSTUV');
  });

  it('shows the status without any personal data', () => {
    const code = 'ABCDEFGHJKLMNPQRSTUV';
    expect(deletionStatusHtml(code, null)).toContain("couldn't find a data deletion request");
    const received = deletionStatusHtml(code, { status: 'received', requested_at: '2027-01-02T10:00:00Z', meta_user_id: '1029384756' });
    expect(received).toContain('<strong>Received</strong> on January 2, 2027');
    expect(received).not.toContain('1029384756');
    expect(deletionStatusHtml(code, { status: 'completed', completed_at: '2027-01-03T01:00:00Z' })).toContain('<strong>Completed</strong> on January 3, 2027');
    expect(deletionStatusHtml('<b>', null)).toContain('&lt;b&gt;');
  });

  it('the routes are public only behind their checks, and never echo the request', () => {
    const callback = readFileSync(new URL('../../../src/routes/api/public-routes/meta/deletion.js', import.meta.url), 'utf8');
    expect(callback).toContain('verifyCaller(verifyMetaDeletion)');
    expect(callback).toContain('confirmation_code: code');
    const code = callback.split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');
    expect(code).not.toMatch(/request\.headers|signed_request/);
    const status = readFileSync(new URL('../../../src/routes/api/public-routes/meta/deletion-status/$code.js', import.meta.url), 'utf8');
    expect(status).toContain('verifyCaller(verify)');
    expect(status).toContain('isWellFormedCode');
  });
});
