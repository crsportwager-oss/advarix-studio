// Server functions for TikTok: connecting a workspace's ad account (owners and admins), choosing it, and
// uploading an ad's videos and identity to it, to finish in TikTok Ads Manager. Tokens never leave the server.
import { noteAuthFailure } from "@/lib/ad-connection-auth";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { logActivity } from "@/lib/activity.server";
import { adCheckOptions, bannedTermsOf, creativesOf } from "@/lib/ad-data.server";
import { requireUser } from "@/lib/auth-middleware";
import { decryptToken, sha256Hex, signState } from "@/lib/providers/meta-ads";
import { TIKTOK, TikTokError, revokeTikTokToken, tiktokConnectUrl } from "@/lib/providers/tiktok-ads";
import { newToken } from "@/lib/review-crypto";
import { TIKTOK_DISCONNECT_PATCH, TIKTOK_SEND_LOCK_MINUTES, settleStaleTikTokSend, tiktokClientFor, tiktokConnectionOf, tiktokConnectionView, tiktokPublishView, uploadAdToTikTok } from "@/lib/tiktok-publishing";
import { AccessError, CAN, getOwned, normalizeEmail, requireWorkspaceRole } from "@/lib/workspace.server";

const id = z.string().min(1).max(100);
const asAccess = (error) => {
  if (error instanceof TikTokError) return new AccessError(error.message, error.kind === "auth" ? 409 : error.kind === "technical" ? 502 : 400);
  return error;
};
const settingsOrNull = async () => (await import("@/lib/providers/tiktok-ads.server")).tiktokSettings();

/** Whether TikTok is set up for the app, this workspace's connection (no token), and who may manage it. */
export const getTikTokConnection = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, adId: id.nullable().default(null) }))
  .handler(async ({ data, context }) => {
    const { entities, workspace, membership } = await requireWorkspaceRole(context, data.tenantId);
    const conn = await tiktokConnectionOf(entities, workspace.id);
    let publishes = data.adId ? (await entities.AdPublish.filter({ tenant_id: workspace.id, ad_id: data.adId, platform: "tiktok" }, "-created_date", 10)).filter((p) => p.tenant_id === workspace.id) : [];
    publishes = await Promise.all(publishes.map(async (p) => (await settleStaleTikTokSend({ entities, publish: p })) ?? p));
    return {
      configured: Boolean(await settingsOrNull()),
      connection: tiktokConnectionView(conn),
      canManage: CAN.manageWorkspace.includes(membership.role),
      publishes: publishes.map(tiktokPublishView),
    };
  });

/** Starts connecting: returns TikTok's sign-in address with a signed, one-time state. */
export const startTikTokConnect = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.manageWorkspace);
    const settings = await settingsOrNull();
    if (!settings) throw new AccessError("TikTok isn't set up for this app yet. See docs/PROVIDERS.md.", 400);
    const nonce = newToken();
    const exp = Date.now() + TIKTOK.stateMinutes * 60_000;
    const patch = { oauth_nonce_hash: await sha256Hex(nonce), oauth_nonce_expires_at: new Date(exp).toISOString() };
    const conn = await tiktokConnectionOf(entities, workspace.id);
    if (conn) await entities.AdAccountConnection.update(conn.id, patch);
    else await entities.AdAccountConnection.create({ tenant_id: workspace.id, platform: "tiktok", status: "pending", ...patch });
    const state = await signState({ tenantId: workspace.id, email: normalizeEmail(context.user.email), nonce, exp }, settings.appSecret);
    return { url: tiktokConnectUrl({ appId: settings.appId, appUrl: settings.appUrl, state }) };
  });

/** The TikTok ad accounts the connected sign-in can use. */
export const listTikTokAccounts = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.manageWorkspace);
    try {
      return { accounts: await (await tiktokClientFor(await tiktokConnectionOf(entities, workspace.id), await settingsOrNull())).advertisers() };
    } catch (error) {
      await noteAuthFailure(entities, await tiktokConnectionOf(entities, workspace.id), error);
      throw asAccess(error);
    }
  });

export const chooseTikTokAccount = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, advertiserId: z.string().regex(/^\d{1,30}$/) }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.manageWorkspace);
    const conn = await tiktokConnectionOf(entities, workspace.id);
    try {
      const account = (await (await tiktokClientFor(conn, await settingsOrNull())).advertisers()).find((a) => a.id === data.advertiserId);
      if (!account) throw new AccessError("That TikTok ad account isn't available to this sign-in.", 400);
      // An identity belongs to one ad account, so a new account starts without one.
      const changed = account.id !== conn.ad_account_id;
      const updated = await entities.AdAccountConnection.update(conn.id, { ad_account_id: account.id, ad_account_name: account.name, ...(changed ? { identity_id: "", identity_name: "", identity_avatar_asset_id: "" } : {}) });
      await logActivity({ context, entities, tenantId: workspace.id, action: "adaccount.choose", target: { type: "ad_account", id: account.id, name: account.name }, detail: { platform: "tiktok" } });
      return { connection: tiktokConnectionView(updated) };
    } catch (error) {
      await noteAuthFailure(entities, await tiktokConnectionOf(entities, workspace.id), error);
      throw asAccess(error);
    }
  });

/** Forgets the sign-in, and asks TikTok to revoke it. What was uploaded stays in the ad account. */
export const disconnectTikTok = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.manageWorkspace);
    const conn = await tiktokConnectionOf(entities, workspace.id);
    if (conn) {
      const settings = await settingsOrNull();
      if (settings && conn.token_encrypted) {
        const token = await decryptToken(conn.token_encrypted, settings.tokenKey).catch(() => null);
        if (token) await revokeTikTokToken({ token, appId: settings.appId, secret: settings.appSecret });
      }
      await entities.AdAccountConnection.update(conn.id, TIKTOK_DISCONNECT_PATCH);
      await logActivity({ context, entities, tenantId: workspace.id, action: "adaccount.disconnect", target: { type: "ad_account", id: conn.ad_account_id ?? "", name: conn.ad_account_name || "TikTok" }, detail: { platform: "tiktok" } });
    }
    return { ok: true };
  });

/** Uploads one ad's videos and identity to TikTok. Owners and admins only, like the other platforms. */
export const uploadAdToTikTokFn = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, adId: id, displayName: z.string().trim().min(1).max(100), avatarAssetId: id.nullable().default(null) }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.manageWorkspace);
    const ad = await getOwned(entities, "Ad", data.adId, workspace.id);
    const project = await getOwned(entities, "Project", ad.project_id, workspace.id);
    const creatives = await creativesOf(context, entities, workspace.id, project.id);
    const byId = new Map(creatives.map((a) => [a.id, a]));
    const chosen = (ad.asset_ids ?? []).map((a) => byId.get(a)).filter(Boolean);
    if (chosen.length !== (ad.asset_ids ?? []).length) throw new AccessError("A chosen file is no longer available. Choose again and save.", 400);
    const avatar = data.avatarAssetId ? byId.get(data.avatarAssetId) : null;
    if (data.avatarAssetId && !avatar) throw new AccessError("That profile picture is no longer available.", 400);
    try {
      const result = await uploadAdToTikTok({
        entities, workspaceId: workspace.id, ad, chosen, avatar, displayName: data.displayName,
        bannedTerms: await bannedTermsOf(entities, workspace.id, project), checkOptions: await adCheckOptions(entities, workspace.id, project, ad),
        conn: await tiktokConnectionOf(entities, workspace.id), settings: await settingsOrNull(),
        email: normalizeEmail(context.user.email),
      });
      if (result.publish.status === "uploaded") {
        await logActivity({ context, entities, tenantId: workspace.id, action: "ad.publish", target: { type: "ad", id: ad.id, name: ad.name }, detail: { project_id: project.id, platform: "tiktok", videos: result.publish.video_count } });
      } else {
        console.error("tiktok upload failed", String(result.publish.error_message ?? "").slice(0, 200));
      }
      return { ...result, lockMinutes: TIKTOK_SEND_LOCK_MINUTES };
    } catch (error) {
      await noteAuthFailure(entities, await tiktokConnectionOf(entities, workspace.id), error);
      throw asAccess(error);
    }
  });
