// Server side of the TikTok adapter: reads TIKTOK_APP_ID, TIKTOK_APP_SECRET and TIKTOK_TOKEN_KEY from
// Base44 Secrets. None of them, nor any token, reaches the browser.
import { secrets } from "base44:runtime";
import { readAppUrl } from "@/lib/notify.server";

const read = (k) => {
  try {
    return String(secrets.get(k) ?? "").trim();
  } catch {
    return "";
  }
};

/** The TikTok app's settings, or null while any is missing (TikTok is then offered as "not set up"). */
export function tiktokSettings() {
  const appId = read("TIKTOK_APP_ID");
  const appSecret = read("TIKTOK_APP_SECRET");
  const tokenKey = read("TIKTOK_TOKEN_KEY");
  const appUrl = readAppUrl();
  if (!/^\d{5,30}$/.test(appId) || appSecret.length < 16 || tokenKey.length < 32 || !appUrl) return null;
  return { appId, appSecret, tokenKey, appUrl: appUrl.replace(/\/$/, "") };
}
