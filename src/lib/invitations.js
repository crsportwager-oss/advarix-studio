// Invitation rules. Pure.

export const INVITE_DAYS = 14;

export const inviteExpired = (m, now = Date.now()) => m?.status === "invited" && Boolean(m.invite_expires_at) && Date.parse(m.invite_expires_at) <= now;

/**
 * What inviting this email should do, given its memberships in the workspace:
 * { block: message } when they're a member or hold a live invitation, { renew: membership } to give an
 * expired invitation a new expiry, or {} to create a new one.
 */
export function inviteAction(existing, now = Date.now()) {
  if (existing.some((m) => m.status === "active")) return { block: "This person is already a member." };
  if (existing.some((m) => m.status === "invited" && !inviteExpired(m, now))) return { block: "This person already has an invitation." };
  const expired = existing.find((m) => inviteExpired(m, now));
  return expired ? { renew: expired } : {};
}
