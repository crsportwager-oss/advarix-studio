/** TikTok against a fake TikTok: sign-in, ad accounts, uploading videos and the identity, failures. */
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript module from the Base44 app
import { TIKTOK, exchangeTikTokCode, libraryName, mapTikTokError, revokeTikTokToken, tiktokClient, tiktokConnectUrl } from '../../../src/lib/providers/tiktok-ads.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { TIKTOK_CONNECT_ERRORS, bigTikTokVideos, completeTikTokConnect, isTikTokAvatar, disconnectTikTokOf, settleStaleTikTokSend, tiktokConnectionView, uploadAdToTikTok } from '../../../src/lib/tiktok-publishing.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { decryptToken, encryptToken, sha256Hex, signState } from '../../../src/lib/providers/meta-ads.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { adFingerprint } from '../../../src/lib/ad-claims.js';

type Rec = Record<string, any>;
const NOW = Date.parse('2027-01-01T12:00:00Z');
const KEY = 't'.repeat(48);
const SETTINGS = { appId: '7123456789012345678', appSecret: 'app-secret-0123456789', tokenKey: KEY, appUrl: 'https://studio.example' };

function fakeEntities(seed: Record<string, Rec[]> = {}) {
  const store: Record<string, Rec[]> = Object.fromEntries(Object.entries(seed).map(([k, v]) => [k, v.map((r) => ({ ...r }))]));
  let n = 0;
  const matches = (r: Rec, q: Rec) => Object.entries(q).every(([k, v]) => r[k] === v);
  const handler = (name: string) => ({
    filter: async (q: Rec, _s?: string, limit = 50) => (store[name] ?? []).filter((r) => matches(r, q)).slice(0, limit).map((r) => ({ ...r })),
    create: async (r: Rec) => { const rec = { id: `${name}_${++n}`, created_date: new Date(NOW).toISOString(), ...r }; (store[name] ??= []).push(rec); return { ...rec }; },
    update: async (id: string, patch: Rec) => { const r = (store[name] ?? []).find((x) => x.id === id)!; Object.assign(r, patch); return { ...r }; },
  });
  return { store, entities: new Proxy({}, { get: (_t, name: string) => handler(name) }) as Rec };
}

type Call = { method: string; path: string; query: URLSearchParams; headers: Record<string, string>; body: any };
const ok = (data: unknown) => ({ code: 0, message: 'OK', request_id: 'r1', data });
function fakeTikTok(routes: Array<[RegExp, (c: Call) => unknown]>) {
  const calls: Call[] = [];
  const fetchFn = async (url: string, init: RequestInit = {}) => {
    const u = new URL(url);
    const headers = Object.fromEntries(Object.entries((init.headers ?? {}) as Record<string, string>).map(([k, v]) => [k.toLowerCase(), v]));
    const c: Call = { method: init.method ?? 'GET', path: `${u.host}${u.pathname}`, query: u.searchParams, headers, body: init.body ? JSON.parse(String(init.body)) : null };
    calls.push(c);
    const hit = routes.find(([re]) => re.test(`${c.method} ${c.path}`));
    const out = hit ? hit[1](c) : { code: 40002, message: 'unexpected call' };
    return out instanceof Response ? out : new Response(JSON.stringify(out), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  return { calls, fetchFn };
}

describe('TikTok sign-in', () => {
  it('sends people to TikTok\'s advertiser sign-in, back to the callback', () => {
    const u = new URL(tiktokConnectUrl({ appId: SETTINGS.appId, appUrl: SETTINGS.appUrl, state: 's.t' }));
    expect(`${u.origin}${u.pathname}`).toBe('https://business-api.tiktok.com/portal/auth');
    expect(Object.fromEntries(u.searchParams)).toEqual({ app_id: SETTINGS.appId, redirect_uri: 'https://studio.example/api/public-routes/tiktok/callback', state: 's.t' });
  });

  it('trades the one-time code for the token and the ad accounts it reaches', async () => {
    const t = fakeTikTok([[/POST business-api\.tiktok\.com\/open_api\/v1\.3\/oauth2\/access_token\//, () => ok({ access_token: 'TOKEN', advertiser_ids: [111, '222'], scope: [4] })]]);
    expect(await exchangeTikTokCode({ authCode: 'AC', appId: SETTINGS.appId, secret: SETTINGS.appSecret, fetchFn: t.fetchFn })).toEqual({ token: 'TOKEN', advertiserIds: ['111', '222'] });
    expect(t.calls[0]!.body).toEqual({ app_id: SETTINGS.appId, secret: SETTINGS.appSecret, auth_code: 'AC' });
    const used = fakeTikTok([[/access_token/, () => ({ code: 40110, message: 'auth_code is invalid' })]]);
    await expect(exchangeTikTokCode({ authCode: 'AC', appId: SETTINGS.appId, secret: SETTINGS.appSecret, fetchFn: used.fetchFn })).rejects.toMatchObject({ name: 'TikTokError', code: 40110 });
  });

  const pending = async (over: Rec = {}) => ({ id: 'c1', tenant_id: 'ws1', platform: 'tiktok', status: 'pending', oauth_nonce_hash: await sha256Hex('N1'), oauth_nonce_expires_at: new Date(NOW + 600_000).toISOString(), ...over });
  const state = (over: Rec = {}) => signState({ tenantId: 'ws1', email: 'owner@example.com', nonce: 'N1', exp: NOW + 600_000, ...over }, SETTINGS.appSecret);
  const exchange = (ids: unknown[]) => fakeTikTok([[/access_token/, () => ok({ access_token: 'TOKEN', advertiser_ids: ids })]]);

  it('completes a sign-in once, choosing the only ad account and storing the token encrypted', async () => {
    const f = fakeEntities({ AdAccountConnection: [await pending()] });
    const t = exchange(['555']);
    const r = await completeTikTokConnect({ entities: f.entities, state: await state(), authCode: 'AC', settings: SETTINGS, isManager: async () => true, fetchFn: t.fetchFn, now: NOW });
    expect(r).toEqual({ ok: true, tenantId: 'ws1', email: 'owner@example.com' });
    const c = f.store.AdAccountConnection![0]!;
    expect(c).toMatchObject({ status: 'connected', ad_account_id: '555', oauth_nonce_hash: '', connected_by_email: 'owner@example.com', auth_failed_at: null });
    expect(c.token_encrypted).not.toContain('TOKEN');
    expect(await decryptToken(c.token_encrypted, KEY)).toBe('TOKEN');
    expect(tiktokConnectionView(c)).not.toHaveProperty('token_encrypted');
    // The same state can't be used twice.
    const again = await completeTikTokConnect({ entities: f.entities, state: await state(), authCode: 'AC', settings: SETTINGS, isManager: async () => true, fetchFn: t.fetchFn, now: NOW });
    expect(again).toMatchObject({ ok: false, code: 'used' });
  });

  it('keeps the chosen ad account and identity when the new sign-in still reaches it, and refuses without any account', async () => {
    const f = fakeEntities({ AdAccountConnection: [await pending({ ad_account_id: '222', ad_account_name: 'GT', identity_id: 'id9', identity_name: 'Golden Touch' })] });
    await completeTikTokConnect({ entities: f.entities, state: await state(), authCode: 'AC', settings: SETTINGS, isManager: async () => true, fetchFn: exchange(['111', '222']).fetchFn, now: NOW });
    expect(f.store.AdAccountConnection![0]).toMatchObject({ ad_account_id: '222', identity_id: 'id9' });

    const g = fakeEntities({ AdAccountConnection: [await pending({ ad_account_id: '999', identity_id: 'id9' })] });
    await completeTikTokConnect({ entities: g.entities, state: await state(), authCode: 'AC', settings: SETTINGS, isManager: async () => true, fetchFn: exchange(['111', '222']).fetchFn, now: NOW });
    expect(g.store.AdAccountConnection![0]).toMatchObject({ ad_account_id: '', identity_id: '' });

    const h = fakeEntities({ AdAccountConnection: [await pending()] });
    expect(await completeTikTokConnect({ entities: h.entities, state: await state(), authCode: 'AC', settings: SETTINGS, isManager: async () => true, fetchFn: exchange([]).fetchFn, now: NOW })).toMatchObject({ ok: false, code: 'no_accounts' });
    expect(h.store.AdAccountConnection![0]!.status).toBe('pending');
  });

  it('refuses forged or expired states and people who are no longer owners or admins', async () => {
    const f = fakeEntities({ AdAccountConnection: [await pending()] });
    const args = { entities: f.entities, authCode: 'AC', settings: SETTINGS, fetchFn: exchange(['1']).fetchFn, now: NOW };
    expect(await completeTikTokConnect({ ...args, state: 'forged.state', isManager: async () => true })).toMatchObject({ ok: false, code: 'expired' });
    expect(await completeTikTokConnect({ ...args, state: await state({ exp: NOW - 1 }), isManager: async () => true })).toMatchObject({ ok: false, code: 'expired' });
    expect(await completeTikTokConnect({ ...args, state: await state(), isManager: async () => false })).toMatchObject({ ok: false, code: 'not_manager' });
    expect(f.store.AdAccountConnection![0]!.status).toBe('pending');
    for (const code of ['cancelled', 'expired', 'used', 'not_manager', 'no_accounts', 'failed']) expect(TIKTOK_CONNECT_ERRORS[code]).toBeTruthy();
  });

  it('disconnects when the person who connected it leaves', async () => {
    const f = fakeEntities({ AdAccountConnection: [{ id: 'c1', tenant_id: 'ws1', platform: 'tiktok', status: 'connected', token_encrypted: 'x', connected_by_email: 'Owner@Example.com', identity_id: 'id9' }] });
    expect(await disconnectTikTokOf(f.entities, 'ws1', 'someone@example.com')).toBe(false);
    expect(await disconnectTikTokOf(f.entities, 'ws1', 'owner@example.com')).toBe(true);
    expect(f.store.AdAccountConnection![0]).toMatchObject({ status: 'disconnected', token_encrypted: '', identity_id: '' });
  });

  it('asks TikTok to revoke the sign-in, and goes ahead when it can\'t', async () => {
    const t = fakeTikTok([[/POST .*oauth2\/revoke_token\//, () => ok({ app_id: SETTINGS.appId })]]);
    expect(await revokeTikTokToken({ token: 'TOKEN', appId: SETTINGS.appId, secret: SETTINGS.appSecret, fetchFn: t.fetchFn })).toBe(true);
    expect(t.calls[0]!.body).toEqual({ app_id: SETTINGS.appId, secret: SETTINGS.appSecret, access_token: 'TOKEN' });
    expect(await revokeTikTokToken({ token: 'TOKEN', appId: 'x', secret: 'y', fetchFn: async () => { throw new Error('down'); } })).toBe(false);
  });
});

describe('TikTok API client', () => {
  it('sends the token in the Access-Token header and lists the ad accounts', async () => {
    const t = fakeTikTok([[/GET .*oauth2\/advertiser\/get\//, () => ok({ list: [{ advertiser_id: '111', advertiser_name: 'Golden Touch' }, { advertiser_id: 222, advertiser_name: '' }, { advertiser_id: 'bad id' }] })]]);
    const c = tiktokClient({ token: 'TOKEN', appId: SETTINGS.appId, secret: SETTINGS.appSecret, fetchFn: t.fetchFn });
    expect(await c.advertisers()).toEqual([{ id: '111', name: 'Golden Touch' }, { id: '222', name: '222' }]);
    expect(t.calls[0]!.headers['access-token']).toBe('TOKEN');
    expect(Object.fromEntries(t.calls[0]!.query)).toEqual({ app_id: SETTINGS.appId, secret: SETTINGS.appSecret });
  });

  it('turns TikTok\'s codes into plain messages of the right kind', () => {
    expect(mapTikTokError(200, { code: 40105, message: 'x' })).toMatchObject({ kind: 'auth' });
    expect(mapTikTokError(200, { code: 40100 })).toMatchObject({ kind: 'technical', message: expect.stringMatching(/busy/) });
    expect(mapTikTokError(200, { code: 40001, message: 'No permission' })).toMatchObject({ kind: 'setup', message: expect.stringMatching(/refused access: No permission/) });
    expect(mapTikTokError(200, { code: 40300 })).toMatchObject({ kind: 'setup', message: expect.stringMatching(/no longer exists/) });
    expect(mapTikTokError(500, {})).toMatchObject({ kind: 'technical' });
    expect(mapTikTokError(200, { code: 40002, message: 'video_url\ninvalid' }).message).toBe('TikTok refused: video_url invalid');
  });

  it('gives each upload a unique library name within TikTok\'s 100 characters', () => {
    expect(libraryName('clip.mp4', '2027-01-01 12:00 ab12')).toBe('clip · 2027-01-01 12:00 ab12.mp4');
    const long = libraryName(`${'x'.repeat(200)}.mp4`, '2027-01-01 12:00 ab12');
    expect([...long].length).toBe(100);
    expect(long.endsWith('ab12.mp4')).toBe(true);
    expect(TIKTOK.maxDisplayName).toBe(100);
  });
});

// Sending needs a brand approval of the exact version (Section 25); these ads carry one.
const approved = <T extends Record<string, unknown>>(a: T) => ({ ...a, approval: { at: '2027-01-01T00:00:00Z', fingerprint: adFingerprint(a) } });

const AD = { id: 'ad1', project_id: 'p1', name: 'Spring serum', platforms: ['tiktok'], primary_text: 'Glow all day with our new serum', cta: 'shop_now', destination_url: 'https://goldentouch.example/serum', asset_ids: ['v1', 'v2'] };
const vid = (id: string, over: Rec = {}) => ({ id, name: `${id}.mp4`, type: 'video', width: 1080, height: 1920, duration_seconds: 15, size_bytes: 5_000_000, rights: { ok: true }, preview_url: `https://files.example/${id}.mp4`, ...over });
const LOGO = { id: 'logo', name: 'logo.png', type: 'image', width: 500, height: 500, size_bytes: 1000, rights: { ok: true }, preview_url: 'https://files.example/logo.png' };

describe('uploading an ad to TikTok', () => {
  const connected = async (over: Rec = {}) => ({ id: 'c1', tenant_id: 'ws1', platform: 'tiktok', status: 'connected', token_encrypted: await encryptToken('TOKEN', KEY), ad_account_id: '555', ad_account_name: 'GT', ...over });
  let videoN = 0;
  const tiktok = (video: (c: Call) => unknown = () => ok([{ video_id: `v-${++videoN}` }]), identities: Rec[] = [{ identity_id: 'ident-0', display_name: 'Golden Touch' }]) => fakeTikTok([
    [/GET .*identity\/get\//, () => ok({ identity_list: identities, page_info: { total_number: identities.length } })],
    [/POST .*file\/image\/ad\/upload\//, () => ok({ image_id: 'img-1' })],
    [/POST .*identity\/create\//, () => ok({ identity_id: 'ident-1' })],
    [/POST .*file\/video\/ad\/upload\//, video],
  ]);
  const upload = async (over: Rec = {}) => {
    const conn = 'conn' in over ? over.conn : await connected();
    const f = fakeEntities({ AdAccountConnection: conn ? [conn] : [], ...(over.seed ?? {}) });
    const t = over.tiktok ?? tiktok();
    const r = await uploadAdToTikTok({ entities: f.entities, workspaceId: 'ws1', ad: approved(over.ad ?? AD), chosen: over.chosen ?? [vid('v1'), vid('v2')], avatar: 'avatar' in over ? over.avatar : LOGO,
      displayName: over.displayName ?? 'Golden Touch', bannedTerms: [], conn, settings: SETTINGS, email: 'owner@example.com', fetchFn: t.fetchFn, now: NOW });
    return { ...f, t, r };
  };

  it('uploads the picture, makes the identity, uploads each video by link and records it all', async () => {
    const { store, t, r } = await upload();
    expect(r.publish).toMatchObject({ status: 'uploaded', video_count: 2, identity_name: 'Golden Touch', account: '555', ads_manager_url: 'https://ads.tiktok.com/' });
    expect(t.calls.map((c: Call) => c.path.replace('business-api.tiktok.com/open_api/v1.3', ''))).toEqual(['/file/image/ad/upload/', '/identity/create/', '/file/video/ad/upload/', '/file/video/ad/upload/']);
    expect(t.calls.every((c: Call) => c.headers['access-token'] === 'TOKEN')).toBe(true);
    expect(t.calls[0]!.body).toMatchObject({ advertiser_id: '555', upload_type: 'UPLOAD_BY_URL', image_url: LOGO.preview_url });
    expect(t.calls[1]!.body).toEqual({ advertiser_id: '555', display_name: 'Golden Touch', image_uri: 'img-1' });
    expect(t.calls[2]!.body).toMatchObject({ advertiser_id: '555', upload_type: 'UPLOAD_BY_URL', video_url: 'https://files.example/v1.mp4', file_name: expect.stringMatching(/^v1 · 2027-01-01 12:00 \w{4}\.mp4$/) });
    expect(store.AdPublish![0]).toMatchObject({ platform: 'tiktok', status: 'uploaded', uploaded_video_ids: [expect.any(String), expect.any(String)], identity_id: 'ident-1' });
    expect(store.AdAccountConnection![0]).toMatchObject({ identity_id: 'ident-1', identity_name: 'Golden Touch', identity_avatar_asset_id: 'logo' });
  });

  it('reuses the identity when its name and picture are unchanged, and makes a new one otherwise', async () => {
    const same = await upload({ conn: await connected({ identity_id: 'ident-0', identity_name: 'Golden Touch', identity_avatar_asset_id: 'logo' }) });
    expect(same.t.calls.some((c: Call) => c.path.endsWith('identity/create/'))).toBe(false);
    const check = same.t.calls.find((c: Call) => c.path.endsWith('identity/get/'))!;
    expect(Object.fromEntries(check.query)).toEqual({ advertiser_id: '555', identity_type: 'CUSTOMIZED_USER', filtering: '{"keyword":"Golden Touch"}', page_size: '100' });
    expect(same.r.publish.status).toBe('uploaded');
    const renamed = await upload({ conn: await connected({ identity_id: 'ident-0', identity_name: 'Old name', identity_avatar_asset_id: 'logo' }), avatar: null });
    expect(renamed.t.calls.map((c: Call) => c.path.split('/v1.3')[1])).toEqual(['/identity/create/', '/file/video/ad/upload/', '/file/video/ad/upload/']);
    expect(renamed.t.calls[0]!.body).toEqual({ advertiser_id: '555', display_name: 'Golden Touch' });
  });

  it('makes a new identity when the saved one was deleted in TikTok, or TikTok can\'t say', async () => {
    const saved = { identity_id: 'ident-0', identity_name: 'Golden Touch', identity_avatar_asset_id: 'logo' };
    const deleted = await upload({ conn: await connected(saved), tiktok: tiktok(undefined, []) });
    expect(deleted.t.calls.some((c: Call) => c.path.endsWith('identity/create/'))).toBe(true);
    expect(deleted.store.AdAccountConnection![0]!.identity_id).toBe('ident-1');
    const unknown = fakeTikTok([
      [/identity\/get\//, () => ({ code: 40001, message: 'No permission' })],
      [/file\/image\/ad\/upload\//, () => ok({ image_id: 'img-1' })],
      [/identity\/create\//, () => ok({ identity_id: 'ident-2' })],
      [/file\/video\/ad\/upload\//, () => ok([{ video_id: 'v' }])],
    ]);
    expect((await upload({ conn: await connected(saved), tiktok: unknown })).r.publish).toMatchObject({ status: 'uploaded' });
  });

  it('numbers videos that share a file name, since TikTok\'s library refuses repeats', async () => {
    const { t } = await upload({ chosen: [vid('v1', { name: 'clip.mp4' }), vid('v2', { name: 'clip.mp4' })] });
    const names = t.calls.filter((c: Call) => c.path.endsWith('video/ad/upload/')).map((c: Call) => c.body.file_name);
    expect(names[0]).toMatch(/^clip · 2027-01-01 12:00 \w{4} 1\.mp4$/);
    expect(names[1]).toMatch(/^clip · 2027-01-01 12:00 \w{4} 2\.mp4$/);
  });

  it('accepts only exactly square pictures, and flags videos over TikTok\'s 10 MB advice', () => {
    expect(isTikTokAvatar(LOGO)).toBe(true);
    expect(isTikTokAvatar({ ...LOGO, height: 505 })).toBe(false);
    expect(isTikTokAvatar({ ...LOGO, type: 'video' })).toBe(false);
    expect(bigTikTokVideos([vid('a'), vid('b', { size_bytes: 12_000_000 })])).toEqual(['b.mp4']);
  });

  it('refuses before uploading anything when the ad, picture, name or account aren\'t right', async () => {
    await expect(upload({ ad: { ...AD, platforms: ['meta'] } })).rejects.toThrow(/isn't set up for TikTok/);
    await expect(upload({ chosen: [vid('v1', { width: 1080, height: 1080 })] })).rejects.toThrow(/Fix these first/);
    await expect(upload({ avatar: { ...LOGO, width: 1200, height: 628 } })).rejects.toThrow(/exactly square image/);
    await expect(upload({ avatar: { ...LOGO, height: 505 } })).rejects.toThrow(/exactly square image/);
    await expect(upload({ avatar: { ...LOGO, rights: { ok: false } } })).rejects.toThrow(/exactly square image/);
    await expect(upload({ displayName: '   ' })).rejects.toThrow(/name shown/);
    await expect(upload({ conn: await connected({ ad_account_id: '' }) })).rejects.toThrow(/Choose the TikTok ad account/);
    await expect(upload({ conn: await connected({ token_encrypted: 'garbage' }) })).rejects.toMatchObject({ kind: 'auth' });
  });

  it('refuses a second upload of the same ad while one is running', async () => {
    const seed = { AdPublish: [{ id: 'p0', tenant_id: 'ws1', ad_id: 'ad1', platform: 'tiktok', status: 'sending', created_date: new Date(NOW - 60_000).toISOString() }] };
    await expect(upload({ seed })).rejects.toThrow(/already being uploaded/);
    const meta = { AdPublish: [{ ...seed.AdPublish[0], platform: 'meta' }] };
    expect((await upload({ seed: meta })).r.publish.status).toBe('uploaded');
  });

  it('records a failure part-way, saying which videos already arrived', async () => {
    let n = 0;
    const t = tiktok(() => (++n === 1 ? ok([{ video_id: 'v-a' }]) : { code: 40002, message: 'video_url is not accessible' }));
    const { store, r } = await upload({ tiktok: t });
    expect(r.publish).toMatchObject({ status: 'failed', video_count: 1, ads_manager_url: null });
    expect(r.publish.error_message).toBe('TikTok refused: video_url is not accessible. 1 of 2 videos were uploaded before it stopped; they\'re in the ad account\'s library.');
    expect(store.AdPublish![0]!.uploaded_video_ids).toEqual(['v-a']);
  });

  it('marks the connection as refused when TikTok rejects the token during an upload', async () => {
    const t = tiktok(() => ({ code: 40105, message: 'Access token is invalid' }));
    const { store, r } = await upload({ tiktok: t, avatar: null });
    expect(r.publish.status).toBe('failed');
    expect(store.AdAccountConnection![0]!.auth_failed_at).toBe(new Date(NOW).toISOString());
    expect(tiktokConnectionView(store.AdAccountConnection![0])).toMatchObject({ needsReconnect: true });
  });

  it('settles an upload that stopped part-way, once its lock has passed', async () => {
    const p = { id: 'p1', platform: 'tiktok', status: 'sending', uploaded_video_ids: ['v-a'], created_date: new Date(NOW - 11 * 60_000).toISOString() };
    const f = fakeEntities({ AdPublish: [p] });
    expect(await settleStaleTikTokSend({ entities: f.entities, publish: { ...p, created_date: new Date(NOW - 60_000).toISOString() }, now: NOW })).toBeNull();
    expect(await settleStaleTikTokSend({ entities: f.entities, publish: { ...p, platform: 'google' }, now: NOW })).toBeNull();
    const s = await settleStaleTikTokSend({ entities: f.entities, publish: p, now: NOW });
    expect(s).toMatchObject({ status: 'failed', error_message: 'The upload stopped part-way; 1 video was uploaded to the ad account\'s library. Upload again.' });
  });
});
