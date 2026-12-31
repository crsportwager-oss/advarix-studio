/** Inviting someone again after their invitation expired renews it instead of refusing. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript module from the Base44 app
import { inviteAction, inviteExpired } from '../../../src/lib/invitations.js';

const now = Date.parse('2027-01-01T00:00:00Z');
const inv = (expires: string | null, status = 'invited') => ({ id: 'm', status, invite_expires_at: expires });

describe('invitations', () => {
  it('knows when an invitation has expired', () => {
    expect(inviteExpired(inv('2026-12-31T00:00:00Z'), now)).toBe(true);
    expect(inviteExpired(inv('2027-01-02T00:00:00Z'), now)).toBe(false);
    expect(inviteExpired(inv(null), now)).toBe(false);
    expect(inviteExpired(inv('2026-12-31T00:00:00Z', 'active'), now)).toBe(false);
  });
  it('refuses members and live invitations, renews expired ones, otherwise creates', () => {
    expect(inviteAction([inv(null, 'active')], now).block).toMatch(/already a member/);
    expect(inviteAction([inv('2027-01-05T00:00:00Z')], now).block).toMatch(/already has an invitation/);
    const old = inv('2026-12-01T00:00:00Z');
    expect(inviteAction([old], now)).toEqual({ renew: old });
    expect(inviteAction([inv(null, 'revoked')], now)).toEqual({});
    expect(inviteAction([], now)).toEqual({});
  });
  it('the server renews rather than duplicating', () => {
    const src = readFileSync('../../src/lib/server-fns.js', 'utf8');
    expect(src).toMatch(/action\.renew\s*\?\s*await entities\.Membership\.update\(action\.renew\.id/);
  });
});
