/** Email notifications (src/lib/notify.js, notify.server.js, unsubscribe-page.server.js). */
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript module from the Base44 app
import * as N from '../../../src/lib/notify.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { sendNotifications } from '../../../src/lib/notify.server.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { handleUnsubscribe } from '../../../src/lib/unsubscribe-page.server.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { importVapidKey } from '../../../src/lib/webpush.server.js';
import { createECDH } from 'node:crypto';
// @ts-expect-error plain JavaScript module from the Base44 app
import * as I from '../../../src/lib/inbox.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { updateCommentText } from '../../../src/lib/inbox.server.js';

type Rec = Record<string, any>;
const NOW = Date.parse('2027-01-10T12:00:00Z');
const APP = 'https://studio.example.com';

function store() {
  const tables: Record<string, Map<string, Rec>> = { Workspace: new Map(), Membership: new Map(), EmailNotification: new Map(), PushSubscription: new Map(), InboxItem: new Map() };
  let n = 0;
  const entity = (name: string) => ({
    get: async (id: string) => { const r = tables[name]!.get(id); if (!r) throw new Error('not found'); return r; },
    update: async (id: string, c: Rec) => { const r = { ...tables[name]!.get(id), ...c }; tables[name]!.set(id, r); return r; },
    delete: async (id: string) => { tables[name]!.delete(id); },
    create: async (d: Rec) => { n += 1; const r = { id: `${name}-${n}`, created_date: new Date(NOW - 1000 + n).toISOString(), ...d }; tables[name]!.set(r.id, r); return r; },
    filter: async (q: Rec) => [...tables[name]!.values()].filter((r) => Object.entries(q).every(([k, v]) => r[k] === v)).reverse(),
  });
  const entities = Object.fromEntries(Object.keys(tables).map((k) => [k, entity(k)]));
  tables.Workspace!.set('ws1', { id: 'ws1', name: 'Golden Touch' });
  const member = (id: string, email: string, o: Rec = {}) => tables.Membership!.set(id, { id, tenant_id: 'ws1', user_email: email, status: 'active', role: 'editor', ...o });
  member('m1', 'ada@example.com');
  member('m2', 'kofi@example.com', { email_prefs: { mention: false } });
  member('m3', 'gone@example.com', { status: 'removed' });
  member('m4', 'new@example.com', { status: 'invited' });
  const sent: Rec[] = [];
  return { tables, entities, sent, send: async (m: Rec) => { sent.push(m); } };
}

describe('settings and limits', () => {
  it('every kind starts on; invitations ignore settings', () => {
    expect(N.emailPrefs({})).toEqual({ mention: true, assignment: true, reply: true, review_feedback: true, ad_connection: true, due_reminder: true, escalation: true });
    expect(N.emailPrefs({ email_prefs: { reply: false } }).reply).toBe(false);
    expect(N.wants({ email_prefs: { mention: false } }, 'mention')).toBe(false);
    expect(N.wants({}, 'invitation')).toBe(true);
    expect(N.wants({}, 'unknown')).toBe(false);
  });
  it('holds back repeats about the same thing and caps the day', () => {
    const h = (kind: string, ref: string, minsAgo: number, status = 'sent') => ({ kind, ref_id: ref, status, created_date: new Date(NOW - minsAgo * 60_000).toISOString() });
    expect(N.allowedByLimits({ kind: 'reply', ref: 't1', history: [h('reply', 't1', 5)], now: NOW })).toEqual({ ok: false, reason: 'repeat' });
    expect(N.allowedByLimits({ kind: 'reply', ref: 't1', history: [h('reply', 't1', 20)], now: NOW }).ok).toBe(true);
    expect(N.allowedByLimits({ kind: 'reply', ref: 't2', history: [h('reply', 't1', 5)], now: NOW }).ok).toBe(true);
    expect(N.allowedByLimits({ kind: 'reply', ref: 't1', history: [h('reply', 't1', 5, 'failed')], now: NOW }).ok).toBe(true);
    expect(N.allowedByLimits({ kind: 'mention', ref: 'c9', history: [h('mention', 'c9', 1)], now: NOW }).ok).toBe(true);
    const day = Array.from({ length: 50 }, (_, i) => h('mention', `c${i}`, i));
    expect(N.allowedByLimits({ kind: 'mention', ref: 'x', history: day, now: NOW })).toEqual({ ok: false, reason: 'daily_limit' });
  });
  it('accepts only a clean https app address', () => {
    expect(N.cleanAppUrl('https://studio.example.com/some/path?x=1')).toBe('https://studio.example.com');
    expect(N.cleanAppUrl('http://studio.example.com')).toBeNull();
    expect(N.cleanAppUrl('http://localhost:5173')).toBe('http://localhost:5173');
    expect(N.cleanAppUrl('https://user:pw@studio.example.com')).toBeNull();
    expect(N.cleanAppUrl('javascript:alert(1)')).toBeNull();
    expect(N.cleanAppUrl(undefined)).toBeNull();
  });
});

describe('email text', () => {
  const d = { tenantId: 'ws1', projectId: 'p/1', actorName: 'Ada\r\nBcc: x@evil.com', workspaceName: 'Golden <Touch>', projectName: 'Spring', body: '<img src=x onerror=alert(1)> look' };
  it('escapes what people typed and keeps the subject on one line', () => {
    const e = N.renderEmail('mention', d, { appUrl: APP, unsubscribeUrl: `${APP}/api/public-routes/email/T?kind=mention` });
    expect(e.subject).toBe('Ada Bcc: x@evil.com mentioned you in Spring');
    expect(e.subject).not.toMatch(/[\r\n]/);
    expect(e.html).not.toContain('<img');
    expect(e.html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(e.html).toContain('Golden &lt;Touch&gt;');
    expect(e.html).toContain(`${APP}/w/ws1/projects/p%2F1?tab=comments`);
    expect(e.text).toContain('Stop these emails:');
  });
  it('without an app address there are no links, and the footer says where to change settings', () => {
    const e = N.renderEmail('assignment', { ...d, taskTitle: 'Retouch', dueDate: '2027-01-12' });
    expect(e.html).not.toContain('href=');
    expect(e.text).toContain('My work → Notification settings');
    expect(e.text).toContain('due 2027-01-12');
  });
  it('invitations have no unsubscribe line', () => {
    const e = N.renderEmail('invitation', { ...d, roleLabel: 'Editor', expires: '24 Jan 2027' }, { appUrl: APP, unsubscribeUrl: 'x' });
    expect(e.text).not.toContain('Stop these emails');
    expect(e.text).toContain('ignore this email');
  });
});

describe('sending', () => {
  it('emails active members who want it, never the actor, and records each email', async () => {
    const s = store();
    const r = await sendNotifications({ ...s, vapid: null, tenantId: 'ws1', kind: 'mention', recipients: ['ADA@example.com', 'kofi@example.com', 'gone@example.com', 'outsider@x.com', 'me@example.com'], actorEmail: 'me@example.com', ref: 'c1', data: { projectId: 'p1', projectName: 'Spring', actorName: 'Me' }, appUrl: APP, now: NOW });
    expect(r).toEqual({ sent: 1, pushed: 0, inboxed: 2, digested: 0, quieted: 0, snoozed: 0, skipped: 3, held: 0, failed: 0 });
    // Kofi has mention emails off but still gets the inbox item; the actor and non-members get nothing.
    expect([...s.tables.InboxItem!.values()].map((i) => i.user_email).sort()).toEqual(['ada@example.com', 'kofi@example.com']);
    expect(s.sent.map((m) => m.to)).toEqual(['ada@example.com']);
    expect(s.sent[0]!.from_name).toBe('Advarix Studio');
    const token = s.tables.Membership!.get('m1')!.email_unsubscribe_token;
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(s.sent[0]!.text).toContain(`${APP}/api/public-routes/email/${token}?kind=mention`);
    expect([...s.tables.EmailNotification!.values()]).toEqual([expect.objectContaining({ tenant_id: 'ws1', recipient_email: 'ada@example.com', kind: 'mention', ref_id: 'c1', status: 'sent' })]);
    // The token is made once and reused.
    await sendNotifications({ ...s, vapid: null, tenantId: 'ws1', kind: 'mention', recipients: ['ada@example.com'], ref: 'c2', data: {}, appUrl: APP, now: NOW });
    expect(s.tables.Membership!.get('m1')!.email_unsubscribe_token).toBe(token);
  });
  it('holds back a second reply email about the same thread', async () => {
    const s = store();
    await sendNotifications({ ...s, vapid: null, tenantId: 'ws1', kind: 'reply', recipients: ['ada@example.com'], ref: 't1', data: {}, appUrl: APP, now: NOW });
    const second = await sendNotifications({ ...s, vapid: null, tenantId: 'ws1', kind: 'reply', recipients: ['ada@example.com'], ref: 't1', data: {}, appUrl: APP, now: NOW + 60_000 });
    expect(second.skipped).toBe(1);
    expect(second.held).toBe(1);
    expect(s.sent).toHaveLength(1);
  });
  it('sends invitations to invited addresses only', async () => {
    const s = store();
    const r = await sendNotifications({ ...s, vapid: null, tenantId: 'ws1', kind: 'invitation', recipients: ['new@example.com', 'ada@example.com'], ref: 'm4', data: {}, appUrl: APP, now: NOW });
    expect(r.sent).toBe(1);
    expect(s.sent[0]!.to).toBe('new@example.com');
    expect(s.tables.Membership!.get('m4')!.email_unsubscribe_token).toBeUndefined();
  });
  it('records a failure without the address in the reason, and never throws', async () => {
    const s = store();
    const r = await sendNotifications({ ...s, vapid: null, send: async () => { throw new Error('Cannot email new@example.com: no custom domain'); }, tenantId: 'ws1', kind: 'assignment', recipients: ['ada@example.com'], ref: 'k1', data: {}, appUrl: null, now: NOW });
    expect(r).toEqual({ sent: 0, pushed: 0, inboxed: 1, digested: 0, quieted: 0, snoozed: 0, skipped: 0, held: 0, failed: 1 });
    expect([...s.tables.EmailNotification!.values()][0]).toMatchObject({ status: 'failed', error: 'Cannot email [address] no custom domain' });
    const broken = await sendNotifications({ entities: {}, vapid: null, send: s.send, tenantId: 'ws1', kind: 'mention', recipients: ['ada@example.com'], data: { workspaceName: 'x' }, now: NOW });
    expect(broken).toEqual({ sent: 0, pushed: 0, inboxed: 0, digested: 0, quieted: 0, snoozed: 0, skipped: 0, held: 0, failed: 0 });
  });
});

describe('unsubscribe page', () => {
  const setup = () => {
    const s = store();
    s.tables.Membership!.set('m1', { ...s.tables.Membership!.get('m1')!, email_unsubscribe_token: 'a'.repeat(43) });
    s.tables.Membership!.set('m3', { ...s.tables.Membership!.get('m3')!, email_unsubscribe_token: 'b'.repeat(43) });
    const call = (method: string, token: string, o: Rec = {}) => handleUnsubscribe({ method, token, search: new URLSearchParams(o.query ?? ''), form: o.form ? new URLSearchParams(o.form) : null, deps: { entities: s.entities } });
    return { s, call };
  };
  it('opening the link changes nothing; confirming turns off one kind or all', async () => {
    const { s, call } = setup();
    const page = await call('GET', 'a'.repeat(43), { query: 'kind=reply' });
    expect(page.status).toBe(200);
    expect(page.body).toContain('Stop emails about replies');
    expect(page.headers['Content-Security-Policy']).toContain("default-src 'none'");
    expect(s.tables.Membership!.get('m1')!.email_prefs).toBeUndefined();
    await call('POST', 'a'.repeat(43), { form: { kind: 'reply' } });
    expect(N.emailPrefs(s.tables.Membership!.get('m1'))).toEqual({ mention: true, assignment: true, reply: false, review_feedback: true, ad_connection: true, due_reminder: true, escalation: true });
    await call('POST', 'a'.repeat(43), { form: { kind: 'all' } });
    expect(Object.values(N.emailPrefs(s.tables.Membership!.get('m1')))).toEqual(Object.keys(N.EMAIL_KINDS).map(() => false));
  });
  it('refuses unknown tokens, ended memberships and unknown kinds', async () => {
    const { call } = setup();
    expect((await call('GET', 'c'.repeat(43))).status).toBe(404);
    expect((await call('GET', 'b'.repeat(43))).status).toBe(404);
    expect((await call('POST', 'a'.repeat(43), { form: { kind: 'billing' } })).status).toBe(404);
  });
});

describe('push', () => {
  const keys = () => { const k = createECDH('prime256v1'); k.generateKeys(); return k; };
  async function setup() {
    const s = store();
    const v = keys();
    const vapid = { publicKey: v.getPublicKey().toString('base64url'), signingKey: await importVapidKey(v.getPublicKey().toString('base64url'), v.getPrivateKey().toString('base64url')), subject: APP };
    const ua = keys();
    const device = (id: string, email: string, endpoint: string) => s.tables.PushSubscription!.set(id, { id, tenant_id: 'ws1', user_email: email, endpoint, p256dh: ua.getPublicKey().toString('base64url'), auth: Buffer.alloc(16, 7).toString('base64url'), failures: 0 });
    const calls: Rec[] = [];
    let status = 201;
    const pushFetch = async (url: string, init: Rec) => { calls.push({ url, ...init }); return { status: typeof status === 'number' ? status : 201 }; };
    const run = (o: Rec) => sendNotifications({ ...s, vapid, pushFetch, tenantId: 'ws1', appUrl: APP, now: NOW, data: { projectId: 'p1', projectName: 'Spring', actorName: 'Me', body: 'Look' }, ...o });
    return { s, device, calls, run, setStatus: (n: number) => { status = n; } };
  }
  it('pushes to each of a member\'s devices and records one push per person', async () => {
    const t = await setup();
    t.device('d1', 'ada@example.com', 'https://fcm.googleapis.com/fcm/send/one');
    t.device('d2', 'ada@example.com', 'https://web.push.apple.com/two');
    const r = await t.run({ kind: 'mention', recipients: ['ada@example.com'], ref: 'c1' });
    expect(r).toMatchObject({ sent: 1, pushed: 1 });
    expect(t.calls.map((c) => c.url).sort()).toEqual(['https://fcm.googleapis.com/fcm/send/one', 'https://web.push.apple.com/two']);
    const recs = [...t.s.tables.EmailNotification!.values()];
    expect(recs.map((x) => x.channel).sort()).toEqual(['email', 'push']);
    expect(t.s.tables.PushSubscription!.get('d1')!.last_sent_at).toBeTruthy();
  });
  it('follows each channel\'s own setting', async () => {
    const t = await setup();
    t.device('d1', 'kofi@example.com', 'https://fcm.googleapis.com/fcm/send/k'); // kofi has mention emails off
    expect(await t.run({ kind: 'mention', recipients: ['kofi@example.com'], ref: 'c1' })).toMatchObject({ sent: 0, pushed: 1 });
    t.s.tables.Membership!.set('m1', { ...t.s.tables.Membership!.get('m1')!, push_prefs: { mention: false } });
    t.device('d2', 'ada@example.com', 'https://fcm.googleapis.com/fcm/send/a');
    expect(await t.run({ kind: 'mention', recipients: ['ada@example.com'], ref: 'c2' })).toMatchObject({ sent: 1, pushed: 0 });
  });
  it('removes devices the push service says are gone, and never pushes invitations', async () => {
    const t = await setup();
    t.device('d1', 'ada@example.com', 'https://fcm.googleapis.com/fcm/send/old');
    t.setStatus(410);
    const r = await t.run({ kind: 'assignment', recipients: ['ada@example.com'], ref: 'k1', data: { taskTitle: 'Retouch' } });
    expect(r.pushed).toBe(0);
    expect(t.s.tables.PushSubscription!.has('d1')).toBe(false);
    t.device('d4', 'new@example.com', 'https://fcm.googleapis.com/fcm/send/new');
    t.setStatus(201);
    const inv = await t.run({ kind: 'invitation', recipients: ['new@example.com'], ref: 'm4' });
    expect(inv.pushed).toBe(0);
    expect(t.calls.filter((c) => c.url.endsWith('/new'))).toHaveLength(0);
  });
  it('holds back repeat pushes separately from emails', async () => {
    const t = await setup();
    t.device('d1', 'ada@example.com', 'https://fcm.googleapis.com/fcm/send/one');
    await t.run({ kind: 'reply', recipients: ['ada@example.com'], ref: 't1' });
    const again = await t.run({ kind: 'reply', recipients: ['ada@example.com'], ref: 't1', now: NOW + 60_000 });
    expect(again).toMatchObject({ sent: 0, pushed: 0, skipped: 1 });
    expect(t.calls).toHaveLength(1);
  });
  it('push text is short and links inside the app', () => {
    const p = N.renderPush('mention', { tenantId: 'ws1', projectId: 'p1', actorName: 'Kofi Mensah', projectName: 'Spring glow launch', body: 'x'.repeat(500), ref: 'c9' });
    expect(p.title).toBe('Kofi Mensah mentioned you');
    expect(p.body.length).toBeLessThan(170);
    expect(p).toMatchObject({ url: '/w/ws1/projects/p1?tab=comments', tag: 'comment-c9' });
    expect(N.renderPush('due_reminder', { tenantId: 'ws1', items: [{ title: 'A', stage: 'today' }], ref: '2027-01-10' })).toMatchObject({ title: 'Due today', body: 'Due today: A', url: '/w/ws1/work' });
    expect(N.renderPush('invitation', {})).toBeNull();
  });
});

describe('inbox', () => {
  const d = { projectId: 'p1', projectName: 'Spring', actorName: 'Kofi', body: 'Looks good' };
  it('folds replies on one thread into one unread item, and starts a new one once read', async () => {
    const s = store();
    const send = (o: Rec) => sendNotifications({ ...s, vapid: null, tenantId: 'ws1', recipients: ['ada@example.com'], appUrl: APP, ...o });
    await send({ kind: 'reply', ref: 't1', data: { ...d, commentId: 'c1' }, now: NOW });
    await send({ kind: 'reply', ref: 't1', data: { ...d, body: 'Second', commentId: 'c2' }, now: NOW + 60_000 });
    let items = [...s.tables.InboxItem!.values()];
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ title: '2 new replies', body: 'Spring: Second', count: 2, read: false, source_id: 'c2', url: '/w/ws1/projects/p1?tab=comments', last_at: new Date(NOW + 60_000).toISOString() });
    s.tables.InboxItem!.set(items[0]!.id, { ...items[0]!, read: true });
    await send({ kind: 'reply', ref: 't1', data: { ...d, commentId: 'c3' }, now: NOW + 120_000 });
    items = [...s.tables.InboxItem!.values()];
    expect(items).toHaveLength(2);
    expect(items[1]).toMatchObject({ title: 'Kofi replied', count: 1, read: false });
    // Mentions never fold: each is its own item.
    await send({ kind: 'mention', ref: 'c4', data: d, now: NOW });
    await send({ kind: 'mention', ref: 'c5', data: d, now: NOW });
    expect(s.tables.InboxItem!.size).toBe(4);
  });
  it('never puts invitations in an inbox, and survives a broken inbox table', async () => {
    const s = store();
    await sendNotifications({ ...s, vapid: null, tenantId: 'ws1', kind: 'invitation', recipients: ['new@example.com'], ref: 'm4', data: {}, appUrl: APP, now: NOW });
    expect(s.tables.InboxItem!.size).toBe(0);
    const entities = { ...s.entities, InboxItem: { filter: async () => { throw new Error('down'); }, create: async () => { throw new Error('down'); } } };
    const r = await sendNotifications({ ...s, entities, vapid: null, tenantId: 'ws1', kind: 'assignment', recipients: ['ada@example.com'], ref: 'k1', data: { taskTitle: 'T' }, appUrl: APP, now: NOW });
    expect(r).toMatchObject({ sent: 1, inboxed: 0 });
  });
  it('keeps quoted comment text in step with edits and deletes', async () => {
    const s = store();
    await sendNotifications({ ...s, vapid: null, tenantId: 'ws1', kind: 'mention', recipients: ['ada@example.com', 'kofi@example.com'], ref: 'c1', data: { ...d, commentId: 'c1' }, appUrl: APP, now: NOW });
    await updateCommentText({ entities: s.entities, tenantId: 'ws1', commentId: 'c1', text: 'Edited words', projectName: 'Spring' });
    expect([...s.tables.InboxItem!.values()].map((i) => i.body)).toEqual(['Spring: Edited words', 'Spring: Edited words']);
    await updateCommentText({ entities: s.entities, tenantId: 'ws1', commentId: 'c1', text: null });
    expect([...s.tables.InboxItem!.values()].map((i) => [i.body, i.source_id])).toEqual([['This comment was deleted.', null], ['This comment was deleted.', null]]);
  });
  it('only links inside the workspace, and labels counts and times', () => {
    expect(I.safeInboxPath('/w/ws1/projects/p1?tab=comments', 'ws1')).toBe('/w/ws1/projects/p1?tab=comments');
    for (const bad of ['https://evil.example', '//evil.example/w/ws1', '/w/ws2/work', '/w/ws1x/work', '/w/ws1//evil', null]) expect(I.safeInboxPath(bad, 'ws1'), String(bad)).toBe('/w/ws1/work');
    expect(I.unreadLabel(5)).toBe('5');
    expect(I.unreadLabel(140)).toBe('99+');
    expect(I.timeAgo(new Date(NOW - 30_000).toISOString(), NOW)).toBe('just now');
    expect(I.timeAgo(new Date(NOW - 5 * 60_000).toISOString(), NOW)).toBe('5 min ago');
    expect(I.timeAgo(new Date(NOW - 3 * 3600_000).toISOString(), NOW)).toBe('3 h ago');
    expect(I.timeAgo(new Date(NOW - 30 * 3600_000).toISOString(), NOW)).toBe('yesterday');
    expect(I.inboxFields('invitation', {})).toBeNull();
  });
});
