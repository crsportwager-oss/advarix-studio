/** Quiet hours (notify.js, notify.server.js, digest.server.js, reminders.server.js). */
import { createECDH } from 'node:crypto';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript module from the Base44 app
import * as N from '../../../src/lib/notify.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { runQuietCatchUp } from '../../../src/lib/digest.server.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { sendNotifications } from '../../../src/lib/notify.server.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { runReminderSweep } from '../../../src/lib/reminders.server.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { importVapidKey } from '../../../src/lib/webpush.server.js';

type Rec = Record<string, any>;
const APP = 'https://studio.example.com';
const at = (iso: string) => Date.parse(iso);
const NIGHT = { enabled: true, start: '20:00', end: '08:00', weekends: false };

function world(policy: Rec | null = null) {
  const tables: Record<string, Map<string, Rec>> = { Workspace: new Map(), Membership: new Map(), EmailNotification: new Map(), PushSubscription: new Map(), InboxItem: new Map(), Task: new Map(), Project: new Map() };
  let n = 0;
  const match = (r: Rec, q: Rec) => Object.entries(q).every(([k, v]) => {
    if (v && typeof v === 'object' && !Array.isArray(v)) return (!('$in' in v) || v.$in.includes(r[k])) && (!('$gte' in v) || r[k] >= v.$gte) && (!('$lte' in v) || r[k] <= v.$lte) && (!('$lt' in v) || r[k] < v.$lt);
    return r[k] === v;
  });
  const entity = (name: string) => ({
    get: async (id: string) => { const r = tables[name]!.get(id); if (!r) throw new Error('not found'); return r; },
    update: async (id: string, c: Rec) => { const r = { ...tables[name]!.get(id), ...c }; tables[name]!.set(id, r); return r; },
    delete: async (id: string) => { tables[name]!.delete(id); },
    create: async (d: Rec) => { n += 1; const r = { id: `${name}-${n}`, created_date: new Date(at('2027-01-01T00:00:00Z') + n).toISOString(), ...d }; tables[name]!.set(r.id, r); return r; },
    filter: async (q: Rec) => [...tables[name]!.values()].filter((r) => match(r, q)).reverse(),
  });
  const entities = Object.fromEntries(Object.keys(tables).map((k) => [k, entity(k)]));
  tables.Workspace!.set('ws1', { id: 'ws1', name: 'Golden Touch', status: 'active', notification_policy: policy });
  tables.Project!.set('p1', { id: 'p1', tenant_id: 'ws1', name: 'Spring', status: 'in_production' });
  const member = (id: string, email: string, o: Rec = {}) => tables.Membership!.set(id, { id, tenant_id: 'ws1', user_email: email, status: 'active', role: 'editor', reminder_timezone: 'Europe/London', ...o });
  member('m1', 'ada@example.com', { quiet_hours: NIGHT });
  member('m2', 'kofi@example.com');
  member('m4', 'new@example.com', { status: 'invited', quiet_hours: NIGHT });
  const sent: Rec[] = [];
  let failing = false;
  const send = async (m: Rec) => { if (failing) throw new Error('down'); sent.push(m); };
  const notify = (kind: string, to: string[], now: number, o: Rec = {}) => sendNotifications({ entities, send, vapid: null, tenantId: 'ws1', kind, recipients: to, ref: `${kind}-${now}`, appUrl: APP, now, data: { projectId: 'p1', projectName: 'Spring', actorName: 'Lena', body: 'Look', taskTitle: 'Retouch' }, ...o });
  const catchUp = (now: number) => runQuietCatchUp({ entities, send, appUrl: APP, now });
  return { tables, entities, sent, send, notify, catchUp, setFailing: (v: boolean) => { failing = v; } };
}

describe('quiet hours rules', () => {
  it('runs overnight or in the day, in the member\'s time zone, with weekends optional', () => {
    const london = { reminder_timezone: 'Europe/London', quiet_hours: NIGHT };
    expect(N.isQuiet(london, null, at('2027-01-12T19:59:00Z'))).toBe(false);
    expect(N.isQuiet(london, null, at('2027-01-12T20:00:00Z'))).toBe(true);
    expect(N.isQuiet(london, null, at('2027-01-13T07:59:00Z'))).toBe(true);
    expect(N.isQuiet(london, null, at('2027-01-13T08:00:00Z'))).toBe(false);
    const tokyo = { reminder_timezone: 'Asia/Tokyo', quiet_hours: NIGHT };
    expect(N.isQuiet(tokyo, null, at('2027-01-12T12:00:00Z'))).toBe(true); // 21:00 in Tokyo
    const lunch = { quiet_hours: { enabled: true, start: '12:00', end: '13:00', weekends: false } };
    expect(N.isQuiet(lunch, null, at('2027-01-12T12:30:00Z'))).toBe(true);
    expect(N.isQuiet(lunch, null, at('2027-01-12T13:30:00Z'))).toBe(false);
    const weekend = { quiet_hours: { ...NIGHT, weekends: true } };
    expect(N.isQuiet(weekend, null, at('2027-01-16T14:00:00Z'))).toBe(true); // Saturday afternoon
    expect(N.isQuiet({ quiet_hours: NIGHT }, null, at('2027-01-16T14:00:00Z'))).toBe(false);
  });
  it('cleans junk, treats an empty window as off, and falls back to the workspace default', () => {
    expect(N.cleanQuiet({ enabled: true, start: '25:00', end: 'x' })).toEqual({ enabled: true, start: '20:00', end: '08:00', weekends: false });
    expect(N.cleanQuiet({ enabled: true, start: '09:00', end: '09:00' }).enabled).toBe(false);
    expect(N.cleanQuiet({ enabled: true, start: '09:00', end: '09:00', weekends: true }).enabled).toBe(true);
    const policy = { defaults: { quiet: NIGHT } };
    expect(N.quietOf({}, policy)).toEqual(NIGHT);
    expect(N.quietOf({ quiet_hours: { enabled: false } }, policy).enabled).toBe(false);
    expect(N.usesDefaults({ quiet_hours: NIGHT })).toBe(false);
    expect(N.quietLabel(NIGHT)).toBe('20:00–08:00');
    expect(N.quietLabel({ ...NIGHT, weekends: true })).toBe('20:00–08:00, and all weekend');
    expect(N.digestDue({ email_delivery: 'daily', quiet_hours: { ...NIGHT, end: '09:30' } }, at('2027-01-12T09:00:00Z'))).toBeNull();
    expect(N.digestDue({ email_delivery: 'daily', quiet_hours: { ...NIGHT, end: '09:30' } }, at('2027-01-12T09:45:00Z'))).toBe('2027-01-12');
  });
});

describe('sending during quiet hours', () => {
  it('saves emails and skips push, keeps the inbox, and never holds invitations', async () => {
    const w = world();
    const v = createECDH('prime256v1'); v.generateKeys();
    const vapid = { publicKey: v.getPublicKey().toString('base64url'), signingKey: await importVapidKey(v.getPublicKey().toString('base64url'), v.getPrivateKey().toString('base64url')), subject: APP };
    const ua = createECDH('prime256v1'); ua.generateKeys();
    w.tables.PushSubscription!.set('d1', { id: 'd1', tenant_id: 'ws1', user_email: 'ada@example.com', endpoint: 'https://fcm.googleapis.com/fcm/send/a', p256dh: ua.getPublicKey().toString('base64url'), auth: Buffer.alloc(16, 2).toString('base64url') });
    const pushed: string[] = [];
    const night = at('2027-01-12T22:00:00Z');
    const r = await w.notify('mention', ['ada@example.com', 'kofi@example.com'], night, { vapid, pushFetch: async (u: string) => { pushed.push(u); return { status: 201 }; } });
    expect(r).toMatchObject({ sent: 1, pushed: 0, inboxed: 2, quieted: 2 }); // Ada's push and email
    expect(pushed).toEqual([]);
    expect(w.sent.map((m) => m.to)).toEqual(['kofi@example.com']);
    expect(w.tables.Membership!.get('m1')).toMatchObject({ quiet_pending: true, quiet_pending_since: new Date(night - 1000).toISOString() });
    await w.notify('invitation', ['new@example.com'], night);
    expect(w.sent.map((m) => m.to)).toEqual(['kofi@example.com', 'new@example.com']);
  });
  it('sends one "while you were away" email once quiet hours end, with only what is still unread', async () => {
    const w = world();
    await w.notify('mention', ['ada@example.com'], at('2027-01-12T21:00:00Z'));
    await w.notify('assignment', ['ada@example.com'], at('2027-01-12T23:00:00Z'));
    await w.notify('reply', ['ada@example.com'], at('2027-01-13T06:00:00Z'));
    const assignment = [...w.tables.InboxItem!.values()].find((i) => i.kind === 'assignment')!;
    w.tables.InboxItem!.set(assignment.id, { ...assignment, read: true }); // read on her phone overnight
    expect(await w.catchUp(at('2027-01-13T07:45:00Z'))).toMatchObject({ waiting: 1, emails: 0 });
    expect(await w.catchUp(at('2027-01-13T08:05:00Z'))).toMatchObject({ emails: 1 });
    expect(w.sent).toHaveLength(1);
    expect(w.sent[0]).toMatchObject({ to: 'ada@example.com', subject: 'While you were away: 2 updates from Golden Touch' });
    expect(w.sent[0]!.text).toContain('Lena mentioned you');
    expect(w.sent[0]!.text).toContain('Lena replied');
    expect(w.sent[0]!.text).not.toContain('assigned');
    expect(w.sent[0]!.text).toContain('you have quiet hours');
    expect(w.tables.Membership!.get('m1')).toMatchObject({ quiet_pending: false, quiet_pending_since: null });
    expect(await w.catchUp(at('2027-01-13T08:20:00Z'))).toMatchObject({ emails: 0 });
    expect(w.sent).toHaveLength(1);
  });
  it('sends nothing if everything was read, and retries a failed email up to three times', async () => {
    const w = world();
    await w.notify('mention', ['ada@example.com'], at('2027-01-12T21:00:00Z'));
    for (const i of w.tables.InboxItem!.values()) w.tables.InboxItem!.set(i.id, { ...i, read: true });
    expect(await w.catchUp(at('2027-01-13T08:05:00Z'))).toMatchObject({ emails: 0, cleared: 1 });
    expect(w.sent).toHaveLength(0);
    await w.notify('reply', ['ada@example.com'], at('2027-01-13T21:00:00Z'));
    w.setFailing(true);
    for (const t of ['08:00', '08:15', '08:30', '08:45']) await w.catchUp(at(`2027-01-14T${t}:00Z`));
    expect([...w.tables.EmailNotification!.values()].filter((e) => e.status === 'failed')).toHaveLength(3);
    expect(w.tables.Membership!.get('m1')!.quiet_pending).toBe(false);
  });
  it('applies the workspace default quiet hours to members without their own', async () => {
    const w = world({ defaults: { quiet: NIGHT } });
    const r = await w.notify('mention', ['kofi@example.com'], at('2027-01-12T22:00:00Z'));
    expect(r).toMatchObject({ sent: 0, quieted: 1 });
  });
  it('holds due-date reminders until quiet hours end', async () => {
    const w = world();
    w.tables.Membership!.set('m1', { ...w.tables.Membership!.get('m1')!, quiet_hours: { ...NIGHT, end: '09:00' } });
    w.tables.Task!.set('t1', { id: 't1', tenant_id: 'ws1', project_id: 'p1', title: 'Captions', status: 'open', assignee_email: 'ada@example.com', due_date: '2027-01-13' });
    const sweep = (now: number) => runReminderSweep({ entities: w.entities, send: w.send, appUrl: APP, now, vapid: null });
    expect(await sweep(at('2027-01-13T08:15:00Z'))).toMatchObject({ people: 0 });
    expect(await sweep(at('2027-01-13T09:00:00Z'))).toMatchObject({ people: 1, emails: 1 });
  });
});
