/** Workspace data export (src/lib/workspace-export.js). */
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript module from the Base44 app
import { EXPORT_TABLES, cleanRecord, workspaceExportFile } from '../../../src/lib/workspace-export.js';

type Rec = Record<string, any>;
const ws = { id: 'ws1', name: 'Golden Touch', status: 'active', escalation_rules: { rules: [] }, created_date: '2026-01-01T00:00:00Z', secret_thing: 'x' };
const empty = () => Object.fromEntries(Object.keys(EXPORT_TABLES).map((t) => [t, { items: [] as Rec[], more: false }]));

describe('workspace export', () => {
  it('covers every workspace table, apart from personal notification data', () => {
    const dir = '../../base44/entities';
    const scoped = readdirSync(dir).filter((f) => f.endsWith('.jsonc')).map((f) => f.replace('.jsonc', ''))
      .filter((e) => readFileSync(`${dir}/${e}.jsonc`, 'utf8').includes('"tenant_id"'));
    const exported = new Set(Object.values(EXPORT_TABLES).map((t: any) => t.entity));
    const personal = ['InboxItem', 'EmailNotification', 'PushSubscription'];
    expect(scoped.filter((e) => !exported.has(e) && !personal.includes(e))).toEqual([]);
    for (const e of exported) expect(scoped).toContain(e);
  });

  it('never exports secrets, storage keys or personal notification settings', () => {
    expect(cleanRecord('review_links', { id: 'r1', tenant_id: 'ws1', title: 'Spring', token_hash: 'h', token_hint: 'ab', password_hash: 'p', password_salt: 's', failed_attempts: 2 }))
      .toEqual({ id: 'r1', title: 'Spring', has_password: true });
    expect(cleanRecord('members', { id: 'm1', tenant_id: 'ws1', user_email: 'ama@example.com', role: 'admin', email_unsubscribe_token: 't', quiet_hours: {}, reminder_timezone: 'Europe/London', email_prefs: {} }))
      .toEqual({ id: 'm1', user_email: 'ama@example.com', role: 'admin' });
    expect(cleanRecord('assets', { id: 'a1', tenant_id: 'ws1', name: 'Hero', storage_key: 'k/1' })).toEqual({ id: 'a1', name: 'Hero' });
    expect(cleanRecord('generations', { id: 'g1', tenant_id: 'ws1', prompt: 'a jar', idempotency_key: 'i' })).toEqual({ id: 'g1', prompt: 'a jar' });
    expect(cleanRecord('nope', { id: 'x' })).toBeNull();
  });

  it("builds one file with only this workspace's records, counts and truncation notes", () => {
    const tables = empty();
    tables.projects = { items: [{ id: 'p1', tenant_id: 'ws1', name: 'Spring' }, { id: 'p9', tenant_id: 'ws2', name: 'Not ours' }], more: false };
    tables.activity = { items: [{ id: 'e1', tenant_id: 'ws1', action: 'project.create' }], more: true };
    const f = workspaceExportFile({ workspace: ws, tables, now: Date.parse('2027-03-08T09:00:00Z'), exportedBy: 'owner@example.com' });
    const json = JSON.parse(f.text);
    expect(json).toMatchObject({ export: 'advarix-workspace-data', version: 1, generated_at: '2027-03-08T09:00:00.000Z', exported_by: 'owner@example.com', truncated: ['Activity log'] });
    expect(json.workspace).toEqual({ id: 'ws1', name: 'Golden Touch', status: 'active', escalation_rules: { rules: [] }, created_date: '2026-01-01T00:00:00Z' });
    expect(json.tables.projects).toEqual([{ id: 'p1', name: 'Spring' }]);
    expect(json.counts).toMatchObject({ projects: 1, activity: 1, tasks: 0 });
    expect(Object.keys(json.tables)).toEqual(Object.keys(EXPORT_TABLES));
    expect(f.rows).toBe(2);
    expect(json.not_included.length).toBeGreaterThan(2);
    expect(f.text).not.toContain('tenant_id');
  });
});
