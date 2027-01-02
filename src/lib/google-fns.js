// Server functions for Google Ads: connecting a workspace's account (owners and admins), choosing the
// Google Ads account, and sending an ad as a paused Display campaign. Tokens never leave the server.
import { noteAuthFailure } from "@/lib/ad-connection-auth";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { logActivity } from "@/lib/activity.server";
import { adCheckOptions, bannedTermsOf, creativesOf } from "@/lib/ad-data.server";
import { requireUser } from "@/lib/auth-middleware";
import { GOOGLE_DISCONNECT_PATCH, GOOGLE_SEND_LOCK_MINUTES, googleClientFor, googleConnectionOf, googleConnectionView, googlePublishView, sendAdToGoogle, settleStaleGoogleSend } from "@/lib/google-publishing";
import { GOOGLE_ADS, GoogleAdsError, accessibleAccounts, googleConnectUrl, revokeGoogleToken } from "@/lib/providers/google-ads";
import { decryptToken, sha256Hex, signState } from "@/lib/providers/meta-ads";
import { newToken } from "@/lib/review-crypto";
import { AccessError, CAN, getOwned, normalizeEmail, requireWorkspaceRole } from "@/lib/workspace.server";

const id = z.string().min(1).max(100);
const asAccess = (error) => {
  if (error instanceof GoogleAdsError) return new AccessError(error.message, error.kind === "auth" ? 409 : error.kind === "technical" ? 502 : 400);
  return error;
};
const settingsOrNull = async () => (await import("@/lib/providers/google-ads.server")).googleAdsSettings();

/** Whether Google Ads is set up for the app, this workspace's connection (no token), and who may manage it. */
export const getGoogleConnection = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, adId: id.nullable().default(null) }))
  .handler(async ({ data, context }) => {
    const { entities, workspace, membership } = await requireWorkspaceRole(context, data.tenantId);
    const conn = await googleConnectionOf(entities, workspace.id);
    let publishes = data.adId ? (await entities.AdPublish.filter({ tenant_id: workspace.id, ad_id: data.adId, platform: "google" }, "-created_date", 10)).filter((p) => p.tenant_id === workspace.id) : [];
    publishes = await Promise.all(publishes.map(async (p) => (await settleStaleGoogleSend({ entities, publish: p })) ?? p));
    return {
      configured: Boolean(await settingsOrNull()),
      connection: googleConnectionView(conn),
      canManage: CAN.manageWorkspace.includes(membership.role),
      publishes: publishes.map(googlePublishView),
    };
  });

/** Starts connecting: returns Google's sign-in address with a signed, one-time state. */
export const startGoogleConnect = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.manageWorkspace);
    const settings = await settingsOrNull();
    if (!settings) throw new AccessError("Google Ads isn't set up for this app yet. See docs/PROVIDERS.md.", 400);
    const nonce = newToken();
    const exp = Date.now() + GOOGLE_ADS.stateMinutes * 60_000;
    const patch = { oauth_nonce_hash: await sha256Hex(nonce), oauth_nonce_expires_at: new Date(exp).toISOString() };
    const conn = await googleConnectionOf(entities, workspace.id);
    if (conn) await entities.AdAccountConnection.update(conn.id, patch);
    else await entities.AdAccountConnection.create({ tenant_id: workspace.id, platform: "google", status: "pending", ...patch });
    const state = await signState({ tenantId: workspace.id, email: normalizeEmail(context.user.email), nonce, exp }, settings.clientSecret);
    return { url: googleConnectUrl({ clientId: settings.clientId, appUrl: settings.appUrl, state }) };
  });

/** The Google Ads accounts the connected Google account can run ads in. */
export const listGoogleAccounts = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.manageWorkspace);
    try {
      const client = await googleClientFor(await googleConnectionOf(entities, workspace.id), await settingsOrNull());
      return { accounts: (await accessibleAccounts(client)).map(({ loginCustomerId, ...a }) => a) }; // eslint-disable-line no-unused-vars
    } catch (error) {
      await noteAuthFailure(entities, await googleConnectionOf(entities, workspace.id), error);
      throw asAccess(error);
    }
  });

export const chooseGoogleAccount = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, customerId: z.string().regex(/^\d{1,20}$/) }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.manageWorkspace);
    const conn = await googleConnectionOf(entities, workspace.id);
    try {
      // Checked against Google again, so only an account this sign-in can really use is saved.
      const account = (await accessibleAccounts(await googleClientFor(conn, await settingsOrNull()))).find((a) => a.id === data.customerId);
      if (!account) throw new AccessError("That Google Ads account isn't available to this Google account.", 400);
      const updated = await entities.AdAccountConnection.update(conn.id, { ad_account_id: account.id, ad_account_name: account.name, currency: account.currency, login_customer_id: account.loginCustomerId, ad_account_test: account.test });
      await logActivity({ context, entities, tenantId: workspace.id, action: "adaccount.choose", target: { type: "ad_account", id: account.id, name: account.name }, detail: { platform: "google" } });
      return { connection: googleConnectionView(updated) };
    } catch (error) {
      await noteAuthFailure(entities, await googleConnectionOf(entities, workspace.id), error);
      throw asAccess(error);
    }
  });

/** Forgets the sign-in, and asks Google to revoke it. Campaigns already in Google Ads stay there. */
export const disconnectGoogle = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.manageWorkspace);
    const conn = await googleConnectionOf(entities, workspace.id);
    if (conn) {
      const settings = await settingsOrNull();
      if (settings && conn.token_encrypted) {
        const token = await decryptToken(conn.token_encrypted, settings.tokenKey).catch(() => null);
        if (token) await revokeGoogleToken(token);
      }
      await entities.AdAccountConnection.update(conn.id, GOOGLE_DISCONNECT_PATCH);
      await logActivity({ context, entities, tenantId: workspace.id, action: "adaccount.disconnect", target: { type: "ad_account", id: conn.ad_account_id ?? "", name: conn.ad_account_name || "Google Ads" }, detail: { platform: "google" } });
    }
    return { ok: true };
  });

/** Sends one ad to Google Ads as a paused Display campaign. Owners and admins only, since it sets a budget. */
export const publishAdToGoogle = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({
    tenantId: id, adId: id,
    dailyBudget: z.number().positive().max(1_000_000),
    maxCpc: z.number().positive().max(1_000_000),
    countries: z.array(z.string().max(2)).min(1).max(25),
    notEuPolitical: z.boolean(),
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
      const result = await sendAdToGoogle({
        entities, workspaceId: workspace.id, ad, chosen, bannedTerms: await bannedTermsOf(entities, workspace.id, project), checkOptions: await adCheckOptions(entities, workspace.id, project, ad),
        conn: await googleConnectionOf(entities, workspace.id), settings: await settingsOrNull(),
        input: { dailyBudget: data.dailyBudget, maxCpc: data.maxCpc, countries: data.countries, notEuPolitical: data.notEuPolitical },
        email: normalizeEmail(context.user.email),
      });
      if (result.publish.status === "paused") {
        await logActivity({ context, entities, tenantId: workspace.id, action: "ad.publish", target: { type: "ad", id: ad.id, name: ad.name }, detail: { project_id: project.id, platform: "google", ads: result.publish.ad_count } });
      } else {
        console.error("google publish failed", String(result.publish.error_message ?? "").slice(0, 200));
      }
      return { ...result, lockMinutes: GOOGLE_SEND_LOCK_MINUTES };
    } catch (error) {
      await noteAuthFailure(entities, await googleConnectionOf(entities, workspace.id), error);
      throw asAccess(error);
    }
  });
