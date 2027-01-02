/** Google Ads sending against a fake Google: sign-in, accounts, the one-request paused campaign, failures. */
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript module from the Base44 app
import { GOOGLE_ADS, accessibleAccounts, createdIds, exchangeGoogleCode, formatCustomerId, geoTargetsFor, googleAdsClient, googleConnectUrl, mapGoogleError, pausedDisplayOperations, refreshAccessToken, toMicros } from '../../../src/lib/providers/google-ads.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { GOOGLE_CONNECT_ERRORS, completeGoogleConnect, disconnectGoogleOf, googleConnectionView, sendAdToGoogle, settleStaleGoogleSend } from '../../../src/lib/google-publishing.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { decryptToken, encryptToken, sha256Hex, signState } from '../../../src/lib/providers/meta-ads.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { checkAdFor, placementProblem, AD_PLATFORMS } from '../../../src/lib/ad-specs.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { adFingerprint } from '../../../src/lib/ad-claims.js';

type Rec = Record<string, any>;
const NOW = Date.parse('2027-01-01T12:00:00Z');
const KEY = 'g'.repeat(48);
const CLIENT_ID = '123-abc.apps.googleusercontent.com';
const SETTINGS = { developerToken: 'dev-token-0123456789', clientId: CLIENT_ID, clientSecret: 'client-secret-0123456789', tokenKey: KEY, appUrl: 'https://studio.example' };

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

type Call = { method: string; path: string; headers: Record<string, string>; body: any; form: URLSearchParams };
function fakeGoogle(routes: Array<[RegExp, (c: Call) => unknown]>) {
  const calls: Call[] = [];
  const fetchFn = async (url: string, init: RequestInit = {}) => {
    const method = init.method ?? 'GET';
    const u = new URL(url);
    const raw = String(init.body ?? '');
    const headers = Object.fromEntries(Object.entries((init.headers ?? {}) as Record<string, string>).map(([k, v]) => [k.toLowerCase(), v]));
    const c: Call = { method, path: `${u.host}${u.pathname}`, headers, body: raw.startsWith('{') ? JSON.parse(raw) : null, form: new URLSearchParams(raw.startsWith('{') ? '' : raw) };
    calls.push(c);
    const hit = routes.find(([re]) => re.test(`${method} ${c.path}`));
    if (!hit) return new Response(JSON.stringify({ error: { message: 'unexpected' } }), { status: 400 });
    const out = hit[1](c);
    if (out instanceof Response) return out;
    return new Response(JSON.stringify(out), { status: 200, headers: { 'content-type': 'application/json' } });
  };
  return { calls, fetchFn };
}
const googleFailure = (status: number, errorCode: Rec, message = 'refused') => new Response(JSON.stringify({ error: { code: status, message: 'Request contains an invalid argument.', details: [{ '@type': 'type.googleapis.com/google.ads.googleads.v26.errors.GoogleAdsFailure', errors: [{ errorCode, message }] }] } }), { status });
const idToken = (claims: Rec) => `x.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.sig`;

describe('Google sign-in', () => {
  it('asks for Google Ads access with a lasting sign-in, back to the callback', () => {
    const u = new URL(googleConnectUrl({ clientId: CLIENT_ID, appUrl: 'https://studio.example', state: 's.t' }));
    expect(`${u.origin}${u.pathname}`).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(Object.fromEntries(u.searchParams)).toMatchObject({
      client_id: CLIENT_ID, redirect_uri: 'https://studio.example/api/public-routes/google-ads/callback', response_type: 'code',
      scope: 'https://www.googleapis.com/auth/adwords openid', access_type: 'offline', prompt: 'consent', state: 's.t',
    });
  });

  it('keeps the refresh token and the Google account id, only from a token meant for this app', async () => {
    const answer = (over: Rec = {}) => fakeGoogle([[/POST oauth2\.googleapis\.com\/token/, () => ({ access_token: 'A', refresh_token: 'R', scope: 'openid https://www.googleapis.com/auth/adwords', id_token: idToken({ iss: 'https://accounts.google.com', aud: CLIENT_ID, sub: '1089' }), ...over })]]);
    const g = answer();
    expect(await exchangeGoogleCode({ code: 'c', clientId: CLIENT_ID, clientSecret: 'sec', appUrl: 'https://studio.example', fetchFn: g.fetchFn })).toMatchObject({ refreshToken: 'R', subject: '1089' });
    expect(Object.fromEntries(g.calls[0]!.form)).toMatchObject({ grant_type: 'authorization_code', code: 'c', redirect_uri: 'https://studio.example/api/public-routes/google-ads/callback' });
    const other = answer({ id_token: idToken({ iss: 'https://accounts.google.com', aud: 'someone-else', sub: '1089' }) });
    expect((await exchangeGoogleCode({ code: 'c', clientId: CLIENT_ID, clientSecret: 'sec', appUrl: 'https://studio.example', fetchFn: other.fetchFn })).subject).toBe('');
    await expect(exchangeGoogleCode({ code: 'c', clientId: CLIENT_ID, clientSecret: 'sec', appUrl: 'x', fetchFn: answer({ scope: 'openid' }).fetchFn })).rejects.toMatchObject({ kind: 'setup' });
    await expect(exchangeGoogleCode({ code: 'c', clientId: CLIENT_ID, clientSecret: 'sec', appUrl: 'x', fetchFn: answer({ refresh_token: undefined }).fetchFn })).rejects.toMatchObject({ kind: 'setup' });
  });

  it('asks to connect again when Google has revoked the sign-in', async () => {
    const g = fakeGoogle([[/token/, () => new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 })]]);
    await expect(refreshAccessToken({ refreshToken: 'R', clientId: CLIENT_ID, clientSecret: 's', fetchFn: g.fetchFn })).rejects.toMatchObject({ kind: 'auth', code: 'invalid_grant' });
    const bad = fakeGoogle([[/token/, () => new Response(JSON.stringify({ error: 'invalid_client' }), { status: 401 })]]);
    await expect(refreshAccessToken({ refreshToken: 'R', clientId: CLIENT_ID, clientSecret: 's', fetchFn: bad.fetchFn })).rejects.toMatchObject({ kind: 'setup' });
  });

  it('completes a sign-in once, keeping the chosen account only for the same Google account', async () => {
    const pending = async (over: Rec) => {
      const nonce = 'n-1';
      const f = fakeEntities({ AdAccountConnection: [{ id: 'c1', tenant_id: 'ws1', platform: 'google', status: 'connected', oauth_nonce_hash: await sha256Hex(nonce), oauth_nonce_expires_at: new Date(NOW + 60_000).toISOString(), ad_account_id: '1234567890', ad_account_name: 'GT', currency: 'CAD', ...over }] });
      return { ...f, state: await signState({ tenantId: 'ws1', email: 'owner@example.com', nonce, exp: NOW + 60_000 }, SETTINGS.clientSecret) };
    };
    const google = fakeGoogle([[/token/, () => ({ access_token: 'A', refresh_token: 'R2', scope: 'https://www.googleapis.com/auth/adwords openid', id_token: idToken({ iss: 'accounts.google.com', aud: CLIENT_ID, sub: '77' }) })]]);
    const same = await pending({ provider_user_id: '77' });
    expect(await completeGoogleConnect({ entities: same.entities, state: same.state, code: 'c', settings: SETTINGS, isManager: async () => true, fetchFn: google.fetchFn, now: NOW })).toMatchObject({ ok: true, tenantId: 'ws1' });
    expect(same.store.AdAccountConnection![0]).toMatchObject({ status: 'connected', ad_account_id: '1234567890', provider_user_id: '77', oauth_nonce_hash: '' });
    expect(await decryptToken(same.store.AdAccountConnection![0]!.token_encrypted, KEY)).toBe('R2');
    expect(await completeGoogleConnect({ entities: same.entities, state: same.state, code: 'c', settings: SETTINGS, isManager: async () => true, fetchFn: google.fetchFn, now: NOW })).toMatchObject({ ok: false, code: 'used' });
    const other = await pending({ provider_user_id: '55' });
    await completeGoogleConnect({ entities: other.entities, state: other.state, code: 'c', settings: SETTINGS, isManager: async () => true, fetchFn: google.fetchFn, now: NOW });
    expect(other.store.AdAccountConnection![0]).toMatchObject({ ad_account_id: '', login_customer_id: '' });
    const notAdmin = await pending({});
    expect(await completeGoogleConnect({ entities: notAdmin.entities, state: notAdmin.state, code: 'c', settings: SETTINGS, isManager: async () => false, now: NOW })).toMatchObject({ ok: false, code: 'not_manager' });
    expect(await completeGoogleConnect({ entities: notAdmin.entities, state: 'forged.x', code: 'c', settings: SETTINGS, isManager: async () => true, now: NOW })).toMatchObject({ code: 'expired' });
    expect(Object.keys(GOOGLE_CONNECT_ERRORS).sort()).toEqual(['cancelled', 'expired', 'failed', 'not_manager', 'permissions', 'used']);
  });

  it('disconnects when the person who connected it leaves, and never shows the token', async () => {
    const { store, entities } = fakeEntities({ AdAccountConnection: [{ id: 'c1', tenant_id: 'ws1', platform: 'google', status: 'connected', token_encrypted: 'v1.a.b', connected_by_email: 'ama@example.com', ad_account_id: '1234567890', ad_account_name: 'GT', currency: 'CAD' }] });
    expect(JSON.stringify(googleConnectionView(store.AdAccountConnection![0]))).not.toContain('v1.a.b');
    expect(googleConnectionView(store.AdAccountConnection![0]).adAccount).toMatchObject({ label: '123-456-7890' });
    expect(await disconnectGoogleOf(entities, 'ws1', 'bo@example.com')).toBe(false);
    expect(await disconnectGoogleOf(entities, 'ws1', 'AMA@example.com')).toBe(true);
    expect(store.AdAccountConnection![0]).toMatchObject({ status: 'disconnected', token_encrypted: '' });
  });
});

describe('Google Ads API client', () => {
  it('sends the developer token, the access token and the account used to reach the customer', async () => {
    const g = fakeGoogle([[/POST googleads\.googleapis\.com\/v26\/customers\/1234567890\/googleAds:search/, () => ({ results: [{ customer: { id: '1234567890' } }] })]]);
    const client = googleAdsClient({ accessToken: 'A', developerToken: 'D', fetchFn: g.fetchFn });
    await client.search('123-456-7890', 'SELECT customer.id FROM customer', '999');
    expect(g.calls[0]!.headers).toMatchObject({ authorization: 'Bearer A', 'developer-token': 'D', 'login-customer-id': '999' });
    expect(g.calls[0]!.body).toEqual({ query: 'SELECT customer.id FROM customer' });
    expect(GOOGLE_ADS.version).toBe('v26');
  });

  it('turns Google errors into plain messages of the right kind', () => {
    expect(mapGoogleError(403, JSON.parse('{"error":{"details":[{"errors":[{"errorCode":{"authorizationError":"DEVELOPER_TOKEN_NOT_APPROVED"},"message":"x"}]}]}}'))).toMatchObject({ kind: 'setup', message: expect.stringMatching(/test accounts/) });
    expect(mapGoogleError(401, { error: { details: [{ errors: [{ errorCode: { authenticationError: 'OAUTH_TOKEN_REVOKED' } }] }] } })).toMatchObject({ kind: 'auth' });
    expect(mapGoogleError(429, { error: { details: [{ errors: [{ errorCode: { quotaError: 'RESOURCE_EXHAUSTED' } }] }] } })).toMatchObject({ kind: 'technical' });
    expect(mapGoogleError(400, { error: { details: [{ errors: [{ errorCode: { policyFindingError: 'POLICY_FINDING' }, message: 'Healthcare claims' }] }] } })).toMatchObject({ kind: 'policy', message: 'Google Ads refused the ad: Healthcare claims' });
    expect(mapGoogleError(400, { error: { details: [{ errors: [{ errorCode: { campaignError: 'DUPLICATE_CAMPAIGN_NAME' }, message: 'dup' }] }] } })).toMatchObject({ kind: 'setup', message: 'Google Ads refused the ad: dup' });
    expect(mapGoogleError(503, {})).toMatchObject({ kind: 'technical' });
  });

  it('lists accounts it can run ads in: direct ones and those under a manager, not managers or closed ones', async () => {
    const g = fakeGoogle([
      [/GET .*customers:listAccessibleCustomers/, () => ({ resourceNames: ['customers/111', 'customers/222', 'customers/333'] })],
      [/customers\/111\/googleAds:search/, () => ({ results: [{ customer: { id: '111', descriptiveName: 'Golden Touch', currencyCode: 'CAD', manager: false, testAccount: false, status: 'ENABLED' } }] })],
      [/customers\/222\/googleAds:search/, (c) => (c.body.query.includes('FROM customer_client')
        ? { results: [{ customerClient: { id: '444', descriptiveName: 'HoopMetrics', currencyCode: 'USD', manager: false, testAccount: true, status: 'ENABLED' } }, { customerClient: { id: '555', manager: false, status: 'CANCELED' } }, { customerClient: { id: '666', manager: true, status: 'ENABLED' } }] }
        : { results: [{ customer: { id: '222', descriptiveName: 'Agency MCC', manager: true, status: 'ENABLED' } }] })],
      [/customers\/333\/googleAds:search/, () => googleFailure(403, { authorizationError: 'CUSTOMER_NOT_ENABLED' })],
    ]);
    const accounts = await accessibleAccounts(googleAdsClient({ accessToken: 'A', developerToken: 'D', fetchFn: g.fetchFn }));
    expect(accounts).toEqual([
      { id: '111', name: 'Golden Touch', currency: 'CAD', test: false, loginCustomerId: '111' },
      { id: '444', name: 'HoopMetrics', currency: 'USD', test: true, loginCustomerId: '222' },
    ]);
    expect(g.calls.find((c) => c.path.includes('/222/') && c.body.query.includes('customer_client'))!.headers['login-customer-id']).toBe('222');
  });

  it('finds the country targets, and names any code Google doesn\'t know', async () => {
    const g = fakeGoogle([[/googleAds:search/, () => ({ results: [{ geoTargetConstant: { resourceName: 'geoTargetConstants/2124', countryCode: 'CA' } }] })]]);
    const client = googleAdsClient({ accessToken: 'A', developerToken: 'D', fetchFn: g.fetchFn });
    expect(await geoTargetsFor(client, '111', '111', ['ca'])).toEqual(['geoTargetConstants/2124']);
    expect(g.calls[0]!.body.query).toContain("geo_target_constant.country_code IN ('CA')");
    await expect(geoTargetsFor(client, '111', '111', ['CA', 'ZZ'])).rejects.toThrow(/ZZ/);
    await expect(geoTargetsFor(client, '111', '111', ["C'"])).rejects.toMatchObject({ kind: 'setup' });
  });

  it('rounds money to the currency\'s smallest unit, in micros', () => {
    expect(toMicros(20, 'CAD')).toBe(20_000_000);
    expect(toMicros(1.234, 'USD')).toBe(1_230_000);
    expect(toMicros(500, 'JPY')).toBe(500_000_000);
    expect(() => toMicros(20, 'XYZ')).toThrow(/isn't supported yet/);
    expect(() => toMicros(20, 'XYZ')).toThrow(expect.objectContaining({ name: 'GoogleAdsError' }));
  });
});

// Sending needs a brand approval of the exact version (Section 25); these ads carry one.
const approved = <T extends Record<string, unknown>>(a: T) => ({ ...a, approval: { at: '2027-01-01T00:00:00Z', fingerprint: adFingerprint(a) } });

const AD = { id: 'ad1', project_id: 'p1', name: 'Spring serum', platforms: ['google'], headline: 'Meet the serum', long_headline: 'Glow all day with our new serum', description: 'Made in Canada.', business_name: 'Golden Touch', cta: 'shop_now', destination_url: 'https://goldentouch.example/serum', asset_ids: ['land', 'sq'] };
const LAND = { id: 'land', name: 'banner.jpg', type: 'image', width: 1200, height: 628, size_bytes: 1000, rights: { ok: true }, preview_url: 'https://files.example/land.jpg' };
const SQ = { id: 'sq', name: 'hero.jpg', type: 'image', width: 1080, height: 1080, size_bytes: 1000, rights: { ok: true }, preview_url: 'https://files.example/sq.jpg' };

describe('the paused Display campaign', () => {
  it('builds one request: images, budget, paused campaign, countries, ad group and ad, linked by unique temporary names', () => {
    const ops = pausedDisplayOperations({ customerId: '1234567890', ad: AD, images: [{ shape: 'landscape', name: 'banner.jpg', base64: 'AAA' }, { shape: 'square', name: 'hero.jpg', base64: 'BBB' }], budgetMicros: 20_000_000, cpcBidMicros: 1_000_000, geoTargets: ['geoTargetConstants/2124'], stamp: '2027-01-01 12:00 ab12' });
    expect(ops.map((o: Rec) => Object.keys(o)[0])).toEqual(['assetOperation', 'assetOperation', 'campaignBudgetOperation', 'campaignOperation', 'campaignCriterionOperation', 'adGroupOperation', 'adGroupAdOperation']);
    const names = ops.map((o: Rec) => (Object.values(o)[0] as Rec).create.resourceName).filter(Boolean);
    expect(new Set(names).size).toBe(names.length);
    expect(names.every((n: string) => /\/-\d+$/.test(n))).toBe(true);
    const campaign = ops[3].campaignOperation.create;
    expect(campaign).toMatchObject({ status: 'PAUSED', advertisingChannelType: 'DISPLAY', manualCpc: {}, containsEuPoliticalAdvertising: 'DOES_NOT_CONTAIN_EU_POLITICAL_ADVERTISING', campaignBudget: ops[2].campaignBudgetOperation.create.resourceName });
    expect(campaign.name).toContain('2027-01-01 12:00 ab12');
    expect(ops[2].campaignBudgetOperation.create).toMatchObject({ amountMicros: '20000000', deliveryMethod: 'STANDARD', explicitlyShared: false });
    expect(ops[4].campaignCriterionOperation.create).toEqual({ campaign: campaign.resourceName, location: { geoTargetConstant: 'geoTargetConstants/2124' } });
    expect(ops[5].adGroupOperation.create).toMatchObject({ campaign: campaign.resourceName, type: 'DISPLAY_STANDARD', cpcBidMicros: '1000000' });
    const rda = ops[6].adGroupAdOperation.create.ad;
    expect(rda.finalUrls).toEqual(['https://goldentouch.example/serum']);
    expect(rda.responsiveDisplayAd).toEqual({
      marketingImages: [{ asset: ops[0].assetOperation.create.resourceName }], squareMarketingImages: [{ asset: ops[1].assetOperation.create.resourceName }],
      headlines: [{ text: 'Meet the serum' }], longHeadline: { text: 'Glow all day with our new serum' }, descriptions: [{ text: 'Made in Canada.' }],
      businessName: 'Golden Touch', callToActionText: 'Shop now',
    });
    expect(ops[0].assetOperation.create).toMatchObject({ type: 'IMAGE', imageAsset: { data: 'AAA' } });
  });

  it('reads the created ids from Google\'s answer', () => {
    expect(createdIds([{ assetResult: { resourceName: 'customers/1/assets/9' } }, { campaignBudgetResult: { resourceName: 'customers/1/campaignBudgets/8' } }, { campaignResult: { resourceName: 'customers/1/campaigns/77' } }, { adGroupResult: { resourceName: 'customers/1/adGroups/66' } }, { adGroupAdResult: { resourceName: 'customers/1/adGroupAds/66~55' } }]))
      .toEqual({ campaign_id: '77', ad_group_id: '66', ad_ids: ['55'], asset_ids: ['9'] });
    expect(formatCustomerId('1234567890')).toBe('123-456-7890');
  });

  it('holds Google images to its 1% shape tolerance', () => {
    const land = AD_PLATFORMS.google.placements[0];
    expect(placementProblem(LAND, land)).toBeNull();
    expect(placementProblem({ ...LAND, width: 1200, height: 645 }, land)).toMatch(/isn't exactly Landscape 1.91:1 \(within 1% allowed\)/);
    expect(placementProblem({ ...LAND, width: 1200, height: 645 }, { ...land, tolerance: undefined })).toBeNull();
  });
});

describe('sending an ad to Google Ads', () => {
  const connected = async () => ({ id: 'c1', tenant_id: 'ws1', platform: 'google', status: 'connected', token_encrypted: await encryptToken('REFRESH', KEY), ad_account_id: '1234567890', ad_account_name: 'GT', currency: 'CAD', login_customer_id: '9990001111' });
  const google = (mutate: (c: Call) => unknown = () => ({ mutateOperationResponses: [{ assetResult: { resourceName: 'customers/1234567890/assets/1' } }, { campaignResult: { resourceName: 'customers/1234567890/campaigns/77' } }, { adGroupResult: { resourceName: 'customers/1234567890/adGroups/66' } }, { adGroupAdResult: { resourceName: 'customers/1234567890/adGroupAds/66~55' } }] })) => fakeGoogle([
    [/POST oauth2\.googleapis\.com\/token/, (c) => (c.form.get('grant_type') === 'refresh_token' && c.form.get('refresh_token') === 'REFRESH' ? { access_token: 'ACCESS' } : new Response('{}', { status: 400 }))],
    [/googleAds:search/, () => ({ results: [{ geoTargetConstant: { resourceName: 'geoTargetConstants/2124', countryCode: 'CA' } }] })],
    [/googleAds:mutate/, mutate],
    [/GET files\.example/, () => new Response(new Uint8Array([1, 2, 3]))],
  ]);
  const send = async (over: Rec = {}) => {
    const f = fakeEntities(over.seed ?? {});
    const g = over.google ?? google();
    const r = await sendAdToGoogle({ entities: f.entities, workspaceId: 'ws1', ad: approved(over.ad ?? AD), chosen: over.chosen ?? [LAND, SQ], bannedTerms: [], conn: 'conn' in over ? over.conn : await connected(), settings: SETTINGS,
      input: { dailyBudget: 20, maxCpc: 1.5, countries: ['ca'], notEuPolitical: true, ...over.input }, email: 'owner@example.com', fetchFn: g.fetchFn, now: NOW });
    return { ...f, g, r };
  };

  it('creates everything paused in one request and records the ids', async () => {
    const { store, g, r } = await send();
    expect(r.publish).toMatchObject({ status: 'paused', campaign_id: '77', ad_count: 1, account: '123-456-7890', daily_budget_minor: 2000, currency: 'CAD', countries: ['CA'], google_ads_url: 'https://ads.google.com/aw/campaigns' });
    expect(store.AdPublish![0]).toMatchObject({ platform: 'google', status: 'paused', adset_id: '66', ad_ids: ['55'] });
    const mutate = g.calls.find((c: Call) => c.path.endsWith('googleAds:mutate'))!;
    expect(mutate.headers).toMatchObject({ authorization: 'Bearer ACCESS', 'developer-token': SETTINGS.developerToken, 'login-customer-id': '9990001111' });
    expect(mutate.body.mutateOperations.filter((o: Rec) => o.assetOperation).map((o: Rec) => o.assetOperation.create.imageAsset.data)).toEqual(['AQID', 'AQID']);
    expect(mutate.body.mutateOperations.find((o: Rec) => o.adGroupOperation).adGroupOperation.create.cpcBidMicros).toBe('1500000');
    expect(mutate.body.partialFailure).toBeUndefined();
    expect(g.calls.filter((c: Call) => c.path.endsWith('googleAds:mutate'))).toHaveLength(1);
  });

  it('refuses before sending anything when the ad, account or inputs aren\'t right', async () => {
    await expect(send({ ad: { ...AD, platforms: ['meta'] } })).rejects.toThrow(/isn't set up for Google Ads/);
    await expect(send({ chosen: [LAND], ad: { ...AD, asset_ids: ['land'] } })).rejects.toThrow(/Fix these first/);
    await expect(send({ ad: { ...AD, headline: 'A headline that is far too long for Google' } })).rejects.toThrow(/allows 30/);
    await expect(send({ conn: { ...(await connected()), ad_account_id: '' } })).rejects.toThrow(/Choose the Google Ads account/);
    await expect(send({ input: { notEuPolitical: false } })).rejects.toThrow(/European Union/);
    await expect(send({ input: { maxCpc: 25 } })).rejects.toThrow(/per click can't be more than the daily budget/);
    await expect(send({ conn: { ...(await connected()), currency: 'XYZ' } })).rejects.toThrow(/isn't supported yet/);
    const locked = await send({ seed: { AdPublish: [{ id: 'p0', tenant_id: 'ws1', ad_id: 'ad1', platform: 'google', status: 'sending', created_date: new Date(NOW - 60_000).toISOString() }] } }).catch((e) => e);
    expect(locked.message).toMatch(/already being sent/);
    // A Meta send under way doesn't block Google.
    const { r } = await send({ seed: { AdPublish: [{ id: 'p0', tenant_id: 'ws1', ad_id: 'ad1', platform: 'meta', status: 'sending', created_date: new Date(NOW - 60_000).toISOString() }] } });
    expect(r.publish.status).toBe('paused');
  });

  it('records Google\'s refusal, with nothing left behind, and says when the outcome is unknown', async () => {
    const refused = await send({ google: google(() => googleFailure(400, { policyFindingError: 'POLICY_FINDING' }, 'Unverified health claim')) });
    expect(refused.r.publish).toMatchObject({ status: 'failed', error_message: 'Google Ads refused the ad: Unverified health claim' });
    expect(refused.store.AdPublish![0]!.cleaned_up).toBeNull();
    const lost = await send({ google: google(() => { throw Object.assign(new Error('timeout'), { name: 'TimeoutError' }); }) });
    expect(lost.r.publish.error_message).toMatch(/can't tell whether the campaign was made/);
    expect(lost.store.AdPublish![0]!.cleaned_up).toBe(false);
    const unknownCountry = await send({ input: { countries: ['ZZ'] }, google: fakeGoogle([[/token/, () => ({ access_token: 'A' })], [/googleAds:search/, () => ({ results: [] })]]) });
    expect(unknownCountry.r.publish).toMatchObject({ status: 'failed', error_message: expect.stringMatching(/ZZ/) });
  });

  it('says the outcome is unknown only when the create request itself went unanswered', async () => {
    const geoLost = await send({ google: fakeGoogle([[/token/, () => ({ access_token: 'A' })], [/googleAds:search/, () => { throw Object.assign(new Error('timeout'), { name: 'TimeoutError' }); }]]) });
    expect(geoLost.r.publish.status).toBe('failed');
    expect(geoLost.r.publish.error_message).not.toMatch(/can't tell/);
    expect(geoLost.store.AdPublish![0]!.cleaned_up).toBeNull();
  });

  it('names Google\'s own image limit when an image is too big', async () => {
    const big = google();
    const fetchFn = async (url: string, init?: RequestInit) => (url.startsWith('https://files.example') ? new Response(new Uint8Array(1), { headers: { 'content-length': String(6 * 1024 * 1024) } }) : big.fetchFn(url, init));
    const r = await send({ google: { ...big, fetchFn } });
    expect(r.r.publish.error_message).toBe("An image is over Google Ads' 5 MB limit.");
  });

  it('marks the connection as refused when Google turns down the sign-in, and connecting clears it', async () => {
    const revoked = fakeGoogle([[/POST oauth2\.googleapis\.com\/token/, () => new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 })]]);
    const conn = await connected();
    const f = fakeEntities({ AdAccountConnection: [conn] });
    await expect(sendAdToGoogle({ entities: f.entities, workspaceId: 'ws1', ad: approved(AD), chosen: [LAND, SQ], bannedTerms: [], conn, settings: SETTINGS, input: { dailyBudget: 20, maxCpc: 1, countries: ['CA'], notEuPolitical: true }, email: 'o@example.com', fetchFn: revoked.fetchFn, now: NOW })).rejects.toMatchObject({ kind: 'auth' });
    // The refusal is noted by the server function around the send (no record was made yet); noteAuthFailure is tested directly.
    // @ts-expect-error plain JavaScript module from the Base44 app
    const { noteAuthFailure } = await import('../../../src/lib/ad-connection-auth.js');
    expect(await noteAuthFailure(f.entities, conn, { kind: 'auth' }, NOW)).toBe(true);
    const marked = f.store.AdAccountConnection![0]!;
    expect(googleConnectionView(marked)).toMatchObject({ needsReconnect: true });
    expect(await noteAuthFailure(f.entities, marked, { kind: 'auth' }, NOW)).toBe(false);
    expect(await noteAuthFailure(f.entities, { ...conn, auth_failed_at: null }, { kind: 'technical' }, NOW)).toBe(false);
    expect(await noteAuthFailure(f.entities, { ...conn, status: 'disconnected' }, { kind: 'auth' }, NOW)).toBe(false);
  });

  it('asks to connect again when the stored sign-in no longer opens', async () => {
    await expect(send({ conn: { ...(await connected()), token_encrypted: 'v1.bad.seal' } })).rejects.toMatchObject({ kind: 'auth' });
    await expect(send({ conn: null })).rejects.toThrow(/Choose the Google Ads account/);
  });

  it('settles a send that stopped part-way, once its lock has passed', async () => {
    const rec = { id: 'p1', tenant_id: 'ws1', ad_id: 'ad1', platform: 'google', status: 'sending', created_date: new Date(NOW).toISOString() };
    const { store, entities } = fakeEntities({ AdPublish: [rec] });
    expect(await settleStaleGoogleSend({ entities, publish: rec, now: NOW + 5 * 60_000 })).toBeNull();
    expect(await settleStaleGoogleSend({ entities, publish: { ...rec, platform: 'meta' }, now: NOW + 11 * 60_000 })).toBeNull();
    expect(await settleStaleGoogleSend({ entities, publish: rec, now: NOW + 11 * 60_000 })).toMatchObject({ status: 'failed', error_message: expect.stringMatching(/Check Google Ads/) });
    expect(store.AdPublish![0]!.status).toBe('failed');
  });

  it('keeps the ad check in step with what Google accepts', () => {
    expect(checkAdFor('google', approved(AD), [LAND, SQ]).ready).toBe(true);
  });
});
