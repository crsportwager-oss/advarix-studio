/** Privacy policy: data Meta, TikTok and Google sent is erased within 30 days after a connection is disconnected. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript module from the Base44 app
import { PLATFORM_DATA_DAYS, cleanupAction } from '../../../src/lib/platform-data.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { runPlatformDataCleanup } from '../../../src/lib/platform-data.server.js';

type Rec = Record<string, any>;
const DAY = 86_400_000;
const NOW = Date.parse('2027-03-01T12:00:00Z');
const iso = (t: number) => new Date(t).toISOString();

function fakeEntities(seed: Record<string, Rec[]> = {}, failOn: string | null = null) {
  const store: Record<string, Rec[]> = Object.fromEntries(Object.entries(seed).map(([k, v]) => [k, v.map((r) => ({ ...r }))]));
  let failed = false;
  const matches = (r: Rec, q: Rec) => Object.entries(q).every(([k, v]) => r[k] === v);
  const handler = (name: string) => ({
    filter: async (q: Rec, _s?: string, limit = 50) => (store[name] ?? []).filter((r) => matches(r, q)).slice(0, limit).map((r) => ({ ...r })),
    update: async (id: string, patch: Rec) => {
      if (failOn === id && !failed) { failed = true; throw new Error('temporary'); }
      const r = (store[name] ?? []).find((x) => x.id === id)!; Object.assign(r, patch); return { ...r };
    },
  });
  return { store: store as Rec, entities: new Proxy({}, { get: (_t, name: string) => handler(name) }) as Rec };
}
const byId = (rows: Rec[], id: string) => rows.find((r) => r.id === id)!;

describe('when to act', () => {
  it('starts the clock on a disconnected or abandoned connection, and erases after 30 days', () => {
    expect(PLATFORM_DATA_DAYS).toBe(30);
    expect(cleanupAction({ status: 'disconnected' }, NOW)).toBe('stamp');
    expect(cleanupAction({ status: 'disconnected', disconnected_at: iso(NOW - 29 * DAY) }, NOW)).toBeNull();
    expect(cleanupAction({ status: 'disconnected', disconnected_at: iso(NOW - 30 * DAY) }, NOW)).toBe('erase');
    expect(cleanupAction({ status: 'pending', oauth_nonce_expires_at: iso(NOW - 1000) }, NOW)).toBe('stamp');
    expect(cleanupAction({ status: 'pending' }, NOW)).toBe('stamp');
  });

  it('leaves connected accounts, a reconnect in progress, and already erased data alone', () => {
    expect(cleanupAction({ status: 'connected', disconnected_at: iso(NOW - 90 * DAY) }, NOW)).toBeNull();
    expect(cleanupAction({ status: 'pending', oauth_nonce_expires_at: iso(NOW + 60_000), disconnected_at: iso(NOW - 90 * DAY) }, NOW)).toBeNull();
    expect(cleanupAction({ status: 'disconnected', data_erased_at: iso(NOW - DAY), disconnected_at: null }, NOW)).toBeNull();
  });
});

const seed = () => ({
  AdAccountConnection: [
    { id: 'm-old', tenant_id: 'ws1', platform: 'meta', status: 'disconnected', disconnected_at: iso(NOW - 31 * DAY), token_encrypted: '', provider_user_id: '123', provider_user_name: 'Pat', ad_account_id: 'act_1', ad_account_name: 'Pat Ads', page_id: 'p1', page_name: 'Pat Page', currency: 'USD', connected_by_email: 'pat@example.com' },
    { id: 'g-old', tenant_id: 'ws1', platform: 'google', status: 'disconnected', disconnected_at: iso(NOW - 45 * DAY), provider_user_id: 'sub', ad_account_id: '1234567890', ad_account_name: 'Shop', login_customer_id: '999', ad_account_test: true },
    { id: 't-new', tenant_id: 'ws2', platform: 'tiktok', status: 'disconnected', ad_account_id: 'adv1', ad_account_name: 'Tok' },
    { id: 't-recent', tenant_id: 'ws3', platform: 'tiktok', status: 'disconnected', disconnected_at: iso(NOW - 5 * DAY), ad_account_id: 'adv3', ad_account_name: 'Recent' },
    { id: 'm-live', tenant_id: 'ws4', platform: 'meta', status: 'connected', token_encrypted: 'enc', ad_account_id: 'act_1', ad_account_name: 'Live' },
  ],
  AdPublish: [
    { id: 'pm', tenant_id: 'ws1', platform: 'meta', ad_account_id: 'act_1', status: 'paused', campaign_id: 'c1', adset_id: 's1', ad_ids: ['a1'], sent_by_email: 'pat@example.com', error_message: '' },
    { id: 'pg', tenant_id: 'ws1', platform: 'google', ad_account_id: '1234567890', status: 'failed', campaign_id: 'g1', error_message: 'Google said: quota' },
    { id: 'plive', tenant_id: 'ws4', platform: 'meta', ad_account_id: 'act_1', status: 'paused', campaign_id: 'keep' },
    { id: 'prec', tenant_id: 'ws3', platform: 'tiktok', ad_account_id: 'adv3', status: 'uploaded', uploaded_video_ids: ['v1'] },
  ],
  ActivityEvent: [
    { id: 'e1', tenant_id: 'ws1', target_type: 'ad_account', target_id: '1234567890', target_name: 'Shop' },
    { id: 'e2', tenant_id: 'ws4', target_type: 'ad_account', target_id: 'act_1', target_name: 'Live' },
  ],
});

describe('the background run', () => {
  it("erases what the platforms sent for connections disconnected 30+ days ago, and only those", async () => {
    const { store, entities } = fakeEntities(seed());
    expect(await runPlatformDataCleanup({ entities, now: NOW })).toEqual({ stamped: 1, erased: 2 });
    const c = (id: string) => byId(store.AdAccountConnection, id);
    expect(c('m-old')).toMatchObject({ status: 'disconnected', provider_user_id: null, provider_user_name: null, ad_account_id: '', ad_account_name: '', page_id: '', page_name: '', currency: '', disconnected_at: null, data_erased_at: iso(NOW), connected_by_email: 'pat@example.com' });
    expect(c('g-old')).toMatchObject({ ad_account_id: '', ad_account_name: '', login_customer_id: '', ad_account_test: null, provider_user_id: null });
    expect(c('t-new')).toMatchObject({ disconnected_at: iso(NOW), ad_account_name: 'Tok' }); // clock started, nothing erased yet
    expect(c('t-recent')).toMatchObject({ ad_account_name: 'Recent', disconnected_at: iso(NOW - 5 * DAY) });
    expect(c('m-live')).toMatchObject({ token_encrypted: 'enc', ad_account_name: 'Live' });

    const p = (id: string) => byId(store.AdPublish, id);
    expect(p('pm')).toMatchObject({ status: 'paused', campaign_id: '', adset_id: '', ad_ids: [], ad_account_id: '', sent_by_email: 'pat@example.com' });
    expect(p('pg')).toMatchObject({ status: 'failed', campaign_id: '', error_message: '' });
    expect(p('plive').campaign_id).toBe('keep');
    expect(p('prec').uploaded_video_ids).toEqual(['v1']);
    expect(byId(store.ActivityEvent, 'e1')).toMatchObject({ target_id: '', target_name: 'Google Ads account' });
    expect(byId(store.ActivityEvent, 'e2')).toMatchObject({ target_id: 'act_1', target_name: 'Live' });

    // Nothing more to do until the new clock runs out.
    expect(await runPlatformDataCleanup({ entities, now: NOW + DAY })).toEqual({ stamped: 0, erased: 0 });
    expect(await runPlatformDataCleanup({ entities, now: NOW + 30 * DAY })).toEqual({ stamped: 0, erased: 2 });
    expect(c('t-new')).toMatchObject({ ad_account_name: '', data_erased_at: iso(NOW + 30 * DAY) });
  });

  it('reports a failure so Setup status shows it, and finishes on the next run', async () => {
    const { store, entities } = fakeEntities(seed(), 'pm');
    await expect(runPlatformDataCleanup({ entities, now: NOW })).rejects.toThrow(/retried next run/);
    expect(byId(store.AdAccountConnection, 'm-old').ad_account_id).toBe('act_1'); // kept, so the retry finds the ads
    expect(await runPlatformDataCleanup({ entities, now: NOW })).toEqual({ stamped: 0, erased: 1 });
    expect(byId(store.AdPublish, 'pm').campaign_id).toBe('');
  });

  it('reconnecting resets the clock, on every platform', () => {
    for (const f of ['meta', 'google', 'tiktok']) {
      const src = readFileSync(new URL(`../../../src/lib/${f}-publishing.js`, import.meta.url), 'utf8');
      expect(src).toContain('connected_at: new Date(now).toISOString(), disconnected_at: null, data_erased_at: null,');
    }
    const tick = readFileSync(new URL('../../../src/routes/api/public-routes/tick/reminders.js', import.meta.url), 'utf8');
    expect(tick).toContain('["platformData", () => runPlatformDataCleanup({ entities: deps.entities })]');
  });
});
