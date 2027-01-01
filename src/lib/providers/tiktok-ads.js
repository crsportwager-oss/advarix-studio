// TikTok API for Business: connecting a workspace's TikTok ad account and uploading an ad's videos and
// the name and picture shown on it (an "identity") to that account, ready to finish in TikTok Ads
// Manager. No campaign is created here. No server-only imports, so it's tested with a fake fetch.
//
// Checked against TikTok's official SDK (tiktok/tiktok-business-api-sdk: endpoints, required fields,
// the Access-Token header, error codes) and the open-source Go SDK bububa/tiktok-business, which mirrors
// TikTok's documentation field by field (January 2027):
// - Sign-in: https://business-api.tiktok.com/portal/auth?app_id&redirect_uri&state. TikTok returns an
//   auth_code (valid one hour, usable once), traded at POST /open_api/v1.3/oauth2/access_token/ with
//   app_id and secret for a long-term access token and the advertiser_ids it can reach.
// - Calls carry the token in an Access-Token header; answers are { code, message, data, request_id }
//   with code 0 for success (HTTP 200 even for most errors). List parameters are JSON in the query.
// - GET /oauth2/advertiser/get/ (app_id, secret) lists { advertiser_id, advertiser_name }.
// - POST /file/video/ad/upload/ with upload_type UPLOAD_BY_URL and video_url returns data: [{ video_id }].
//   TikTok advises keeping videos uploaded by URL under about 10 MB. File names are 1–100 characters and
//   unique in the library, so each carries a date and a random suffix.
// - POST /file/image/ad/upload/ with UPLOAD_BY_URL and image_url returns data: { image_id }.
// - POST /identity/create/ (advertiser_id, display_name up to 100, image_uri: a 1:1 image's id) returns
//   data: { identity_id }; a CUSTOMIZED_USER identity. Without image_uri TikTok uses a default picture.
// - GET /identity/get/ (advertiser_id, identity_type, filtering {keyword: display name}, page_size up to
//   100) lists identities as identity_list: [{ identity_id, display_name }].
// - POST /oauth2/revoke_token/ (app_id, secret, access_token) ends the sign-in.
// TikTok stopped creating Legacy Manual Sales, App and Lead campaigns through the API on 1 January 2027;
// a one-click campaign, when built, uses the Smart+ endpoints.
// VERIFY WITH A REAL ACCOUNT: the first connect and upload from a TikTok ad account.

export const TIKTOK = {
  api: "https://business-api.tiktok.com/open_api/v1.3",
  authorize: "https://business-api.tiktok.com/portal/auth",
  callbackPath: "/api/public-routes/tiktok/callback",
  stateMinutes: 15,
  maxVideos: 10,
  adviseVideoBytes: 10 * 1024 * 1024,
  maxDisplayName: 100,
};

export class TikTokError extends Error {
  /** kind: "auth" (reconnect needed), "setup", "policy" or "technical". */
  constructor(kind, message, status = 0, code = null) {
    super(message);
    this.name = "TikTokError";
    this.kind = kind;
    this.status = status;
    this.code = code;
  }
}

export function tiktokConnectUrl({ appId, appUrl, state }) {
  return `${TIKTOK.authorize}?${new URLSearchParams({ app_id: appId, redirect_uri: `${appUrl}${TIKTOK.callbackPath}`, state })}`;
}

const AUTH = new Set([40102, 40103, 40104, 40105, 40107, 40114]);
const BUSY = new Set([40100, 40132, 40202]);
const NO_ACCESS = new Set([40001, 40003, 40113, 40117, 40118, 40125, 40130, 40301]);

/** Turns a TikTok answer with a non-zero code into a TikTokError with a plain message. */
export function mapTikTokError(status, body) {
  const code = Number(body?.code);
  const message = String(body?.message ?? "").slice(0, 300).replace(/[\r\n]+/g, " ");
  if (AUTH.has(code) || status === 401) return new TikTokError("auth", "The TikTok connection has expired or was removed. Connect again in Settings.", status, code || null);
  if (BUSY.has(code) || status === 429) return new TikTokError("technical", "TikTok is busy. Try again in a minute.", status, code || null);
  if (NO_ACCESS.has(code)) return new TikTokError("setup", `TikTok refused access${message ? `: ${message}` : "."} Check this TikTok account can manage the chosen ad account, and that the app has the permissions it needs.`, status, code);
  if (code === 40300 || code === 40302) return new TikTokError("setup", "That TikTok ad account no longer exists or isn't available. Choose it again in Settings.", status, code);
  if (code >= 50000 || status >= 500) return new TikTokError("technical", "TikTok had a problem. Try again.", status, code || null);
  return new TikTokError("setup", `TikTok refused${message ? `: ${message}` : "."}`, status, code || null);
}

async function tiktokCall(fetchFn, method, path, { token, query, body } = {}) {
  const url = `${TIKTOK.api}${path}${query ? `?${new URLSearchParams(query)}` : ""}`;
  const headers = { "Content-Type": "application/json" };
  if (token) headers["Access-Token"] = token;
  const res = await fetchFn(url, { method, headers, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(60_000) }).catch(() => null);
  if (!res) throw new TikTokError("technical", "TikTok didn't answer. Try again.");
  const json = await res.json().catch(() => ({}));
  if (!res.ok || Number(json?.code) !== 0) throw mapTikTokError(res.status, json);
  return json.data ?? {};
}

/** Trades the sign-in's auth_code for the long-term access token and the ad accounts it can reach. */
export async function exchangeTikTokCode({ authCode, appId, secret, fetchFn = fetch }) {
  const data = await tiktokCall(fetchFn, "POST", "/oauth2/access_token/", { body: { app_id: appId, secret, auth_code: authCode } });
  if (!data.access_token) throw new TikTokError("setup", "TikTok didn't give Studio access. Connect again.");
  return { token: data.access_token, advertiserIds: (data.advertiser_ids ?? []).map(String) };
}

/** Ends the sign-in at TikTok. Best effort: disconnecting goes ahead either way. */
export async function revokeTikTokToken({ token, appId, secret, fetchFn = fetch }) {
  try {
    await tiktokCall(fetchFn, "POST", "/oauth2/revoke_token/", { body: { app_id: appId, secret, access_token: token } });
    return true;
  } catch {
    return false;
  }
}

const trim = (s, n) => [...String(s ?? "").trim()].slice(0, n).join("");

export function tiktokClient({ token, appId, secret, fetchFn = fetch }) {
  return {
    /** The ad accounts this sign-in can use: [{ id, name }]. */
    advertisers: async () => {
      const data = await tiktokCall(fetchFn, "GET", "/oauth2/advertiser/get/", { token, query: { app_id: appId, secret } });
      return (data.list ?? []).map((a) => ({ id: String(a.advertiser_id), name: a.advertiser_name || String(a.advertiser_id) })).filter((a) => /^\d{1,30}$/.test(a.id));
    },
    uploadVideoByUrl: async (advertiserId, url, fileName) => {
      const data = await tiktokCall(fetchFn, "POST", "/file/video/ad/upload/", { token, body: { advertiser_id: advertiserId, upload_type: "UPLOAD_BY_URL", video_url: url, file_name: trim(fileName, 100) } });
      const video = Array.isArray(data) ? data[0] : data;
      if (!video?.video_id) throw new TikTokError("technical", "TikTok didn't return the uploaded video.");
      return String(video.video_id);
    },
    uploadImageByUrl: async (advertiserId, url, fileName) => {
      const data = await tiktokCall(fetchFn, "POST", "/file/image/ad/upload/", { token, body: { advertiser_id: advertiserId, upload_type: "UPLOAD_BY_URL", image_url: url, file_name: trim(fileName, 100) } });
      if (!data?.image_id) throw new TikTokError("technical", "TikTok didn't return the uploaded image.");
      return String(data.image_id);
    },
    /** Whether a custom identity still exists in the ad account (the customer may have deleted it). */
    identityExists: async (advertiserId, identityId, displayName) => {
      const data = await tiktokCall(fetchFn, "GET", "/identity/get/", { token, query: { advertiser_id: advertiserId, identity_type: "CUSTOMIZED_USER", filtering: JSON.stringify({ keyword: displayName }), page_size: "100" } });
      return (data.identity_list ?? []).some((i) => String(i.identity_id) === String(identityId));
    },
    createIdentity: async (advertiserId, displayName, imageId) => {
      const data = await tiktokCall(fetchFn, "POST", "/identity/create/", { token, body: { advertiser_id: advertiserId, display_name: trim(displayName, TIKTOK.maxDisplayName), ...(imageId ? { image_uri: imageId } : {}) } });
      if (!data?.identity_id) throw new TikTokError("technical", "TikTok didn't return the new identity.");
      return String(data.identity_id);
    },
  };
}

/** Unique file names for TikTok's library: the original name, a date and a random suffix, 100 at most. */
export function libraryName(name, stamp) {
  const clean = String(name ?? "file").replace(/[\r\n\t]+/g, " ").trim() || "file";
  const dot = clean.lastIndexOf(".");
  const [base, ext] = dot > 0 ? [clean.slice(0, dot), clean.slice(dot)] : [clean, ""];
  const tail = ` · ${stamp}${ext}`;
  return `${trim(base, 100 - [...tail].length)}${tail}`;
}

/** TikTok Ads Manager. Deep links need ids Studio doesn't keep, so this opens the start page. */
export const TIKTOK_ADS_MANAGER = "https://ads.tiktok.com/";
