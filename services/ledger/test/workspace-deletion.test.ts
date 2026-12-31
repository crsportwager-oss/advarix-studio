/** Deleting a workspace: 7-day undo, then erase everything but billing records (owner decisions 2026-12-31). */
import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  DELETION_GRACE_DAYS, ERASED_NAME, ERASE_ENTITIES, KEEP_STRIPPED, WORKSPACE_CLEAR, daysLeft, deletionBlocker, deletionDue,
  deletionRequestedEmail, isLiveWorkspace, nameConfirms,
  // @ts-expect-error plain JavaScript module from the Base44 app
} from '../../../src/lib/workspace-deletion.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { runWorkspaceErasure } from '../../../src/lib/workspace-deletion.server.js';

type Rec = Record<string, any>;
const DIR = '../../base44/entities';
const schema = (e: string) => readFileSync(`${DIR}/${e}.jsonc`, 'utf8');
const tenantEntities = readdirSync(DIR).map((f) => f.replace('.jsonc', '')).filter((e) => schema(e).includes('"tenant_id"'));

/** In-memory Base44 entities: filter(query, sort, limit, skip), deleteMany(query), update, get. */
function fakeEntities(seed: Record<string, Rec[]>, opts: { failDeleteMany?: string } = {}) {
  const store: Record<string, Rec[]> = Object.fromEntries(Object.entries(seed).map(([k, v]) => [k, v.map((r) => ({ ...r }))]));
  const matches = (r: Rec, q: Rec) => Object.entries(q).every(([k, v]) => r[k] === v);
  const handler = (name: string) => ({
    filter: async (q: Rec, _sort?: string, limit = 50, skip = 0) => (store[name] ?? []).filter((r) => matches(r, q)).slice(skip, skip + limit).map((r) => ({ ...r })),
    deleteMany: async (q: Rec) => {
      if (Object.values(q).some((v) => v === undefined || v === '')) throw new Error('unsafe query');
      if (opts.failDeleteMany === name) { opts.failDeleteMany = undefined; throw new Error('network'); }
      const before = (store[name] ?? []).length;
      store[name] = (store[name] ?? []).filter((r) => !matches(r, q));
      return { success: true, deleted: before - store[name].length };
    },
    update: async (id: string, patch: Rec) => { const r = (store[name] ?? []).find((x) => x.id === id); Object.assign(r!, patch); return r; },
    get: async (id: string) => (store[name] ?? []).find((x) => x.id === id) ?? null,
  });
  return { store, entities: new Proxy({}, { get: (_t, name: string) => handler(name) }) as Rec };
}

const NOW = new Date('2027-01-10T12:00:00Z');
const T = 'ws_delete_1';
const KEEP = 'ws_keep_22';
function seed(): Record<string, Rec[]> {
  const s: Record<string, Rec[]> = { Workspace: [
    { id: T, name: 'Golden Touch', status: 'deleting', deletion_due_at: '2027-01-09T00:00:00Z', deletion_requested_by: 'owner@golden.example', email_templates: { x: 1 }, notification_policy: { email: true } },
    { id: KEEP, name: 'Other', status: 'active' },
    { id: 'ws_later_33', name: 'Later', status: 'deleting', deletion_due_at: '2027-01-15T00:00:00Z' },
  ] };
  for (const e of ERASE_ENTITIES) s[e] = [{ id: `${e}-1`, tenant_id: T, note: 'x' }, { id: `${e}-2`, tenant_id: T }, { id: `${e}-k`, tenant_id: KEEP }];
  s.CreditPurchase = [{ id: 'cp1', tenant_id: T, buyer_email: 'owner@golden.example', credits: 500, amount_minor: 1000 }, { id: 'cp2', tenant_id: KEEP, buyer_email: 'x@other.example' }];
  s.Subscription = [{ id: 'sub1', tenant_id: T, buyer_email: 'owner@golden.example', canceled_by: 'owner@golden.example', status: 'canceled', plan_name: 'Creator' }];
  return s;
}

describe('workspace deletion rules', () => {
  it('every workspace-owned entity is either erased or kept as a billing record, never both or neither', () => {
    const covered = [...ERASE_ENTITIES, ...Object.keys(KEEP_STRIPPED)];
    expect(new Set(covered).size).toBe(covered.length);
    expect([...covered].sort()).toEqual([...tenantEntities].sort());
    for (const [e, fields] of Object.entries(KEEP_STRIPPED) as [string, string[]][]) for (const f of fields) expect(schema(e), `${e}.${f}`).toContain(`"${f}"`);
    for (const f of WORKSPACE_CLEAR) expect(schema('Workspace'), `Workspace.${f}`).toContain(`"${f}"`);
  });

  it('gives 7 days to undo and counts days left', () => {
    expect(DELETION_GRACE_DAYS).toBe(7);
    expect(deletionDue(new Date('2027-01-01T10:00:00Z'))).toBe('2027-01-08T10:00:00.000Z');
    expect(daysLeft('2027-01-08T10:00:00Z', new Date('2027-01-01T10:00:00Z'))).toBe(7);
    expect(daysLeft('2027-01-08T10:00:00Z', new Date('2027-01-08T09:00:00Z'))).toBe(1);
    expect(daysLeft('2027-01-08T10:00:00Z', new Date('2027-01-09T00:00:00Z'))).toBe(0);
  });

  it('treats deleting and erased workspaces as out of use', () => {
    expect(isLiveWorkspace({ status: 'active' })).toBe(true);
    for (const status of ['closed', 'deleting', 'erased']) expect(isLiveWorkspace({ status })).toBe(false);
    expect(isLiveWorkspace(null)).toBe(false);
  });

  it('needs a plan that still bills to be cancelled first', () => {
    for (const status of ['started', 'pending', 'active']) expect(deletionBlocker({ subscriptions: [{ status, plan_name: 'Pro' }] })).toMatch(/Cancel the Pro plan first/);
    for (const status of ['canceling', 'canceled', 'ended', 'replaced', 'failed']) expect(deletionBlocker({ subscriptions: [{ status }] })).toBeNull();
    expect(deletionBlocker({ subscriptions: [] })).toBeNull();
  });

  it('confirms only with the exact name', () => {
    expect(nameConfirms('Golden Touch', 'Golden Touch')).toBe(true);
    expect(nameConfirms('  Golden Touch ', 'Golden Touch')).toBe(true);
    expect(nameConfirms('golden touch', 'Golden Touch')).toBe(false);
    expect(nameConfirms('', '')).toBe(false);
  });

  it('emails owners when it happens, what is lost, and how to undo, without naming who asked', () => {
    const e = deletionRequestedEmail({ workspaceName: 'Golden Touch', dueAt: '2027-01-08T10:00:00Z', creditsLost: 2240, appUrl: 'https://studio.example.com' });
    expect(e.subject).toBe('Golden Touch will be deleted on Fri, 08 Jan 2027');
    expect(e.text).toContain('2,240 unused credits will be lost');
    expect(e.text).toContain('https://studio.example.com/workspaces');
    expect(e.html).not.toContain('@');
    const none = deletionRequestedEmail({ workspaceName: '<b>x</b>', dueAt: '2027-01-08T10:00:00Z' });
    expect(none.text).not.toContain('credits');
    expect(none.html).toContain('&lt;b&gt;');
    expect(none.html).not.toContain('Restore the workspace</a>');
  });
});

describe('workspace erasure sweep', () => {
  it('erases a due workspace: its records go, billing records stay without emails, the workspace becomes a stub', async () => {
    const { store, entities } = fakeEntities(seed());
    const calls: string[] = [];
    const r = await runWorkspaceErasure({ entities, now: NOW, ledgerOn: true, ledgerApi: { eraseTenant: async (id: string) => { calls.push(id); } } });
    expect(r).toMatchObject({ erased: 1, deleted: ERASE_ENTITIES.length * 2, stripped: 2, waiting: 0, unfinished: 0 });
    expect(calls).toEqual([T]);
    for (const e of ERASE_ENTITIES) {
      expect(store[e]!.filter((x) => x.tenant_id === T)).toEqual([]);
      expect(store[e]!.filter((x) => x.tenant_id === KEEP)).toHaveLength(1);
    }
    expect(store.CreditPurchase!.find((x) => x.id === 'cp1')).toMatchObject({ buyer_email: null, credits: 500, amount_minor: 1000 });
    expect(store.CreditPurchase!.find((x) => x.id === 'cp2')!.buyer_email).toBe('x@other.example');
    expect(store.Subscription![0]).toMatchObject({ buyer_email: null, canceled_by: null, plan_name: 'Creator' });
    const ws = store.Workspace!.find((x) => x.id === T)!;
    expect(ws).toMatchObject({ status: 'erased', name: ERASED_NAME, erased_at: NOW.toISOString(), deletion_requested_by: null, email_templates: null, notification_policy: null });
    expect(JSON.stringify(store.Workspace)).not.toContain('golden.example');
    // Not yet due: untouched.
    expect(store.Workspace!.find((x) => x.id === 'ws_later_33')!.status).toBe('deleting');
  });

  it('skips the ledger when billing was never connected', async () => {
    const { store, entities } = fakeEntities(seed());
    const r = await runWorkspaceErasure({ entities, now: NOW, ledgerOn: false, ledgerApi: { eraseTenant: async () => { throw new Error('should not be called'); } } });
    expect(r.erased).toBe(1);
    expect(store.Workspace!.find((x) => x.id === T)!.status).toBe('erased');
  });

  it('waits, erasing nothing, while the ledger cannot erase yet', async () => {
    const { store, entities } = fakeEntities(seed());
    const r = await runWorkspaceErasure({ entities, now: NOW, ledgerOn: true, ledgerApi: { eraseTenant: async () => { throw Object.assign(new Error('job running'), { code: 'INVALID_STATE_TRANSITION' }); } } });
    expect(r).toMatchObject({ erased: 0, waiting: 1, deleted: 0 });
    expect(store.Comment!.filter((x) => x.tenant_id === T)).toHaveLength(2);
    expect(store.Workspace!.find((x) => x.id === T)!.status).toBe('deleting');
  });

  it('finishes on the next run if a bulk delete fails partway', async () => {
    const opts = { failDeleteMany: 'Asset' };
    const { store, entities } = fakeEntities(seed(), opts);
    const ledgerApi = { eraseTenant: async () => undefined };
    const first = await runWorkspaceErasure({ entities, now: NOW, ledgerOn: true, ledgerApi });
    expect(first).toMatchObject({ erased: 0, unfinished: 1 });
    expect(store.Workspace!.find((x) => x.id === T)!.status).toBe('deleting');
    const second = await runWorkspaceErasure({ entities, now: NOW, ledgerOn: true, ledgerApi });
    expect(second.erased).toBe(1);
    expect(store.Asset!.filter((x) => x.tenant_id === T)).toEqual([]);
  });

  it('never runs a bulk delete without a real workspace id', async () => {
    const s = seed();
    s.Workspace!.push({ id: '', name: 'Broken', status: 'deleting', deletion_due_at: '2027-01-01T00:00:00Z' });
    const { store, entities } = fakeEntities(s);
    const r = await runWorkspaceErasure({ entities, now: NOW, ledgerOn: false });
    expect(r.unfinished).toBe(1);
    expect(store.Comment!.filter((x) => x.tenant_id === KEEP)).toHaveLength(1);
  });
});
