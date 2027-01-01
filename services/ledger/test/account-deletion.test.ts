/** Deleting your own account (owner decision 2026-12-31): comments go too; billing kept without the email. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript module from the Base44 app
import { DELETED_USER, PERSON_CLEAR, PERSON_DELETE, PERSON_GLOBAL_CLEAR, PERSON_GLOBAL_DELETE, accountBlockers, emailConfirms } from '../../../src/lib/account-deletion.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { eraseAccount, runAccountErasures } from '../../../src/lib/account-deletion.server.js';

type Rec = Record<string, any>;
function fakeEntities(seed: Record<string, Rec[]>) {
  const store: Record<string, Rec[]> = Object.fromEntries(Object.entries(seed).map(([k, v]) => [k, v.map((r) => ({ ...r }))]));
  const matches = (r: Rec, q: Rec) => Object.entries(q).every(([k, v]) => r[k] === v);
  const handler = (name: string) => ({
    filter: async (q: Rec, _s?: string, limit = 50, skip = 0) => (store[name] ?? []).filter((r) => matches(r, q)).slice(skip, skip + limit).map((r) => ({ ...r })),
    deleteMany: async (q: Rec) => {
      if (Object.values(q).some((v) => v === undefined || v === '' || v === null)) throw new Error('unsafe query');
      const before = (store[name] ?? []).length;
      store[name] = (store[name] ?? []).filter((r) => !matches(r, q));
      return { success: true, deleted: before - store[name].length };
    },
    delete: async (id: string) => { store[name] = (store[name] ?? []).filter((r) => r.id !== id); },
    update: async (id: string, patch: Rec) => { const r = (store[name] ?? []).find((x) => x.id === id); Object.assign(r!, patch); return r; },
    get: async (id: string) => (store[name] ?? []).find((x) => x.id === id) ?? null,
  });
  return { store: store as Record<string, Rec[]> & Rec, entities: new Proxy({}, { get: (_t, name: string) => handler(name) }) as Rec };
}

const ME = 'leaver@golden.example';
const OTHER = 'stays@golden.example';
const A = 'ws_aaaaaa';
const B = 'ws_bbbbbb';
function seed(): Record<string, Rec[]> {
  return {
    Workspace: [{ id: A, name: 'A', status: 'active' }, { id: B, name: 'B', status: 'active', deletion_requested_by: ME }],
    Membership: [
      { id: 'm1', tenant_id: A, user_email: ME, role: 'editor', status: 'active' },
      { id: 'm2', tenant_id: A, user_email: OTHER, role: 'owner', status: 'active', invited_by: ME },
      { id: 'm3', tenant_id: B, user_email: ME, role: 'viewer', status: 'active' },
    ],
    Comment: [
      { id: 'c1', tenant_id: A, author_email: ME, author_name: 'Lee', body: 'my thread', mentions: [] },
      { id: 'c2', tenant_id: A, parent_id: 'c1', author_email: OTHER, author_name: 'Sam', body: 'reply', mentions: [ME, 'x@golden.example'] },
      { id: 'c3', tenant_id: A, parent_id: 'c1', author_email: ME, author_name: 'Lee', body: 'my reply', mentions: [] },
      { id: 'c4', tenant_id: B, author_email: ME, author_name: 'Lee', body: 'lonely', mentions: [] },
      { id: 'c5', tenant_id: A, author_email: OTHER, author_name: 'Sam', body: 'resolved', resolved_by: ME, mentions: [] },
    ],
    Task: [{ id: 't1', tenant_id: A, assignee_email: ME, created_by_email: OTHER, title: 'Shoot' }],
    ActivityEvent: [
      { id: 'a1', tenant_id: A, actor_email: ME, actor_name: 'Lee', action: 'project.create' },
      { id: 'a2', tenant_id: A, actor_email: OTHER, actor_name: 'Sam', action: 'member.invite', target_name: ME },
    ],
    InboxItem: [
      { id: 'i1', tenant_id: A, user_email: ME, title: 'x' },
      { id: 'i2', tenant_id: A, user_email: OTHER, actor_name: 'Lee', title: 'Lee mentioned you' },
    ],
    PushSubscription: [{ id: 'p1', tenant_id: B, user_email: ME }],
    CreditPurchase: [{ id: 'cp1', tenant_id: A, buyer_email: ME, credits: 500 }],
    ConsentRecord: [{ id: 'cr1', tenant_id: A, recorded_by: ME, subject_name: 'Model' }],
    // Platform-wide: no tenant_id.
    PlatformStaff: [{ id: 'ps1', email: ME, role: 'finance' }, { id: 'ps2', email: OTHER, role: 'support', added_by: ME }],
    AdminAudit: [
      { id: 'aa1', action: 'price.set', target: 'base44.generate-image', actor_email: ME, actor_role: 'finance' },
      { id: 'aa2', action: 'staff.add', target: ME, actor_email: OTHER, actor_role: 'admin' },
    ],
    Competitor: [{ id: 'co1', name: 'Alpha', status: 'active', updated_by: ME }],
  };
}
const marker = { id: 'd1', user_email: ME, user_name: 'Lee', tenant_ids: [A, B], requested_at: '2027-01-01T00:00:00Z', account_removed: true };

describe('account deletion rules', () => {
  it('needs the exact email, ignoring case and spaces', () => {
    expect(emailConfirms(' Leaver@Golden.example ', ME)).toBe(true);
    expect(emailConfirms('leaver@golden', ME)).toBe(false);
    expect(emailConfirms('', '')).toBe(false);
  });
  it('blocks only when the person is the last owner of a live workspace', () => {
    const memberships = [{ tenant_id: A, role: 'owner', status: 'active' }, { tenant_id: B, role: 'owner', status: 'active' }, { tenant_id: 'ws_c', role: 'owner', status: 'active' }];
    const workspaces = { [A]: { id: A, name: 'A', status: 'active' }, [B]: { id: B, name: 'B', status: 'active' }, ws_c: { id: 'ws_c', name: 'C', status: 'deleting' } };
    expect(accountBlockers({ email: ME, memberships, workspaces, ownersByTenant: { [A]: [ME], [B]: [ME, OTHER], ws_c: [ME] } })).toEqual([{ tenantId: A, name: 'A' }]);
  });
  it('names only fields that exist on the entities', () => {
    for (const [entity, field] of [...PERSON_CLEAR, ...PERSON_DELETE, ...PERSON_GLOBAL_CLEAR, ...PERSON_GLOBAL_DELETE]) {
      expect(readFileSync(`../../base44/entities/${entity}.jsonc`, 'utf8'), `${entity}.${field}`).toContain(`"${field}"`);
    }
  });
});

describe('erasing an account', () => {
  it('removes the person from every workspace and leaves everyone else', async () => {
    const { store, entities } = fakeEntities(seed());
    const calls: string[] = [];
    await eraseAccount({ entities, marker, ledgerOn: true, ledgerApi: { erasePerson: async (e: string) => { calls.push(e); } } });
    expect(calls).toEqual([ME]);
    const text = JSON.stringify(store);
    expect(text).not.toContain(ME);
    expect(text).not.toContain('my thread');
    expect(text).not.toContain('my reply');
    // Their thread with someone else's reply stays as a deleted placeholder; the lonely one is gone.
    const c1 = store.Comment.find((c: Rec) => c.id === 'c1');
    expect(c1).toMatchObject({ body: '', author_name: DELETED_USER });
    expect(c1!.deleted_at).toBeTruthy();
    expect(store.Comment.map((c: Rec) => c.id).sort()).toEqual(['c1', 'c2', 'c5']);
    expect(store.Comment.find((c: Rec) => c.id === 'c2')!.mentions).toEqual(['x@golden.example']);
    expect(store.Membership.map((m: Rec) => m.id)).toEqual(['m2']);
    expect(store.InboxItem).toEqual([expect.objectContaining({ id: 'i2', actor_name: DELETED_USER, title: `${DELETED_USER} mentioned you` })]);
    expect(store.ActivityEvent.find((a: Rec) => a.id === 'a1')).toMatchObject({ actor_email: null, actor_name: DELETED_USER });
    expect(store.ActivityEvent.find((a: Rec) => a.id === 'a2')!.target_name).toBe(DELETED_USER);
    expect(store.CreditPurchase[0]).toMatchObject({ buyer_email: null, credits: 500 });
    expect(store.Task[0]).toMatchObject({ assignee_email: null, created_by_email: OTHER });
    expect(store.PushSubscription).toEqual([]);
    expect(store.Workspace.find((w: Rec) => w.id === B)!.deletion_requested_by).toBeNull();
    // Platform-wide records, which have no workspace: their staff role goes, their email is cleared.
    expect(store.PlatformStaff).toEqual([{ id: 'ps2', email: OTHER, role: 'support', added_by: null }]);
    expect(store.AdminAudit.find((r: Rec) => r.id === 'aa1')).toMatchObject({ actor_email: null, target: 'base44.generate-image' });
    expect(store.AdminAudit.find((r: Rec) => r.id === 'aa2')).toMatchObject({ actor_email: OTHER, target: null });
    expect(store.Competitor[0]).toMatchObject({ name: 'Alpha', updated_by: null });
  });

  it('erases platform-wide records of a person with no workspace', async () => {
    const { store, entities } = fakeEntities({ PlatformStaff: [{ id: 'ps1', email: ME, role: 'support' }], AdminAudit: [{ id: 'aa1', action: 'staff.add', target: ME, actor_email: OTHER }] });
    expect(await eraseAccount({ entities, marker: { ...marker, tenant_ids: [] }, ledgerOn: false })).toBe(true);
    expect(JSON.stringify(store)).not.toContain(ME);
  });

  it('waits for the ledger and keeps the marker until it can finish', async () => {
    const { store, entities } = fakeEntities({ ...seed(), AccountDeletion: [{ ...marker }] });
    let busy = true;
    const ledgerApi = { erasePerson: async () => { if (busy) throw Object.assign(new Error(`job of ${ME} running`), { code: 'INVALID_STATE_TRANSITION' }); } };
    expect(await runAccountErasures({ entities, ledgerApi, ledgerOn: true })).toMatchObject({ done: 0, waiting: 1 });
    expect(store.AccountDeletion[0]).toMatchObject({ attempts: 1, last_error: 'INVALID_STATE_TRANSITION' });
    expect(JSON.stringify(store.Comment)).toContain('my thread');
    busy = false;
    expect(await runAccountErasures({ entities, ledgerApi, ledgerOn: true })).toMatchObject({ done: 1, waiting: 0 });
    expect(store.AccountDeletion).toEqual([]);
    expect(JSON.stringify(store)).not.toContain(ME);
  });

  it('never runs a bulk delete without a real email or workspace id', async () => {
    const { store, entities } = fakeEntities(seed());
    expect(await eraseAccount({ entities, marker: { ...marker, user_email: '' }, ledgerOn: false })).toBe(true);
    await eraseAccount({ entities, marker: { ...marker, user_email: 'nobody@golden.example', tenant_ids: ['', 'x'] }, ledgerOn: false });
    expect(store.Membership).toHaveLength(3);
  });

  it('finds workspaces the person left long ago from any field holding their email', async () => {
    const OLD = 'ws_oldold';
    const { store, entities } = fakeEntities({ ...seed(), Workspace: [...seed().Workspace!, { id: OLD, name: 'Old', status: 'active' }], Task: [...seed().Task!, { id: 't9', tenant_id: OLD, created_by_email: ME, title: 'Old task' }], ConsentRecord: [...seed().ConsentRecord!, { id: 'cr9', tenant_id: OLD, withdrawn_by: ME }] });
    await eraseAccount({ entities, marker: { ...marker, tenant_ids: [] }, ledgerOn: false });
    expect(JSON.stringify(store)).not.toContain(ME);
    expect(store.Task.find((t: Rec) => t.id === 't9').created_by_email).toBeNull();
  });
});

describe('the 15-minute run and half-finished deletions', () => {
  const now = new Date('2027-01-01T01:00:00Z');
  it('leaves a deletion that is still in progress alone', async () => {
    const { store, entities } = fakeEntities({ ...seed(), AccountDeletion: [{ ...marker, account_removed: false, requested_at: '2027-01-01T00:55:00Z' }], User: [] });
    expect(await runAccountErasures({ entities, ledgerOn: false, now })).toMatchObject({ waiting: 1, done: 0 });
    expect(JSON.stringify(store.Comment)).toContain('my thread');
  });
  it('drops the record if the account was never removed, without erasing anything', async () => {
    const { store, entities } = fakeEntities({ ...seed(), AccountDeletion: [{ ...marker, account_removed: false }], User: [{ id: 'u', email: ME }] });
    expect(await runAccountErasures({ entities, ledgerOn: false, now })).toMatchObject({ abandoned: 1, done: 0 });
    expect(store.AccountDeletion).toEqual([]);
    expect(JSON.stringify(store.Comment)).toContain('my thread');
  });
  it('finishes the erasure once the account is confirmed gone', async () => {
    const { store, entities } = fakeEntities({ ...seed(), AccountDeletion: [{ ...marker, account_removed: false }], User: [] });
    expect(await runAccountErasures({ entities, ledgerOn: false, now })).toMatchObject({ done: 1 });
    expect(JSON.stringify(store)).not.toContain(ME);
  });
  it('writes the erasure record before removing the account', () => {
    const src = readFileSync('../../src/lib/account-deletion-fns.js', 'utf8');
    expect(src.indexOf('AccountDeletion.create')).toBeGreaterThan(0);
    expect(src.indexOf('AccountDeletion.create')).toBeLessThan(src.indexOf('User.delete'));
  });
});
