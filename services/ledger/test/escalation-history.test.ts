/** Escalation history (src/lib/escalation-history.js, the events the sweep records). */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript module from the Base44 app
import * as H from '../../../src/lib/escalation-history.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { runEscalationSweep, pruneEscalationEvents } from '../../../src/lib/escalation.server.js';

type Rec = Record<string, any>;
const NOW = Date.parse('2027-03-10T12:00:00Z');
const rule = { id: 'rule0001', name: 'Overdue tasks', enabled: true, trigger: 'task_overdue', after: 2, notify: { owners: true, admins: true, creator: false, members: [] } };

function world() {
  const tables: Record<string, Map<string, Rec>> = { Workspace: new Map(), Membership: new Map(), EmailNotification: new Map(), PushSubscription: new Map(), InboxItem: new Map(), Task: new Map(), Project: new Map(), EscalationEvent: new Map() };
  let n = 0;
  const match = (r: Rec, q: Rec) => Object.entries(q).every(([k, v]) => {
    if (v && typeof v === 'object' && !Array.isArray(v)) return (!('$in' in v) || v.$in.includes(r[k])) && (!('$gte' in v) || r[k] >= v.$gte) && (!('$lte' in v) || r[k] <= v.$lte) && (!('$lt' in v) || r[k] < v.$lt);
    return r[k] === v;
  });
  const entity = (name: string) => ({
    get: async (id: string) => { const r = tables[name]!.get(id); if (!r) throw new Error('not found'); return r; },
    update: async (id: string, c: Rec) => { const r = { ...tables[name]!.get(id), ...c }; tables[name]!.set(id, r); return r; },
    delete: async (id: string) => { tables[name]!.delete(id); },
    create: async (d: Rec) => { n += 1; const r = { id: `${name}-${n}`, created_date: new Date(NOW + n).toISOString(), ...d }; tables[name]!.set(r.id, r); return r; },
    filter: async (q: Rec) => [...tables[name]!.values()].filter((r) => match(r, q)).reverse(),
  });
  const entities = Object.fromEntries(Object.keys(tables).map((k) => [k, entity(k)]));
  tables.Workspace!.set('ws1', { id: 'ws1', name: 'Golden Touch', status: 'active', escalations_on: true, escalation_rules: { rules: [rule] } });
  tables.Project!.set('p1', { id: 'p1', tenant_id: 'ws1', name: 'Spring', status: 'in_production' });
  const member = (id: string, email: string, o: Rec = {}) => tables.Membership!.set(id, { id, tenant_id: 'ws1', user_email: email, status: 'active', role: 'editor', reminder_timezone: 'Europe/London', ...o });
  member('m1', 'owner@example.com', { role: 'owner' });
  member('m2', 'admin@example.com', { role: 'admin', quiet_hours: { enabled: true, start: '09:00', end: '17:00' } });
  member('m3', 'kofi@example.com');
  const sent: Rec[] = [];
  return { tables, entities, sent, send: async (m: Rec) => { sent.push(m); } };
}

describe('recording', () => {
  it('records one event per rule and task, with delivery counts and no names', async () => {
    const w = world();
    w.tables.Task!.set('t1', { id: 't1', tenant_id: 'ws1', project_id: 'p1', title: 'Captions', status: 'open', assignee_email: 'kofi@example.com', due_date: '2027-03-07' });
    await runEscalationSweep({ entities: w.entities, send: w.send, appUrl: 'https://studio.example.com', now: NOW, vapid: null });
    const events = [...w.tables.EscalationEvent!.values()];
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ tenant_id: 'ws1', rule_id: 'rule0001', rule_name: 'Overdue tasks', trigger: 'task_overdue', after: 2, task_id: 't1', task_title: 'Captions', project_name: 'Spring', due_date: '2027-03-07', days_late: 3, assigned: true, notified: 2, inboxed: 2, emailed: 1, pushed: 0, waiting: 1, failed: 0 });
    expect(JSON.stringify(events)).not.toMatch(/@/);
  });
  it('removes history older than a year', async () => {
    const w = world();
    w.tables.EscalationEvent!.set('old', { id: 'old', tenant_id: 'ws1', created_date: '2026-01-01T00:00:00Z' });
    w.tables.EscalationEvent!.set('new', { id: 'new', tenant_id: 'ws1', created_date: '2027-01-01T00:00:00Z' });
    expect(await pruneEscalationEvents(w.entities, NOW)).toBe(1);
    expect([...w.tables.EscalationEvent!.keys()]).toEqual(['new']);
  });
  it('the delivery log accepts escalation records', () => {
    expect(readFileSync(new URL('../../../base44/entities/EmailNotification.jsonc', import.meta.url), 'utf8')).toContain('"escalation"');
  });
});

describe('history', () => {
  const ev = (id: string, o: Rec): Rec => ({ id, tenant_id: 'ws1', rule_id: 'rule0001', rule_name: 'Old name', trigger: 'task_overdue', task_id: id, task_title: `Task ${id}`, project_id: 'p1', project_name: 'Spring', due_date: '2027-03-01', days_late: 2, assigned: true, notified: 2, inboxed: 2, emailed: 1, pushed: 1, waiting: 0, turned_off: 0, failed: 0, created_date: '2027-03-03T10:00:00Z', ...o });
  it('says where each task stands now and sums it up per rule', () => {
    const events = [
      ev('a', {}),
      ev('b', { failed: 1 }),
      ev('c', { assigned: false, trigger: 'task_unassigned', rule_id: 'gone0001', rule_name: 'Nobody assigned', days_late: -1 }),
      ev('d', { notified: 0, inboxed: 0, emailed: 0, pushed: 0 }),
      ev('e', {}),
    ];
    const tasks = new Map<string, Rec>([
      ['a', { id: 'a', status: 'done', completed_at: '2027-03-03T13:00:00Z', due_date: '2027-03-01' }],
      ['b', { id: 'b', status: 'open', due_date: '2027-03-01' }],
      ['c', { id: 'c', status: 'open', assignee_email: 'k@x.co', due_date: '2027-03-01' }],
      ['d', { id: 'd', status: 'open', due_date: '2027-03-09' }],
    ]);
    const h = H.escalationHistory({ events, tasks, rules: [{ ...rule, name: 'Overdue tasks' }] });
    expect(h.rows.map((r: Rec) => r.status)).toEqual(['done', 'open', 'assigned', 'rescheduled', 'gone']);
    expect(h.rows[0]).toMatchObject({ ruleName: 'Overdue tasks', doneAfterMinutes: 180, late: '2 days overdue' });
    expect(h.rows[2]).toMatchObject({ ruleName: 'Nobody assigned', ruleDeleted: true, late: 'Due tomorrow' });
    expect(h.summary).toEqual({ escalations: 5, tasks: 5, notified: 8, nobody: 1, resolved: 2, open: 1, failed: 1, medianDone: '3 h' });
    expect(h.byRule).toEqual([
      { ruleId: 'rule0001', name: 'Overdue tasks', deleted: false, trigger: 'task_overdue', fired: 4, resolved: 1, nobody: 1, medianDone: '3 h' },
      { ruleId: 'gone0001', name: 'Nobody assigned', deleted: true, trigger: 'task_unassigned', fired: 1, resolved: 1, nobody: 0, medianDone: '—' },
    ]);
  });
  it('downloads as CSV with formulas defused and no addresses', () => {
    const h = H.escalationHistory({ events: [ev('a', { task_title: '=HYPERLINK("x")' })], tasks: new Map([['a', { id: 'a', status: 'done', completed_at: '2027-03-04T10:00:00Z' }]]) });
    const csv = H.historyCsv(h.rows);
    expect(csv.startsWith('\uFEFF"Date (UTC)"')).toBe(true);
    expect(csv).toContain('"\'=HYPERLINK(""x"")"');
    expect(csv).toContain('"Done 24 h later"');
    expect(csv).not.toMatch(/@/);
  });
});
