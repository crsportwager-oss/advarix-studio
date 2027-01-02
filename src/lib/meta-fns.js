// Server functions for Meta: connecting a workspace's account (owners and admins), choosing the ad
// account and Page, and sending an ad as a paused campaign. Tokens never leave the server.
import { noteAuthFailure } from "@/lib/ad-connection-auth";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { logActivity } from "@/lib/activity.server";
import { adCheckOptions, bannedTermsOf, creativesOf } from "@/lib/ad-data.server";
import { requireUser } from "@/lib/auth-middleware";
import { SEND_LOCK_MINUTES, clientFor, connectionView, metaConnectionOf, publishView, sendAdToMeta } from "@/lib/meta-publishing";
import { META, MetaError, connectUrl, decryptToken, revokeMetaToken, sha256Hex, signState } from "@/lib/providers/meta-ads";
import { newToken } from "@/lib/review-crypto";
import { AccessError, CAN, getOwned, normalizeEmail, requireWorkspaceRole } from "@/lib/workspace.server";

const id = z.string().min(1).max(100);
const asAccess = (error) => {
  if (error instanceof MetaError) return new AccessError(error.message, error.kind === "auth" ? 409 : error.kind === "technical" ? 502 : 400);
  return error;
};
const settingsOrNull = async () => (await import("@/lib/providers/meta-ads.server")).metaSettings();

/** Whether Meta is set up for the app, this workspace's connection (no token), and who may manage it. */
export const getMetaConnection = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, adId: id.nullable().default(null) }))
  .handler(async ({ data, context }) => {
    const { entities, workspace, membership } = await requireWorkspaceRole(context, data.tenantId);
    const conn = await metaConnectionOf(entities, workspace.id);
    let publishes = data.adId ? (await entities.AdPublish.filter({ tenant_id: workspace.id, ad_id: data.adId, platform: "meta" }, "-created_date", 10)).filter((p) => p.tenant_id === workspace.id) : [];
    // Videos still processing in Meta: check on them while someone is looking.
    if (publishes.some((p) => p.status === "sending")) {
      const { advanceSends } = await import("@/lib/meta-sweep.server");
      const updated = await advanceSends({ entities, workspaceId: workspace.id, publishes });
      publishes = publishes.map((p) => updated.get(p.id) ?? p);
    }
    publishes = publishes.map(publishView);
    return {
      configured: Boolean(await settingsOrNull()),
      connection: connectionView(conn),
      canManage: CAN.manageWorkspace.includes(membership.role),
      publishes,
    };
  });

/** Starts connecting: returns Meta's sign-in address with a signed, one-time state. */
export const startMetaConnect = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.manageWorkspace);
    const settings = await settingsOrNull();
    if (!settings) throw new AccessError("Meta isn't set up for this app yet. See docs/PROVIDERS.md.", 400);
    const nonce = newToken();
    const exp = Date.now() + META.stateMinutes * 60_000;
    const patch = { oauth_nonce_hash: await sha256Hex(nonce), oauth_nonce_expires_at: new Date(exp).toISOString() };
    const conn = await metaConnectionOf(entities, workspace.id);
    if (conn) await entities.AdAccountConnection.update(conn.id, patch);
    else await entities.AdAccountConnection.create({ tenant_id: workspace.id, platform: "meta", status: "pending", ...patch });
    const state = await signState({ tenantId: workspace.id, email: normalizeEmail(context.user.email), nonce, exp }, settings.appSecret);
    return { url: connectUrl({ appId: settings.appId, appUrl: settings.appUrl, state }) };
  });

/** The ad accounts and Pages the connected Meta account can use. */
export const listMetaChoices = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.manageWorkspace);
    try {
      const client = await clientFor(await metaConnectionOf(entities, workspace.id), await settingsOrNull());
      const [adAccounts, pages] = await Promise.all([client.adAccounts(), client.pages()]);
      return { adAccounts, pages };
    } catch (error) {
      await noteAuthFailure(entities, await metaConnectionOf(entities, workspace.id), error);
      throw asAccess(error);
    }
  });

export const chooseMetaAccount = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, adAccountId: z.string().regex(/^act_\d{1,30}$/), pageId: z.string().regex(/^\d{1,30}$/) }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.manageWorkspace);
    const conn = await metaConnectionOf(entities, workspace.id);
    try {
      const client = await clientFor(conn, await settingsOrNull());
      const [adAccounts, pages] = await Promise.all([client.adAccounts(), client.pages()]);
      const account = adAccounts.find((a) => a.id === data.adAccountId);
      const page = pages.find((p) => p.id === data.pageId);
      if (!account || !page) throw new AccessError("That ad account or Page isn't available to this Meta account.", 400);
      const updated = await entities.AdAccountConnection.update(conn.id, { ad_account_id: account.id, ad_account_name: account.name, currency: account.currency, page_id: page.id, page_name: page.name });
      await logActivity({ context, entities, tenantId: workspace.id, action: "adaccount.choose", target: { type: "ad_account", id: account.id, name: account.name } });
      return { connection: connectionView(updated) };
    } catch (error) {
      await noteAuthFailure(entities, await metaConnectionOf(entities, workspace.id), error);
      throw asAccess(error);
    }
  });

/** Forgets the token. Ads already in Meta stay there, paused or as the customer left them. */
export const disconnectMeta = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.manageWorkspace);
    const conn = await metaConnectionOf(entities, workspace.id);
    if (conn) {
      // Ask Meta to cancel Studio's access too, as for Google and TikTok. The token is erased whatever Meta says.
      const settings = await settingsOrNull();
      if (settings && conn.token_encrypted) {
        const token = await decryptToken(conn.token_encrypted, settings.tokenKey).catch(() => null);
        if (token) await revokeMetaToken({ token, appSecret: settings.appSecret });
      }
      await entities.AdAccountConnection.update(conn.id, { status: "disconnected", token_encrypted: "", token_expires_at: null, oauth_nonce_hash: "", oauth_nonce_expires_at: null, auth_failed_at: null, auth_notice_at: null });
      await logActivity({ context, entities, tenantId: workspace.id, action: "adaccount.disconnect", target: { type: "ad_account", id: conn.ad_account_id ?? "", name: conn.ad_account_name ?? "Meta" } });
    }
    return { ok: true };
  });

/** Sends one ad to Meta as a paused campaign. Owners and admins only, since it sets a budget. */
export const publishAdToMeta = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({
    tenantId: id, adId: id,
    dailyBudget: z.number().positive().max(1_000_000),
    countries: z.array(z.string().max(2)).min(1).max(25),
    notSpecialCategory: z.boolean(),
  }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.manageWorkspace);
    const ad = await getOwned(entities, "Ad", data.adId, workspace.id);
    const project = await getOwned(entities, "Project", ad.project_id, workspace.id);
    const creatives = await creativesOf(context, entities, workspace.id, project.id);
    const byId = new Map(creatives.map((a) => [a.id, a]));
    const chosen = (ad.asset_ids ?? []).map((a) => byId.get(a)).filter(Boolean);
    if (chosen.length !== (ad.asset_ids ?? []).length) throw new AccessError("A chosen file is no longer available. Choose again and save.", 400);
    try {
      const result = await sendAdToMeta({
        entities, workspaceId: workspace.id, ad, chosen, bannedTerms: await bannedTermsOf(entities, workspace.id, project), checkOptions: await adCheckOptions(entities, workspace.id, project, ad),
        conn: await metaConnectionOf(entities, workspace.id), settings: await settingsOrNull(),
        input: { dailyBudget: data.dailyBudget, countries: data.countries, notSpecialCategory: data.notSpecialCategory },
        email: normalizeEmail(context.user.email),
      });
      if (result.publish.status === "paused") {
        await logActivity({ context, entities, tenantId: workspace.id, action: "ad.publish", target: { type: "ad", id: ad.id, name: ad.name }, detail: { project_id: project.id, platform: "meta", ads: result.publish.ad_count } });
      } else {
        console.error("meta publish failed", String(result.publish.error_message ?? "").slice(0, 200));
      }
      return { ...result, lockMinutes: SEND_LOCK_MINUTES };
    } catch (error) {
      await noteAuthFailure(entities, await metaConnectionOf(entities, workspace.id), error);
      throw asAccess(error);
    }
  });
