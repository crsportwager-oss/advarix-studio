/** Meta publishing against a fake Meta: token sealing, the signed sign-in, the paused campaign, failures and clean-up. */
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript module from the Base44 app
import { META, connectUrl, decryptToken, encryptToken, metaClient, publishPaused, sha256Hex, signState, toMinorUnits, verifyState } from '../../../src/lib/providers/meta-ads.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { CONNECT_ERRORS, advanceMetaPublish, completeConnect, connectionView, disconnectMetaOf, sendAdToMeta, settleStaleSend } from '../../../src/lib/meta-publishing.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { PERSON_CLEAR } from '../../../src/lib/account-deletion.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { adFingerprint } from '../../../src/lib/ad-claims.js';

type Rec = Record<string, any>;
const SECRET = 'app-secret-0123456789abcdef';
const KEY = 'k'.repeat(48);
const SETTINGS = { appId: '1234567890', appSecret: SECRET, tokenKey: KEY, appUrl: 'https://studio.example' };
const NOW = Date.parse('2027-01-01T12:00:00Z');

function fakeEntities(seed: Record<string, Rec[]> = {}) {
  const store: Record<string, Rec[]> = Object.fromEntries(Object.entries(seed).map(([k, v]) => [k, v.map((r) => ({ ...r }))]));
  let n = 0;
  const matches = (r: Rec, q: Rec) => Object.entries(q).every(([k, v]) => r[k] === v);
  const handler = (name: string) => ({
    filter: async (q: Rec, _s?: string, limit = 50) => (store[name] ?? []).filter((r) => matches(r, q)).slice(0, limit).map((r) => ({ ...r })),
    create: async (r: Rec) => { const rec = { id: `${name}_${++n}`, created_date: new Date(NOW).toISOString(), ...r }; (store[name] ??= []).push(rec); return { ...rec }; },
    update: async (id: string, patch: Rec) => { const r = (store[name] ?? []).find((x) => x.id === id)!; Object.assign(r, patch); return { ...r }; },
    get: async (id: string) => { const r = (store[name] ?? []).find((x) => x.id === id); return r ? { ...r } : null; },
  });
  return { store, entities: new Proxy({}, { get: (_t, name: string) => handler(name) }) as Rec };
}

type Call = { method: string; url: string; params: URLSearchParams };
function fakeMeta(routes: Array<[RegExp, (c: Call) => unknown]>) {
  const calls: Call[] = [];
  const fetchFn = async (url: string, init: RequestInit = {}) => {
    const method = init.method ?? 'GET';
    const u = new URL(url);
    const params = method === 'GET' ? u.searchParams : new URLSearchParams(String(init.body ?? ''));
    const c = { method, url: `${u.origin}${u.pathname}`, params };
    calls.push(c);
    const hit = routes.find(([re]) => re.test(`${method} ${u.pathname}`));
    if (!hit) return new Response(JSON.stringify({ error: { message: 'unexpected', code: 100 } }), { status: 400 });
    const out = hit[1](c);
    if (out instanceof Response) return out;
    return new Response(JSON.stringify(out), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  return { calls, fetchFn };
}
const metaError = (status: number, error: Rec) => new Response(JSON.stringify({ error }), { status });

describe('token sealing and sign-in state', () => {
  it('seals tokens so only the right key opens them', async () => {
    const sealed = await encryptToken('EAAB-secret-token', KEY);
    expect(sealed).toMatch(/^v1\./);
    expect(sealed).not.toContain('EAAB');
    expect(await decryptToken(sealed, KEY)).toBe('EAAB-secret-token');
    await expect(decryptToken(sealed, 'x'.repeat(48))).rejects.toMatchObject({ kind: 'auth' });
    await expect(decryptToken(`${sealed.slice(0, -2)}AA`, KEY)).rejects.toMatchObject({ kind: 'auth' });
    expect(await encryptToken('same', KEY)).not.toBe(await encryptToken('same', KEY));
  });
  it('accepts only its own unexpired state', async () => {
    const state = await signState({ tenantId: 'ws1', email: 'owner@example.com', nonce: 'n1', exp: NOW + 60_000 }, SECRET);
    expect(await verifyState(state, SECRET, NOW)).toEqual({ tenantId: 'ws1', email: 'owner@example.com', nonce: 'n1', exp: NOW + 60_000 });
    expect(await verifyState(state, SECRET, NOW + 61_000)).toBeNull();
    expect(await verifyState(state, 'other-secret-0123456789', NOW)).toBeNull();
    const [body, sig] = state.split('.');
    const forged = Buffer.from(JSON.stringify({ t: 'ws_other', e: 'owner@example.com', n: 'n1', x: NOW + 60_000 })).toString('base64url');
    expect(await verifyState(`${forged}.${sig}`, SECRET, NOW)).toBeNull();
    expect(await verifyState(`${body}`, SECRET, NOW)).toBeNull();
    expect(await verifyState('', SECRET, NOW)).toBeNull();
  });
  it('builds the sign-in address with the callback, scopes and state', () => {
    const u = new URL(connectUrl({ appId: '123456', appUrl: 'https://studio.example', state: 'abc.def' }));
    expect(`${u.origin}${u.pathname}`).toBe(`https://www.facebook.com/${META.version}/dialog/oauth`);
    expect(u.searchParams.get('redirect_uri')).toBe('https://studio.example/api/public-routes/meta/callback');
    expect(u.searchParams.get('state')).toBe('abc.def');
    expect(u.searchParams.get('scope')).toContain('ads_management');
  });
  it('converts budgets to the smallest unit only for known currencies', () => {
    expect(toMinorUnits(20, 'CAD')).toBe(2000);
    expect(toMinorUnits(12.5, 'USD')).toBe(1250);
    expect(toMinorUnits(3000, 'JPY')).toBe(3000);
    expect(() => toMinorUnits(20, 'XYZ')).toThrow(/isn't supported yet/);
    expect(() => toMinorUnits(0.5, 'CAD')).toThrow(/between 1 and 10,000/);
    expect(() => toMinorUnits(20_000, 'CAD')).toThrow(/between 1 and/);
  });
});

describe('Meta client', () => {
  it('proves the app secret, keeps the token out of POST addresses, and lists only usable accounts and Pages', async () => {
    const meta = fakeMeta([
      [/GET .*\/me\/adaccounts$/, () => ({ data: [{ id: 'act_1', name: 'Golden Touch', currency: 'CAD', account_status: 1 }, { id: 'act_2', name: 'Closed', currency: 'CAD', account_status: 2 }] })],
      [/GET .*\/me\/accounts$/, () => ({ data: [{ id: '55', name: 'Golden Touch Page', tasks: ['ADVERTISE', 'ANALYZE'] }, { id: '66', name: 'Fan page', tasks: ['ANALYZE'] }] })],
      [/POST .*\/act_1\/campaigns$/, () => ({ id: 'c1' })],
    ]);
    const client = metaClient({ token: 'TOKEN', appSecret: SECRET, fetchFn: meta.fetchFn });
    expect(await client.adAccounts()).toEqual([{ id: 'act_1', name: 'Golden Touch', currency: 'CAD' }]);
    expect(await client.pages()).toEqual([{ id: '55', name: 'Golden Touch Page' }]);
    const proof = require('node:crypto').createHmac('sha256', SECRET).update('TOKEN').digest('hex');
    expect(meta.calls[0]!.params.get('appsecret_proof')).toBe(proof);
    await client.call('POST', 'act_1/campaigns', { name: 'x' });
    expect(meta.calls[2]!.url).not.toContain('TOKEN');
    expect(meta.calls[2]!.params.get('access_token')).toBe('TOKEN');
  });
  it('asks to reconnect on an expired token, and names permission and policy refusals', async () => {
    const meta = fakeMeta([
      [/me$/, () => metaError(400, { message: 'Error validating access token', code: 190 })],
      [/adaccounts$/, () => metaError(403, { message: 'No permission', code: 200 })],
      [/accounts$/, () => metaError(400, { message: 'Ad rejected', error_user_title: 'Ad violates advertising policies', code: 100 })],
    ]);
    const client = metaClient({ token: 'T', appSecret: SECRET, fetchFn: meta.fetchFn });
    await expect(client.me()).rejects.toMatchObject({ kind: 'auth' });
    await expect(client.adAccounts()).rejects.toMatchObject({ kind: 'setup', message: expect.stringMatching(/Check this Meta account can manage/) });
    await expect(client.pages()).rejects.toMatchObject({ kind: 'policy' });
  });
});

// Sending needs a brand approval of the exact version (Section 25); these ads carry one.
const approved = <T extends Record<string, unknown>>(a: T) => ({ ...a, approval: { at: '2027-01-01T00:00:00Z', fingerprint: adFingerprint(a) } });

const AD = { id: 'ad1', project_id: 'p1', name: 'Spring serum', platforms: ['meta'], primary_text: 'Glow all day.', headline: 'Meet the serum', description: '', cta: 'shop_now', destination_url: 'https://goldentouch.example/serum', asset_ids: ['sq', 'tall'] };
const SQ = { id: 'sq', name: 'hero.jpg', type: 'image', width: 1080, height: 1080, size_bytes: 1000, rights: { ok: true }, preview_url: 'https://files.example/sq.jpg' };
const TALL = { id: 'tall', name: 'story.jpg', type: 'image', width: 1080, height: 1920, size_bytes: 1000, rights: { ok: true }, preview_url: 'https://files.example/tall.jpg' };
const VIDEO = { id: 'v', name: 'clip.mp4', type: 'video', width: 1080, height: 1920, duration_seconds: 10, size_bytes: 1000, rights: { ok: true }, preview_url: 'https://files.example/v.mp4' };

function happyMeta(over: Array<[RegExp, (c: Call) => unknown]> = []) {
  let ads = 0, creatives = 0, images = 0;
  return fakeMeta([
    ...over,
    [/GET \/(sq|tall)\.jpg$/, () => new Response(new Uint8Array([0xff, 0xd8, 0xff, 1, 2, 3]))],
    [/POST .*\/campaigns$/, () => ({ id: 'camp1' })],
    [/POST .*\/adsets$/, () => ({ id: 'set1' })],
    [/POST .*\/adimages$/, () => ({ images: { x: { hash: `hash${++images}` } } })],
    [/POST .*\/adcreatives$/, () => ({ id: `cr${++creatives}` })],
    [/POST .*\/ads$/, () => ({ id: `ad${++ads}` })],
    [/POST .*\/advideos$/, () => ({ id: 'vid1' })],
    [/DELETE .*\/camp1$/, () => ({ success: true })],
  ]);
}

describe('publishing, paused', () => {
  it('creates a paused campaign, ad set and one ad per image, with the required settings', async () => {
    const meta = happyMeta();
    const client = metaClient({ token: 'T', appSecret: SECRET, fetchFn: meta.fetchFn });
    const images = [{ id: 'sq', name: 'hero.jpg', bytes: new Uint8Array([1]).buffer }, { id: 'tall', name: 'story.jpg', bytes: new Uint8Array([2]).buffer }];
    const created = await publishPaused({ client, accountId: 'act_1', pageId: '55', ad: AD, images, dailyBudgetMinor: 2000, countries: ['CA'] });
    expect(created).toEqual({ campaign_id: 'camp1', adset_id: 'set1', ad_ids: ['ad1', 'ad2'], creative_ids: ['cr1', 'cr2'], pending_videos: [] });
    const posts = meta.calls.filter((c) => c.method === 'POST');
    const campaign = posts[0]!.params;
    expect(campaign.get('status')).toBe('PAUSED');
    expect(campaign.get('objective')).toBe('OUTCOME_TRAFFIC');
    expect(campaign.get('special_ad_categories')).toBe('[]');
    expect(campaign.get('is_adset_budget_sharing_enabled')).toBe('false');
    const adset = posts[1]!.params;
    expect(adset.get('status')).toBe('PAUSED');
    expect(adset.get('daily_budget')).toBe('2000');
    expect(JSON.parse(adset.get('targeting')!)).toMatchObject({ geo_locations: { countries: ['CA'] }, age_min: 18 });
    const creative = JSON.parse(posts.find((c) => c.url.endsWith('/adcreatives'))!.params.get('object_story_spec')!);
    expect(creative).toEqual({ page_id: '55', link_data: { image_hash: 'hash1', link: AD.destination_url, message: 'Glow all day.', name: 'Meet the serum', call_to_action: { type: 'SHOP_NOW', value: { link: AD.destination_url } } } });
    expect(posts.filter((c) => c.url.endsWith('/ads')).every((c) => c.params.get('status') === 'PAUSED')).toBe(true);
  });
  it('deletes the campaign again when a later step fails', async () => {
    const meta = happyMeta([[/POST .*\/ads$/, () => metaError(400, { message: 'Invalid parameter', code: 100 })]]);
    const client = metaClient({ token: 'T', appSecret: SECRET, fetchFn: meta.fetchFn });
    const err = await publishPaused({ client, accountId: 'act_1', pageId: '55', ad: AD, images: [{ id: 'sq', name: 'a.jpg', bytes: new ArrayBuffer(1) }], dailyBudgetMinor: 2000, countries: ['CA'] }).catch((e: unknown) => e) as Rec;
    expect(err.kind).toBe('setup');
    expect(err.created).toMatchObject({ campaign_id: 'camp1', adset_id: 'set1', ad_ids: [] });
    expect(err.cleaned).toBe(true);
    expect(meta.calls.at(-1)).toMatchObject({ method: 'DELETE', url: expect.stringMatching(/\/camp1$/) });
  });
});

describe('connecting (callback)', () => {
  const start = async (over: Rec = {}) => {
    const nonce = 'nonce-value-1';
    const { store, entities } = fakeEntities({ AdAccountConnection: [{ id: 'conn1', tenant_id: 'ws1', platform: 'meta', status: 'pending', oauth_nonce_hash: await sha256Hex(nonce), oauth_nonce_expires_at: new Date(NOW + 600_000).toISOString(), ...over }] });
    const state = await signState({ tenantId: 'ws1', email: 'owner@example.com', nonce, exp: NOW + 600_000 }, SECRET);
    return { store, entities, state };
  };
  const exchange = () => fakeMeta([
    [/oauth\/access_token$/, (c) => (c.params.get('grant_type') === 'fb_exchange_token' ? { access_token: 'LONG', expires_in: 5_184_000 } : { access_token: 'SHORT' })],
    [/\/me$/, () => ({ id: '9', name: 'Ama Owner' })],
  ]);
  it('stores the long-lived token sealed, once, for an owner or admin', async () => {
    const { store, entities, state } = await start();
    const meta = exchange();
    const r = await completeConnect({ entities, state, code: 'CODE', settings: SETTINGS, isManager: async () => true, fetchFn: meta.fetchFn, now: NOW });
    expect(r).toEqual({ ok: true, tenantId: 'ws1', email: 'owner@example.com' });
    const conn = store.AdAccountConnection![0]!;
    expect(conn.status).toBe('connected');
    expect(conn.token_encrypted).not.toContain('LONG');
    expect(await decryptToken(conn.token_encrypted, KEY)).toBe('LONG');
    expect(conn.token_expires_at).toBe(new Date(NOW + 5_184_000_000).toISOString());
    expect(conn.oauth_nonce_hash).toBe('');
    expect(meta.calls[0]!.params.get('redirect_uri')).toBe('https://studio.example/api/public-routes/meta/callback');
    const view = connectionView(conn, NOW);
    expect(JSON.stringify(view)).not.toMatch(/token_encrypted|v1\./);
    expect(view).toMatchObject({ providerUserName: 'Ama Owner', expired: false, adAccount: null });
    // The same sign-in can't be used twice.
    const again = await completeConnect({ entities, state, code: 'CODE', settings: SETTINGS, isManager: async () => true, fetchFn: meta.fetchFn, now: NOW });
    expect(again).toMatchObject({ ok: false, reason: expect.stringMatching(/already used or has expired/) });
  });
  it('refuses forged or expired sign-ins, and people who are no longer owners or admins', async () => {
    const meta = exchange();
    const a = await start();
    expect(await completeConnect({ entities: a.entities, state: `${a.state}x`, code: 'C', settings: SETTINGS, isManager: async () => true, fetchFn: meta.fetchFn, now: NOW })).toMatchObject({ ok: false });
    const b = await start({ oauth_nonce_expires_at: new Date(NOW - 1).toISOString() });
    expect(await completeConnect({ entities: b.entities, state: b.state, code: 'C', settings: SETTINGS, isManager: async () => true, fetchFn: meta.fetchFn, now: NOW })).toMatchObject({ ok: false, tenantId: 'ws1' });
    const c = await start();
    const r = await completeConnect({ entities: c.entities, state: c.state, code: 'C', settings: SETTINGS, isManager: async () => false, fetchFn: meta.fetchFn, now: NOW });
    expect(r).toMatchObject({ ok: false, reason: 'Only the workspace\'s owners and admins can connect Meta.' });
    expect(c.store.AdAccountConnection![0]!.status).toBe('pending');
    expect(meta.calls).toHaveLength(0);
  });
});

describe('sending an ad', () => {
  const connected = async (over: Rec = {}) => ({
    id: 'conn1', tenant_id: 'ws1', platform: 'meta', status: 'connected', token_encrypted: await encryptToken('TOKEN', KEY),
    token_expires_at: new Date(NOW + 30 * 86_400_000).toISOString(), ad_account_id: 'act_1', ad_account_name: 'Golden Touch', currency: 'CAD', page_id: '55', page_name: 'Page', ...over,
  });
  const input = { dailyBudget: 20, countries: ['ca', 'US'], notSpecialCategory: true };
  const run = async (o: Rec = {}) => {
    const { store, entities } = fakeEntities(o.seed ?? {});
    const meta = o.meta ?? happyMeta();
    const result = await sendAdToMeta({ entities, workspaceId: 'ws1', ad: approved(o.ad ?? AD), chosen: o.chosen ?? [SQ, TALL], bannedTerms: [], conn: o.conn ?? (await connected()), settings: SETTINGS, input: { ...input, ...(o.input ?? {}) }, email: 'owner@example.com', fetchFn: meta.fetchFn, now: NOW });
    return { store, meta, result };
  };
  it('sends every fitting image and records the paused campaign', async () => {
    const { store, result } = await run();
    expect(result.publish).toMatchObject({ status: 'paused', campaign_id: 'camp1', ad_count: 2, daily_budget_minor: 2000, currency: 'CAD', countries: ['CA', 'US'] });
    expect(result.publish.ads_manager_url).toBe('https://adsmanager.facebook.com/adsmanager/manage/campaigns?act=1&selected_campaign_ids=camp1');
    expect(store.AdPublish![0]).toMatchObject({ status: 'paused', adset_id: 'set1', ad_ids: ['ad1', 'ad2'], asset_ids: ['sq', 'tall'], sent_by_email: 'owner@example.com' });
  });
  it('checks everything before anything is sent', async () => {
    const cases: Array<[Rec, RegExp]> = [
      [{ ad: { ...AD, platforms: ['google'] } }, /isn't set up for Meta/],
      [{ ad: { ...AD, headline: '' } }, /Fix these first: Add the headline/],
      [{ input: { notSpecialCategory: false } }, /special ad category/],
      [{ input: { countries: ['Canada'] } }, /two-letter codes/],
      [{ conn: await connected({ currency: 'XYZ' }) }, /isn't supported yet/],
      [{ conn: await connected({ page_id: '' }) }, /Choose the ad account and Page/],
      [{ conn: await connected({ token_expires_at: new Date(NOW - 1).toISOString() }) }, /expired/],
      [{ conn: await connected({ status: 'disconnected' }) }, /Connect a Meta account/],
      [{ seed: { AdPublish: [{ id: 'old', tenant_id: 'ws1', ad_id: 'ad1', status: 'sending', created_date: new Date(NOW - 60_000).toISOString() }] } }, /already being sent/],
    ];
    for (const [o, msg] of cases) {
      const meta = happyMeta();
      await expect(run({ ...o, meta }), String(msg)).rejects.toThrow(msg);
      expect(meta.calls.filter((c) => c.method !== 'GET'), String(msg)).toHaveLength(0);
    }
  });
  it('records a failure, with whether what was created was deleted', async () => {
    const { store, result } = await run({ meta: happyMeta([[/POST .*\/adcreatives$/, () => metaError(400, { message: 'Page not allowed', code: 100 })]]) });
    expect(result.publish).toMatchObject({ status: 'failed', cleaned_up: true, ads_manager_url: null });
    expect(result.publish.error_message).toMatch(/Page not allowed/);
    expect(store.AdPublish![0]).toMatchObject({ status: 'failed', campaign_id: 'camp1' });
  });
});

describe('sending videos', () => {
  const conn = async () => ({
    id: 'conn1', tenant_id: 'ws1', platform: 'meta', status: 'connected', token_encrypted: await encryptToken('TOKEN', KEY),
    token_expires_at: new Date(NOW + 30 * 86_400_000).toISOString(), ad_account_id: 'act_1', currency: 'CAD', page_id: '55',
  });
  const AD_V = { ...AD, asset_ids: ['sq', 'v'] };
  const sending = (over: Rec = {}) => ({
    id: 'pub1', tenant_id: 'ws1', ad_id: 'ad1', status: 'sending', ad_account_id: 'act_1', campaign_id: 'camp1', adset_id: 'set1',
    ad_ids: ['ad1'], pending_videos: [{ asset_id: 'v', name: 'clip.mp4', video_id: 'vid1' }], created_date: new Date(NOW).toISOString(), last_checked_at: null, ...over,
  });
  const videoMeta = (status: () => string, over: Array<[RegExp, (c: Call) => unknown]> = []) => {
    let ads = 10;
    return fakeMeta([
      ...over,
      [/GET .*\/vid1$/, () => ({ status: { video_status: status() } })],
      [/GET .*\/vid1\/thumbnails$/, () => ({ data: [{ uri: 'https://scontent.example/t2.jpg', is_preferred: false }, { uri: 'https://scontent.example/t1.jpg', is_preferred: true }] })],
      [/POST .*\/adcreatives$/, () => ({ id: 'crv' })],
      [/POST .*\/ads$/, () => ({ id: `ad${++ads}` })],
      [/DELETE .*\/camp1$/, () => ({ success: true })],
    ]);
  };

  it('makes the image ads at once and hands Meta the video link, then waits', async () => {
    const { store, entities } = fakeEntities();
    const meta = happyMeta();
    const r = await sendAdToMeta({ entities, workspaceId: 'ws1', ad: approved(AD_V), chosen: [SQ, VIDEO], bannedTerms: [], conn: await conn(), settings: SETTINGS, input: { dailyBudget: 20, countries: ['CA'], notSpecialCategory: true }, email: 'owner@example.com', fetchFn: meta.fetchFn, now: NOW });
    expect(r.publish).toMatchObject({ status: 'sending', ad_count: 1, videos_processing: 1, ads_manager_url: null });
    const upload = meta.calls.find((c) => c.url.endsWith('/advideos'))!;
    expect(upload.params.get('file_url')).toBe('https://files.example/v.mp4');
    expect(store.AdPublish![0]).toMatchObject({ status: 'sending', pending_videos: [{ asset_id: 'v', name: 'clip.mp4', video_id: 'vid1' }], asset_ids: ['sq', 'v'] });
    expect(meta.calls.some((c) => c.url.includes('vid.mp4'))).toBe(false);
  });

  it('adds the paused video ad once Meta has processed it, and finishes the send', async () => {
    let status = 'processing';
    const meta = videoMeta(() => status);
    const { store, entities } = fakeEntities({ AdPublish: [sending()] });
    const c = await conn();
    const first = await advanceMetaPublish({ entities, publish: store.AdPublish![0], ad: AD_V, conn: c, settings: SETTINGS, fetchFn: meta.fetchFn, now: NOW + 60_000 });
    expect(first).toMatchObject({ status: 'sending', ad_ids: ['ad1'] });
    // Checked again within 5 seconds: nothing is asked of Meta.
    const calls = meta.calls.length;
    expect(await advanceMetaPublish({ entities, publish: store.AdPublish![0], ad: AD_V, conn: c, settings: SETTINGS, fetchFn: meta.fetchFn, now: NOW + 62_000 })).toBeNull();
    expect(meta.calls).toHaveLength(calls);
    status = 'ready';
    const done = await advanceMetaPublish({ entities, publish: store.AdPublish![0], ad: AD_V, conn: c, settings: SETTINGS, fetchFn: meta.fetchFn, now: NOW + 120_000 });
    expect(done).toMatchObject({ status: 'paused', ad_ids: ['ad1', 'ad11'], pending_videos: [] });
    const spec = JSON.parse(meta.calls.find((x) => x.url.endsWith('/adcreatives'))!.params.get('object_story_spec')!);
    expect(spec).toEqual({ page_id: '55', video_data: { video_id: 'vid1', image_url: 'https://scontent.example/t1.jpg', message: 'Glow all day.', title: 'Meet the serum', call_to_action: { type: 'SHOP_NOW', value: { link: AD.destination_url } } } });
    expect(meta.calls.find((x) => x.url.endsWith('/ads'))!.params.get('status')).toBe('PAUSED');
    expect(meta.calls.find((x) => x.url.endsWith('/ads'))!.params.get('adset_id')).toBe('set1');
  });

  it('deletes the campaign when Meta can\'t process the video, or takes too long', async () => {
    for (const [status, at, msg] of [['error', NOW + 60_000, /couldn't process clip\.mp4/], ['processing', NOW + 31 * 60_000, /within 30 minutes/]] as const) {
      const meta = videoMeta(() => status);
      const { store, entities } = fakeEntities({ AdPublish: [sending()] });
      const r = await advanceMetaPublish({ entities, publish: store.AdPublish![0], ad: AD_V, conn: await conn(), settings: SETTINGS, fetchFn: meta.fetchFn, now: at });
      expect(r).toMatchObject({ status: 'failed', cleaned_up: true, pending_videos: [] });
      expect(r.error_message).toMatch(msg);
      expect(meta.calls.at(-1)).toMatchObject({ method: 'DELETE', url: expect.stringMatching(/\/camp1$/) });
    }
  });

  it('retries after Meta is busy, without making the ad twice', async () => {
    let busy = true;
    const meta = videoMeta(() => 'ready', [[/POST .*\/ads$/, () => (busy ? metaError(503, { message: 'Service temporarily unavailable', code: 2 }) : { id: 'ad20' })]]);
    const { store, entities } = fakeEntities({ AdPublish: [sending()] });
    const c = await conn();
    const first = await advanceMetaPublish({ entities, publish: store.AdPublish![0], ad: AD_V, conn: c, settings: SETTINGS, fetchFn: meta.fetchFn, now: NOW + 60_000 });
    expect(first).toMatchObject({ status: 'sending', ad_ids: ['ad1'], pending_videos: [{ video_id: 'vid1' }] });
    busy = false;
    const second = await advanceMetaPublish({ entities, publish: store.AdPublish![0], ad: AD_V, conn: c, settings: SETTINGS, fetchFn: meta.fetchFn, now: NOW + 70_000 });
    expect(second).toMatchObject({ status: 'paused', ad_ids: ['ad1', 'ad20'] });
    expect(meta.calls.filter((x) => x.method === 'POST' && x.url.endsWith('/ads') ).length).toBe(2);
  });

  it('lets only one check work on a send at a time', async () => {
    const meta = videoMeta(() => 'ready');
    const { store, entities } = fakeEntities({ AdPublish: [sending()] });
    const c = await conn();
    const realUpdate = entities.AdPublish.update;
    // Another check claims it between our claim and our re-read.
    let first = true;
    const racing = new Proxy(entities, { get: (t, name: string) => (name !== 'AdPublish' ? t[name] : {
      ...t.AdPublish,
      update: async (id: string, patch: Rec) => { const r = await realUpdate(id, patch); if (first && patch.check_claim) { first = false; await realUpdate(id, { check_claim: 'other-check' }); } return r; },
    }) });
    expect(await advanceMetaPublish({ entities: racing, publish: store.AdPublish![0], ad: AD_V, conn: c, settings: SETTINGS, fetchFn: meta.fetchFn, now: NOW + 60_000 })).toBeNull();
    expect(meta.calls).toHaveLength(0);
  });
});

describe('review fixes', () => {
  const exchange = () => fakeMeta([
    [/oauth\/access_token$/, (c) => (c.params.get('grant_type') === 'fb_exchange_token' ? { access_token: 'LONG2', expires_in: 5_184_000 } : { access_token: 'SHORT' })],
    [/\/me$/, () => ({ id: '9', name: 'Ama Owner' })],
  ]);
  const pending = async (over: Rec) => {
    const nonce = 'nonce-2';
    const { store, entities } = fakeEntities({ AdAccountConnection: [{ id: 'conn1', tenant_id: 'ws1', platform: 'meta', status: 'connected', oauth_nonce_hash: await sha256Hex(nonce), oauth_nonce_expires_at: new Date(NOW + 600_000).toISOString(), ad_account_id: 'act_1', ad_account_name: 'GT', currency: 'CAD', page_id: '55', page_name: 'Page', ...over }] });
    return { store, entities, state: await signState({ tenantId: 'ws1', email: 'owner@example.com', nonce, exp: NOW + 600_000 }, SECRET) };
  };

  it('sends back only short codes, whose messages are fixed', async () => {
    const r = await completeConnect({ entities: fakeEntities().entities, state: 'forged.state', code: 'c', settings: SETTINGS, isManager: async () => true, now: NOW });
    expect(r).toMatchObject({ ok: false, code: 'expired' });
    expect(Object.keys(CONNECT_ERRORS).sort()).toEqual(['cancelled', 'expired', 'failed', 'not_manager', 'permissions', 'used']);
    const c = await pending({});
    expect(await completeConnect({ entities: c.entities, state: c.state, code: 'c', settings: SETTINGS, isManager: async () => false, now: NOW })).toMatchObject({ code: 'not_manager' });
  });

  it('keeps the ad account and Page when the same Meta person reconnects, not when someone else does', async () => {
    const same = await pending({ provider_user_id: '9' });
    await completeConnect({ entities: same.entities, state: same.state, code: 'c', settings: SETTINGS, isManager: async () => true, fetchFn: exchange().fetchFn, now: NOW });
    expect(same.store.AdAccountConnection![0]).toMatchObject({ ad_account_id: 'act_1', page_id: '55', provider_user_id: '9' });
    expect(await decryptToken(same.store.AdAccountConnection![0]!.token_encrypted, KEY)).toBe('LONG2');
    const other = await pending({ provider_user_id: '7' });
    await completeConnect({ entities: other.entities, state: other.state, code: 'c', settings: SETTINGS, isManager: async () => true, fetchFn: exchange().fetchFn, now: NOW });
    expect(other.store.AdAccountConnection![0]).toMatchObject({ ad_account_id: '', page_id: '', provider_user_id: '9' });
  });

  it('disconnects Meta when the person who connected it leaves, or deletes their account', async () => {
    const { store, entities } = fakeEntities({ AdAccountConnection: [{ id: 'conn1', tenant_id: 'ws1', platform: 'meta', status: 'connected', token_encrypted: 'v1.x.y', connected_by_email: 'ama@example.com' }] });
    expect(await disconnectMetaOf(entities, 'ws1', 'someone@example.com')).toBe(false);
    expect(store.AdAccountConnection![0]!.status).toBe('connected');
    expect(await disconnectMetaOf(entities, 'ws1', 'Ama@Example.com')).toBe(true);
    expect(store.AdAccountConnection![0]).toMatchObject({ status: 'disconnected', token_encrypted: '' });
    const rule = PERSON_CLEAR.find(([e]: [string]) => e === 'AdAccountConnection');
    expect(rule).toEqual(['AdAccountConnection', 'connected_by_email', expect.objectContaining({ status: 'disconnected', token_encrypted: '' })]);
  });

  it('settles a send that stopped part-way, once the lock has passed', async () => {
    const meta = fakeMeta([[/DELETE .*\/camp9$/, () => ({ success: true })]]);
    const conn = { id: 'conn1', tenant_id: 'ws1', platform: 'meta', status: 'connected', token_encrypted: await encryptToken('T', KEY), token_expires_at: new Date(NOW + 86_400_000).toISOString(), ad_account_id: 'act_1', page_id: '55' };
    const rec = { id: 'p9', tenant_id: 'ws1', ad_id: 'ad1', status: 'sending', campaign_id: 'camp9', pending_videos: [], created_date: new Date(NOW).toISOString() };
    const { store, entities } = fakeEntities({ AdPublish: [rec] });
    expect(await settleStaleSend({ entities, publish: rec, conn, settings: SETTINGS, fetchFn: meta.fetchFn, now: NOW + 30 * 60_000 })).toBeNull();
    const r = await settleStaleSend({ entities, publish: rec, conn, settings: SETTINGS, fetchFn: meta.fetchFn, now: NOW + 41 * 60_000 });
    expect(r).toMatchObject({ status: 'failed', cleaned_up: true, error_message: expect.stringMatching(/stopped part-way, so what was made was deleted/) });
    expect(store.AdPublish![0]!.status).toBe('failed');
    const noConn = await settleStaleSend({ entities: fakeEntities({ AdPublish: [rec] }).entities, publish: rec, conn: null, settings: SETTINGS, now: NOW + 41 * 60_000 });
    expect(noConn).toMatchObject({ cleaned_up: false, error_message: expect.stringMatching(/may still be in Ads Manager/) });
  });
});

describe('refused Meta access', () => {
  it('shows a refused connection as needing to connect again, with its own message', async () => {
    const NOW2 = Date.parse('2027-01-01T12:00:00Z');
    const conn = { id: 'c1', tenant_id: 'ws1', platform: 'meta', status: 'connected', token_encrypted: 'x', token_expires_at: new Date(NOW2 + 30 * 86400_000).toISOString(), auth_failed_at: new Date(NOW2).toISOString() };
    expect(connectionView(conn, NOW2)).toMatchObject({ refused: true, expired: true });
    expect(connectionView({ ...conn, auth_failed_at: null }, NOW2)).toMatchObject({ refused: false, expired: false });
    // @ts-expect-error plain JavaScript module from the Base44 app
    const { clientFor } = await import('../../../src/lib/meta-publishing.js');
    await expect(clientFor(conn, { appSecret: 's', tokenKey: 'k'.repeat(48) }, { now: NOW2 })).rejects.toThrow("Meta refused Studio's access. Connect again in Settings.");
  });
});
