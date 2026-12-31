/** Escalation analytics (src/lib/escalation-analytics.js). */
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript module from the Base44 app
import * as A from '../../../src/lib/escalation-analytics.js';

type Rec = Record<string, any>;
const NOW = Date.parse('2027-03-10T12:00:00Z');
const ev = (id: string, at: string, o: Rec = {}): Rec => ({ id, tenant_id: 'ws1', rule_id: 'rule0001', trigger: 'task_overdue', task_id: id, project_id: 'p1', project_name: 'Spring', due_date: '2027-03-01', days_late: 2, assigned: true, notified: 2, inboxed: 2, emailed: 1, pushed: 1, waiting: 0, turned_off: 0, failed: 0, created_date: at, ...o });

describe('escalation analytics', () => {
  const events = [
    // This week (7-day range: Mar 4–10)
    ev('a', '2027-03-10T09:00:00Z'),
    ev('b', '2027-03-09T09:00:00Z', { days_late: 4, failed: 1 }),
    ev('c', '2027-03-09T10:00:00Z', { trigger: 'task_unassigned', assigned: false, days_late: -1, project_id: 'p2', project_name: 'Holiday', turned_off: 1, emailed: 0 }),
    ev('d', '2027-03-05T10:00:00Z', { notified: 0, inboxed: 0, emailed: 0, pushed: 0 }),
    ev('a2', '2027-03-06T10:00:00Z', { task_id: 'a', rule_id: 'rule0002' }), // same task again
    // The week before (Feb 25 – Mar 3)
    ev('p1', '2027-03-01T10:00:00Z'),
    ev('p2', '2027-02-26T10:00:00Z'),
    // Older than both: ignored
    ev('old', '2027-02-01T10:00:00Z'),
  ];
  const tasks = new Map<string, Rec>([
    ['a', { id: 'a', status: 'done', completed_at: '2027-03-10T11:00:00Z', due_date: '2027-03-01' }], // 2 h after a, 4 days after a2
    ['b', { id: 'b', status: 'open', due_date: '2027-03-01' }],
    ['c', { id: 'c', status: 'open', assignee_email: 'k@x.co', due_date: '2027-03-01' }],
    ['p1', { id: 'p1', status: 'done', completed_at: '2027-03-02T10:00:00Z', due_date: '2027-03-01' }],
    ['p2', { id: 'p2', status: 'open', due_date: '2027-03-01' }],
  ]);
  const a = A.escalationAnalytics({ events, tasks, days: 7, now: NOW });

  it('totals the range and compares it with the one before', () => {
    expect(a.totals).toEqual({
      escalations: 5, previous: 2, change: 150,
      resolvedRate: 60, previousResolvedRate: 50,
      medianDoneMinutes: 2970, previousMedianDoneMinutes: 1440,
      tasks: 4, repeatTasks: 1, nobody: 1, failed: 1, named: 8, averageDaysLate: 2.5, notDoneYet: 3,
    });
  });
  it('counts per day by kind of rule, over every day in the range', () => {
    expect(a.daily).toHaveLength(7);
    expect(a.daily[0]).toEqual({ date: '2027-03-04', task_overdue: 0, task_unassigned: 0 });
    expect(a.daily.find((d: Rec) => d.date === '2027-03-09')).toEqual({ date: '2027-03-09', task_overdue: 1, task_unassigned: 1 });
  });
  it('buckets time to done, and breaks down by rule kind, project and reach', () => {
    expect(a.timeToDone.map((b: Rec) => b.count)).toEqual([0, 1, 0, 0, 1, 0]);
    expect(a.byTrigger).toEqual([
      { key: 'task_overdue', label: 'A task is overdue', short: 'Overdue', escalations: 4, resolved: 2, resolvedRate: 50, medianDoneMinutes: 2970 },
      { key: 'task_unassigned', label: 'A task due soon has no one assigned', short: 'No one assigned', escalations: 1, resolved: 1, resolvedRate: 100, medianDoneMinutes: null },
    ]);
    expect(a.byProject).toEqual([
      { key: 'p1', label: 'Spring', escalations: 4, resolved: 2, resolvedRate: 50 },
      { key: 'p2', label: 'Holiday', escalations: 1, resolved: 1, resolvedRate: 100 },
    ]);
    expect(a.reach.find((r: Rec) => r.key === 'emailed')).toEqual({ key: 'emailed', label: 'By email', count: 3, rate: 38 });
    expect(a.reach.find((r: Rec) => r.key === 'turned_off')!.count).toBe(1);
    expect(JSON.stringify(a)).not.toMatch(/@/);
    // A record claiming more people reached than named can't push a share past 100%.
    const odd = A.escalationAnalytics({ events: [ev('z', '2027-03-10T09:00:00Z', { notified: 1, inboxed: 3 })], tasks: new Map(), days: 7, now: NOW });
    expect(odd.reach[0]).toMatchObject({ count: 1, rate: 100 });
  });
  it('has nothing to compare with when the previous range is empty', () => {
    const b = A.escalationAnalytics({ events: [ev('a', '2027-03-10T09:00:00Z')], tasks: new Map(), days: 7, now: NOW });
    expect(b.totals.change).toBeNull();
    expect(b.totals.previousResolvedRate).toBeNull();
    expect(b.totals.medianDoneMinutes).toBeNull();
    expect(A.change(3, 4)).toBe(-25);
  });
});
