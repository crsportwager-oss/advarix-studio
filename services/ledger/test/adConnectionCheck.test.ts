/** The daily ad connection check: finds refused sign-ins, then tells owners and admins once. */
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript module from the Base44 app
import { runAdConnectionCheck, MAX_CHECKS_PER_RUN } from '../../../src/lib/ad-connection-check.server.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { renderEmail, renderPush, EMAIL_KINDS, heldForDigest } from '../../../src/lib/notify.js';

type Rec = Record<string, any>;
const APP = 'https://studio.example.com';
const NOW = Date.parse('2027-03-10T12:00:00Z'); // 12:00 in London: nobody's quiet hours
const iso = (ms: number) => new Date(ms).toISOString();

function world(conns: Rec[]) {
  const tables: Record<string, Map<string, Rec>> = { Workspace: new Map(), Membership: new Map(), EmailNotification: new Map(), PushSubscription: new Map(), InboxItem: new Map(), AdAccountConnection: new Map() };
  let n = 0;
  const match = (r: Rec, q: Rec) => Object.entries(q).every(([k, v]) => r[k] === v);
  const entity = (name: string) => ({
    get: async (id: string) => { const r = tables[name]!.get(id); if (!r) throw new Error('not found'); return r; },
    update: async (id: string, c: Rec) => { const r = { ...tables[name]!.get(id), ...c }; tables[name]!.set(id, r); return r; },
    create: async (d: Rec) => { n += 1; const r = { id: `${name}-${n}`, created_date: iso(NOW - 1e9 + n), ...d }; tables[name]!.set(r.id, r); return r; },
    filter: async (q: Rec) => [...tables[name]!.values()].filter((r) => match(r, q)),
  });
  const entities = Object.fromEntries(Object.keys(tables).map((k) => [k, entity(k)]));
  tables.Workspace!.set('ws1', { id: 'ws1', name: 'Golden Touch', status: 'active' });
  const member = (id: string, email: string, role: string) => tables.Membership!.set(id, { id, tenant_id: 'ws1', user_email: email, status: 'active', role, reminder_timezone: 'Europe/London' });
  member('m1', 'owner@example.com', 'owner');
  member('m2', 'admin@example.com', 'admin');
  member('m3', 'editor@example.com', 'editor');
  for (const c of conns) tables.AdAccountConnection!.set(c.id, { tenant_id: 'ws1', status: 'connected', ...c });
  const sent: Rec[] = [];
  const send = async (m: Rec) => { sent.push(m); };
  return { tables, entities, sent, send, conn: (id: string) => tables.AdAccountConnection!.get(id)! };
}
const refusal = Object.assign(new Error('revoked'), { kind: 'auth' });
const busy = Object.assign(new Error('busy'), { kind: 'technical' });

describe('daily ad connection check', () => {
  it('tries each connection once a day, marks refused ones and emails owners and admins once', async () => {
    const w = world([{ id: 'g1', platform: 'google' }, { id: 't1', platform: 'tiktok' }, { id: 'm1', platform: 'meta', token_expires_at: iso(NOW + 30 * 864e5) }]);
    const tried: string[] = [];
    const probes = {
      google: async (c: Rec) => { tried.push(c.id); throw refusal; },
      tiktok: async (c: Rec) => { tried.push(c.id); throw busy; },
      meta: async (c: Rec) => { tried.push(c.id); },
    };
    const run = () => runAdConnectionCheck({ entities: w.entities, send: w.send, appUrl: APP, probes, now: NOW, vapid: null });
    expect(await run()).toEqual({ checked: 3, refused: 1, notified: 2, failed: 0 });
    expect(tried.sort()).toEqual(['g1', 'm1', 't1']);
    expect(w.conn('g1')).toMatchObject({ auth_failed_at: iso(NOW), auth_notice_at: iso(NOW), checked_at: iso(NOW) });
    // A busy platform isn't a refusal: tried again tomorrow.
    expect(w.conn('t1').auth_failed_at).toBeUndefined();
    expect(w.sent.map((m) => m.to).sort()).toEqual(['admin@example.com', 'owner@example.com']);
    expect(w.sent[0]!).toMatchObject({ subject: 'Google Ads stopped working in Golden Touch' });
    expect(w.sent[0]!.text).toContain("Google Ads refused Studio's access for Golden Touch");
    expect(w.sent[0]!.text).toContain(`${APP}/w/ws1/settings`);
    // The same day: nothing tried again, nobody emailed again.
    tried.length = 0;
    expect(await run()).toEqual({ checked: 0, refused: 0, notified: 0, failed: 0 });
    expect(w.sent).toHaveLength(2);
  });

  it('tells owners when a Meta sign-in passes its expiry date, without trying it', async () => {
    const w = world([{ id: 'm1', platform: 'meta', token_expires_at: iso(NOW - 1000) }]);
    const probes = { meta: async () => { throw new Error('should not be tried'); }, google: null, tiktok: null };
    expect(await runAdConnectionCheck({ entities: w.entities, send: w.send, appUrl: APP, probes, now: NOW, vapid: null })).toMatchObject({ checked: 0, notified: 2 });
    expect(w.sent[0]!.text).toContain('The Meta sign-in for Golden Touch has expired');
  });

  it('skips platforms that aren\'t set up, and connections already refused, and limits each run', async () => {
    const conns = Array.from({ length: MAX_CHECKS_PER_RUN + 5 }, (_, i) => ({ id: `g${i}`, platform: 'google' }));
    const w = world([...conns, { id: 't1', platform: 'tiktok' }, { id: 'gx', platform: 'google', auth_failed_at: iso(NOW - 1000), auth_notice_at: iso(NOW - 1000) }]);
    let tries = 0;
    const r = await runAdConnectionCheck({ entities: w.entities, send: w.send, appUrl: APP, probes: { google: async () => { tries += 1; }, tiktok: null, meta: null }, now: NOW, vapid: null });
    expect(r.checked).toBe(MAX_CHECKS_PER_RUN);
    expect(tries).toBe(MAX_CHECKS_PER_RUN);
    expect(w.sent).toHaveLength(0);
  });

  it('notices a refusal first met during a send, and words the push and email plainly', async () => {
    const w = world([{ id: 't1', platform: 'tiktok', auth_failed_at: iso(NOW - 60_000) }]);
    await runAdConnectionCheck({ entities: w.entities, send: w.send, appUrl: APP, probes: { tiktok: null, google: null, meta: null }, now: NOW, vapid: null });
    expect(w.sent.map((m) => m.subject)).toEqual(['TikTok stopped working in Golden Touch', 'TikTok stopped working in Golden Touch']);
    expect(renderPush('ad_connection', { platform: 'TikTok', workspaceName: 'Golden Touch', tenantId: 'ws1', reason: 'refused', ref: 't1' })).toEqual({
      title: 'TikTok needs connecting again', body: 'Golden Touch: access was refused. Nothing can be sent there until someone connects again.', url: '/w/ws1/settings', tag: 'adconn-t1',
    });
    expect(renderEmail('ad_connection', { platform: 'Meta', workspaceName: 'GT', tenantId: 'ws1', reason: 'expired' }, { appUrl: APP }).subject).toBe('Meta stopped working in GT');
    expect(EMAIL_KINDS.ad_connection.label).toBe('Ad account connections');
    expect(heldForDigest({ email_delivery: 'daily' }, 'ad_connection', null)).toBe(false);
  });
});

describe('ad connection notice in the inbox', () => {
  it('becomes an inbox item linking to Settings, a kind the inbox record accepts', async () => {
    // @ts-expect-error plain JavaScript module from the Base44 app
    const { inboxFields } = await import('../../../src/lib/inbox.js');
    const f = inboxFields('ad_connection', { platform: 'Google Ads', workspaceName: 'GT', tenantId: 'ws1', reason: 'refused', ref: 'g1' });
    expect(f).toMatchObject({ kind: 'ad_connection', title: 'Google Ads needs connecting again', url: '/w/ws1/settings' });
    const { readFileSync } = await import('node:fs');
    const schema = readFileSync(new URL('../../../base44/entities/InboxItem.jsonc', import.meta.url), 'utf8');
    for (const kind of ['ad_connection', 'escalation']) expect(schema).toContain(`"${kind}"`);
  });
});
