/** Automatic escalation rules (src/lib/escalation.js, escalation.server.js). */
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript module from the Base44 app
import * as E from '../../../src/lib/escalation.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import * as N from '../../../src/lib/notify.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { runEscalationSweep } from '../../../src/lib/escalation.server.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { escalationPreview } from '../../../src/lib/escalation-preview.server.js';

type Rec = Record<string, any>;
const APP = 'https://studio.example.com';
const at = (iso: string) => Date.parse(iso);
const NOW = at('2027-03-10T12:00:00Z'); // 12:00 in London: nobody's quiet hours

const overdue = { id: 'rule0001', name: 'Overdue tasks', enabled: true, trigger: 'task_overdue', after: 2, notify: { owners: true, admins: true, creator: false, members: [] } };
const unassigned = { id: 'rule0002', name: '', enabled: true, trigger: 'task_unassigned', after: 1, notify: { owners: false, admins: false, creator: true, members: ['lena@example.com'] } };

function world(rules: Rec[] = [overdue, unassigned]) {
  const tables: Record<string, Map<string, Rec>> = { Workspace: new Map(), Membership: new Map(), EmailNotification: new Map(), PushSubscription: new Map(), InboxItem: new Map(), Task: new Map(), Project: new Map(), EscalationEvent: new Map() };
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
    create: async (d: Rec) => { n += 1; const r = { id: `${name}-${n}`, created_date: new Date(NOW - 1e9 + n).toISOString(), ...d }; tables[name]!.set(r.id, r); return r; },
    filter: async (q: Rec) => [...tables[name]!.values()].filter((r) => match(r, q)).reverse(),
  });
  const entities = Object.fromEntries(Object.keys(tables).map((k) => [k, entity(k)]));
  tables.Workspace!.set('ws1', { id: 'ws1', name: 'Golden Touch', status: 'active', escalations_on: true, escalation_rules: { rules } });
  tables.Project!.set('p1', { id: 'p1', tenant_id: 'ws1', name: 'Spring', status: 'in_production' });
  tables.Project!.set('p2', { id: 'p2', tenant_id: 'ws1', name: 'Old', status: 'archived' });
  const member = (id: string, email: string, o: Rec = {}) => tables.Membership!.set(id, { id, tenant_id: 'ws1', user_email: email, status: 'active', role: 'editor', reminder_timezone: 'Europe/London', ...o });
  member('m1', 'owner@example.com', { role: 'owner' });
  member('m2', 'admin@example.com', { role: 'admin', email_delivery: 'daily' });
  member('m3', 'kofi@example.com');
  member('m4', 'lena@example.com');
  member('m5', 'gone@example.com', { status: 'revoked', role: 'admin' });
  const task = (id: string, o: Rec) => tables.Task!.set(id, { id, tenant_id: 'ws1', project_id: 'p1', title: `Task ${id}`, status: 'open', created_by_email: 'kofi@example.com', ...o });
  const sent: Rec[] = [];
  const send = async (m: Rec) => { sent.push(m); };
  const sweep = (now = NOW) => runEscalationSweep({ entities, send, appUrl: APP, now, vapid: null });
  return { tables, entities, sent, task, sweep };
}

describe('rules', () => {
  it('cleans rules, keeping limits and dropping junk', () => {
    const r = E.cleanRules({ rules: [{ ...overdue, after: 99, name: '  Late   ones ', notify: { owners: 'yes', admins: true, members: ['Lena@Example.com', 'lena@example.com', 'not-an-email'] } }, { id: 'x', trigger: 'task_overdue' }, { id: 'rule0003', trigger: 'nope' }] });
    expect(r).toEqual([{ id: 'rule0001', name: 'Late ones', enabled: true, trigger: 'task_overdue', after: 30, notify: { owners: false, admins: true, creator: false, members: ['lena@example.com'] } }]);
    expect(E.cleanRules(null)).toEqual([]);
  });
  it('explains what is wrong with a rule', () => {
    const p = E.checkRules([{ ...overdue, after: 0, notify: { owners: false, admins: false, creator: false, members: [] } }, { ...unassigned, notify: { ...unassigned.notify, members: ['gone@example.com'] } }], ['owner@example.com', 'lena@example.com']);
    expect(p.rule0001).toEqual(['Choose between 1 and 30 days overdue.', 'Choose who to notify.']);
    expect(p.rule0002[0]).toContain('no longer an active member');
    expect(E.checkRules([overdue, overdue]).rule0001).toContain('This rule is listed twice.');
    expect(E.checkRules([overdue, unassigned], ['lena@example.com'])).toEqual({});
  });
  it('matches overdue assigned tasks and soon-due unassigned ones, once per due date', () => {
    const today = '2027-03-10';
    expect(E.ruleMatch(overdue, { status: 'open', assignee_email: 'k@x.co', due_date: '2027-03-08' }, today)).toEqual({ key: 'rule0001:2027-03-08', late: 2 });
    expect(E.ruleMatch(overdue, { status: 'open', assignee_email: 'k@x.co', due_date: '2027-03-09' }, today)).toBeNull();
    expect(E.ruleMatch(overdue, { status: 'done', assignee_email: 'k@x.co', due_date: '2027-03-01' }, today)).toBeNull();
    expect(E.ruleMatch(overdue, { status: 'open', due_date: '2027-03-01' }, today)).toBeNull();
    expect(E.ruleMatch(overdue, { status: 'open', assignee_email: 'k@x.co', due_date: '2027-03-01', escalations_sent: ['rule0001:2027-03-01'] }, today)).toBeNull();
    expect(E.ruleMatch(overdue, { status: 'open', assignee_email: 'k@x.co', due_date: '2026-12-01' }, today)).toBeNull(); // old backlog left alone
    expect(E.ruleMatch(unassigned, { status: 'in_progress', due_date: '2027-03-11' }, today)?.late).toBe(-1);
    expect(E.ruleMatch(unassigned, { status: 'open', due_date: '2027-03-12' }, today)).toBeNull();
    expect(E.ruleMatch(unassigned, { status: 'open', due_date: '2027-03-12', assignee_email: 'k@x.co' }, today)).toBeNull();
    expect(E.ruleMatch({ ...overdue, enabled: false }, { status: 'open', assignee_email: 'k@x.co', due_date: '2027-03-01' }, today)).toBeNull();
  });
  it('describes rules in plain words', () => {
    expect(E.describeRule(overdue)).toBe('When an assigned task is 2 days overdue, notify owners and admins.');
    expect(E.describeRule(unassigned)).toBe('When a task is due within 1 day and no one is assigned, notify the task\'s creator and 1 person.');
    expect(E.lateLabel(3)).toBe('3 days overdue');
    expect(E.lateLabel(-2)).toBe('Due in 2 days');
  });
});

describe('escalation sweep', () => {
  it('notifies the people each rule names, once per task and due date, never the assignee', async () => {
    const w = world();
    w.task('t1', { assignee_email: 'owner@example.com', due_date: '2027-03-07' }); // overdue 3 days, assigned to the owner
    w.task('t2', { assignee_email: 'kofi@example.com', due_date: '2027-03-08' }); // overdue 2 days
    w.task('t3', { due_date: '2027-03-11' }); // nobody assigned, due tomorrow
    w.task('t4', { assignee_email: 'kofi@example.com', due_date: '2027-03-01', project_id: 'p2' }); // archived project
    const s = await w.sweep();
    expect(s).toMatchObject({ workspaces: 1, tasks: 3, people: 4 });
    const to = (e: string): Rec[] => w.sent.filter((m) => m.to === e);
    const first = (e: string): Rec => to(e)[0]!;
    // The owner hears about t2 only (t1 is their own task); the admin is on a daily summary but escalations come at once.
    expect(to('owner@example.com')).toHaveLength(1);
    expect(first('owner@example.com').subject).toBe('Escalation: "Task t2" (2 days overdue)');
    expect(first('admin@example.com').subject).toBe('2 tasks in Golden Touch need attention');
    expect(first('admin@example.com').text).toContain('3 days overdue · Spring · assigned to owner@example.com · rule: Overdue tasks');
    expect(first('kofi@example.com').text).toContain('Due tomorrow · Spring · no one assigned');
    expect(to('lena@example.com')).toHaveLength(1);
    expect(w.sent.some((m) => m.to === 'gone@example.com')).toBe(false);
    expect(w.sent.some((m) => /Task t4/.test(m.text))).toBe(false);
    expect([...w.tables.InboxItem!.values()].filter((i) => i.kind === 'escalation')).toHaveLength(4);
    expect(w.tables.Task!.get('t2')!.escalations_sent).toEqual(['rule0001:2027-03-08']);
    // A later sweep doesn't repeat; moving the due date starts the rule again.
    await w.sweep(NOW + 9e5);
    expect(w.sent).toHaveLength(4);
    w.tables.Task!.set('t2', { ...w.tables.Task!.get('t2')!, due_date: '2027-03-06' });
    await w.sweep(NOW + 18e5);
    expect(w.sent.length).toBe(6); // owner and admin hear about t2 again
  });
  it('respects members\' own choices and quiet hours, and skips workspaces without rules on', async () => {
    const w = world();
    w.task('t2', { assignee_email: 'kofi@example.com', due_date: '2027-03-08' });
    w.tables.Membership!.set('m1', { ...w.tables.Membership!.get('m1')!, email_prefs: { escalation: false } });
    w.tables.Membership!.set('m2', { ...w.tables.Membership!.get('m2')!, quiet_hours: { enabled: true, start: '09:00', end: '17:00' } });
    await w.sweep();
    expect(w.sent).toHaveLength(0); // owner turned escalations off; admin is in quiet hours (saved for later)
    expect([...w.tables.InboxItem!.values()].filter((i) => i.kind === 'escalation')).toHaveLength(2); // both still see it in the inbox
    expect(w.tables.Membership!.get('m2')!.quiet_pending).toBe(true);
    const off = world([{ ...overdue, enabled: false }]);
    off.task('t2', { assignee_email: 'kofi@example.com', due_date: '2027-03-08' });
    expect((await off.sweep()).workspaces).toBe(0);
    off.tables.Workspace!.set('ws1', { ...off.tables.Workspace!.get('ws1')!, escalations_on: false, escalation_rules: { rules: [overdue] } });
    expect((await off.sweep()).workspaces).toBe(0);
  });
  it('marks a task whose rule reaches nobody, so it isn\'t checked again', async () => {
    const w = world([{ ...overdue, notify: { owners: false, admins: false, creator: true, members: [] } }]);
    w.task('t2', { assignee_email: 'kofi@example.com', due_date: '2027-03-08' }); // created by kofi, who is the assignee
    const s = await w.sweep();
    expect(s.people).toBe(0);
    expect(w.tables.Task!.get('t2')!.escalations_sent).toEqual(['rule0001:2027-03-08']);
  });
  it('previews counts only', async () => {
    const w = world();
    w.task('t2', { assignee_email: 'kofi@example.com', due_date: '2027-03-08' });
    w.task('t3', { due_date: '2027-03-10' });
    const members = [...w.tables.Membership!.values()].filter((m) => m.status === 'active');
    const counts = await escalationPreview({ entities: w.entities, workspace: { id: 'ws1' }, rules: E.cleanRules({ rules: [overdue, { ...unassigned, enabled: false }] }), members, now: NOW });
    expect(counts).toEqual({ rule0001: { tasks: 1, people: 2, nobody: 0 }, rule0002: { tasks: 1, people: 2, nobody: 0 } });
    expect(JSON.stringify(counts)).not.toMatch(/@/);
  });
});

describe('escalation kind', () => {
  it('is a notification kind people can turn off, never held for a summary, with push text', () => {
    expect(N.EMAIL_KINDS.escalation.label).toBe('Escalations');
    expect(N.heldForDigest({ email_delivery: 'daily' }, 'escalation')).toBe(false);
    expect(N.heldForDigest({ email_delivery: 'weekly' }, 'escalation')).toBe(false);
    const p = N.renderPush('escalation', { tenantId: 'ws1', ref: 'r', items: [{ title: 'Captions', detail: '3 days overdue', projectId: 'p1' }] });
    expect(p).toEqual({ title: 'Escalation: Captions', body: 'Captions: 3 days overdue', url: '/w/ws1/projects/p1?tab=tasks', tag: 'escalation-r' });
    const e = N.renderEmail('escalation', { tenantId: 'ws1', workspaceName: 'GT', items: Array.from({ length: 25 }, (_, i) => ({ title: `T${i}`, detail: '2 days overdue', projectName: 'P' })) }, { appUrl: APP });
    expect(e.text).toContain('…and 5 more');
    expect(e.text).toContain('Open your inbox: https://studio.example.com/w/ws1/inbox');
  });
});
