// Google Ads API: connecting a workspace's Google Ads account and sending an ad to it as a PAUSED
// Display campaign with one responsive display ad. No server-only imports, so it's tested with a fake
// fetch. Secrets (developer token, OAuth client id and secret, token key) are passed in by
// google-ads.server.js from Base44 Secrets.
//
// Checked against Google's published API definitions (googleapis/googleapis, google/ads/googleads/v26)
// and Google's official Python examples (January 2027):
// - REST: POST /v26/customers/{id}/googleAds:search and googleAds:mutate, GET /v26/customers:listAccessibleCustomers.
//   Headers: Authorization (Bearer), developer-token, login-customer-id (the account used to reach this one).
// - OAuth scope https://www.googleapis.com/auth/adwords, with access_type=offline and prompt=consent for a
//   refresh token.
// - googleAds:mutate is all-or-nothing unless partialFailure is set, and temporary resource names
//   (negative ids) link resources created in the same request. So a failed send leaves nothing behind.
// - Campaign: advertisingChannelType DISPLAY, status PAUSED, manualCpc, and the required
//   containsEuPoliticalAdvertising declaration. Ad group type DISPLAY_STANDARD with cpcBidMicros.
// - ResponsiveDisplayAdInfo: marketingImages (1.91:1, at least 600×314) and squareMarketingImages
//   (1:1, at least 300×300), each ±1% and 15 combined at most; headlines (1–5, 30 characters);
//   longHeadline (90); descriptions (1–5, 90); businessName (25); callToActionText (30).
// - Campaign, budget and asset names must be unique in the account (DUPLICATE_* errors), so each send's
//   names carry a date and a random suffix; the same image can't appear twice in one request.
// VERIFY WITH A REAL ACCOUNT: the first send from a test account.
import { CURRENCY_UNITS, toMinorUnits } from "@/lib/providers/meta-ads";
import { CTAS } from "@/lib/ad-specs";

export const GOOGLE_ADS = {
  version: "v26",
  api: "https://googleads.googleapis.com",
  authorize: "https://accounts.google.com/o/oauth2/v2/auth",
  token: "https://oauth2.googleapis.com/token",
  revoke: "https://oauth2.googleapis.com/revoke",
  scopes: ["https://www.googleapis.com/auth/adwords", "openid"],
  callbackPath: "/api/public-routes/google-ads/callback",
  stateMinutes: 15,
  maxImageBytes: 5120 * 1024,
  maxImagesPerShape: 5,
  maxAccounts: 20,
};

export class GoogleAdsError extends Error {
  /** kind: "auth" (reconnect needed), "policy" (Google refused the ad), "setup" or "technical". */
  constructor(kind, message, status = 0, code = null) {
    super(message);
    this.name = "GoogleAdsError";
    this.kind = kind;
    this.status = status;
    this.code = code;
  }
}

/** Account numbers are shown as 123-456-7890. */
export const formatCustomerId = (id) => String(id ?? "").replace(/^(\d{3})(\d{3})(\d{4})$/, "$1-$2-$3");
const cleanId = (id) => String(id ?? "").replace(/-/g, "");

// ---------- Sign-in ----------

export function googleConnectUrl({ clientId, appUrl, state }) {
  const q = new URLSearchParams({
    client_id: clientId, redirect_uri: `${appUrl}${GOOGLE_ADS.callbackPath}`, response_type: "code",
    scope: GOOGLE_ADS.scopes.join(" "), access_type: "offline", prompt: "consent", state,
  });
  return `${GOOGLE_ADS.authorize}?${q}`;
}

const decodeJwtPayload = (jwt) => {
  try {
    const part = String(jwt ?? "").split(".")[1] ?? "";
    return JSON.parse(atob(part.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((part.length + 3) % 4)));
  } catch {
    return null;
  }
};

async function tokenCall(body, fetchFn) {
  const res = await fetchFn(GOOGLE_ADS.token, {
    method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(body), signal: AbortSignal.timeout(20_000),
  }).catch(() => null);
  if (!res) throw new GoogleAdsError("technical", "Google didn't answer. Try again.");
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (json?.error === "invalid_grant") throw new GoogleAdsError("auth", "The Google Ads connection has expired or was removed. Connect again in Settings.", res.status, "invalid_grant");
    if (json?.error === "invalid_client" || json?.error === "unauthorized_client") throw new GoogleAdsError("setup", "Google didn't accept the app's OAuth client. Check GOOGLE_ADS_CLIENT_ID and GOOGLE_ADS_CLIENT_SECRET.", res.status, json.error);
    throw new GoogleAdsError(res.status >= 500 ? "technical" : "auth", "Google didn't complete the sign-in. Try again.", res.status, json?.error ?? null);
  }
  return json;
}

/**
 * Trades the sign-in code for a refresh token. The id token (received straight from Google over TLS)
 * gives the Google account's stable id, used only to tell whether the same person reconnected.
 */
export async function exchangeGoogleCode({ code, clientId, clientSecret, appUrl, fetchFn = fetch }) {
  const json = await tokenCall({ code, client_id: clientId, client_secret: clientSecret, redirect_uri: `${appUrl}${GOOGLE_ADS.callbackPath}`, grant_type: "authorization_code" }, fetchFn);
  if (!String(json.scope ?? "").split(" ").includes(GOOGLE_ADS.scopes[0])) throw new GoogleAdsError("setup", "Google didn't give Studio access to Google Ads.");
  if (!json.refresh_token) throw new GoogleAdsError("setup", "Google didn't give Studio a lasting sign-in. Connect again.");
  const claims = decodeJwtPayload(json.id_token);
  const subject = claims && claims.aud === clientId && /accounts\.google\.com$/.test(String(claims.iss ?? "")) ? String(claims.sub ?? "") : "";
  return { refreshToken: json.refresh_token, accessToken: json.access_token ?? null, subject };
}

export async function refreshAccessToken({ refreshToken, clientId, clientSecret, fetchFn = fetch }) {
  const json = await tokenCall({ refresh_token: refreshToken, client_id: clientId, client_secret: clientSecret, grant_type: "refresh_token" }, fetchFn);
  if (!json.access_token) throw new GoogleAdsError("auth", "The Google Ads connection needs to be made again.");
  return json.access_token;
}

/** Tells Google to forget the sign-in. Best effort: disconnecting goes ahead either way. */
export async function revokeGoogleToken(token, fetchFn = fetch) {
  const res = await fetchFn(GOOGLE_ADS.revoke, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ token }), signal: AbortSignal.timeout(10_000) }).catch(() => null);
  return Boolean(res?.ok);
}

// ---------- API client ----------

const GOOGLE_MESSAGES = {
  DEVELOPER_TOKEN_NOT_APPROVED: ["setup", "The app's Google Ads developer token only works with test accounts so far. Use a test account, or apply for Basic Access in the API Center."],
  DEVELOPER_TOKEN_INVALID: ["setup", "Google didn't accept the app's developer token. Check GOOGLE_ADS_DEVELOPER_TOKEN."],
  DEVELOPER_TOKEN_PROHIBITED: ["setup", "Google doesn't allow the app's developer token with this Google Cloud project."],
  USER_PERMISSION_DENIED: ["setup", "This Google account can't manage that Google Ads account. Choose the account again in Settings."],
  CUSTOMER_NOT_ENABLED: ["setup", "That Google Ads account isn't active. It may be cancelled or not finished setting up."],
  NOT_ADS_USER: ["setup", "This Google account has no Google Ads account. Sign in with one that does."],
  TWO_STEP_VERIFICATION_NOT_ENROLLED: ["setup", "Google Ads needs 2-Step Verification on this Google account. Turn it on, then connect again."],
  ACTION_NOT_PERMITTED_FOR_SUSPENDED_ACCOUNT: ["policy", "That Google Ads account is suspended."],
  MISSING_TOS: ["setup", "The Google Ads account hasn't accepted Google's terms yet. Accept them in Google Ads first."],
};

/** Turns a Google Ads REST error into a GoogleAdsError with a plain message. */
export function mapGoogleError(status, body) {
  const failure = (body?.error?.details ?? []).find((d) => Array.isArray(d?.errors)) ?? null;
  const first = failure?.errors?.[0] ?? null;
  const [group, code] = Object.entries(first?.errorCode ?? {})[0] ?? [null, null];
  const message = String(first?.message ?? body?.error?.message ?? "").slice(0, 300);
  if (code && GOOGLE_MESSAGES[code]) return new GoogleAdsError(GOOGLE_MESSAGES[code][0], GOOGLE_MESSAGES[code][1], status, code);
  if (group === "authenticationError" || status === 401) return new GoogleAdsError("auth", "The Google Ads connection needs to be made again. Connect again in Settings.", status, code);
  if (group === "quotaError" || status === 429) return new GoogleAdsError("technical", "Google Ads is busy. Try again in a minute.", status, code);
  if (group === "internalError" || status >= 500) return new GoogleAdsError("technical", "Google Ads had a problem. Try again.", status, code);
  if (group === "policyFindingError" || group === "policyViolationError") return new GoogleAdsError("policy", `Google Ads refused the ad: ${message || "it doesn't meet Google's ad policies."}`, status, code);
  if (group === "authorizationError") return new GoogleAdsError("setup", `Google Ads refused access${message ? `: ${message}` : "."}`, status, code);
  return new GoogleAdsError("setup", `Google Ads refused the ad${message ? `: ${message}` : "."}`, status, code);
}

export function googleAdsClient({ accessToken, developerToken, fetchFn = fetch }) {
  const call = async (method, path, { body, loginCustomerId } = {}) => {
    const headers = { Authorization: `Bearer ${accessToken}`, "developer-token": developerToken, "Content-Type": "application/json" };
    if (loginCustomerId) headers["login-customer-id"] = cleanId(loginCustomerId);
    const res = await fetchFn(`${GOOGLE_ADS.api}/${GOOGLE_ADS.version}/${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(60_000) }).catch((error) => {
      // A mutate that timed out may still have happened; the caller says so rather than repeat it.
      throw new GoogleAdsError("technical", "Google Ads didn't answer in time.", 0, error?.name === "TimeoutError" ? "timeout" : "network");
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) throw mapGoogleError(res.status, json);
    return json;
  };
  return {
    listAccessible: async () => ((await call("GET", "customers:listAccessibleCustomers")).resourceNames ?? []).map((r) => String(r).split("/")[1]).filter((id) => /^\d{1,20}$/.test(id)),
    search: async (customerId, query, loginCustomerId = customerId) => (await call("POST", `customers/${cleanId(customerId)}/googleAds:search`, { body: { query }, loginCustomerId })).results ?? [],
    mutate: async (customerId, mutateOperations, loginCustomerId = customerId) =>
      (await call("POST", `customers/${cleanId(customerId)}/googleAds:mutate`, { body: { mutateOperations }, loginCustomerId })).mutateOperationResponses ?? [],
  };
}

/**
 * The Google Ads accounts this sign-in can run ads in: accounts it reaches directly, and the accounts
 * one level under any manager account it reaches (reached through that manager). Managers themselves
 * can't hold campaigns, so they aren't listed. Accounts Google won't open (cancelled, no access) are skipped.
 */
export async function accessibleAccounts(client) {
  const out = new Map();
  const direct = (await client.listAccessible()).slice(0, GOOGLE_ADS.maxAccounts);
  for (const id of direct) {
    const rows = await client.search(id, "SELECT customer.id, customer.descriptive_name, customer.currency_code, customer.manager, customer.test_account, customer.status FROM customer").catch(() => []);
    const c = rows[0]?.customer;
    if (!c || c.status !== "ENABLED") continue;
    if (!c.manager) {
      out.set(String(c.id), { id: String(c.id), name: c.descriptiveName || formatCustomerId(c.id), currency: c.currencyCode ?? "", test: Boolean(c.testAccount), loginCustomerId: String(c.id) });
      continue;
    }
    const children = await client.search(id, "SELECT customer_client.id, customer_client.descriptive_name, customer_client.currency_code, customer_client.manager, customer_client.test_account, customer_client.status, customer_client.level FROM customer_client WHERE customer_client.level = 1").catch(() => []);
    for (const row of children) {
      const k = row.customerClient;
      if (!k || k.manager || k.status !== "ENABLED" || out.has(String(k.id))) continue;
      out.set(String(k.id), { id: String(k.id), name: k.descriptiveName || formatCustomerId(k.id), currency: k.currencyCode ?? "", test: Boolean(k.testAccount), loginCustomerId: String(c.id) });
      if (out.size >= GOOGLE_ADS.maxAccounts * 5) break;
    }
  }
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name));
}

// ---------- Sending ----------

/** A money amount in micros, rounded to the currency's smallest unit (Google refuses anything finer). */
export function toMicros(amount, currency) {
  const units = CURRENCY_UNITS[currency];
  if (!units) throw new GoogleAdsError("setup", `Sending ads in ${currency || "this account's currency"} isn't supported yet. Supported: ${Object.keys(CURRENCY_UNITS).join(", ")}.`);
  try {
    return toMinorUnits(amount, currency) * (1_000_000 / units);
  } catch (error) {
    throw new GoogleAdsError("setup", error.message);
  }
}

/** The geo target constant for each two-letter country code; unknown codes are refused by name. */
export async function geoTargetsFor(client, customerId, loginCustomerId, countries) {
  const codes = countries.map((c) => String(c).toUpperCase()).filter((c) => /^[A-Z]{2}$/.test(c));
  if (!codes.length) throw new GoogleAdsError("setup", "Enter countries as two-letter codes, such as CA, US.");
  const rows = await client.search(customerId, `SELECT geo_target_constant.resource_name, geo_target_constant.country_code FROM geo_target_constant WHERE geo_target_constant.country_code IN (${codes.map((c) => `'${c}'`).join(", ")}) AND geo_target_constant.target_type = 'Country' AND geo_target_constant.status = 'ENABLED'`, loginCustomerId);
  const found = new Map(rows.map((r) => [String(r.geoTargetConstant?.countryCode ?? "").toUpperCase(), r.geoTargetConstant?.resourceName]).filter(([, rn]) => rn));
  const missing = codes.filter((c) => !found.has(c));
  if (missing.length) throw new GoogleAdsError("setup", `Google Ads doesn't recognise these country codes: ${missing.join(", ")}.`);
  return codes.map((c) => found.get(c));
}

const trimText = (s, n) => [...String(s ?? "").trim()].slice(0, n).join("");

/**
 * The operations for one all-or-nothing request: the images, a budget, a paused Display campaign
 * targeting the countries, an ad group and one responsive display ad. images: [{ shape: "landscape" |
 * "square", name, base64 }]. stamp makes the names unique in the account.
 */
export function pausedDisplayOperations({ customerId, ad, images, budgetMicros, cpcBidMicros, geoTargets, stamp }) {
  const c = cleanId(customerId);
  let next = 0;
  const temp = (kind) => `customers/${c}/${kind}/${(next -= 1)}`;
  const label = trimText(ad.name || "Ad", 60);
  const assets = images.map((img, i) => ({ ...img, rn: temp("assets"), label: `${trimText(img.name || "Image", 60)} · ${stamp} · ${i + 1}` }));
  const budget = temp("campaignBudgets");
  const campaign = temp("campaigns");
  const adGroup = temp("adGroups");
  return [
    ...assets.map((a) => ({ assetOperation: { create: { resourceName: a.rn, name: a.label, type: "IMAGE", imageAsset: { data: a.base64 } } } })),
    { campaignBudgetOperation: { create: { resourceName: budget, name: `${label} · Advarix · ${stamp}`, amountMicros: String(budgetMicros), deliveryMethod: "STANDARD", explicitlyShared: false } } },
    { campaignOperation: { create: {
      resourceName: campaign, name: `${label} · Advarix · ${stamp}`, status: "PAUSED", advertisingChannelType: "DISPLAY",
      campaignBudget: budget, manualCpc: {}, containsEuPoliticalAdvertising: "DOES_NOT_CONTAIN_EU_POLITICAL_ADVERTISING",
    } } },
    ...geoTargets.map((g) => ({ campaignCriterionOperation: { create: { campaign, location: { geoTargetConstant: g } } } })),
    { adGroupOperation: { create: { resourceName: adGroup, name: `${label} · ${stamp}`, campaign, status: "ENABLED", type: "DISPLAY_STANDARD", cpcBidMicros: String(cpcBidMicros) } } },
    { adGroupAdOperation: { create: { adGroup, status: "ENABLED", ad: {
      finalUrls: [String(ad.destination_url).trim()],
      responsiveDisplayAd: {
        marketingImages: assets.filter((a) => a.shape === "landscape").map((a) => ({ asset: a.rn })),
        squareMarketingImages: assets.filter((a) => a.shape === "square").map((a) => ({ asset: a.rn })),
        headlines: [{ text: trimText(ad.headline, 30) }],
        longHeadline: { text: trimText(ad.long_headline, 90) },
        descriptions: [{ text: trimText(ad.description, 90) }],
        businessName: trimText(ad.business_name, 25),
        ...(CTAS[ad.cta] ? { callToActionText: CTAS[ad.cta] } : {}),
      },
    } } } },
  ];
}

const lastPart = (rn) => String(rn ?? "").split("/").pop() ?? "";

/** Reads the created ids out of the mutate answer. */
export function createdIds(responses) {
  const pick = (key) => responses.map((r) => r?.[key]?.resourceName).filter(Boolean);
  return {
    campaign_id: lastPart(pick("campaignResult")[0]),
    ad_group_id: lastPart(pick("adGroupResult")[0]),
    ad_ids: pick("adGroupAdResult").map((rn) => lastPart(rn).split("~")[1] ?? lastPart(rn)),
    asset_ids: pick("assetResult").map(lastPart),
  };
}

/** Where to find the campaigns in Google Ads. Google's deep links need internal ids Studio doesn't have. */
export const GOOGLE_ADS_HOME = "https://ads.google.com/aw/campaigns";
