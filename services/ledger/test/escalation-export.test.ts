/** Escalation exports (src/lib/escalation-export.js). */
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript module from the Base44 app
import * as X from '../../../src/lib/escalation-export.js';

type Rec = Record<string, any>;
const NOW = Date.parse('2027-03-10T12:00:00Z');
const ev = (id: string, at: string, o: Rec = {}): Rec => ({ id, tenant_id: 'ws1', rule_id: 'rule0001', rule_name: 'Old', trigger: 'task_overdue', task_id: id, task_title: `Task ${id}`, project_id: 'p1', project_name: 'Spring', due_date: '2027-03-01', days_late: 2, assigned: true, notified: 2, inboxed: 2, emailed: 1, pushed: 1, waiting: 0, turned_off: 0, failed: 0, created_date: at, ...o });
const rules = [
  { id: 'rule0001', name: 'Overdue tasks', enabled: true, trigger: 'task_overdue', after: 2, notify: { owners: true, admins: false, creator: false, members: ['lena@example.com', 'kofi@example.com'] } },
  { id: 'rule0002', name: '', enabled: false, trigger: 'task_unassigned', after: 1, notify: { owners: false, admins: true, creator: true, members: [] } },
];
const events = [
  ev('a', '2027-03-10T09:00:00Z'),
  ev('b', '2027-03-08T09:00:00Z', { trigger: 'task_unassigned', rule_id: 'rule0002', assigned: false, days_late: -1, notified: 0, inboxed: 0, emailed: 0, pushed: 0, task_title: '=SUM(A1)' }),
];
const tasks = new Map<string, Rec>([['a', { id: 'a', status: 'done', completed_at: '2027-03-10T11:00:00Z' }]]);

describe('export span', () => {
  it('accepts presets and custom dates within the last year', () => {
    expect(X.exportSpan({ days: 30 }, NOW)).toMatchObject({ from: '2027-02-09', to: '2027-03-10', since: '2027-02-09T00:00:00.000Z', label: 'Last 30 days' });
    expect(X.exportSpan({ from: '2027-03-01', to: '2027-03-05' }, NOW)).toEqual({ from: '2027-03-01', to: '2027-03-05', since: '2027-03-01T00:00:00.000Z', until: '2027-03-06T00:00:00.000Z', label: '2027-03-01 to 2027-03-05' });
    expect(X.exportSpan({ days: 7 }, NOW).error).toBe('Choose a range.');
    expect(X.exportSpan({ from: '2027-03-05', to: '2027-03-01' }, NOW).error).toContain('after the end date');
    expect(X.exportSpan({ from: '2027-03-01', to: '2027-03-11' }, NOW).error).toContain('future');
    expect(X.exportSpan({ from: '2026-01-01', to: '2027-03-01' }, NOW).error).toContain('kept for a year');
    expect(X.exportSpan({ from: 'soon', to: '2027-03-01' }, NOW).error).toContain('start and end date');
  });
});

describe('export rows and files', () => {
  const span = X.exportSpan({ from: '2027-03-07', to: '2027-03-10' }, NOW);
  it('lists every escalation with where the task stands now', () => {
    const rows = X.exportRows('events', { events, tasks, rules, span });
    expect(rows[0]).toEqual({ date_utc: '2027-03-10 09:00', rule: 'Overdue tasks', when: 'A task is overdue', task: 'Task a', project: 'Spring', how_late: '2 days overdue', people_named: 2, inbox: 2, email: 1, push: 1, held: 0, turned_off: 0, failed: 0, now: 'Done 2 h later' });
    expect(rows[1]).toMatchObject({ rule: 'Old', how_late: 'Due tomorrow', now: 'Task deleted' });
  });
  it('sums each day in the range, including empty days', () => {
    const rows = X.exportRows('daily', { events, tasks, rules, span });
    expect(rows.map((r: Rec) => r.date)).toEqual(['2027-03-10', '2027-03-09', '2027-03-08', '2027-03-07']);
    expect(rows[0]).toMatchObject({ escalations: 1, overdue: 1, people_named: 2, done_or_assigned_since: 1 });
    expect(rows[2]).toMatchObject({ escalations: 1, no_one_assigned: 1, reached_nobody: 1 });
    expect(rows[1].escalations).toBe(0);
  });
  it('summarises by rule, and lists current rules without naming people', () => {
    expect(X.exportRows('rules', { events, tasks, rules, span })).toEqual([
      { rule: 'Old', deleted: 'No', when: 'A task due soon has no one assigned', escalations: 1, done_or_assigned_since: 0, share_done_or_assigned: '0%', typical_time_to_done: '—', reached_nobody: 1 },
      { rule: 'Overdue tasks', deleted: 'No', when: 'A task is overdue', escalations: 1, done_or_assigned_since: 1, share_done_or_assigned: '100%', typical_time_to_done: '2 h', reached_nobody: 0 },
    ]);
    const settings = X.exportRows('settings', { rules });
    expect(settings[0]).toMatchObject({ rule: 'Overdue tasks', on: 'Yes', days: 2, owners: 'Yes', specific_people: 2 });
    expect(settings[1]).toMatchObject({ rule: 'Rule 2', on: 'No', admins: 'Yes', creator: 'Yes', specific_people: 0 });
    expect(JSON.stringify(settings)).not.toMatch(/@/);
  });
  it('writes CSV with readable headings and formulas defused, or JSON with the range', () => {
    const rows = X.exportRows('events', { events, tasks, rules, span });
    const csv = X.exportFile('events', 'csv', rows, { workspaceName: 'Golden Touch', span, now: NOW });
    expect(csv.startsWith('\uFEFF"Date (UTC)","Rule","When","Task"')).toBe(true);
    expect(csv).toContain('"\'=SUM(A1)"');
    expect(csv).not.toMatch(/@/);
    const json = JSON.parse(X.exportFile('events', 'json', rows, { workspaceName: 'Golden Touch', span, truncated: true, now: NOW }));
    expect(json).toMatchObject({ workspace: 'Golden Touch', export: 'Every escalation', from: '2027-03-07', to: '2027-03-10', truncated: true });
    expect(json.rows).toHaveLength(2);
    expect(JSON.parse(X.exportFile('settings', 'json', [], { workspaceName: 'GT', span: null, now: NOW }))).not.toHaveProperty('from');
    expect(X.exportFile('daily', 'csv', [], { workspaceName: 'GT', span, now: NOW })).toBe('\uFEFF"No rows"');
  });
});
