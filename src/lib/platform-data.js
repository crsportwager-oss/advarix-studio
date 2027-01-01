// What Studio erases of the data Meta, TikTok and Google sent, once a connection has been disconnected for
// 30 days (privacy policy: "deleted within 30 days after you disconnect the account or ask us to delete
// it"), or straight away when Meta asks (meta-deletion.js). Pure patches; the server side applies them.

export const PLATFORM_DATA_DAYS = 30;
export const PLATFORM_LABEL = { meta: "Meta ad account", google: "Google Ads account", tiktok: "TikTok ad account" };

/** The connection: disconnected, with nothing the platform sent left. Who in Studio connected it stays. */
export const connectionErase = (now) => ({
  status: "disconnected", token_encrypted: "", token_expires_at: null, oauth_nonce_hash: "", oauth_nonce_expires_at: null,
  provider_user_id: null, provider_user_name: null, ad_account_id: "", ad_account_name: "", login_customer_id: "", ad_account_test: null,
  currency: "", page_id: "", page_name: "", identity_id: "", identity_name: "", identity_avatar_asset_id: "",
  auth_failed_at: null, auth_notice_at: null, checked_at: null, disconnected_at: null, data_erased_at: new Date(now).toISOString(),
});

/** An ad sent through it keeps Studio's own record (what, when, by whom, the outcome) without the platform's ids or messages. */
export const publishErase = (publish, now) => ({
  campaign_id: "", adset_id: "", ad_ids: [], pending_videos: [], uploaded_video_ids: [], identity_id: "", identity_name: "", ad_account_id: "", error_message: "",
  ...(publish.status === "sending" ? { status: "failed", error_message: "Stopped: the platform's data was deleted.", finished_at: new Date(now).toISOString() } : {}),
});

/** Activity entries about the ad account keep what happened, without its id and name. */
export const activityErase = (platform) => ({ target_id: "", target_name: PLATFORM_LABEL[platform] ?? "Ad account" });

/**
 * What the background run does with one connection: "stamp" starts its 30-day clock, "erase" once the 30
 * days are over, else null. Connected ones, a reconnect still in progress, and erased ones are left alone.
 */
export function cleanupAction(conn, now) {
  if (conn.data_erased_at && conn.status === "disconnected") return null;
  const abandoned = conn.status === "pending" && !(conn.oauth_nonce_expires_at && Date.parse(conn.oauth_nonce_expires_at) > now);
  if (conn.status !== "disconnected" && !abandoned) return null;
  if (!conn.disconnected_at) return "stamp";
  return now - Date.parse(conn.disconnected_at) >= PLATFORM_DATA_DAYS * 86_400_000 ? "erase" : null;
}
