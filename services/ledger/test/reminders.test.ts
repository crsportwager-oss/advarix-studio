/** Due-date reminder emails (src/lib/reminders.server.js, tick-auth.server.js, notify.js) and the ledger's app ticker. */
import { createHmac } from 'node:crypto';
import { createECDH } from 'node:crypto';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript module from the Base44 app
import { importVapidKey } from '../../../src/lib/webpush.server.js';
import { TICK_PATH, appOrigin, startAppTicker, tickApp } from '../src/appTicker.js';
import { verifySignature } from '../src/server.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import * as N from '../../../src/lib/notify.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { runReminderSweep } from '../../../src/lib/reminders.server.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { verifyTick } from '../../../src/lib/tick-auth.server.js';

type Rec = Record<string, any>;
const SECRET = 's'.repeat(40);
const at = (iso: string) => Date.parse(iso);

describe('reminder rules', () => {
  it('reads local day and hour in a time zone, falling back to UTC', () => {
    const now = at('2027-01-10T23:30:00Z');
    expect(N.localClock(now, 'Asia/Tokyo')).toEqual({ date: '2027-01-11', hour: 8 });
    expect(N.localClock(now, 'America/Los_Angeles')).toEqual({ date: '2027-01-10', hour: 15 });
    expect(N.localClock(now, 'Not/AZone')).toEqual({ date: '2027-01-10', hour: 23 });
    expect(N.validTimeZone('Europe/London')).toBe('Europe/London');
    expect(N.validTimeZone('nope')).toBeNull();
  });
  it('the day before, the day of and the day after', () => {
    expect(N.reminderStage('2027-01-11', '2027-01-10')).toBe('tomorrow');
    expect(N.reminderStage('2027-01-10', '2027-01-10')).toBe('today');
    expect(N.reminderStage('2027-01-09', '2027-01-10')).toBe('overdue');
    expect(N.reminderStage('2027-01-08', '2027-01-10')).toBeNull();
    expect(N.reminderStage('2027-01-12', '2027-01-10')).toBeNull();
    expect(N.addDays('2027-02-28', 1)).toBe('2027-03-01');
  });
  it('one email lists every task, overdue first', () => {
    const one = N.renderEmail('due_reminder', { tenantId: 'ws1', workspaceName: 'Golden', items: [{ title: 'Retouch <hero>', stage: 'today', projectName: 'Spring' }] }, { appUrl: 'https://studio.example.com' });
    expect(one.subject).toBe('Due today: Retouch <hero>');
    expect(one.html).toContain('Retouch &lt;hero&gt;');
    expect(one.html).toContain('https://studio.example.com/w/ws1/work');
    const many = N.renderEmail('due_reminder', { tenantId: 'ws1', workspaceName: 'Golden', items: [
      { title: 'A', stage: 'overdue', projectName: 'P' }, { title: 'B', stage: 'today', projectName: 'P' }, { title: 'C', stage: 'tomorrow', projectName: 'Q' },
    ] });
    expect(many.subject).toBe('3 tasks need you: 1 overdue since yesterday, 1 due today, 1 due tomorrow');
    expect(many.text).toContain('Overdue since yesterday: A (P)\nDue today: B (P)\nDue tomorrow: C (Q)');
  });
});

function world() {
  const tables: Record<string, Map<string, Rec>> = { Task: new Map(), Workspace: new Map(), Membership: new Map(), Project: new Map(), EmailNotification: new Map(), PushSubscription: new Map(), InboxItem: new Map() };
  let n = 0;
  const match = (r: Rec, q: Rec) => Object.entries(q).every(([k, v]) => {
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      return (!('$in' in v) || v.$in.includes(r[k])) && (!('$gte' in v) || r[k] >= v.$gte) && (!('$lte' in v) || r[k] <= v.$lte) && (!('$lt' in v) || r[k] < v.$lt);
    }
    return r[k] === v;
  });
  const entity = (name: string) => ({
    get: async (id: string) => { const r = tables[name]!.get(id); if (!r) throw new Error('not found'); return r; },
    update: async (id: string, c: Rec) => { const r = { ...tables[name]!.get(id), ...c }; tables[name]!.set(id, r); return r; },
    delete: async (id: string) => { tables[name]!.delete(id); },
    create: async (d: Rec) => { n += 1; const r = { id: `${name}-${n}`, created_date: new Date(at('2027-01-10T00:00:00Z') + n).toISOString(), ...d }; tables[name]!.set(r.id, r); return r; },
    filter: async (q: Rec) => [...tables[name]!.values()].filter((r) => match(r, q)),
  });
  const entities = Object.fromEntries(Object.keys(tables).map((k) => [k, entity(k)]));
  tables.Workspace!.set('ws1', { id: 'ws1', name: 'Golden Touch', status: 'active' });
  tables.Project!.set('p1', { id: 'p1', tenant_id: 'ws1', name: 'Spring', status: 'in_production' });
  tables.Project!.set('p2', { id: 'p2', tenant_id: 'ws1', name: 'Old', status: 'archived' });
  const member = (id: string, email: string, o: Rec = {}) => tables.Membership!.set(id, { id, tenant_id: 'ws1', user_email: email, status: 'active', role: 'editor', ...o });
  member('m1', 'ada@example.com', { reminder_timezone: 'Europe/London' });
  member('m2', 'kofi@example.com', { reminder_timezone: 'Asia/Tokyo' });
  member('m3', 'lena@example.com', { email_prefs: { due_reminder: false } });
  const task = (id: string, o: Rec) => tables.Task!.set(id, { id, tenant_id: 'ws1', project_id: 'p1', title: id, status: 'open', ...o });
  const sent: Rec[] = [];
  const sweep = (now: number, extra: Rec = {}) => runReminderSweep({ entities, send: async (m: Rec) => { sent.push(m); }, appUrl: 'https://studio.example.com', now, vapid: null, ...extra });
  const sweepWith = (send: (m: Rec) => Promise<void>, now: number) => runReminderSweep({ entities, send, appUrl: null, now, vapid: null });
  return { tables, task, sent, sweep, sweepWith };
}

describe('reminder sweep', () => {
  it('waits for the local morning, sends one email per person, and never repeats', async () => {
    const w = world();
    w.task('Retouch', { assignee_email: 'ada@example.com', due_date: '2027-01-11' });
    w.task('Captions', { assignee_email: 'ada@example.com', due_date: '2027-01-10', status: 'in_progress' });
    w.task('Banner', { assignee_email: 'ada@example.com', due_date: '2027-01-09' });
    w.task('Too old', { assignee_email: 'ada@example.com', due_date: '2027-01-07' });
    w.task('Finished', { assignee_email: 'ada@example.com', due_date: '2027-01-10', status: 'done' });
    w.task('Archived project', { assignee_email: 'ada@example.com', due_date: '2027-01-10', project_id: 'p2' });
    w.task('Nobody', { due_date: '2027-01-10' });
    w.task('Opted out', { assignee_email: 'lena@example.com', due_date: '2027-01-10' });
    w.task('Outsider', { assignee_email: 'gone@example.com', due_date: '2027-01-10' });

    expect((await w.sweep(at('2027-01-10T07:45:00Z'))).emails).toBe(0); // 07:45 in London
    const s = await w.sweep(at('2027-01-10T08:05:00Z'));
    // Lena has reminder emails off, so she gets only the inbox item.
    expect(s).toMatchObject({ people: 2, emails: 1, inboxed: 2 });
    expect([...w.tables.InboxItem!.values()].map((i) => [i.user_email, i.title])).toEqual([['ada@example.com', '3 tasks need you'], ['lena@example.com', 'Due today']]);
    expect(w.sent).toHaveLength(1);
    expect(w.sent[0]).toMatchObject({ to: 'ada@example.com', subject: '3 tasks need you: 1 overdue since yesterday, 1 due today, 1 due tomorrow' });
    expect(w.tables.Task!.get('Retouch')!.reminders_sent).toEqual(['2027-01-11:tomorrow']);

    await w.sweep(at('2027-01-10T08:20:00Z'));
    expect(w.sent).toHaveLength(1);
    expect(w.tables.InboxItem!.size).toBe(2);
    // Next morning: Retouch is due today, Captions is overdue; Banner has had all its reminders.
    await w.sweep(at('2027-01-11T09:00:00Z'));
    expect(w.sent).toHaveLength(2);
    expect(w.sent[1]!.subject).toBe('2 tasks need you: 1 overdue since yesterday, 1 due today');
  });
  it('uses each person\'s time zone and starts again when the due date moves', async () => {
    const w = world();
    w.task('Tokyo task', { assignee_email: 'kofi@example.com', due_date: '2027-01-11' });
    await w.sweep(at('2027-01-10T23:30:00Z')); // 08:30 on the 11th in Tokyo
    expect(w.sent.map((m) => m.subject)).toEqual(['Due today: Tokyo task']);
    w.tables.Task!.set('Tokyo task', { ...w.tables.Task!.get('Tokyo task')!, due_date: '2027-01-12' });
    await w.sweep(at('2027-01-10T23:45:00Z'));
    expect(w.sent.map((m) => m.subject)).toEqual(['Due today: Tokyo task', 'Due tomorrow: Tokyo task']);
  });
  it('reaches people with reminder emails off by inbox, and by push once it is set up', async () => {
    const w = world();
    w.task('t1', { assignee_email: 'lena@example.com', due_date: '2027-01-10' }); // lena has reminder emails off
    const v = createECDH('prime256v1'); v.generateKeys();
    const vapid = { publicKey: v.getPublicKey().toString('base64url'), signingKey: await importVapidKey(v.getPublicKey().toString('base64url'), v.getPrivateKey().toString('base64url')), subject: 'https://studio.example.com' };
    const ua = createECDH('prime256v1'); ua.generateKeys();
    w.tables.PushSubscription!.set('d1', { id: 'd1', tenant_id: 'ws1', user_email: 'lena@example.com', endpoint: 'https://fcm.googleapis.com/fcm/send/l', p256dh: ua.getPublicKey().toString('base64url'), auth: Buffer.alloc(16, 3).toString('base64url') });
    const pushed: string[] = [];
    const s = await w.sweep(at('2027-01-10T09:00:00Z'), { vapid, pushFetch: async (u: string) => { pushed.push(u); return { status: 201 }; } });
    expect(s).toMatchObject({ people: 1, emails: 0, pushes: 1, inboxed: 1 });
    expect(w.sent).toHaveLength(0);
    expect(pushed).toEqual(['https://fcm.googleapis.com/fcm/send/l']);
    expect(w.tables.Task!.get('t1')!.reminders_sent).toEqual(['2027-01-10:today']);
  });
  it('a retried reminder replaces its inbox item instead of adding another, and old read items are cleared', async () => {
    const w = world();
    w.task('t1', { assignee_email: 'ada@example.com', due_date: '2027-01-10' });
    let fail = true;
    await w.sweepWith(async () => { if (fail) throw new Error('mail down'); }, at('2027-01-10T09:00:00Z'));
    expect(w.tables.Task!.get('t1')!.reminders_sent ?? []).toEqual([]);
    fail = false;
    await w.sweepWith(async () => {}, at('2027-01-10T09:15:00Z'));
    expect(w.tables.Task!.get('t1')!.reminders_sent).toEqual(['2027-01-10:today']);
    expect(w.tables.InboxItem!.size).toBe(1);
    w.tables.InboxItem!.set('old', { id: 'old', tenant_id: 'ws1', user_email: 'ada@example.com', read: true, last_at: '2026-09-01T00:00:00.000Z' });
    w.tables.InboxItem!.set('oldUnread', { id: 'oldUnread', tenant_id: 'ws1', user_email: 'ada@example.com', read: false, last_at: '2026-09-01T00:00:00.000Z' });
    expect((await w.sweep(at('2027-01-10T09:30:00Z'))).pruned).toBe(1);
    expect(w.tables.InboxItem!.has('old')).toBe(false);
    expect(w.tables.InboxItem!.has('oldUnread')).toBe(true);
  });
  it('tries again next time when sending fails', async () => {
    const w = world();
    w.task('Retouch', { assignee_email: 'ada@example.com', due_date: '2027-01-10' });
    const down = await w.sweepWith(async () => { throw new Error('mail service down'); }, at('2027-01-10T09:00:00Z'));
    expect(down).toMatchObject({ emails: 0, failed: 1 });
    expect(w.tables.Task!.get('Retouch')!.reminders_sent).toBeUndefined();
    expect((await w.sweep(at('2027-01-10T09:15:00Z'))).emails).toBe(1);
    expect(w.tables.Task!.get('Retouch')!.reminders_sent).toEqual(['2027-01-10:today']);
  });
});

describe('wake-up calls', () => {
  const signed = (o: Rec = {}) => {
    const ts = String(o.ts ?? 1_800_000_000);
    const body = o.body ?? '{}';
    const sig = createHmac('sha256', o.secret ?? SECRET).update(`${ts}.POST.${o.signPath ?? TICK_PATH}.${o.signBody ?? body}`).digest('hex');
    return new Request(`https://studio.example.com${o.path ?? TICK_PATH}`, { method: o.method ?? 'POST', headers: { 'x-advarix-timestamp': ts, 'x-advarix-signature': sig }, body: (o.method ?? 'POST') === 'POST' ? body : undefined });
  };
  it('refuses an oversized body unread, even when correctly signed', async () => {
    const now = 1_800_000_000;
    const big = 'x'.repeat(5000);
    expect(await verifyTick({ request: signed({ body: big }), secret: SECRET, nowSeconds: now })).toBeNull();
    expect(await verifyTick({ request: signed({ body: '{"pad":"' + 'y'.repeat(900) + '"}' }), secret: SECRET, nowSeconds: now })).toEqual({ source: 'ledger' });
  });
  it('the app accepts only fresh calls signed with the shared secret', async () => {
    const now = 1_800_000_000;
    expect(await verifyTick({ request: signed(), secret: SECRET, nowSeconds: now })).toEqual({ source: 'ledger' });
    expect(await verifyTick({ request: signed({ secret: 'x'.repeat(40) }), secret: SECRET, nowSeconds: now })).toBeNull();
    expect(await verifyTick({ request: signed(), secret: SECRET, nowSeconds: now + 301 })).toBeNull();
    expect(await verifyTick({ request: signed({ signBody: '{"a":1}' }), secret: SECRET, nowSeconds: now })).toBeNull();
    expect(await verifyTick({ request: signed({ signPath: '/other' }), secret: SECRET, nowSeconds: now })).toBeNull();
    expect(await verifyTick({ request: signed({ method: 'GET' }), secret: SECRET, nowSeconds: now })).toBeNull();
    expect(await verifyTick({ request: signed(), secret: 'short', nowSeconds: now })).toBeNull();
  });
  it('the ledger signs its calls the way the app checks them', async () => {
    let seen: Rec = {};
    const r = await tickApp({ appUrl: 'https://studio.example.com', secret: SECRET, nowSeconds: 1_800_000_000, fetchImpl: async (url, init) => { seen = { url, ...init }; return { ok: true, status: 200, json: async () => ({ ok: true, emails: 2 }) }; } });
    expect(r).toEqual({ ok: true, status: 200, summary: { ok: true, emails: 2 } });
    expect(seen.url).toBe(`https://studio.example.com${TICK_PATH}`);
    expect(verifySignature(SECRET, { method: 'POST', path: TICK_PATH, body: seen.body, timestamp: seen.headers['x-advarix-timestamp'], signature: seen.headers['x-advarix-signature'] }, 1_800_000_000)).toBe(true);
    const req = new Request(seen.url, { method: 'POST', headers: seen.headers, body: seen.body });
    expect(await verifyTick({ request: req, secret: SECRET, nowSeconds: 1_800_000_000 })).toEqual({ source: 'ledger' });
    expect(await tickApp({ appUrl: 'https://x.example', secret: SECRET, fetchImpl: async () => { throw new Error('down'); } })).toMatchObject({ ok: false, status: 0 });
  });
  it('the ticker stays off without an https APP_URL and a real secret', () => {
    const lines: Rec[] = [];
    startAppTicker({ APP_URL: 'http://studio.example.com', LEDGER_SHARED_SECRET: SECRET }, (l) => lines.push(l))();
    startAppTicker({ APP_URL: 'https://studio.example.com', LEDGER_SHARED_SECRET: 'short' }, (l) => lines.push(l))();
    expect(lines.map((l) => l.message)).toEqual([expect.stringContaining('app ticker off'), expect.stringContaining('app ticker off')]);
    expect(appOrigin('https://studio.example.com/x')).toBe('https://studio.example.com');
    expect(appOrigin(undefined)).toBeNull();
  });
});
