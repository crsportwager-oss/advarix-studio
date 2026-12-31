/** Daily and weekly summary emails (src/lib/notify.js, digest.server.js). */
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript module from the Base44 app
import * as N from '../../../src/lib/notify.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { runDigestSweep } from '../../../src/lib/digest.server.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { sendNotifications } from '../../../src/lib/notify.server.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { runReminderSweep } from '../../../src/lib/reminders.server.js';

type Rec = Record<string, any>;
const APP = 'https://studio.example.com';
const at = (iso: string) => Date.parse(iso);

function world() {
  const tables: Record<string, Map<string, Rec>> = { Workspace: new Map(), Membership: new Map(), EmailNotification: new Map(), PushSubscription: new Map(), InboxItem: new Map(), Task: new Map(), Project: new Map() };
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
    create: async (d: Rec) => { n += 1; const r = { id: `${name}-${n}`, created_date: new Date(at('2027-01-01T00:00:00Z') + n).toISOString(), ...d }; tables[name]!.set(r.id, r); return r; },
    filter: async (q: Rec) => [...tables[name]!.values()].filter((r) => match(r, q)).reverse(),
  });
  const entities = Object.fromEntries(Object.keys(tables).map((k) => [k, entity(k)]));
  tables.Workspace!.set('ws1', { id: 'ws1', name: 'Golden Touch', status: 'active' });
  tables.Project!.set('p1', { id: 'p1', tenant_id: 'ws1', name: 'Spring', status: 'in_production' });
  const member = (id: string, email: string, o: Rec = {}) => tables.Membership!.set(id, { id, tenant_id: 'ws1', user_email: email, status: 'active', role: 'editor', reminder_timezone: 'Europe/London', ...o });
  member('m1', 'ada@example.com', { email_delivery: 'daily' });
  member('m2', 'kofi@example.com');
  member('m3', 'lena@example.com');
  const sent: Rec[] = [];
  let failing = false;
  const send = async (m: Rec) => { if (failing) throw new Error('mail down for ada@example.com'); sent.push(m); };
  const notify = (kind: string, to: string, now: number, data: Rec = {}) => sendNotifications({ entities, send, vapid: null, tenantId: 'ws1', kind, recipients: [to], ref: `${kind}-${now}`, appUrl: APP, now, data: { projectId: 'p1', projectName: 'Spring', actorName: 'Kofi', body: 'Have a look', taskTitle: 'Retouch', ...data } });
  const sweep = (now: number) => runDigestSweep({ entities, send, appUrl: APP, now });
  return { tables, entities, sent, notify, sweep, send, setFailing: (v: boolean) => { failing = v; } };
}

describe('summary rules', () => {
  it('holds emails only for members on a summary, and keeps due-date reminders daily for weekly members', () => {
    expect(N.heldForDigest({}, 'mention')).toBe(false);
    expect(N.heldForDigest({ email_delivery: 'daily' }, 'mention')).toBe(true);
    expect(N.heldForDigest({ email_delivery: 'daily' }, 'due_reminder')).toBe(true);
    expect(N.heldForDigest({ email_delivery: 'weekly' }, 'reply')).toBe(true);
    expect(N.heldForDigest({ email_delivery: 'weekly' }, 'due_reminder')).toBe(false);
    expect(N.heldForDigest({ email_delivery: 'daily' }, 'invitation')).toBe(false);
    expect(N.heldForDigest({ email_delivery: 'nonsense' }, 'mention')).toBe(false);
  });
  it('is due once a day after 8:00 local time, and on Mondays for weekly', () => {
    const daily = { email_delivery: 'daily', reminder_timezone: 'Asia/Tokyo' };
    expect(N.digestDue(daily, at('2027-01-10T22:30:00Z'))).toBeNull(); // 07:30 on the 11th in Tokyo
    expect(N.digestDue(daily, at('2027-01-10T23:30:00Z'))).toBe('2027-01-11');
    expect(N.digestDue({ ...daily, digest_last_date: '2027-01-11' }, at('2027-01-11T05:00:00Z'))).toBeNull();
    const weekly = { email_delivery: 'weekly' };
    expect(N.digestDue(weekly, at('2027-01-10T09:00:00Z'))).toBeNull(); // Sunday
    expect(N.digestDue(weekly, at('2027-01-11T09:00:00Z'))).toBe('2027-01-11'); // Monday
    expect(N.digestDue({}, at('2027-01-11T09:00:00Z'))).toBeNull();
  });
  it('the summary email lists items, says how many more, and escapes what people typed', () => {
    const e = N.renderEmail('digest', { tenantId: 'ws1', workspaceName: 'Golden Touch', period: 'daily', items: [{ title: 'Kofi mentioned you', body: 'Spring: <b>hi</b>' }], more: 4 }, { appUrl: APP, unsubscribeUrl: `${APP}/api/public-routes/email/t?kind=all` });
    expect(e.subject).toBe('Your daily summary from Golden Touch: 5 updates');
    expect(e.text).toContain('• Kofi mentioned you\n  Spring: <b>hi</b>');
    expect(e.text).toContain('…and 4 more in your inbox');
    expect(e.text).toContain(`Open your inbox: ${APP}/w/ws1/inbox`);
    expect(e.text).toContain('you chose a daily summary');
    expect(e.html).toContain('&lt;b&gt;hi&lt;/b&gt;');
    expect(e.html).not.toContain('<b>hi</b>');
    expect(N.renderEmail('digest', { tenantId: 'ws1', period: 'weekly', items: [{ title: 'A' }] }).subject).toBe('Your weekly summary from your workspace: 1 update');
  });
});

describe('summary sweep', () => {
  it('holds a daily member\'s emails, then sends one summary of what is unread, once a day', async () => {
    const w = world();
    const r = await w.notify('mention', 'ada@example.com', at('2027-01-10T15:00:00Z'));
    expect(r).toMatchObject({ sent: 0, digested: 1, inboxed: 1 });
    await w.notify('assignment', 'ada@example.com', at('2027-01-10T16:00:00Z'));
    await w.notify('mention', 'lena@example.com', at('2027-01-10T16:00:00Z')); // instant: emailed now
    expect(w.sent.map((m) => m.to)).toEqual(['lena@example.com']);
    // Ada reads the assignment before the summary.
    const assignment = [...w.tables.InboxItem!.values()].find((i) => i.kind === 'assignment')!;
    w.tables.InboxItem!.set(assignment.id, { ...assignment, read: true });

    expect(await w.sweep(at('2027-01-11T07:30:00Z'))).toMatchObject({ due: 0 });
    expect(await w.sweep(at('2027-01-11T08:10:00Z'))).toMatchObject({ due: 1, emails: 1 });
    const mail = w.sent[1]!;
    expect(mail).toMatchObject({ to: 'ada@example.com', subject: 'Your daily summary from Golden Touch: 1 update' });
    expect(mail.text).toContain('• Kofi mentioned you\n  Spring: Have a look');
    expect(mail.text).not.toContain('assigned');
    expect(mail.text).toMatch(/\/api\/public-routes\/email\/[A-Za-z0-9_-]{43}\?kind=all/);
    expect(w.tables.Membership!.get('m1')).toMatchObject({ digest_last_date: '2027-01-11', digest_last_at: '2027-01-11T08:10:00.000Z' });

    expect(await w.sweep(at('2027-01-11T08:25:00Z'))).toMatchObject({ due: 0 });
    // Next day: only what arrived since, still unread.
    await w.notify('reply', 'ada@example.com', at('2027-01-11T12:00:00Z'));
    await w.sweep(at('2027-01-12T08:05:00Z'));
    expect(w.sent).toHaveLength(3);
    expect(w.sent[2]!.text).toContain('Kofi replied');
    expect(w.sent[2]!.text).not.toContain('mentioned');
  });
  it('sends nothing when nothing is new, and leaves out kinds the member turned off', async () => {
    const w = world();
    w.tables.Membership!.set('m1', { ...w.tables.Membership!.get('m1')!, email_prefs: { mention: false } });
    await w.notify('mention', 'ada@example.com', at('2027-01-10T15:00:00Z'));
    expect(await w.sweep(at('2027-01-11T09:00:00Z'))).toMatchObject({ due: 1, emails: 0, empty: 1 });
    expect(w.sent).toHaveLength(0);
    expect(w.tables.Membership!.get('m1')!.digest_last_date).toBe('2027-01-11');
  });
  it('sends weekly summaries on Monday only', async () => {
    const w = world();
    w.tables.Membership!.set('m1', { ...w.tables.Membership!.get('m1')!, email_delivery: 'instant' });
    w.tables.Membership!.set('m2', { ...w.tables.Membership!.get('m2')!, email_delivery: 'weekly' });
    await w.notify('mention', 'kofi@example.com', at('2027-01-08T15:00:00Z'), { actorName: 'Ada' });
    expect(await w.sweep(at('2027-01-10T09:00:00Z'))).toMatchObject({ due: 0 }); // Sunday
    expect(await w.sweep(at('2027-01-11T09:00:00Z'))).toMatchObject({ due: 1, emails: 1 }); // Monday
    expect(w.sent[0]!.subject).toBe('Your weekly summary from Golden Touch: 1 update');
  });
  it('retries a failed summary, gives up for the day after three failures, and skips closed workspaces', async () => {
    const w = world();
    await w.notify('mention', 'ada@example.com', at('2027-01-10T15:00:00Z'));
    w.setFailing(true);
    for (const t of ['08:00', '08:15', '08:30', '08:45']) await w.sweep(at(`2027-01-11T${t}:00Z`));
    const failures = [...w.tables.EmailNotification!.values()].filter((e) => e.kind === 'digest' && e.status === 'failed');
    expect(failures).toHaveLength(3);
    expect(failures[0]!.error).toBe('mail down for [address]');
    expect(w.tables.Membership!.get('m1')!.digest_last_date).toBe('2027-01-11');
    // Next day it works, and still includes the item that couldn't be sent.
    w.setFailing(false);
    await w.sweep(at('2027-01-12T08:00:00Z'));
    expect(w.sent).toHaveLength(1);
    expect(w.sent[0]!.text).toContain('Kofi mentioned you');
    w.tables.Workspace!.set('ws1', { id: 'ws1', name: 'Golden Touch', status: 'closed' });
    await w.notify('reply', 'ada@example.com', at('2027-01-12T12:00:00Z'));
    await w.sweep(at('2027-01-13T08:00:00Z'));
    expect(w.sent).toHaveLength(1);
  });
  it('puts a daily member\'s due-date reminder in the summary sent the same morning', async () => {
    const w = world();
    w.tables.Task!.set('t1', { id: 't1', tenant_id: 'ws1', project_id: 'p1', title: 'Captions', status: 'open', assignee_email: 'ada@example.com', due_date: '2027-01-11' });
    const now = at('2027-01-11T08:05:00Z');
    const reminders = await runReminderSweep({ entities: w.entities, send: w.send, appUrl: APP, now, vapid: null });
    expect(reminders).toMatchObject({ emails: 0, inboxed: 1 });
    expect(w.tables.Task!.get('t1')!.reminders_sent).toEqual(['2027-01-11:today']);
    await w.sweep(now);
    expect(w.sent).toHaveLength(1);
    expect(w.sent[0]!.text).toContain('• Due today\n  Captions');
  });
});
