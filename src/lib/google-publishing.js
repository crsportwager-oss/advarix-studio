// The steps behind connecting Google Ads and sending an ad to it, with every outside dependency passed in
// (entities, fetch), so they're tested end to end against a fake Google. The stored sign-in is a refresh
// token, encrypted; each use trades it for a short-lived access token.
import { noteAuthFailure } from "@/lib/ad-connection-auth";
import { checkAdFor } from "@/lib/ad-specs";
import { fetchBytes } from "@/lib/meta-publishing";
import { GOOGLE_ADS, GOOGLE_ADS_HOME, GoogleAdsError, createdIds, exchangeGoogleCode, formatCustomerId, geoTargetsFor, googleAdsClient, pausedDisplayOperations, refreshAccessToken, toMicros } from "@/lib/providers/google-ads";
import { CURRENCY_UNITS, decryptToken, encryptToken, sha256Hex, verifyState } from "@/lib/providers/meta-ads";

// A send is one request to Google, normally a few seconds. A second send of the same ad is refused
// meanwhile; a send still "sending" after this was interrupted and is settled by the background run.
export const GOOGLE_SEND_LOCK_MINUTES = 10;

/** Why a sign-in didn't work. Only these codes travel back to Settings in the address, never free text. */
export const GOOGLE_CONNECT_ERRORS = {
  cancelled: "The Google sign-in was cancelled.",
  expired: "This sign-in link is invalid or has expired. Start again from Settings.",
  used: "This sign-in was already used or has expired. Start again from Settings.",
  not_manager: "Only the workspace's owners and admins can connect Google Ads.",
  permissions: "Google didn't give Studio access to Google Ads. Connect again and allow access.",
  failed: "Connecting to Google Ads failed. Try again.",
};

export const googleConnectionOf = async (entities, workspaceId) =>
  (await entities.AdAccountConnection.filter({ tenant_id: workspaceId, platform: "google" }, "-created_date", 5)).find((c) => c.tenant_id === workspaceId) ?? null;

const CLEARED = { status: "disconnected", token_encrypted: "", token_expires_at: null, oauth_nonce_hash: "", oauth_nonce_expires_at: null, auth_failed_at: null, auth_notice_at: null };

/** Disconnects the workspace's Google Ads connection if this person made it (they left or were removed). */
export async function disconnectGoogleOf(entities, workspaceId, email) {
  const who = String(email ?? "").trim().toLowerCase();
  const conn = await googleConnectionOf(entities, workspaceId);
  if (!conn || conn.status !== "connected" || String(conn.connected_by_email ?? "").toLowerCase() !== who) return false;
  await entities.AdAccountConnection.update(conn.id, CLEARED);
  return true;
}
export const GOOGLE_DISCONNECT_PATCH = CLEARED;

/** What the screens may see of a connection: never the token. */
export function googleConnectionView(c) {
  if (!c || c.status !== "connected") return null;
  return {
    adAccount: c.ad_account_id ? { id: c.ad_account_id, label: formatCustomerId(c.ad_account_id), name: c.ad_account_name ?? formatCustomerId(c.ad_account_id), currency: c.currency ?? "", test: Boolean(c.ad_account_test) } : null,
    needsReconnect: Boolean(c.auth_failed_at),
    connectedBy: c.connected_by_email ?? null,
    connectedAt: c.connected_at ?? null,
  };
}

/**
 * Finishes a sign-in from Google's callback: the signed state, the one-time value this workspace issued,
 * and that the person is still an owner or admin. Returns { ok: true, tenantId, email } or { ok: false, tenantId?, code }.
 */
export async function completeGoogleConnect({ entities, state, code, settings, isManager, fetchFn = fetch, now = Date.now() }) {
  const s = await verifyState(state, settings.clientSecret, now);
  if (!s) return { ok: false, code: "expired" };
  const conn = await googleConnectionOf(entities, s.tenantId);
  const nonceOk = conn?.oauth_nonce_hash && conn.oauth_nonce_hash === (await sha256Hex(s.nonce)) && Date.parse(conn.oauth_nonce_expires_at ?? "") > now;
  if (!nonceOk) return { ok: false, tenantId: s.tenantId, code: "used" };
  await entities.AdAccountConnection.update(conn.id, { oauth_nonce_hash: "", oauth_nonce_expires_at: null });
  if (!(await isManager(s.tenantId, s.email))) return { ok: false, tenantId: s.tenantId, code: "not_manager" };
  if (!code || code.length > 2000) return { ok: false, tenantId: s.tenantId, code: "failed" };
  try {
    const { refreshToken, subject } = await exchangeGoogleCode({ code, clientId: settings.clientId, clientSecret: settings.clientSecret, appUrl: settings.appUrl, fetchFn });
    // Reconnecting as the same Google account keeps the chosen Google Ads account.
    const samePerson = Boolean(subject) && conn.provider_user_id === subject;
    await entities.AdAccountConnection.update(conn.id, {
      status: "connected", auth_failed_at: null, auth_notice_at: null, token_encrypted: await encryptToken(refreshToken, settings.tokenKey), token_expires_at: null,
      provider_user_id: subject || null, provider_user_name: null, connected_by_email: s.email, connected_at: new Date(now).toISOString(), disconnected_at: null, data_erased_at: null,
      ...(samePerson ? {} : { ad_account_id: "", ad_account_name: "", currency: "", login_customer_id: "", ad_account_test: false }),
    });
    return { ok: true, tenantId: s.tenantId, email: s.email };
  } catch (error) {
    console.error("google connect failed", error?.kind ?? "", String(error?.code ?? "").slice(0, 60));
    return { ok: false, tenantId: s.tenantId, code: error?.kind === "setup" ? "permissions" : "failed" };
  }
}

/** A Google Ads client for a connected workspace, or a GoogleAdsError explaining what to do. */
export async function googleClientFor(conn, settings, { fetchFn = fetch } = {}) {
  if (!settings) throw new GoogleAdsError("setup", "Google Ads isn't set up for this app yet.");
  if (!googleConnectionView(conn)) throw new GoogleAdsError("auth", "Connect a Google Ads account in Settings first.");
  let refreshToken;
  try {
    refreshToken = await decryptToken(conn.token_encrypted, settings.tokenKey);
  } catch {
    throw new GoogleAdsError("auth", "The Google Ads connection needs to be made again. Connect again in Settings.");
  }
  const accessToken = await refreshAccessToken({ refreshToken, clientId: settings.clientId, clientSecret: settings.clientSecret, fetchFn });
  return googleAdsClient({ accessToken, developerToken: settings.developerToken, fetchFn });
}

export const googlePublishView = (p) => ({
  id: p.id, status: p.status, campaign_id: p.campaign_id ?? null, ad_count: (p.ad_ids ?? []).length,
  daily_budget_minor: p.daily_budget_minor ?? null, currency: p.currency ?? "", countries: p.countries ?? [],
  account: p.ad_account_id ? formatCustomerId(p.ad_account_id) : null,
  error_message: p.error_message ?? null, sent_by_email: p.sent_by_email ?? null,
  created_date: p.created_date ?? null, finished_at: p.finished_at ?? null,
  google_ads_url: p.status === "paused" ? GOOGLE_ADS_HOME : null,
});

const toBase64 = (buf) => {
  const bytes = new Uint8Array(buf);
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};
const stampOf = (now) => `${new Date(now).toISOString().slice(0, 16).replace("T", " ")} ${crypto.randomUUID().slice(0, 4)}`;

/**
 * Sends an ad to Google Ads as a paused Display campaign in one all-or-nothing request. Runs the Google
 * checks again and refuses a second send while one is under way. Throws GoogleAdsError only for problems
 * found before anything is sent; returns { publish } otherwise (paused, or failed with the reason).
 */
export async function sendAdToGoogle({ entities, workspaceId, ad, chosen, checkOptions = null, bannedTerms, conn, settings, input, email, fetchFn = fetch, now = Date.now() }) {
  if (!(ad.platforms ?? []).includes("google")) throw new GoogleAdsError("setup", "This ad isn't set up for Google Ads. Tick Google Ads and save first.");
  const check = checkAdFor("google", ad, chosen, checkOptions ?? { bannedTerms });
  if (!check.ready) throw new GoogleAdsError("setup", `Fix these first: ${check.errors.map((e) => e.message).join(" ")}`);
  const fits = (id) => new Set(check.placements.find((p) => p.id === id)?.assets ?? []);
  const landscape = chosen.filter((a) => fits("landscape").has(a.id)).slice(0, GOOGLE_ADS.maxImagesPerShape);
  const square = chosen.filter((a) => fits("square").has(a.id)).slice(0, GOOGLE_ADS.maxImagesPerShape);
  if (!landscape.length || !square.length) throw new GoogleAdsError("setup", "Google Ads needs at least one landscape and one square image.");
  if (!settings) throw new GoogleAdsError("setup", "Google Ads isn't set up for this app yet.");
  if (!conn?.ad_account_id) throw new GoogleAdsError("setup", "Choose the Google Ads account in Settings first.");
  if (!input.notEuPolitical) throw new GoogleAdsError("setup", "Confirm the ad isn't political advertising aimed at the European Union. Google needs that declaration on every campaign.");
  const countries = [...new Set(input.countries.map((c) => String(c).trim().toUpperCase()))];
  if (!countries.length || countries.some((c) => !/^[A-Z]{2}$/.test(c))) throw new GoogleAdsError("setup", "Enter countries as two-letter codes, such as CA, US.");
  const budgetMicros = toMicros(input.dailyBudget, conn.currency);
  const cpcBidMicros = toMicros(input.maxCpc, conn.currency);
  if (cpcBidMicros > budgetMicros) throw new GoogleAdsError("setup", "The most you'll pay per click can't be more than the daily budget.");

  const recent = await entities.AdPublish.filter({ tenant_id: workspaceId, ad_id: ad.id, status: "sending" }, "-created_date", 5);
  if (recent.some((p) => p.platform === "google" && now - Date.parse(p.created_date ?? 0) < GOOGLE_SEND_LOCK_MINUTES * 60_000)) throw new GoogleAdsError("setup", "This ad is already being sent. Wait a moment, then check its history.");
  const client = await googleClientFor(conn, settings, { fetchFn });

  const publish = await entities.AdPublish.create({
    tenant_id: workspaceId, project_id: ad.project_id, ad_id: ad.id, platform: "google", status: "sending", ad_account_id: conn.ad_account_id,
    daily_budget_minor: Math.round(budgetMicros / (1_000_000 / CURRENCY_UNITS[conn.currency])),
    currency: conn.currency, countries, asset_ids: [...landscape, ...square].map((a) => a.id), ad_ids: [], sent_by_email: email,
  });
  const save = (patch) => entities.AdPublish.update(publish.id, patch);
  // Only a lost answer to the create request itself leaves the outcome unknown.
  let creating = false;
  try {
    const login = conn.login_customer_id || conn.ad_account_id;
    const geoTargets = await geoTargetsFor(client, conn.ad_account_id, login, countries);
    const images = [];
    for (const [shape, list] of [["landscape", landscape], ["square", square]]) {
      for (const a of list) images.push({ shape, name: a.name, base64: toBase64(await fetchBytes(a.preview_url, fetchFn, GOOGLE_ADS.maxImageBytes, "An image is over Google Ads' 5 MB limit.")) });
    }
    const ops = pausedDisplayOperations({ customerId: conn.ad_account_id, ad, images, budgetMicros, cpcBidMicros, geoTargets, stamp: stampOf(now) });
    creating = true;
    const ids = createdIds(await client.mutate(conn.ad_account_id, ops, login));
    if (!ids.campaign_id) throw new GoogleAdsError("technical", "Google Ads didn't say what it created. Check Google Ads before sending again.");
    const done = await save({ status: "paused", campaign_id: ids.campaign_id, adset_id: ids.ad_group_id, ad_ids: ids.ad_ids, finished_at: new Date(now).toISOString() });
    return { publish: googlePublishView({ ...publish, ...done }) };
  } catch (error) {
    // The request is all-or-nothing, so a refusal leaves nothing behind. Only a lost answer is uncertain.
    await noteAuthFailure(entities, conn, error, now);
    const uncertain = creating && (error?.code === "timeout" || error?.code === "network");
    const message = uncertain
      ? "Google Ads didn't answer in time, so Studio can't tell whether the campaign was made. Check Google Ads for a paused campaign with this ad's name before sending again."
      : error?.message ?? "Sending to Google Ads failed.";
    const failed = await save({ status: "failed", error_message: String(message).slice(0, 500), cleaned_up: uncertain ? false : null, finished_at: new Date(now).toISOString() });
    return { publish: googlePublishView({ ...publish, ...failed }) };
  }
}

/** A Google send still "sending" past the lock was interrupted part-way: records the failure. */
export async function settleStaleGoogleSend({ entities, publish, now = Date.now() }) {
  if (publish.platform !== "google" || publish.status !== "sending") return null;
  if (now - Date.parse(publish.created_date ?? 0) < GOOGLE_SEND_LOCK_MINUTES * 60_000) return null;
  const message = "Sending stopped part-way. Check Google Ads for a paused campaign with this ad's name before sending again.";
  return { ...publish, ...(await entities.AdPublish.update(publish.id, { status: "failed", error_message: message, cleaned_up: false, finished_at: new Date(now).toISOString() })) };
}
