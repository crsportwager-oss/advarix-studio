/** Snoozing one comment thread (notify.js, notify.server.js, inbox.server.js). */
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript module from the Base44 app
import * as N from '../../../src/lib/notify.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { runQuietCatchUp } from '../../../src/lib/digest.server.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { sendNotifications } from '../../../src/lib/notify.server.js';

type Rec = Record<string, any>;
const APP = 'https://studio.example.com';
const at = (iso: string) => Date.parse(iso);

function world() {
  const tables: Record<string, Map<string, Rec>> = { Workspace: new Map(), Membership: new Map(), EmailNotification: new Map(), PushSubscription: new Map(), InboxItem: new Map() };
  let n = 0;
  const match = (r: Rec, q: Rec) => Object.entries(q).every(([k, v]) => (v && typeof v === 'object' && !Array.isArray(v) ? (!('$in' in v) || v.$in.includes(r[k])) : r[k] === v));
  const entity = (name: string) => ({
    get: async (id: string) => { const r = tables[name]!.get(id); if (!r) throw new Error('not found'); return r; },
    update: async (id: string, c: Rec) => { const r = { ...tables[name]!.get(id), ...c }; tables[name]!.set(id, r); return r; },
    create: async (d: Rec) => { n += 1; const r = { id: `${name}-${n}`, created_date: new Date(at('2027-01-01T00:00:00Z') + n).toISOString(), ...d }; tables[name]!.set(r.id, r); return r; },
    filter: async (q: Rec) => [...tables[name]!.values()].filter((r) => match(r, q)).sort((a, b) => String(b.last_at ?? b.created_date).localeCompare(String(a.last_at ?? a.created_date))),
  });
  const entities = Object.fromEntries(Object.keys(tables).map((k) => [k, entity(k)]));
  tables.Workspace!.set('ws1', { id: 'ws1', name: 'Golden Touch', status: 'active' });
  tables.Membership!.set('m1', { id: 'm1', tenant_id: 'ws1', user_email: 'ada@example.com', status: 'active', role: 'editor', reminder_timezone: 'Europe/London' });
  const sent: Rec[] = [];
  const send = async (m: Rec) => { sent.push(m); };
  const notify = (kind: string, ref: string, now: number) => sendNotifications({ entities, send, vapid: null, tenantId: 'ws1', kind, recipients: ['ada@example.com'], actorEmail: 'kofi@example.com', ref, appUrl: APP, now, data: { projectId: 'p1', projectName: 'Spring', actorName: 'Kofi', body: 'Thoughts?', commentId: `c-${now}` } });
  const snooze = (thread: string, until: string | null, now: number) => tables.Membership!.set('m1', { ...tables.Membership!.get('m1')!, thread_snoozes: N.withSnooze(tables.Membership!.get('m1')!.thread_snoozes, thread, until, now) });
  return { tables, entities, sent, send, notify, snooze, inbox: () => [...tables.InboxItem!.values()] };
}

describe('snooze rules', () => {
  it('works out when a snooze ends, including tomorrow morning in the member\'s time zone', () => {
    const now = at('2027-01-12T15:30:00Z');
    expect(N.snoozeUntil('hour', now)).toBe('2027-01-12T16:30:00.000Z');
    expect(N.snoozeUntil('week', now)).toBe('2027-01-19T15:30:00.000Z');
    expect(N.snoozeUntil('forever', now)).toBe('forever');
    expect(N.snoozeUntil('tomorrow', now, 'Europe/London')).toBe('2027-01-13T08:00:00.000Z');
    expect(N.snoozeUntil('tomorrow', now, 'America/New_York')).toBe('2027-01-13T13:00:00.000Z');
    expect(N.snoozeUntil('tomorrow', at('2027-01-12T20:00:00Z'), 'Asia/Tokyo')).toBe('2027-01-13T23:00:00.000Z'); // already the 13th in Tokyo
    expect(N.snoozeUntil('tomorrow', at('2027-03-13T12:00:00Z'), 'America/New_York')).toBe('2027-03-14T12:00:00.000Z'); // clocks go forward that night
    expect(N.snoozeUntil('junk', now)).toBeNull();
  });
  it('knows whether a thread is snoozed, drops ended snoozes and keeps the list short', () => {
    const now = at('2027-01-12T12:00:00Z');
    let s = N.withSnooze(null, 't1', '2027-01-12T13:00:00.000Z', now);
    s = N.withSnooze(s, 't2', 'forever', now);
    expect(N.threadSnoozedUntil({ thread_snoozes: s }, 't1', now)).toBe('2027-01-12T13:00:00.000Z');
    expect(N.threadSnoozedUntil({ thread_snoozes: s }, 't1', at('2027-01-12T13:00:00Z'))).toBeNull();
    expect(N.threadSnoozedUntil({ thread_snoozes: s }, 't2', at('2030-01-01T00:00:00Z'))).toBe('forever');
    expect(N.threadSnoozedUntil({ thread_snoozes: s }, 't3', now)).toBeNull();
    expect(Object.keys(N.withSnooze(s, 't3', null, at('2027-01-12T14:00:00Z')))).toEqual(['t2']);
    expect(Object.keys(N.withSnooze(s, 't1', null, now))).toEqual(['t2']);
    let many: Rec = {};
    for (let i = 0; i < 130; i += 1) many = N.withSnooze(many, `t${i}`, 'forever', now);
    expect(Object.keys(many)).toHaveLength(N.MAX_SNOOZES);
    expect(many.t129).toBe('forever');
    expect(many.t0).toBeUndefined();
  });
});

describe('sending with a snoozed thread', () => {
  it('sends replies from a snoozed thread to the inbox only, already read, and leaves other threads and mentions alone', async () => {
    const w = world();
    const now = at('2027-01-12T12:00:00Z');
    w.snooze('t1', 'forever', now);
    expect(await w.notify('reply', 't1', now)).toMatchObject({ sent: 0, inboxed: 1, snoozed: 1 });
    expect(await w.notify('reply', 't1', now + 6e4)).toMatchObject({ sent: 0, snoozed: 1 });
    const quiet = w.inbox().filter((i) => i.ref_id === 't1');
    expect(quiet).toHaveLength(1); // folded into one item
    expect(quiet[0]).toMatchObject({ read: true, count: 2 });
    expect(await w.notify('reply', 't2', now)).toMatchObject({ sent: 1, snoozed: 0 });
    expect(await w.notify('mention', 'c-77', now)).toMatchObject({ sent: 1, snoozed: 0 });
    expect(w.sent.map((m) => m.subject).join(' | ')).not.toContain('replied in t1');
  });
  it('keeps an already unread item unread, and notifies again once the snooze ends', async () => {
    const w = world();
    const now = at('2027-01-12T12:00:00Z');
    await w.notify('reply', 't1', now); // before snoozing: unread, emailed
    w.snooze('t1', '2027-01-12T13:00:00.000Z', now);
    await w.notify('reply', 't1', now + 6e4);
    expect(w.inbox().filter((i) => i.ref_id === 't1')).toEqual([expect.objectContaining({ read: false, count: 2 })]);
    expect(w.sent).toHaveLength(1);
    expect(await w.notify('reply', 't1', at('2027-01-12T13:30:00Z'))).toMatchObject({ sent: 1, snoozed: 0 });
  });
  it('leaves snoozed replies out of the quiet-hours catch-up email', async () => {
    const w = world();
    w.tables.Membership!.set('m1', { ...w.tables.Membership!.get('m1')!, quiet_hours: { enabled: true, start: '20:00', end: '08:00', weekends: false } });
    const night = at('2027-01-12T22:00:00Z');
    w.snooze('t1', 'forever', night);
    await w.notify('reply', 't1', night);
    await w.notify('reply', 't2', night + 6e4);
    await runQuietCatchUp({ entities: w.entities, send: w.send, appUrl: APP, now: at('2027-01-13T08:05:00Z') });
    expect(w.sent).toHaveLength(1);
    expect(w.sent[0]!.subject).toBe('While you were away: 1 update from Golden Touch');
  });
});
