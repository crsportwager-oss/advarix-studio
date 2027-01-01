// When Meta, Google Ads or TikTok refuses Studio's stored sign-in (revoked, cancelled at the platform, or
// no longer readable), the connection is marked so Settings says so and offers "Connect again", instead of
// showing "Ready" while every send fails. Connecting again, or disconnecting, clears the mark.

/** Marks a connected connection as refused after an "auth" error. Never throws. */
export async function noteAuthFailure(entities, conn, error, now = Date.now()) {
  if (error?.kind !== "auth" || !conn?.id || conn.status !== "connected" || conn.auth_failed_at) return false;
  try {
    await entities.AdAccountConnection.update(conn.id, { auth_failed_at: new Date(now).toISOString() });
    return true;
  } catch {
    return false;
  }
}
