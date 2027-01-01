// The steps behind connecting Meta and sending an ad to it, with every outside dependency passed in
// (entities, the Meta client, file downloads), so they're tested end to end against a fake Meta.
import { checkAdFor } from "@/lib/ad-specs";
import { META, MetaError, decryptToken, encryptToken, exchangeCode, metaClient, publishPaused, sha256Hex, toMinorUnits, verifyState } from "@/lib/providers/meta-ads";

const DAY = 24 * 3600 * 1000;
export const SEND_LOCK_MINUTES = 10;

export const metaConnectionOf = async (entities, workspaceId) =>
  (await entities.AdAccountConnection.filter({ tenant_id: workspaceId, platform: "meta" }, "-created_date", 5)).find((c) => c.tenant_id === workspaceId) ?? null;

/** What the screens may see of a connection: never the token. */
export function connectionView(c, now = Date.now()) {
  if (!c || c.status !== "connected") return null;
  const expiresAt = c.token_expires_at ?? null;
  return {
    providerUserName: c.provider_user_name ?? null,
    adAccount: c.ad_account_id ? { id: c.ad_account_id, name: c.ad_account_name ?? c.ad_account_id, currency: c.currency ?? "" } : null,
    page: c.page_id ? { id: c.page_id, name: c.page_name ?? c.page_id } : null,
    expiresAt,
    expired: Boolean(expiresAt && Date.parse(expiresAt) <= now),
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
  if (!s) return { ok: false, reason: "This sign-in link is invalid or has expired. Start again from Settings." };
  const conn = await metaConnectionOf(entities, s.tenantId);
  const nonceOk = conn?.oauth_nonce_hash && conn.oauth_nonce_hash === (await sha256Hex(s.nonce)) && Date.parse(conn.oauth_nonce_expires_at ?? "") > now;
  if (!nonceOk) return { ok: false, tenantId: s.tenantId, reason: "This sign-in was already used or has expired. Start again from Settings." };
  // One use only, whatever happens next.
  await entities.AdAccountConnection.update(conn.id, { oauth_nonce_hash: "", oauth_nonce_expires_at: null });
  if (!(await isManager(s.tenantId, s.email))) return { ok: false, tenantId: s.tenantId, reason: "Only the workspace's owners and admins can connect Meta." };
  if (!code || code.length > 2000) return { ok: false, tenantId: s.tenantId, reason: "Meta didn't complete the sign-in." };
  try {
    const { token, expiresIn } = await exchangeCode({ code, appId: settings.appId, appSecret: settings.appSecret, appUrl: settings.appUrl, fetchFn });
    const me = await metaClient({ token, appSecret: settings.appSecret, fetchFn }).me();
    await entities.AdAccountConnection.update(conn.id, {
      status: "connected", token_encrypted: await encryptToken(token, settings.tokenKey), token_expires_at: new Date(now + expiresIn * 1000).toISOString(),
      provider_user_name: me.name, connected_by_email: s.email, connected_at: new Date(now).toISOString(),
      ad_account_id: "", ad_account_name: "", currency: "", page_id: "", page_name: "",
    });
    return { ok: true, tenantId: s.tenantId, email: s.email };
  } catch (error) {
    return { ok: false, tenantId: s.tenantId, reason: error instanceof MetaError ? error.message : "Connecting to Meta failed. Try again." };
  }
}

/** A Meta client for a connected workspace, or a MetaError explaining what to do. */
export async function clientFor(conn, settings, { fetchFn = fetch, now = Date.now() } = {}) {
  if (!settings) throw new MetaError("setup", "Meta isn't set up for this app yet.");
  const view = connectionView(conn, now);
  if (!view) throw new MetaError("auth", "Connect a Meta account in Settings first.");
  if (view.expired) throw new MetaError("auth", "The Meta connection has expired. Connect again in Settings.");
  return metaClient({ token: await decryptToken(conn.token_encrypted, settings.tokenKey), appSecret: settings.appSecret, fetchFn });
}

/** Downloads one of the workspace's files for upload, refusing anything over Meta's image limit. */
export async function fetchBytes(url, fetchFn = fetch, max = META.maxImageBytes) {
  if (!/^https:\/\//.test(url ?? "")) throw new MetaError("technical", "A file couldn't be read from storage.");
  const res = await fetchFn(url, { signal: AbortSignal.timeout(60_000) }).catch(() => null);
  if (!res?.ok) throw new MetaError("technical", "A file couldn't be read from storage. Try again.");
  if (Number(res.headers.get("content-length") ?? 0) > max) throw new MetaError("setup", "An image is over Meta's 30 MB limit.");
  const bytes = await res.arrayBuffer();
  if (bytes.byteLength > max) throw new MetaError("setup", "An image is over Meta's 30 MB limit.");
  return bytes;
}

const accountNumber = (id) => String(id ?? "").replace(/^act_/, "");
export const adsManagerUrl = (accountId, campaignId) =>
  `https://adsmanager.facebook.com/adsmanager/manage/campaigns?act=${encodeURIComponent(accountNumber(accountId))}${campaignId ? `&selected_campaign_ids=${encodeURIComponent(campaignId)}` : ""}`;

export const publishView = (p) => ({
  id: p.id, status: p.status, campaign_id: p.campaign_id ?? null, ad_count: (p.ad_ids ?? []).length,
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
export async function sendAdToMeta({ entities, workspaceId, ad, chosen, bannedTerms, conn, settings, input, email, fetchFn = fetch, now = Date.now() }) {
  if (!(ad.platforms ?? []).includes("meta")) throw new MetaError("setup", "This ad isn't set up for Meta. Tick Meta and save first.");
  const check = checkAdFor("meta", ad, chosen, { bannedTerms });
  if (!check.ready) throw new MetaError("setup", `Fix these first: ${check.errors.map((e) => e.message).join(" ")}`);
  const fit = new Set(check.placements.flatMap((p) => p.assets));
  const images = chosen.filter((a) => fit.has(a.id) && a.type === "image");
  if (!images.length) throw new MetaError("setup", "Sending to Meta takes images for now. Choose an image that fits Feed or Stories (videos are coming next).");
  const client = await clientFor(conn, settings, { fetchFn, now });
  if (!conn.ad_account_id || !conn.page_id) throw new MetaError("setup", "Choose the ad account and Page in Settings first.");
  if (!input.notSpecialCategory) throw new MetaError("setup", "Confirm the ad isn't about credit, jobs, housing, or social issues, elections or politics. Those need Meta's special ad category, which Studio doesn't send yet.");
  const countries = [...new Set(input.countries.map((c) => String(c).trim().toUpperCase()))];
  if (!countries.length || countries.some((c) => !/^[A-Z]{2}$/.test(c))) throw new MetaError("setup", "Enter countries as two-letter codes, such as CA, US.");
  const dailyBudgetMinor = toMinorUnits(input.dailyBudget, conn.currency);

  const recent = await entities.AdPublish.filter({ tenant_id: workspaceId, ad_id: ad.id, status: "sending" }, "-created_date", 5);
  if (recent.some((p) => now - Date.parse(p.created_date ?? 0) < SEND_LOCK_MINUTES * 60_000)) throw new MetaError("setup", "This ad is already being sent. Wait a moment, then check its history.");

  const publish = await entities.AdPublish.create({
    tenant_id: workspaceId, project_id: ad.project_id, ad_id: ad.id, platform: "meta", status: "sending", ad_account_id: conn.ad_account_id,
    daily_budget_minor: dailyBudgetMinor, currency: conn.currency, countries, asset_ids: images.map((a) => a.id), ad_ids: [], sent_by_email: email,
  });
  const save = (patch) => entities.AdPublish.update(publish.id, patch);
  try {
    const files = [];
    for (const a of images) files.push({ id: a.id, name: a.name, bytes: await fetchBytes(a.preview_url, fetchFn) });
    const created = await publishPaused({
      client, accountId: conn.ad_account_id, pageId: conn.page_id, ad, images: files, dailyBudgetMinor, countries,
      onStep: (c) => save({ campaign_id: c.campaign_id ?? "", adset_id: c.adset_id ?? "", ad_ids: c.ad_ids }),
    });
    const done = await save({ status: "paused", campaign_id: created.campaign_id, adset_id: created.adset_id, ad_ids: created.ad_ids, finished_at: new Date(now).toISOString() });
    return { publish: publishView({ ...publish, ...done }) };
  } catch (error) {
    const created = error?.created ?? {};
    const failed = await save({
      status: "failed", error_message: String(error?.message ?? "Sending to Meta failed.").slice(0, 500),
      campaign_id: created.campaign_id ?? "", adset_id: created.adset_id ?? "", ad_ids: created.ad_ids ?? [],
      cleaned_up: created.campaign_id ? Boolean(error?.cleaned) : null, finished_at: new Date(now).toISOString(),
    });
    return { publish: publishView({ ...publish, ...failed }) };
  }
}
