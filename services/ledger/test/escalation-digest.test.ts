/** Escalation summary emails (src/lib/escalation-digest.js, escalation-digest.server.js, unsubscribe). */
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript module from the Base44 app
import * as D from '../../../src/lib/escalation-digest.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { runEscalationDigests, previewEscalationDigestEmail } from '../../../src/lib/escalation-digest.server.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { handleUnsubscribe } from '../../../src/lib/unsubscribe-page.server.js';

type Rec = Record<string, any>;
const APP = 'https://studio.example.com';
const MON = Date.parse('2027-03-08T09:00:00Z'); // Monday, 09:00 in London
const rule = { id: 'rule0001', name: 'Overdue tasks', enabled: true, trigger: 'task_overdue', after: 2, notify: { owners: true, admins: true, creator: false, members: [] } };

function world() {
  const tables: Record<string, Map<string, Rec>> = { Workspace: new Map(), Membership: new Map(), EmailNotification: new Map(), Task: new Map(), EscalationEvent: new Map() };
  let n = 0;
  const match = (r: Rec, q: Rec) => Object.entries(q).every(([k, v]) => {
    if (v && typeof v === 'object' && !Array.isArray(v)) return (!('$in' in v) || v.$in.includes(r[k])) && (!('$gte' in v) || r[k] >= v.$gte) && (!('$lte' in v) || r[k] <= v.$lte) && (!('$lt' in v) || r[k] < v.$lt);
    return r[k] === v;
  });
  const entity = (name: string) => ({
    get: async (id: string) => { const r = tables[name]!.get(id); if (!r) throw new Error('not found'); return r; },
    update: async (id: string, c: Rec) => { const r = { ...tables[name]!.get(id), ...c }; tables[name]!.set(id, r); return r; },
    delete: async (id: string) => { tables[name]!.delete(id); },
    create: async (d: Rec) => { n += 1; const r = { id: `${name}-${n}`, created_date: new Date(MON - 1e6 + n).toISOString(), ...d }; tables[name]!.set(r.id, r); return r; },
    filter: async (q: Rec) => [...tables[name]!.values()].filter((r) => match(r, q)).reverse(),
  });
  const entities = Object.fromEntries(Object.keys(tables).map((k) => [k, entity(k)]));
  tables.Workspace!.set('ws1', { id: 'ws1', name: 'Golden Touch', status: 'active', escalation_rules: { rules: [rule] } });
  const member = (id: string, email: string, o: Rec = {}) => tables.Membership!.set(id, { id, tenant_id: 'ws1', user_email: email, status: 'active', role: 'admin', reminder_timezone: 'Europe/London', ...o });
  member('m1', 'owner@example.com', { role: 'owner', escalation_digest: 'daily' });
  member('m2', 'admin@example.com', { escalation_digest: 'weekly' });
  member('m3', 'editor@example.com', { role: 'editor', escalation_digest: 'daily' }); // no longer an admin
  member('m4', 'off@example.com');
  const ev = (id: string, at: string, o: Rec = {}) => tables.EscalationEvent!.set(id, { id, tenant_id: 'ws1', rule_id: 'rule0001', rule_name: 'Overdue tasks', trigger: 'task_overdue', task_id: id, task_title: `Task ${id}`, project_id: 'p1', project_name: 'Spring', due_date: '2027-03-01', days_late: 2, assigned: true, notified: 2, inboxed: 2, emailed: 1, pushed: 0, waiting: 0, turned_off: 0, failed: 0, created_date: at, ...o });
  ev('a', '2027-03-07T12:00:00Z'); // yesterday: in the daily summary
  ev('b', '2027-03-03T12:00:00Z', { days_late: 1 }); // this week, still open
  ev('c', '2027-03-07T13:00:00Z', { notified: 0, inboxed: 0, emailed: 0 });
  tables.Task!.set('a', { id: 'a', tenant_id: 'ws1', status: 'done', completed_at: '2027-03-07T15:00:00Z', due_date: '2027-03-01' });
  tables.Task!.set('b', { id: 'b', tenant_id: 'ws1', status: 'open', assignee_email: 'kofi@example.com', due_date: '2027-03-01' });
  tables.Task!.set('c', { id: 'c', tenant_id: 'ws1', status: 'open', due_date: '2027-03-01' });
  const sent: Rec[] = [];
  let failing = false;
  const send = async (m: Rec) => { if (failing) throw new Error('mail down for owner@example.com'); sent.push(m); };
  return { tables, entities, sent, send, setFailing: (v: boolean) => { failing = v; } };
}

describe('when it goes', () => {
  it('goes after 8:00 local time to owners and admins who chose it, weekly on Mondays, once a day', () => {
    const owner = { status: 'active', role: 'owner', escalation_digest: 'daily', reminder_timezone: 'Europe/London' };
    expect(D.escalationDigestDue(owner, null, Date.parse('2027-03-09T07:30:00Z'))).toBeNull();
    expect(D.escalationDigestDue(owner, null, Date.parse('2027-03-09T08:30:00Z'))).toBe('2027-03-09');
    expect(D.escalationDigestDue({ ...owner, escalation_digest_last_date: '2027-03-09' }, null, Date.parse('2027-03-09T08:30:00Z'))).toBeNull();
    expect(D.escalationDigestDue({ ...owner, escalation_digest: 'weekly' }, null, Date.parse('2027-03-09T08:30:00Z'))).toBeNull(); // Tuesday
    expect(D.escalationDigestDue({ ...owner, escalation_digest: 'weekly' }, null, MON)).toBe('2027-03-08');
    expect(D.escalationDigestDue({ ...owner, role: 'editor' }, null, MON)).toBeNull();
    expect(D.escalationDigestDue({ ...owner, escalation_digest: undefined }, null, MON)).toBeNull();
    expect(D.escalationDigestDue(owner, { email: false }, MON)).toBeNull();
    expect(D.escalationDigestDue({ ...owner, quiet_hours: { enabled: true, start: '08:00', end: '12:00' } }, null, MON)).toBeNull();
  });
  it('covers from the last summary, never more than one period back', () => {
    expect(D.digestSince({ escalation_digest: 'daily' }, MON)).toBe('2027-03-07T09:00:00.000Z');
    expect(D.digestSince({ escalation_digest: 'weekly', escalation_digest_last_at: '2027-03-05T10:00:00.000Z' }, MON)).toBe('2027-03-05T10:00:00.000Z');
    expect(D.digestSince({ escalation_digest: 'daily', escalation_digest_last_at: '2027-01-01T00:00:00.000Z' }, MON)).toBe('2027-03-07T09:00:00.000Z');
  });
});

describe('sending', () => {
  it('sends each chosen summary once, with new escalations and still-open tasks', async () => {
    const w = world();
    const s = await runEscalationDigests({ entities: w.entities, send: w.send, appUrl: APP, now: MON });
    expect(s).toEqual({ due: 2, emails: 2, empty: 0, failed: 0 });
    const daily = w.sent.find((m) => m.to === 'owner@example.com')!;
    expect(daily.subject).toBe('Daily escalation summary for Golden Touch: 2 new, 2 still open');
    expect(daily.text).toContain('flagged 2 tasks (2 escalations). 1 has been done or assigned since, and 1 reached nobody. 2 escalated tasks are still open:');
    expect(daily.text).toContain('• Task b\n  7 days overdue · Spring\n• Task c\n  7 days overdue · Spring · no one assigned');
    expect(daily.text).toContain('Open the escalation history: https://studio.example.com/w/ws1/escalation-history');
    expect(daily.text).toContain('?kind=escalation_digest');
    expect(daily.text).not.toContain('kofi@example.com');
    const weekly = w.sent.find((m) => m.to === 'admin@example.com')!;
    expect(weekly.subject).toBe('Weekly escalation summary for Golden Touch: 3 new, 2 still open');
    expect(w.sent.some((m) => m.to === 'editor@example.com' || m.to === 'off@example.com')).toBe(false);
    expect([...w.tables.EmailNotification!.values()].filter((r) => r.kind === 'escalation_digest' && r.status === 'sent')).toHaveLength(2);
    expect(w.tables.Membership!.get('m1')!.escalation_digest_last_date).toBe('2027-03-08');
    await runEscalationDigests({ entities: w.entities, send: w.send, appUrl: APP, now: MON + 9e5 });
    expect(w.sent).toHaveLength(2);
  });
  it('skips when there is nothing to report, and retries a failed send a few times', async () => {
    const w = world();
    for (const id of ['a', 'b', 'c']) w.tables.Task!.set(id, { id, tenant_id: 'ws1', status: 'done', completed_at: '2027-03-01T00:00:00Z' });
    for (const e of w.tables.EscalationEvent!.values()) e.created_date = '2027-02-20T00:00:00Z';
    const s = await runEscalationDigests({ entities: w.entities, send: w.send, appUrl: APP, now: MON });
    expect(s).toMatchObject({ emails: 0, empty: 2 });
    const f = world();
    f.setFailing(true);
    for (let i = 0; i < 4; i++) await runEscalationDigests({ entities: f.entities, send: f.send, appUrl: APP, now: MON + i * 9e5 });
    const failed = [...f.tables.EmailNotification!.values()].filter((r) => r.recipient_email === 'owner@example.com' && r.status === 'failed');
    expect(failed).toHaveLength(3);
    expect(failed[0]!.error).toBe('mail down for [address]');
  });
  it('previews what would go now, or says there is nothing to report', async () => {
    const w = world();
    const p = await previewEscalationDigestEmail({ entities: w.entities, workspace: w.tables.Workspace!.get('ws1'), membership: w.tables.Membership!.get('m1'), appUrl: APP, period: 'weekly', now: MON });
    expect(p.subject).toBe('Weekly escalation summary for Golden Touch: 3 new, 2 still open');
    expect(p.html).toContain('pointer-events:none');
    const e = world();
    e.tables.EscalationEvent!.clear();
    expect(await previewEscalationDigestEmail({ entities: e.entities, workspace: e.tables.Workspace!.get('ws1'), membership: e.tables.Membership!.get('m1'), appUrl: APP, period: 'daily', now: MON })).toEqual({ empty: true });
  });
});

describe('unsubscribing', () => {
  it('turns off the escalation summary from its own link, and "all" turns it off too', async () => {
    const w = world();
    w.tables.Membership!.set('m1', { ...w.tables.Membership!.get('m1')!, email_unsubscribe_token: 'tok1' });
    const page = await handleUnsubscribe({ method: 'GET', token: 'tok1', search: new URLSearchParams('kind=escalation_digest'), deps: { entities: w.entities } });
    expect(page.body).toContain('Stop escalation summary emails');
    await handleUnsubscribe({ method: 'POST', token: 'tok1', form: new URLSearchParams('kind=escalation_digest'), deps: { entities: w.entities } });
    expect(w.tables.Membership!.get('m1')!.escalation_digest).toBe('off');
    expect(w.tables.Membership!.get('m1')!.email_prefs).toBeUndefined();
    w.tables.Membership!.set('m1', { ...w.tables.Membership!.get('m1')!, escalation_digest: 'daily' });
    await handleUnsubscribe({ method: 'POST', token: 'tok1', form: new URLSearchParams('kind=all'), deps: { entities: w.entities } });
    expect(w.tables.Membership!.get('m1')!.escalation_digest).toBe('off');
  });
});
