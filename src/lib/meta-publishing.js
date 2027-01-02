// The steps behind connecting Meta and sending an ad to it, with every outside dependency passed in
// (entities, the Meta client, file downloads), so they're tested end to end against a fake Meta.
import { noteAuthFailure } from "@/lib/ad-connection-auth";
import { checkAdFor } from "@/lib/ad-specs";
import { META, MetaError, createVideoAd, decryptToken, encryptToken, exchangeCode, metaClient, publishPaused, sha256Hex, toMinorUnits, verifyState } from "@/lib/providers/meta-ads";

const DAY = 24 * 3600 * 1000;
// A send with videos stays "sending" while Meta processes them; after this it's stopped and deleted.
export const VIDEO_DEADLINE_MINUTES = 30;
// A second send of the same ad is refused while one is under way (videos included).
export const SEND_LOCK_MINUTES = VIDEO_DEADLINE_MINUTES + 10;
export const MIN_CHECK_SECONDS = 5;

/**
 * Why a sign-in didn't work. Only these codes travel in the address back to Settings, never free text,
 * so a crafted link can't make Studio show a message of someone else's choosing.
 */
export const CONNECT_ERRORS = {
  cancelled: "The Meta sign-in was cancelled.",
  expired: "This sign-in link is invalid or has expired. Start again from Settings.",
  used: "This sign-in was already used or has expired. Start again from Settings.",
  not_manager: "Only the workspace's owners and admins can connect Meta.",
  permissions: "Meta didn't give Studio the permissions it needs. Connect again and allow every permission asked for.",
  failed: "Connecting to Meta failed. Try again.",
};

export const metaConnectionOf = async (entities, workspaceId) =>
  (await entities.AdAccountConnection.filter({ tenant_id: workspaceId, platform: "meta" }, "-created_date", 5)).find((c) => c.tenant_id === workspaceId) ?? null;

/** Disconnects the workspace's Meta connection if this person made it (they left or were removed). */
export async function disconnectMetaOf(entities, workspaceId, email) {
  const who = String(email ?? "").trim().toLowerCase();
  const conn = await metaConnectionOf(entities, workspaceId);
  if (!conn || conn.status !== "connected" || String(conn.connected_by_email ?? "").toLowerCase() !== who) return false;
  await entities.AdAccountConnection.update(conn.id, { status: "disconnected", token_encrypted: "", token_expires_at: null, oauth_nonce_hash: "", oauth_nonce_expires_at: null, auth_failed_at: null, auth_notice_at: null });
  return true;
}

/** What the screens may see of a connection: never the token. */
export function connectionView(c, now = Date.now()) {
  if (!c || c.status !== "connected") return null;
  const expiresAt = c.token_expires_at ?? null;
  return {
    providerUserName: c.provider_user_name ?? null,
    adAccount: c.ad_account_id ? { id: c.ad_account_id, name: c.ad_account_name ?? c.ad_account_id, currency: c.currency ?? "" } : null,
    page: c.page_id ? { id: c.page_id, name: c.page_name ?? c.page_id } : null,
    expiresAt,
    // refused: Meta turned down the stored sign-in (for example, access removed in Facebook's settings).
    refused: Boolean(c.auth_failed_at),
    expired: Boolean(c.auth_failed_at) || Boolean(expiresAt && Date.parse(expiresAt) <= now),
    expiresSoon: Boolean(expiresAt && Date.parse(expiresAt) - now <= 7 * DAY),
    connectedBy: c.connected_by_email ?? null,
    connectedAt: c.connected_at ?? null,
  };
}

/**
 * Finishes a sign-in from Meta's callback. Checks the signed state, that its one-time value matches the
 * sign-in this workspace started and hasn't expired, and that the person is still an owner or admin.
 * Returns { ok: true, tenantId } or { ok: false, tenantId?, reason }.
 */
export async function completeConnect({ entities, state, code, settings, isManager, fetchFn = fetch, now = Date.now() }) {
  const s = await verifyState(state, settings.appSecret, now);
  if (!s) return { ok: false, code: "expired", reason: CONNECT_ERRORS.expired };
  const conn = await metaConnectionOf(entities, s.tenantId);
  const nonceOk = conn?.oauth_nonce_hash && conn.oauth_nonce_hash === (await sha256Hex(s.nonce)) && Date.parse(conn.oauth_nonce_expires_at ?? "") > now;
  if (!nonceOk) return { ok: false, tenantId: s.tenantId, code: "used", reason: CONNECT_ERRORS.used };
  // One use only, whatever happens next.
  await entities.AdAccountConnection.update(conn.id, { oauth_nonce_hash: "", oauth_nonce_expires_at: null });
  if (!(await isManager(s.tenantId, s.email))) return { ok: false, tenantId: s.tenantId, code: "not_manager", reason: CONNECT_ERRORS.not_manager };
  if (!code || code.length > 2000) return { ok: false, tenantId: s.tenantId, code: "failed", reason: CONNECT_ERRORS.failed };
  try {
    const { token, expiresIn } = await exchangeCode({ code, appId: settings.appId, appSecret: settings.appSecret, appUrl: settings.appUrl, fetchFn });
    const me = await metaClient({ token, appSecret: settings.appSecret, fetchFn }).me();
    // Reconnecting as the same Meta person (to renew the token) keeps the chosen ad account and Page.
    const samePerson = conn.provider_user_id && conn.provider_user_id === me.id;
    await entities.AdAccountConnection.update(conn.id, {
      status: "connected", auth_failed_at: null, auth_notice_at: null, token_encrypted: await encryptToken(token, settings.tokenKey), token_expires_at: new Date(now + expiresIn * 1000).toISOString(),
      provider_user_id: me.id, provider_user_name: me.name, connected_by_email: s.email, connected_at: new Date(now).toISOString(), disconnected_at: null, data_erased_at: null,
      ...(samePerson ? {} : { ad_account_id: "", ad_account_name: "", currency: "", page_id: "", page_name: "" }),
    });
    return { ok: true, tenantId: s.tenantId, email: s.email };
  } catch (error) {
    console.error("meta connect failed", error?.kind ?? "", String(error?.message ?? "").slice(0, 120));
    return { ok: false, tenantId: s.tenantId, code: error?.kind === "setup" ? "permissions" : "failed", reason: CONNECT_ERRORS.failed };
  }
}

/** A Meta client for a connected workspace, or a MetaError explaining what to do. */
export async function clientFor(conn, settings, { fetchFn = fetch, now = Date.now() } = {}) {
  if (!settings) throw new MetaError("setup", "Meta isn't set up for this app yet.");
  const view = connectionView(conn, now);
  if (!view) throw new MetaError("auth", "Connect a Meta account in Settings first.");
  if (view.refused) throw new MetaError("auth", "Meta refused Studio's access. Connect again in Settings.");
  if (view.expired) throw new MetaError("auth", "The Meta connection has expired. Connect again in Settings.");
  return metaClient({ token: await decryptToken(conn.token_encrypted, settings.tokenKey), appSecret: settings.appSecret, fetchFn });
}

/** Downloads one of the workspace's files for upload, refusing anything over the platform's image limit. */
export async function fetchBytes(url, fetchFn = fetch, max = META.maxImageBytes, tooBig = "An image is over Meta's 30 MB limit.") {
  if (!/^https:\/\//.test(url ?? "")) throw new MetaError("technical", "A file couldn't be read from storage.");
  const res = await fetchFn(url, { signal: AbortSignal.timeout(60_000) }).catch(() => null);
  if (!res?.ok) throw new MetaError("technical", "A file couldn't be read from storage. Try again.");
  if (Number(res.headers.get("content-length") ?? 0) > max) throw new MetaError("setup", tooBig);
  const bytes = await res.arrayBuffer();
  if (bytes.byteLength > max) throw new MetaError("setup", tooBig);
  return bytes;
}

const accountNumber = (id) => String(id ?? "").replace(/^act_/, "");
export const adsManagerUrl = (accountId, campaignId) =>
  `https://adsmanager.facebook.com/adsmanager/manage/campaigns?act=${encodeURIComponent(accountNumber(accountId))}${campaignId ? `&selected_campaign_ids=${encodeURIComponent(campaignId)}` : ""}`;

export const publishView = (p) => ({
  id: p.id, status: p.status, campaign_id: p.campaign_id ?? null, ad_count: (p.ad_ids ?? []).length, videos_processing: (p.pending_videos ?? []).length,
  daily_budget_minor: p.daily_budget_minor ?? null, currency: p.currency ?? "", countries: p.countries ?? [],
  error_message: p.error_message ?? null, cleaned_up: p.cleaned_up ?? null, sent_by_email: p.sent_by_email ?? null,
  created_date: p.created_date ?? null, finished_at: p.finished_at ?? null,
  ads_manager_url: p.status === "paused" && p.campaign_id ? adsManagerUrl(p.ad_account_id, p.campaign_id) : null,
});

/**
 * Sends an ad to Meta as a paused campaign. Runs every Meta check again, refuses a second send while one
 * is under way, records each created id as it goes, and records a failure (after deleting what was made).
 * Throws MetaError only for problems found before anything is sent; returns { publish } otherwise.
 */
export async function sendAdToMeta({ entities, workspaceId, ad, chosen, checkOptions = null, bannedTerms, conn, settings, input, email, fetchFn = fetch, now = Date.now() }) {
  if (!(ad.platforms ?? []).includes("meta")) throw new MetaError("setup", "This ad isn't set up for Meta. Tick Meta and save first.");
  const check = checkAdFor("meta", ad, chosen, checkOptions ?? { bannedTerms });
  if (!check.ready) throw new MetaError("setup", `Fix these first: ${check.errors.map((e) => e.message).join(" ")}`);
  const fit = new Set(check.placements.flatMap((p) => p.assets));
  const images = chosen.filter((a) => fit.has(a.id) && a.type === "image");
  const videos = chosen.filter((a) => fit.has(a.id) && a.type === "video");
  if (!images.length && !videos.length) throw new MetaError("setup", "Choose an image or video that fits Feed or Stories.");
  const client = await clientFor(conn, settings, { fetchFn, now });
  if (!conn.ad_account_id || !conn.page_id) throw new MetaError("setup", "Choose the ad account and Page in Settings first.");
  if (!input.notSpecialCategory) throw new MetaError("setup", "Confirm the ad isn't about credit, jobs, housing, or social issues, elections or politics. Those need Meta's special ad category, which Studio doesn't send yet.");
  const countries = [...new Set(input.countries.map((c) => String(c).trim().toUpperCase()))];
  if (!countries.length || countries.some((c) => !/^[A-Z]{2}$/.test(c))) throw new MetaError("setup", "Enter countries as two-letter codes, such as CA, US.");
  const dailyBudgetMinor = toMinorUnits(input.dailyBudget, conn.currency);

  const recent = await entities.AdPublish.filter({ tenant_id: workspaceId, ad_id: ad.id, status: "sending" }, "-created_date", 5);
  if (recent.some((p) => (p.platform ?? "meta") === "meta" && now - Date.parse(p.created_date ?? 0) < SEND_LOCK_MINUTES * 60_000)) throw new MetaError("setup", "This ad is already being sent. Wait a moment, then check its history.");

  const publish = await entities.AdPublish.create({
    tenant_id: workspaceId, project_id: ad.project_id, ad_id: ad.id, platform: "meta", status: "sending", ad_account_id: conn.ad_account_id,
    daily_budget_minor: dailyBudgetMinor, currency: conn.currency, countries, asset_ids: [...images, ...videos].map((a) => a.id), ad_ids: [], pending_videos: [], sent_by_email: email,
  });
  const save = (patch) => entities.AdPublish.update(publish.id, patch);
  try {
    const files = [];
    for (const a of images) files.push({ id: a.id, name: a.name, bytes: await fetchBytes(a.preview_url, fetchFn) });
    const created = await publishPaused({
      client, accountId: conn.ad_account_id, pageId: conn.page_id, ad, images: files, dailyBudgetMinor, countries,
      videos: videos.map((a) => ({ id: a.id, name: a.name, url: a.preview_url })),
      onStep: (c) => save({ campaign_id: c.campaign_id ?? "", adset_id: c.adset_id ?? "", ad_ids: c.ad_ids, pending_videos: c.pending_videos }),
    });
    const waiting = created.pending_videos.length > 0;
    const done = await save({
      status: waiting ? "sending" : "paused", campaign_id: created.campaign_id, adset_id: created.adset_id, ad_ids: created.ad_ids,
      pending_videos: created.pending_videos, last_checked_at: new Date(now).toISOString(), ...(waiting ? {} : { finished_at: new Date(now).toISOString() }),
    });
    return { publish: publishView({ ...publish, ...done }) };
  } catch (error) {
    await noteAuthFailure(entities, conn, error, now);
    const created = error?.created ?? {};
    const failed = await save({
      status: "failed", error_message: String(error?.message ?? "Sending to Meta failed.").slice(0, 500),
      campaign_id: created.campaign_id ?? "", adset_id: created.adset_id ?? "", ad_ids: created.ad_ids ?? [],
      cleaned_up: created.campaign_id ? Boolean(error?.cleaned) : null, finished_at: new Date(now).toISOString(),
    });
    return { publish: publishView({ ...publish, ...failed }) };
  }
}

/**
 * A send still "sending" with no videos waiting, past the lock, was interrupted part-way (the server
 * stopped mid-send). Deletes what it made, if it can, and records the failure. Returns the record or null.
 */
export async function settleStaleSend({ entities, publish, conn, settings, fetchFn = fetch, now = Date.now() }) {
  if (publish.status !== "sending" || (publish.pending_videos ?? []).length) return null;
  if (now - Date.parse(publish.created_date ?? 0) < SEND_LOCK_MINUTES * 60_000) return null;
  let cleaned = null;
  if (publish.campaign_id) {
    const client = await clientFor(conn, settings, { fetchFn, now }).catch(() => null);
    cleaned = client ? Boolean(await client.remove(publish.campaign_id)) : false;
  }
  const message = cleaned === false
    ? "Sending stopped part-way. Part of it may still be in Ads Manager, paused; check and delete it there, then send again."
    : "Sending stopped part-way, so what was made was deleted. Send again.";
  return { ...publish, ...(await entities.AdPublish.update(publish.id, { status: "failed", error_message: message, cleaned_up: cleaned, finished_at: new Date(now).toISOString() })) };
}

/**
 * Moves a send with videos along: for each video Meta has finished processing, adds its paused ad. When
 * none is left, the send is done ("paused"). A video Meta couldn't process, or a send past the deadline,
 * fails the whole send and deletes the campaign. Returns the updated record, or null when there was
 * nothing to do (not sending, no videos waiting, or checked under MIN_CHECK_SECONDS ago).
 */
export async function advanceMetaPublish({ entities, publish: current, ad, conn, settings, fetchFn = fetch, now = Date.now(), minCheckSeconds = MIN_CHECK_SECONDS }) {
  let publish = current;
  let pending = publish.pending_videos ?? [];
  if (publish.status !== "sending" || !pending.length) return null;
  if (publish.last_checked_at && now - Date.parse(publish.last_checked_at) < minCheckSeconds * 1000) return null;
  // Claim this check, so the open page and the background run never add the same video's ad twice.
  const claim = crypto.randomUUID();
  await entities.AdPublish.update(publish.id, { check_claim: claim, last_checked_at: new Date(now).toISOString() });
  const fresh = await entities.AdPublish.get(publish.id);
  if (fresh?.check_claim !== claim) return null;
  publish = { ...publish, ...fresh };
  pending = publish.pending_videos ?? [];
  if (publish.status !== "sending" || !pending.length) return null;
  const save = async (patch) => ({ ...publish, ...(await entities.AdPublish.update(publish.id, patch)) });
  const fail = async (message, client) => {
    const cleaned = client && publish.campaign_id ? Boolean(await client.remove(publish.campaign_id)) : false;
    return save({ status: "failed", error_message: message.slice(0, 500), cleaned_up: publish.campaign_id ? cleaned : null, pending_videos: [], finished_at: new Date(now).toISOString() });
  };
  let client;
  try {
    client = await clientFor(conn, settings, { fetchFn, now });
  } catch (error) {
    if (now - Date.parse(publish.created_date) > VIDEO_DEADLINE_MINUTES * 60_000) return fail(`${error.message} The videos couldn't be finished. Delete the paused campaign in Ads Manager if it's still there.`, null);
    return save({ last_checked_at: new Date(now).toISOString() });
  }
  if (now - Date.parse(publish.created_date) > VIDEO_DEADLINE_MINUTES * 60_000) {
    return fail(`Meta didn't finish processing the video within ${VIDEO_DEADLINE_MINUTES} minutes, so the campaign was deleted. Try sending again.`, client);
  }
  if (!ad || !conn.page_id) return fail("The ad or the chosen Page is no longer available, so the campaign was deleted.", client);
  // Videos still waiting for their ad; each one leaves this list, and the record, as soon as its ad exists.
  let remaining = [...pending];
  const adIds = [...(publish.ad_ids ?? [])];
  try {
    for (const v of pending) {
      const status = await client.videoStatus(v.video_id);
      if (status === "error") return fail(`Meta couldn't process ${v.name}, so the campaign was deleted. Check the video plays, then send again.`, client);
      if (status === "processing") continue;
      const made = await createVideoAd({ client, accountId: publish.ad_account_id, pageId: conn.page_id, adsetId: publish.adset_id, ad, videoId: v.video_id, name: v.name });
      adIds.push(made.ad_id);
      remaining = remaining.filter((p) => p.video_id !== v.video_id);
      // Saved straight away, so a later retry never makes the same video's ad twice.
      await entities.AdPublish.update(publish.id, { ad_ids: adIds, pending_videos: remaining });
    }
  } catch (error) {
    // Meta busy or unreachable: try again on the next check (until the deadline).
    if (error instanceof MetaError && error.kind === "technical") return save({ ad_ids: adIds, pending_videos: remaining, last_checked_at: new Date(now).toISOString() });
    return fail(`${error?.message ?? "Adding the video ad failed."} The campaign was deleted.`, client);
  }
  if (remaining.length) return save({ ad_ids: adIds, pending_videos: remaining, last_checked_at: new Date(now).toISOString() });
  return save({ status: "paused", ad_ids: adIds, pending_videos: [], last_checked_at: new Date(now).toISOString(), finished_at: new Date(now).toISOString() });
}
