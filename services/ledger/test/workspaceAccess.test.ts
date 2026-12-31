/** Workspace access checks used by every app server function (src/lib/workspace.server.js). */
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript module from the Base44 app
import { AccessError, CAN, getOwned, requireWorkspaceRole } from '../../../src/lib/workspace.server.js';

type Row = Record<string, unknown> & { id: string };
function fakeEntities(data: Record<string, Row[]>) {
  const handler = (name: string) => ({
    filter: async (q: Record<string, unknown>) => (data[name] ?? []).filter((r) => Object.entries(q).every(([k, v]) => r[k] === v)),
    get: async (id: string) => {
      const r = (data[name] ?? []).find((x) => x.id === id);
      if (!r) throw new Error('not found');
      return r;
    },
  });
  return new Proxy({}, { get: (_t, name: string) => handler(name) });
}
const ctx = (email: string, entities: unknown) => ({ user: { email }, getBase44: () => ({ asServiceRole: { entities } }) });

const entities = fakeEntities({
  Workspace: [{ id: 'A', name: 'A', status: 'active' }, { id: 'B', name: 'B', status: 'active' }, { id: 'C', name: 'C', status: 'closed' }, { id: 'D', name: 'D', status: 'deleting' }, { id: 'E', name: 'E', status: 'erased' }],
  Membership: [
    { id: 'm1', tenant_id: 'A', user_email: 'ann@example.com', role: 'owner', status: 'active' },
    { id: 'm2', tenant_id: 'A', user_email: 'vic@example.com', role: 'viewer', status: 'active' },
    { id: 'm3', tenant_id: 'B', user_email: 'bob@example.com', role: 'owner', status: 'active' },
    { id: 'm4', tenant_id: 'A', user_email: 'inv@example.com', role: 'editor', status: 'invited' },
    { id: 'm5', tenant_id: 'C', user_email: 'ann@example.com', role: 'owner', status: 'active' },
    { id: 'm6', tenant_id: 'D', user_email: 'ann@example.com', role: 'owner', status: 'active' },
    { id: 'm7', tenant_id: 'E', user_email: 'ann@example.com', role: 'owner', status: 'active' },
  ],
  Project: [{ id: 'pA', tenant_id: 'A', name: 'A project' }, { id: 'pB', tenant_id: 'B', name: 'B project' }],
});

describe('requireWorkspaceRole', () => {
  it('locks a workspace scheduled for deletion, except for the restore and status functions', async () => {
    await expect(requireWorkspaceRole(ctx('ann@example.com', entities), 'D', CAN.view)).rejects.toMatchObject({ status: 423 });
    await expect(requireWorkspaceRole(ctx('ann@example.com', entities), 'D', ['owner'], { allowDeleting: true })).resolves.toBeTruthy();
  });
  it('treats an erased workspace as not found, even for the restore function', async () => {
    await expect(requireWorkspaceRole(ctx('ann@example.com', entities), 'E', ['owner'], { allowDeleting: true })).rejects.toMatchObject({ status: 404 });
  });
  it('lets an active member in, matching email case-insensitively', async () => {
    const r = await requireWorkspaceRole(ctx('Ann@Example.com', entities), 'A', CAN.edit);
    expect(r.membership.role).toBe('owner');
    expect(r.workspace.id).toBe('A');
  });
  it('hides other workspaces as not found', async () => {
    await expect(requireWorkspaceRole(ctx('bob@example.com', entities), 'A')).rejects.toMatchObject({ status: 404 });
  });
  it('refuses roles that are not allowed', async () => {
    await expect(requireWorkspaceRole(ctx('vic@example.com', entities), 'A', CAN.edit)).rejects.toBeInstanceOf(AccessError);
    await expect(requireWorkspaceRole(ctx('vic@example.com', entities), 'A', CAN.view)).resolves.toBeTruthy();
  });
  it('does not treat a pending invitation as membership', async () => {
    await expect(requireWorkspaceRole(ctx('inv@example.com', entities), 'A')).rejects.toMatchObject({ status: 404 });
  });
  it('refuses closed workspaces', async () => {
    await expect(requireWorkspaceRole(ctx('ann@example.com', entities), 'C')).rejects.toMatchObject({ status: 404 });
  });
});

describe('getOwned', () => {
  it('returns records from the same workspace and hides others', async () => {
    expect((await getOwned(entities, 'Project', 'pA', 'A')).name).toBe('A project');
    await expect(getOwned(entities, 'Project', 'pB', 'A')).rejects.toMatchObject({ status: 404 });
    await expect(getOwned(entities, 'Project', 'missing', 'A')).rejects.toMatchObject({ status: 404 });
  });
});
