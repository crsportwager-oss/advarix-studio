// Background run: once a day, tries each connected ad account's stored sign-in (Meta, Google Ads, TikTok)
// so a refused one is found before someone tries to launch, then tells the workspace's owners and admins
// once when a connection stops working (refused, or a Meta sign-in past its expiry date).
import { noteAuthFailure } from "@/lib/ad-connection-auth";
import { sendNotifications } from "@/lib/notify.server";
import { CAN, normalizeEmail } from "@/lib/workspace.server";

export const CHECK_EVERY_HOURS = 24;
export const MAX_CHECKS_PER_RUN = 40;
export const PLATFORM_NAMES = { meta: "Meta", google: "Google Ads", tiktok: "TikTok" };

const metaExpired = (c, now) => c.platform === "meta" && Boolean(c.token_expires_at) && Date.parse(c.token_expires_at) <= now;

/**
 * probes: { meta, google, tiktok } -> async (connection) => void, throwing the platform's error, or null
 * when that platform isn't set up. Only "auth" errors mark a connection; anything else is tried tomorrow.
 */
export async function runAdConnectionCheck({ entities, send, appUrl, probes, now = Date.now(), vapid, pushFetch }) {
  const summary = { checked: 0, refused: 0, notified: 0, failed: 0 };
  const conns = (await entities.AdAccountConnection.filter({ status: "connected" }, "created_date", 500)).filter((c) => PLATFORM_NAMES[c.platform]);
  const due = conns.filter((c) => !c.auth_failed_at && !metaExpired(c, now) && probes[c.platform]
    && !(c.checked_at && now - Date.parse(c.checked_at) < CHECK_EVERY_HOURS * 3600_000));
  for (const c of due.slice(0, MAX_CHECKS_PER_RUN)) {
    summary.checked += 1;
    try {
      await probes[c.platform](c);
    } catch (error) {
      if (await noteAuthFailure(entities, c, error, now)) {
        c.auth_failed_at = new Date(now).toISOString();
        summary.refused += 1;
      }
    }
    await entities.AdAccountConnection.update(c.id, { checked_at: new Date(now).toISOString() }).catch(() => null);
  }

  for (const c of conns.filter((x) => (x.auth_failed_at || metaExpired(x, now)) && !x.auth_notice_at)) {
    try {
      const managers = (await entities.Membership.filter({ tenant_id: c.tenant_id, status: "active" }, "-created_date", 500))
        .filter((m) => m.tenant_id === c.tenant_id && CAN.manageWorkspace.includes(m.role)).map((m) => normalizeEmail(m.user_email));
      const reason = c.auth_failed_at ? "refused" : "expired";
      const r = await sendNotifications({ entities, send, tenantId: c.tenant_id, kind: "ad_connection", recipients: managers, ref: c.id, data: { platform: PLATFORM_NAMES[c.platform], reason }, appUrl, now, vapid, pushFetch });
      summary.notified += r.sent + r.pushed;
      await entities.AdAccountConnection.update(c.id, { auth_notice_at: new Date(now).toISOString() });
    } catch (error) {
      summary.failed += 1;
      console.error("ad connection notice failed", c.platform, String(error?.message ?? "").slice(0, 120));
    }
  }
  return summary;
}
