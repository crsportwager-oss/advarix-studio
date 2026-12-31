/** In-app comments and assignments (src/lib/collab.js), Section 39. */
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript module from the Base44 app
import * as C from '../../../src/lib/collab.js';

const members = ['ada@example.com', 'kofi@example.com', 'lena@studio.co.uk'];

describe('mentions', () => {
  it('finds current members only, case-insensitively, once each, in order', () => {
    expect(C.extractMentions('@Kofi@Example.com can you check? cc @ada@example.com and @kofi@example.com.', members)).toEqual(['kofi@example.com', 'ada@example.com']);
    expect(C.extractMentions('ping @lena@studio.co.uk.', members)).toEqual(['lena@studio.co.uk']);
  });
  it('ignores outsiders, typos and bare addresses', () => {
    expect(C.extractMentions('@someone@else.com @ada@exmaple.com write to ada@example.com', members)).toEqual([]);
    expect(C.extractMentions('', members)).toEqual([]);
    expect(C.extractMentions(null, null)).toEqual([]);
  });
  it('caps the number of mentions', () => {
    const many = Array.from({ length: 30 }, (_, i) => `m${i}@x.io`);
    expect(C.extractMentions(many.map((m) => `@${m}`).join(' '), many)).toHaveLength(C.COLLAB.MAX_MENTIONS);
  });
});

describe('checks', () => {
  it('comment bodies', () => {
    expect(C.checkCommentBody('   ')).toEqual(['Write something first.']);
    expect(C.checkCommentBody('x'.repeat(C.COLLAB.MAX_BODY + 1))).toHaveLength(1);
    expect(C.checkCommentBody('Looks good')).toEqual([]);
  });
  it('tasks', () => {
    expect(C.checkTask({ title: 'Retouch', assignee_email: 'kofi@example.com', due_date: '2027-01-15' }, members)).toEqual([]);
    expect(C.checkTask({ title: '' }, members)).toEqual(['Give the task a title.']);
    expect(C.checkTask({ title: 'x', assignee_email: 'outsider@x.com' }, members)).toEqual(["outsider@x.com isn't in this workspace any more. Assign the task to someone else or leave it unassigned."]);
    expect(C.openTasksFor([{ status: 'open', assignee_email: 'Lee@x.com' }, { status: 'in_progress', assignee_email: 'lee@x.com' }, { status: 'done', assignee_email: 'lee@x.com' }, { status: 'open', assignee_email: 'kim@x.com' }], 'lee@x.com')).toBe(2);
    expect(C.checkTask({ title: 'x', due_date: '2027-02-30' }, members)).toEqual(["The due date isn't a real date."]);
    expect(C.checkTask({ title: 'x'.repeat(201), notes: 'y'.repeat(4001) }, members)).toHaveLength(2);
  });
});

describe('rights', () => {
  const task = { assignee_email: 'kofi@example.com' };
  it('tasks: managers do everything, the assignee only moves their own task along', () => {
    expect(C.taskRights(task, 'editor', 'ada@example.com')).toEqual({ edit: true, remove: true, setStatus: true });
    expect(C.taskRights(task, 'reviewer', 'KOFI@example.com')).toEqual({ edit: false, remove: false, setStatus: true });
    expect(C.taskRights(task, 'viewer', 'ada@example.com')).toEqual({ edit: false, remove: false, setStatus: false });
    expect(C.taskRights({ assignee_email: null }, 'viewer', '')).toEqual({ edit: false, remove: false, setStatus: false });
  });
  it('comments: authors edit, authors and owners or admins remove, commenters reply', () => {
    const c = { author_email: 'kofi@example.com' };
    expect(C.commentRights(c, 'reviewer', 'kofi@example.com')).toEqual({ edit: true, remove: true, reply: true, resolve: true });
    expect(C.commentRights(c, 'admin', 'ada@example.com')).toMatchObject({ edit: false, remove: true, resolve: true });
    expect(C.commentRights(c, 'editor', 'ada@example.com')).toMatchObject({ edit: false, remove: false, resolve: true });
    expect(C.commentRights(c, 'viewer', 'ada@example.com')).toEqual({ edit: false, remove: false, reply: false, resolve: false });
    expect(C.commentRights({ ...c, deleted_at: 'x' }, 'owner', 'kofi@example.com')).toMatchObject({ edit: false, remove: false, reply: false });
  });
});

describe('due dates and ordering', () => {
  it('due state compares whole days and ignores finished work', () => {
    expect(C.dueState({ due_date: '2026-12-30', status: 'open' }, '2026-12-31')).toBe('overdue');
    expect(C.dueState({ due_date: '2026-12-31', status: 'in_progress' }, '2026-12-31')).toBe('today');
    expect(C.dueState({ due_date: '2027-01-02', status: 'open' }, '2026-12-31')).toBe('upcoming');
    expect(C.dueState({ due_date: '2026-12-01', status: 'done' }, '2026-12-31')).toBeNull();
    expect(C.dueState({ status: 'open' }, '2026-12-31')).toBeNull();
  });
  it('sorts open work by due date (undated last) and done work newest first', () => {
    const t = (id: string, o: object) => ({ id, created_date: id, status: 'open', ...o });
    const sorted = C.sortTasks([
      t('a', { status: 'done', completed_at: '2026-12-01' }), t('b', {}), t('c', { due_date: '2027-01-05' }),
      t('d', { due_date: '2026-12-20' }), t('e', { status: 'done', completed_at: '2026-12-30' }),
    ]);
    expect(sorted.map((x: { id: string }) => x.id)).toEqual(['d', 'c', 'b', 'e', 'a']);
  });
});

describe('threads', () => {
  const c = (id: string, at: string, o: object = {}) => ({ id, created_date: at, ...o });
  it('groups replies under their thread, keeps placeholders only where replies remain, puts resolved last', () => {
    const threads = C.toThreads([
      c('r2', '2026-12-31T10:05', { parent_id: 't1' }),
      c('t1', '2026-12-31T10:00', { resolved_at: 'x' }),
      c('r1', '2026-12-31T10:01', { parent_id: 't1' }),
      c('t2', '2026-12-31T11:00'),
      c('t3', '2026-12-31T12:00', { deleted_at: 'x' }),
      c('t4', '2026-12-31T13:00', { deleted_at: 'x' }),
      c('r4', '2026-12-31T13:05', { parent_id: 't4' }),
      c('orphan', '2026-12-31T14:00', { parent_id: 'gone' }),
    ]);
    expect(threads.map((t: { id: string }) => t.id)).toEqual(['t2', 't4', 't1']);
    expect(threads[2].replies.map((r: { id: string }) => r.id)).toEqual(['r1', 'r2']);
  });
});
