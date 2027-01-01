// Server side of the Google Ads adapter: reads GOOGLE_ADS_DEVELOPER_TOKEN, GOOGLE_ADS_CLIENT_ID,
// GOOGLE_ADS_CLIENT_SECRET and GOOGLE_ADS_TOKEN_KEY from Base44 Secrets. None of them, nor any token,
// reaches the browser.
import { secrets } from "base44:runtime";
import { readAppUrl } from "@/lib/notify.server";

const read = (k) => {
  try {
    return String(secrets.get(k) ?? "").trim();
  } catch {
    return "";
  }
};

/** The Google Ads settings, or null while any is missing (Google Ads is then offered as "not set up"). */
export function googleAdsSettings() {
  const developerToken = read("GOOGLE_ADS_DEVELOPER_TOKEN");
  const clientId = read("GOOGLE_ADS_CLIENT_ID");
  const clientSecret = read("GOOGLE_ADS_CLIENT_SECRET");
  const tokenKey = read("GOOGLE_ADS_TOKEN_KEY");
  const appUrl = readAppUrl();
  if (developerToken.length < 10 || !clientId.endsWith(".apps.googleusercontent.com") || clientSecret.length < 16 || tokenKey.length < 32 || !appUrl) return null;
  return { developerToken, clientId, clientSecret, tokenKey, appUrl: appUrl.replace(/\/$/, "") };
}
