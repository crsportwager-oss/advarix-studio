/** Summary email previews for admins (src/lib/digest-preview.server.js). */
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript module from the Base44 app
import * as P from '../../../src/lib/digest-preview.server.js';

type Rec = Record<string, any>;
const APP = 'https://studio.example.com';

function world(policy: Rec | null = null) {
  const tables: Record<string, Map<string, Rec>> = { InboxItem: new Map(), EmailNotification: new Map() };
  let n = 0;
  const entity = (name: string) => ({
    create: async (d: Rec) => { n += 1; const r = { id: `${name}-${n}`, created_date: d.created_date ?? new Date(Date.UTC(2027, 0, 12, 9, n)).toISOString(), ...d }; tables[name]!.set(r.id, r); return r; },
    filter: async (q: Rec) => [...tables[name]!.values()].filter((r) => Object.entries(q).every(([k, v]) => r[k] === v)),
  });
  const entities = { InboxItem: entity('InboxItem'), EmailNotification: entity('EmailNotification') };
  const workspace = { id: 'ws1', name: 'Golden Touch', notification_policy: policy };
  const admin = { id: 'm1', tenant_id: 'ws1', user_email: 'owner@example.com', role: 'owner' };
  const sent: Rec[] = [];
  let failing = false;
  const send = async (m: Rec) => { if (failing) throw new Error('down for owner@example.com'); sent.push(m); };
  const base = { entities, workspace, membership: admin, appUrl: APP };
  return { tables, entities, sent, send, base, setFailing: (v: boolean) => { failing = v; } };
}

describe('preview', () => {
  it('shows sample content for each summary, with links turned off', async () => {
    const w = world();
    const daily = await P.buildDigestPreview({ ...w.base, period: 'daily', source: 'sample' });
    expect(daily.subject).toBe('Your daily summary from Golden Touch: 5 updates');
    expect(daily.count).toBe(5);
    expect(daily.text).toContain('A teammate mentioned you');
    expect((await P.buildDigestPreview({ ...w.base, period: 'weekly', source: 'sample' })).subject).toBe('Your weekly summary from Golden Touch: 5 updates');
    expect((await P.buildDigestPreview({ ...w.base, period: 'quiet', source: 'sample' })).subject).toBe('While you were away: 5 updates from Golden Touch');
    const inert = P.inertHtml(daily.html);
    expect(inert).toContain('<style>a{pointer-events:none;cursor:default}</style>');
    expect(inert.indexOf('<head>')).toBeLessThan(inert.indexOf('<body'));
  });
  it('uses only the admin\'s own unread items, and the kinds they get by email', async () => {
    const w = world();
    await w.entities.InboxItem.create({ tenant_id: 'ws1', user_email: 'owner@example.com', kind: 'mention', title: 'Kofi mentioned you', body: 'Spring: look', read: false });
    await w.entities.InboxItem.create({ tenant_id: 'ws1', user_email: 'owner@example.com', kind: 'reply', title: 'Old reply', body: '', read: true });
    await w.entities.InboxItem.create({ tenant_id: 'ws1', user_email: 'ada@example.com', kind: 'mention', title: 'Someone else\'s secret', body: 'private', read: false });
    const mine = await P.buildDigestPreview({ ...w.base, period: 'daily', source: 'mine' });
    expect(mine.count).toBe(1);
    expect(mine.text).toContain('Kofi mentioned you');
    expect(mine.text).not.toContain('secret');
    expect(mine.text).not.toContain('Old reply');
    const off = await P.buildDigestPreview({ ...w.base, membership: { ...w.base.membership, email_prefs: { mention: false } }, period: 'daily', source: 'mine' });
    expect(off.empty).toBe(true);
  });
  it('says when the workspace has emails turned off', async () => {
    const w = world({ email: false });
    expect((await P.buildDigestPreview({ ...w.base, period: 'daily', source: 'sample' })).emailAllowed).toBe(false);
  });
});

describe('test sends', () => {
  it('sends a marked test to the admin only, up to five a day', async () => {
    const w = world();
    const now = Date.UTC(2027, 0, 12, 12);
    for (let i = 0; i < 5; i += 1) expect(await P.sendDigestTest({ ...w.base, send: w.send, period: 'daily', source: 'sample', now })).toMatchObject({ ok: true, left: 4 - i });
    expect(await P.sendDigestTest({ ...w.base, send: w.send, period: 'daily', source: 'sample', now })).toEqual({ ok: false, reason: 'limit' });
    expect(w.sent).toHaveLength(5);
    expect(w.sent.every((m) => m.to === 'owner@example.com')).toBe(true);
    expect(w.sent[0]!.subject).toBe('[Test] Your daily summary from Golden Touch: 5 updates');
    expect(w.sent[0]!.text.startsWith('This is a test of the summary email for Golden Touch.')).toBe(true);
    expect(await P.sendDigestTest({ ...w.base, send: w.send, period: 'daily', source: 'sample', now: now + 864e5 })).toMatchObject({ ok: true });
  });
  it('refuses when emails are off or there is nothing to send, and records failures without addresses', async () => {
    expect(await P.sendDigestTest({ ...world({ email: false }).base, send: async () => {}, period: 'daily', source: 'sample' })).toEqual({ ok: false, reason: 'email_off' });
    const w = world();
    expect(await P.sendDigestTest({ ...w.base, send: w.send, period: 'daily', source: 'mine' })).toEqual({ ok: false, reason: 'empty' });
    w.setFailing(true);
    expect(await P.sendDigestTest({ ...w.base, send: w.send, period: 'daily', source: 'sample' })).toEqual({ ok: false, reason: 'failed' });
    const failed = [...w.tables.EmailNotification!.values()].find((e) => e.status === 'failed')!;
    expect(failed).toMatchObject({ ref_id: P.TEST_REF, kind: 'digest' });
    expect(failed.error).not.toContain('owner@example.com');
  });
  it('uses no real people in its sample', () => {
    expect(JSON.stringify(P.SAMPLE_ITEMS)).not.toMatch(/@|Kofi|Ada/);
  });
});

describe('test sends in reports', () => {
  it('are left out of analytics and the delivery summary, and marked in the person\'s own history', async () => {
    // @ts-expect-error plain JavaScript module from the Base44 app
    const A = await import('../../../src/lib/notification-analytics.js');
    // @ts-expect-error plain JavaScript module from the Base44 app
    const X = await import('../../../src/lib/notification-export.js');
    const deliveries = [
      { created_date: '2027-01-12T09:00:00Z', kind: 'digest', channel: 'email', status: 'sent', ref_id: 'test:digest' },
      { created_date: '2027-01-12T09:00:00Z', kind: 'digest', channel: 'email', status: 'sent', ref_id: '2027-01-12' },
    ];
    expect(A.notificationAnalytics({ deliveries, inbox: [], days: 7, now: Date.UTC(2027, 0, 12, 12) }).totals.sent).toBe(1);
    expect(X.deliverySummary(deliveries)).toEqual([['2027-01-12', 'Summary email', 'Email', 'Sent', 1]]);
    expect(X.memberHistoryCsv({ inbox: [], deliveries })).toContain('Summary email (test)');
  });
});

describe('test sends and limits', () => {
  it('don\'t count toward the daily email limit', async () => {
    // @ts-expect-error plain JavaScript module from the Base44 app
    const N = await import('../../../src/lib/notify.js');
    const now = Date.UTC(2027, 0, 12, 12);
    const at = new Date(now - 6e4).toISOString();
    const tests = Array.from({ length: N.LIMITS.perDay }, () => ({ status: 'sent', channel: 'email', kind: 'digest', ref_id: 'test:digest', created_date: at }));
    expect(N.allowedByLimits({ kind: 'mention', ref: 'c1', history: tests, now }).ok).toBe(true);
    const real = tests.map((t) => ({ ...t, ref_id: 'x' }));
    expect(N.allowedByLimits({ kind: 'mention', ref: 'c1', history: real, now })).toEqual({ ok: false, reason: 'daily_limit' });
  });
});
