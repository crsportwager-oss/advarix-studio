// Meta Marketing API: connecting a workspace's Meta account and sending an ad to it, always PAUSED.
// No server-only imports, so it's tested with a fake fetch. Secrets (app id, app secret, token key) are
// passed in by meta-ads.server.js from Base44 Secrets.
//
// From Meta's docs (January 2027): Graph and Marketing API v27.0. Campaigns with ad set budgets must send
// is_adset_budget_sharing_enabled (required since v24.0). Images go to /act_{id}/adimages and are used by
// hash in object_story_spec.link_data. Videos go to /act_{id}/advideos by file_url (a public https link), are
// ready when status.video_status is "ready", and are used in object_story_spec.video_data with a thumbnail
// image_url. Budgets are whole numbers in the currency's smallest unit.
// VERIFY WITH A REAL ACCOUNT: targeting_automation.advantage_audience and the CTA type names.

export const META = {
  version: "v27.0",
  graph: "https://graph.facebook.com",
  dialog: "https://www.facebook.com",
  scopes: ["ads_management", "business_management", "pages_show_list", "pages_read_engagement", "pages_manage_ads"],
  callbackPath: "/api/public-routes/meta/callback",
  stateMinutes: 15,
  maxImageBytes: 30 * 1024 * 1024,
  maxDailyBudget: 10_000,
};

export const META_CTA = {
  learn_more: "LEARN_MORE", shop_now: "SHOP_NOW", sign_up: "SIGN_UP", book_now: "BOOK_NOW",
  contact_us: "CONTACT_US", get_offer: "GET_OFFER", download: "DOWNLOAD",
};

// Smallest units per currency unit. Only currencies confirmed here are supported; others are refused
// rather than risk a budget 100 times too big or too small.
export const CURRENCY_UNITS = {
  USD: 100, CAD: 100, EUR: 100, GBP: 100, AUD: 100, NZD: 100, CHF: 100, SEK: 100, NOK: 100, DKK: 100,
  PLN: 100, MXN: 100, BRL: 100, INR: 100, ZAR: 100, SGD: 100, HKD: 100, AED: 100, SAR: 100,
  JPY: 1, KRW: 1,
};

export class MetaError extends Error {
  /** kind: "auth" (reconnect needed), "policy" (Meta refused the ad), "setup" or "technical". */
  constructor(kind, message, status = 0, code = null) {
    super(message);
    this.name = "MetaError";
    this.kind = kind;
    this.status = status;
    this.code = code;
  }
}

const enc = new TextEncoder();
const b64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const fromB64url = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");

async function hmac(secret, text) {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return crypto.subtle.sign("HMAC", key, enc.encode(text));
}
const safeEqual = (a, b) => {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i += 1) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
};
export const sha256Hex = async (text) => hex(await crypto.subtle.digest("SHA-256", enc.encode(text)));

// ---------- Token encryption (AES-GCM, key derived from META_TOKEN_KEY) ----------

const aesKey = async (keyText) => crypto.subtle.importKey("raw", await crypto.subtle.digest("SHA-256", enc.encode(`advarix-meta-token:${keyText}`)), "AES-GCM", false, ["encrypt", "decrypt"]);

export async function encryptToken(token, keyText) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, await aesKey(keyText), enc.encode(token));
  return `v1.${b64url(iv)}.${b64url(data)}`;
}

export async function decryptToken(sealed, keyText) {
  const [v, iv, data] = String(sealed ?? "").split(".");
  if (v !== "v1" || !iv || !data) throw new MetaError("auth", "The Meta connection needs to be made again.");
  try {
    return new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromB64url(iv) }, await aesKey(keyText), fromB64url(data)));
  } catch {
    throw new MetaError("auth", "The Meta connection needs to be made again.");
  }
}

// ---------- Sign-in state: proves the callback belongs to a connect request this app started ----------

export async function signState({ tenantId, email, nonce, exp }, secret) {
  const body = b64url(enc.encode(JSON.stringify({ t: tenantId, e: email, n: nonce, x: exp })));
  return `${body}.${b64url(await hmac(`meta-state:${secret}`, body))}`;
}

/** The state's contents, or null when it's malformed, forged or expired. */
export async function verifyState(state, secret, now = Date.now()) {
  const [body, sig] = String(state ?? "").split(".");
  if (!body || !sig || body.length > 2000) return null;
  if (!safeEqual(sig, b64url(await hmac(`meta-state:${secret}`, body)))) return null;
  try {
    const s = JSON.parse(new TextDecoder().decode(fromB64url(body)));
    if (typeof s.t !== "string" || typeof s.e !== "string" || typeof s.n !== "string" || !(s.x > now)) return null;
    return { tenantId: s.t, email: s.e, nonce: s.n, exp: s.x };
  } catch {
    return null;
  }
}

export function connectUrl({ appId, appUrl, state }) {
  const q = new URLSearchParams({ client_id: appId, redirect_uri: `${appUrl}${META.callbackPath}`, state, response_type: "code", scope: META.scopes.join(",") });
  return `${META.dialog}/${META.version}/dialog/oauth?${q}`;
}

/** A budget in the currency's smallest unit, or a MetaError when the currency or amount isn't allowed. */
export function toMinorUnits(amount, currency) {
  const units = CURRENCY_UNITS[currency];
  if (!units) throw new MetaError("setup", `Sending ads in ${currency || "this currency"} isn't supported yet. Supported: ${Object.keys(CURRENCY_UNITS).join(", ")}.`);
  const n = Number(amount);
  if (!(n >= 1) || n > META.maxDailyBudget * (units === 1 ? 100 : 1)) throw new MetaError("setup", `Enter a daily budget between 1 and ${(META.maxDailyBudget * (units === 1 ? 100 : 1)).toLocaleString()} ${currency}.`);
  return Math.round(n * units);
}

// ---------- API client ----------

const POLICY_WORDS = /advertising (policies|standards)|violat|policy/i;
function errorFrom(status, body) {
  const e = body?.error ?? {};
  const msg = String(e.error_user_msg || e.message || `Meta answered ${status}`).slice(0, 300).replace(/[\r\n]+/g, " ");
  if (e.code === 190 || e.code === 102 || status === 401) return new MetaError("auth", "The Meta connection has expired or was removed. Connect again in Settings.", status, e.code ?? null);
  // 10 and 200–299 are permission errors.
  if (e.code === 10 || (e.code >= 200 && e.code < 300)) return new MetaError("setup", `Meta refused: ${msg} Check this Meta account can manage the chosen ad account and Page.`, status, e.code);
  if (POLICY_WORDS.test(`${e.error_user_title ?? ""} ${msg}`)) return new MetaError("policy", `Meta refused the ad: ${msg}`, status, e.code ?? null);
  if (e.code === 4 || e.code === 17 || e.code === 32 || e.code === 613 || status >= 500) return new MetaError("technical", `Meta is busy or unavailable: ${msg}`, status, e.code ?? null);
  return new MetaError("setup", `Meta refused: ${msg}`, status, e.code ?? null);
}

/**
 * Cancels Studio's access for the person whose token this is: DELETE /me/permissions, which Meta documents
 * as revoking the app's login and invalidating their tokens. Parameters go in the address, as for any
 * DELETE. Never throws: Disconnect erases the token whatever Meta answers. True when Meta confirms it.
 */
export async function revokeMetaToken({ token, appSecret, fetchFn = fetch }) {
  if (!token || !appSecret) return false;
  try {
    const p = new URLSearchParams({ access_token: token, appsecret_proof: hex(await hmac(appSecret, token)) });
    const res = await fetchFn(`${META.graph}/${META.version}/me/permissions?${p}`, { method: "DELETE", signal: AbortSignal.timeout(10_000) });
    const body = await res.json().catch(() => null);
    return res.ok && (body === true || body?.success === true);
  } catch {
    return false;
  }
}

export function metaClient({ token, appSecret, fetchFn = fetch } = {}) {
  if (!token || !appSecret) throw new MetaError("auth", "Meta isn't connected.");
  const proof = hmac(appSecret, token).then(hex);
  const url = (path) => `${META.graph}/${META.version}/${path.replace(/^\//, "")}`;

  async function call(method, path, params = {}) {
    const p = new URLSearchParams({ access_token: token, appsecret_proof: await proof });
    for (const [k, v] of Object.entries(params)) if (v != null) p.set(k, typeof v === "object" ? JSON.stringify(v) : String(v));
    let res;
    try {
      res = method === "GET"
        ? await fetchFn(`${url(path)}?${p}`, { signal: AbortSignal.timeout(30_000) })
        : await fetchFn(url(path), { method, headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: p.toString(), signal: AbortSignal.timeout(60_000) });
    } catch {
      throw new MetaError("technical", "Meta didn't answer. Try again in a moment.");
    }
    const body = await res.json().catch(() => ({}));
    if (!res.ok || body?.error) throw errorFrom(res.status, body);
    return body;
  }

  return {
    call,
    async me() {
      const r = await call("GET", "me", { fields: "id,name" });
      return { id: String(r.id), name: String(r.name ?? "").slice(0, 100) };
    },
    /** Active ad accounts this person can use. */
    async adAccounts() {
      const r = await call("GET", "me/adaccounts", { fields: "id,account_id,name,currency,account_status", limit: 100 });
      return (r.data ?? []).filter((a) => a.account_status === 1).map((a) => ({ id: String(a.id), name: String(a.name ?? a.account_id).slice(0, 100), currency: String(a.currency ?? "") }));
    },
    /** Pages this person can advertise for. */
    async pages() {
      const r = await call("GET", "me/accounts", { fields: "id,name,tasks", limit: 100 });
      return (r.data ?? []).filter((p) => (p.tasks ?? []).includes("ADVERTISE")).map((p) => ({ id: String(p.id), name: String(p.name ?? "Page").slice(0, 100) }));
    },
    async uploadImage(accountId, bytes, name) {
      const b64 = btoa(Array.from(new Uint8Array(bytes), (c) => String.fromCharCode(c)).join(""));
      const r = await call("POST", `${accountId}/adimages`, { bytes: b64, name });
      const first = Object.values(r.images ?? {})[0];
      if (!first?.hash) throw new MetaError("technical", "Meta didn't return the uploaded image.");
      return first.hash;
    },
    /** Meta fetches the video from a public https link (a short-lived signed link works); returns its id. */
    async uploadVideoFromUrl(accountId, fileUrl, name) {
      if (!/^https:\/\//.test(fileUrl ?? "")) throw new MetaError("technical", "A video couldn't be read from storage.");
      const r = await call("POST", `${accountId}/advideos`, { file_url: fileUrl, name });
      if (!r.id) throw new MetaError("technical", "Meta didn't return the uploaded video.");
      return String(r.id);
    },
    /** "ready", "processing" or "error" (Meta's "expired" counts as an error). */
    async videoStatus(videoId) {
      const r = await call("GET", videoId, { fields: "status" });
      const s = String(r.status?.video_status ?? "processing");
      return s === "ready" ? "ready" : s === "error" || s === "expired" ? "error" : "processing";
    },
    /** The thumbnail Meta made for a processed video (video ads need one). */
    async videoThumbnail(videoId) {
      const r = await call("GET", `${videoId}/thumbnails`, { fields: "uri,is_preferred" });
      const list = (r.data ?? []).filter((t) => /^https:\/\//.test(t.uri ?? ""));
      const pick = list.find((t) => t.is_preferred) ?? list[0];
      if (!pick) throw new MetaError("technical", "Meta hasn't made a thumbnail for the video yet.");
      return pick.uri;
    },
    remove: (objectId) => call("DELETE", objectId).catch(() => null),
  };
}

/** Exchanges the sign-in code for a long-lived token (about 60 days). */
export async function exchangeCode({ code, appId, appSecret, appUrl, fetchFn = fetch }) {
  const get = async (params) => {
    let res;
    try {
      res = await fetchFn(`${META.graph}/${META.version}/oauth/access_token?${new URLSearchParams(params)}`, { signal: AbortSignal.timeout(20_000) });
    } catch {
      throw new MetaError("technical", "Meta didn't answer. Try connecting again.");
    }
    const body = await res.json().catch(() => ({}));
    if (!res.ok || !body.access_token) throw errorFrom(res.status, body);
    return body;
  };
  const short = await get({ client_id: appId, client_secret: appSecret, redirect_uri: `${appUrl}${META.callbackPath}`, code });
  const long = await get({ grant_type: "fb_exchange_token", client_id: appId, client_secret: appSecret, fb_exchange_token: short.access_token });
  return { token: long.access_token, expiresIn: Number(long.expires_in) || 60 * 24 * 3600 };
}

const linkOf = (ad) => ad.destination_url.trim();
const cta = (ad) => ({ type: META_CTA[ad.cta], value: { link: linkOf(ad) } });
const adName = (ad, file) => `${String(ad.name).slice(0, 80)}: ${file}`.slice(0, 100);

/** Creates one paused ad for a processed video. Returns { creative_id, ad_id }. */
export async function createVideoAd({ client, accountId, pageId, adsetId, ad, videoId, name }) {
  const video_data = {
    video_id: videoId, image_url: await client.videoThumbnail(videoId), message: ad.primary_text.trim(), title: ad.headline.trim(),
    ...(ad.description?.trim() ? { link_description: ad.description.trim() } : {}), call_to_action: cta(ad),
  };
  const creative = await client.call("POST", `${accountId}/adcreatives`, { name: adName(ad, name), object_story_spec: { page_id: pageId, video_data } });
  const made = await client.call("POST", `${accountId}/ads`, { name: adName(ad, name), adset_id: adsetId, creative: { creative_id: String(creative.id) }, status: "PAUSED" });
  return { creative_id: String(creative.id), ad_id: String(made.id) };
}

/**
 * Creates the campaign, ad set and one ad per image in Meta, all PAUSED, and hands Meta each video's
 * link (`videos`: [{ id, name, url }]); video ads are added by createVideoAd once Meta has processed them. `images` are
 * [{ id, name, bytes }] already checked to fit Meta. On any failure the campaign (and everything
 * under it) is deleted again, and the error is raised with `created` listing what was made.
 */
export async function publishPaused({ client, accountId, pageId, ad, images, videos = [], dailyBudgetMinor, countries, onStep = () => {} }) {
  const created = { campaign_id: null, adset_id: null, ad_ids: [], creative_ids: [], pending_videos: [] };
  const label = String(ad.name).slice(0, 80);
  try {
    const campaign = await client.call("POST", `${accountId}/campaigns`, {
      name: `${label} (Advarix)`, objective: "OUTCOME_TRAFFIC", status: "PAUSED", special_ad_categories: [], is_adset_budget_sharing_enabled: false,
    });
    created.campaign_id = String(campaign.id);
    await onStep(created);
    const adset = await client.call("POST", `${accountId}/adsets`, {
      name: `${label} ad set`, campaign_id: created.campaign_id, status: "PAUSED", daily_budget: dailyBudgetMinor,
      billing_event: "IMPRESSIONS", optimization_goal: "LINK_CLICKS", bid_strategy: "LOWEST_COST_WITHOUT_CAP", destination_type: "WEBSITE",
      targeting: { geo_locations: { countries }, age_min: 18, targeting_automation: { advantage_audience: 0 } },
    });
    created.adset_id = String(adset.id);
    await onStep(created);
    for (const img of images) {
      const hash = await client.uploadImage(accountId, img.bytes, img.name);
      const link_data = {
        image_hash: hash, link: ad.destination_url.trim(), message: ad.primary_text.trim(), name: ad.headline.trim(),
        ...(ad.description?.trim() ? { description: ad.description.trim() } : {}),
        call_to_action: { type: META_CTA[ad.cta], value: { link: ad.destination_url.trim() } },
      };
      const creative = await client.call("POST", `${accountId}/adcreatives`, { name: `${label}: ${img.name}`.slice(0, 100), object_story_spec: { page_id: pageId, link_data } });
      created.creative_ids.push(String(creative.id));
      const made = await client.call("POST", `${accountId}/ads`, { name: `${label}: ${img.name}`.slice(0, 100), adset_id: created.adset_id, creative: { creative_id: String(creative.id) }, status: "PAUSED" });
      created.ad_ids.push(String(made.id));
      await onStep(created);
    }
    for (const v of videos) {
      const videoId = await client.uploadVideoFromUrl(accountId, v.url, v.name);
      created.pending_videos.push({ asset_id: v.id, name: v.name, video_id: videoId });
      await onStep(created);
    }
    return created;
  } catch (error) {
    let cleaned = false;
    if (created.campaign_id) cleaned = Boolean(await client.remove(created.campaign_id));
    const e = error instanceof MetaError ? error : new MetaError("technical", "Sending to Meta failed.");
    e.created = created;
    e.cleaned = cleaned;
    throw e;
  }
}
