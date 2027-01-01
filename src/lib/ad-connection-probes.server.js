// The cheapest call each platform offers that proves the stored sign-in still works, for the daily check.
import { googleClientFor } from "@/lib/google-publishing";
import { clientFor as metaClientFor } from "@/lib/meta-publishing";
import { googleAdsSettings } from "@/lib/providers/google-ads.server";
import { metaSettings } from "@/lib/providers/meta-ads.server";
import { tiktokSettings } from "@/lib/providers/tiktok-ads.server";
import { tiktokClientFor } from "@/lib/tiktok-publishing";

export function adConnectionProbes() {
  const meta = metaSettings();
  const google = googleAdsSettings();
  const tiktok = tiktokSettings();
  return {
    // Lists the ad accounts the Meta sign-in can use.
    meta: meta ? async (c) => { await (await metaClientFor(c, meta)).adAccounts(); } : null,
    // Trading the refresh token for an access token is the check itself.
    google: google ? async (c) => { await googleClientFor(c, google); } : null,
    tiktok: tiktok ? async (c) => { await (await tiktokClientFor(c, tiktok)).advertisers(); } : null,
  };
}
