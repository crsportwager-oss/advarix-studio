// The steps behind connecting TikTok and uploading an ad's videos and identity to it, with every outside
// dependency passed in (entities, fetch), so they're tested end to end against a fake TikTok. No campaign
// is created: the customer finishes the ad in TikTok Ads Manager with what Studio uploaded.
import { noteAuthFailure } from "@/lib/ad-connection-auth";
import { checkAdFor } from "@/lib/ad-specs";
import { decryptToken, encryptToken, sha256Hex, verifyState } from "@/lib/providers/meta-ads";
import { TIKTOK, TIKTOK_ADS_MANAGER, TikTokError, exchangeTikTokCode, libraryName, tiktokClient } from "@/lib/providers/tiktok-ads";

// An upload is a few requests, normally under a minute. A second upload of the same ad is refused
// meanwhile; one still "sending" after this was interrupted and is settled by the background run.
export const TIKTOK_SEND_LOCK_MINUTES = 10;

/** Why a sign-in didn't work. Only these codes travel back to Settings in the address, never free text. */
export const TIKTOK_CONNECT_ERRORS = {
  cancelled: "The TikTok sign-in was cancelled.",
  expired: "This sign-in link is invalid or has expired. Start again from Settings.",
  used: "This sign-in was already used or has expired. Start again from Settings.",
  not_manager: "Only the workspace's owners and admins can connect TikTok.",
  no_accounts: "That TikTok sign-in didn't give Studio access to any ad account. Connect again and choose at least one.",
  failed: "Connecting to TikTok failed. Try again.",
};

/** TikTok wants the profile picture exactly 1:1, from an image with rights recorded. */
export const isTikTokAvatar = (a) => Boolean(a) && a.type === "image" && Number(a.width) > 0 && Number(a.width) === Number(a.height) && a.rights?.ok !== false;

/** The video names over TikTok's advice for uploads by link (about 10 MB). */
export const bigTikTokVideos = (videos) => videos.filter((v) => Number(v.size_bytes) > TIKTOK.adviseVideoBytes).map((v) => v.name);

export const tiktokConnectionOf = async (entities, workspaceId) =>
  (await entities.AdAccountConnection.filter({ tenant_id: workspaceId, platform: "tiktok" }, "-created_date", 5)).find((c) => c.tenant_id === workspaceId) ?? null;

export const TIKTOK_DISCONNECT_PATCH = { status: "disconnected", auth_failed_at: null, auth_notice_at: null, token_encrypted: "", token_expires_at: null, oauth_nonce_hash: "", oauth_nonce_expires_at: null, identity_id: "", identity_name: "", identity_avatar_asset_id: "" };

/** Disconnects the workspace's TikTok connection if this person made it (they left or were removed). */
export async function disconnectTikTokOf(entities, workspaceId, email) {
  const who = String(email ?? "").trim().toLowerCase();
  const conn = await tiktokConnectionOf(entities, workspaceId);
  if (!conn || conn.status !== "connected" || String(conn.connected_by_email ?? "").toLowerCase() !== who) return false;
  await entities.AdAccountConnection.update(conn.id, TIKTOK_DISCONNECT_PATCH);
  return true;
}

/** What the screens may see of a connection: never the token. */
export function tiktokConnectionView(c) {
  if (!c || c.status !== "connected") return null;
  return {
    adAccount: c.ad_account_id ? { id: c.ad_account_id, name: c.ad_account_name || c.ad_account_id } : null,
    identityName: c.identity_name || null,
    needsReconnect: Boolean(c.auth_failed_at),
    connectedBy: c.connected_by_email ?? null,
    connectedAt: c.connected_at ?? null,
  };
}

/**
 * Finishes a sign-in from TikTok's callback: the signed state, the one-time value this workspace issued,
 * and that the person is still an owner or admin. Returns { ok: true, tenantId, email } or { ok: false, tenantId?, code }.
 */
export async function completeTikTokConnect({ entities, state, authCode, settings, isManager, fetchFn = fetch, now = Date.now() }) {
  const s = await verifyState(state, settings.appSecret, now);
  if (!s) return { ok: false, code: "expired" };
  const conn = await tiktokConnectionOf(entities, s.tenantId);
  const nonceOk = conn?.oauth_nonce_hash && conn.oauth_nonce_hash === (await sha256Hex(s.nonce)) && Date.parse(conn.oauth_nonce_expires_at ?? "") > now;
  if (!nonceOk) return { ok: false, tenantId: s.tenantId, code: "used" };
  await entities.AdAccountConnection.update(conn.id, { oauth_nonce_hash: "", oauth_nonce_expires_at: null });
  if (!(await isManager(s.tenantId, s.email))) return { ok: false, tenantId: s.tenantId, code: "not_manager" };
  if (!authCode || authCode.length > 2000) return { ok: false, tenantId: s.tenantId, code: "failed" };
  try {
    const { token, advertiserIds } = await exchangeTikTokCode({ authCode, appId: settings.appId, secret: settings.appSecret, fetchFn });
    if (!advertiserIds.length) return { ok: false, tenantId: s.tenantId, code: "no_accounts" };
    // The chosen ad account stays chosen if this sign-in can still reach it; so does the identity.
    const keep = conn.ad_account_id && advertiserIds.includes(conn.ad_account_id);
    await entities.AdAccountConnection.update(conn.id, {
      status: "connected", auth_failed_at: null, auth_notice_at: null, token_encrypted: await encryptToken(token, settings.tokenKey), token_expires_at: null,
      provider_user_id: null, provider_user_name: null, connected_by_email: s.email, connected_at: new Date(now).toISOString(), disconnected_at: null, data_erased_at: null,
      ...(keep ? {} : { ad_account_id: advertiserIds.length === 1 ? advertiserIds[0] : "", ad_account_name: "", identity_id: "", identity_name: "", identity_avatar_asset_id: "" }),
    });
    return { ok: true, tenantId: s.tenantId, email: s.email };
  } catch (error) {
    console.error("tiktok connect failed", error?.kind ?? "", String(error?.code ?? "").slice(0, 20));
    return { ok: false, tenantId: s.tenantId, code: "failed" };
  }
}

/** A TikTok client for a connected workspace, or a TikTokError explaining what to do. */
export async function tiktokClientFor(conn, settings, { fetchFn = fetch } = {}) {
  if (!settings) throw new TikTokError("setup", "TikTok isn't set up for this app yet.");
  if (!tiktokConnectionView(conn)) throw new TikTokError("auth", "Connect a TikTok ad account in Settings first.");
  let token;
  try {
    token = await decryptToken(conn.token_encrypted, settings.tokenKey);
  } catch {
    throw new TikTokError("auth", "The TikTok connection needs to be made again. Connect again in Settings.");
  }
  return tiktokClient({ token, appId: settings.appId, secret: settings.appSecret, fetchFn });
}

export const tiktokPublishView = (p) => ({
  id: p.id, status: p.status, video_count: (p.uploaded_video_ids ?? []).length, identity_name: p.identity_name ?? null,
  account: p.ad_account_id ?? null, error_message: p.error_message ?? null, sent_by_email: p.sent_by_email ?? null,
  created_date: p.created_date ?? null, finished_at: p.finished_at ?? null,
  ads_manager_url: p.status === "uploaded" ? TIKTOK_ADS_MANAGER : null,
});

const stampOf = (now) => `${new Date(now).toISOString().slice(0, 16).replace("T", " ")} ${crypto.randomUUID().slice(0, 4)}`;

/**
 * Uploads an ad's TikTok videos to the chosen ad account, with the identity (name and picture) the ad
 * will show, reusing the saved identity when nothing about it changed. Throws TikTokError for problems
 * found before anything is uploaded; returns { publish } otherwise (uploaded, or failed with the reason).
 * avatar: a square image of the project's, or null for TikTok's default picture.
 */
export async function uploadAdToTikTok({ entities, workspaceId, ad, chosen, checkOptions = null, avatar, displayName, bannedTerms, conn, settings, email, fetchFn = fetch, now = Date.now() }) {
  if (!(ad.platforms ?? []).includes("tiktok")) throw new TikTokError("setup", "This ad isn't set up for TikTok. Tick TikTok and save first.");
  const check = checkAdFor("tiktok", ad, chosen, checkOptions ?? { bannedTerms });
  if (!check.ready) throw new TikTokError("setup", `Fix these first: ${check.errors.map((e) => e.message).join(" ")}`);
  const fit = new Set(check.placements.flatMap((p) => p.assets));
  const videos = chosen.filter((a) => fit.has(a.id)).slice(0, TIKTOK.maxVideos);
  if (!videos.length) throw new TikTokError("setup", "Choose a 9:16 video that fits TikTok.");
  const name = [...String(displayName ?? "").trim()].slice(0, TIKTOK.maxDisplayName).join("");
  if (!name) throw new TikTokError("setup", "Enter the name shown on the ad.");
  if (avatar && !isTikTokAvatar(avatar)) throw new TikTokError("setup", "The profile picture must be an exactly square image you have the rights to use.");
  if (!settings) throw new TikTokError("setup", "TikTok isn't set up for this app yet.");
  if (!conn?.ad_account_id) throw new TikTokError("setup", "Choose the TikTok ad account in Settings first.");

  const recent = await entities.AdPublish.filter({ tenant_id: workspaceId, ad_id: ad.id, status: "sending" }, "-created_date", 5);
  if (recent.some((p) => p.platform === "tiktok" && now - Date.parse(p.created_date ?? 0) < TIKTOK_SEND_LOCK_MINUTES * 60_000)) throw new TikTokError("setup", "This ad is already being uploaded. Wait a moment, then check its history.");
  const client = await tiktokClientFor(conn, settings, { fetchFn });

  const publish = await entities.AdPublish.create({
    tenant_id: workspaceId, project_id: ad.project_id, ad_id: ad.id, platform: "tiktok", status: "sending", ad_account_id: conn.ad_account_id,
    asset_ids: videos.map((a) => a.id), uploaded_video_ids: [], sent_by_email: email,
  });
  const save = (patch) => entities.AdPublish.update(publish.id, patch);
  const stamp = stampOf(now);
  const uploaded = [];
  try {
    // Reuse the identity made last time if the name and picture are the same and it still exists in the
    // ad account. If TikTok can't say, a new one is made: a spare identity is harmless, a missing one isn't.
    let identityId = conn.identity_id && conn.identity_name === name && (conn.identity_avatar_asset_id || "") === (avatar?.id ?? "") ? conn.identity_id : "";
    if (identityId && !(await client.identityExists(conn.ad_account_id, identityId, name).catch(() => false))) identityId = "";
    if (!identityId) {
      const imageId = avatar ? await client.uploadImageByUrl(conn.ad_account_id, avatar.preview_url, libraryName(avatar.name, stamp)) : null;
      identityId = await client.createIdentity(conn.ad_account_id, name, imageId);
      await entities.AdAccountConnection.update(conn.id, { identity_id: identityId, identity_name: name, identity_avatar_asset_id: avatar?.id ?? "" });
    }
    // TikTok's library refuses a repeated file name, so videos sharing a name are numbered.
    for (const [i, v] of videos.entries()) {
      const repeated = videos.some((o, j) => j !== i && o.name === v.name);
      uploaded.push(await client.uploadVideoByUrl(conn.ad_account_id, v.preview_url, libraryName(v.name, repeated ? `${stamp} ${i + 1}` : stamp)));
      await save({ uploaded_video_ids: uploaded });
    }
    const done = await save({ status: "uploaded", uploaded_video_ids: uploaded, identity_id: identityId, identity_name: name, finished_at: new Date(now).toISOString() });
    return { publish: tiktokPublishView({ ...publish, ...done }) };
  } catch (error) {
    await noteAuthFailure(entities, conn, error, now);
    const part = uploaded.length ? ` ${uploaded.length} of ${videos.length} video${videos.length === 1 ? " was" : "s were"} uploaded before it stopped; they're in the ad account's library.` : "";
    const failed = await save({ status: "failed", uploaded_video_ids: uploaded, error_message: `${String(error?.message ?? "Uploading to TikTok failed.").replace(/([^.!?])$/, "$1.")}${part}`.slice(0, 500), finished_at: new Date(now).toISOString() });
    return { publish: tiktokPublishView({ ...publish, ...failed }) };
  }
}

/** A TikTok upload still "sending" past the lock was interrupted part-way: records the failure. */
export async function settleStaleTikTokSend({ entities, publish, now = Date.now() }) {
  if (publish.platform !== "tiktok" || publish.status !== "sending") return null;
  if (now - Date.parse(publish.created_date ?? 0) < TIKTOK_SEND_LOCK_MINUTES * 60_000) return null;
  const n = (publish.uploaded_video_ids ?? []).length;
  const message = `The upload stopped part-way${n ? `; ${n} video${n === 1 ? " was" : "s were"} uploaded to the ad account's library` : ""}. Upload again.`;
  return { ...publish, ...(await entities.AdPublish.update(publish.id, { status: "failed", error_message: message, finished_at: new Date(now).toISOString() })) };
}
