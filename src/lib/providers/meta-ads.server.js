// Server side of the Meta adapter: reads META_APP_ID, META_APP_SECRET and META_TOKEN_KEY from Base44
// Secrets. None of them, nor any token, reaches the browser.
import { secrets } from "base44:runtime";
import { readAppUrl } from "@/lib/notify.server";

const read = (k) => {
  try {
    return String(secrets.get(k) ?? "").trim();
  } catch {
    return "";
  }
};

/** The Meta app's settings, or null while any is missing (Meta is then offered as "not set up"). */
export function metaSettings() {
  const appId = read("META_APP_ID");
  const appSecret = read("META_APP_SECRET");
  const tokenKey = read("META_TOKEN_KEY");
  const appUrl = readAppUrl();
  if (!/^\d{5,20}$/.test(appId) || appSecret.length < 16 || tokenKey.length < 32 || !appUrl) return null;
  return { appId, appSecret, tokenKey, appUrl: appUrl.replace(/\/$/, "") };
}
