// Server side of the platform data cleanup (platform-data.js). Runs from the 15-minute background run,
// and from Meta's data deletion callback. Service role only; callers are verified routes.
import { activityErase, cleanupAction, connectionErase, publishErase } from "@/lib/platform-data";

const PAGE = 500;

/**
 * Erases one connection's platform data: the ads sent through it and the activity about its ad account
 * first, the connection last, because it's how the rest is found (so a retry after a failure finishes).
 */
export async function erasePlatformConnection({ entities, conn, now = Date.now() }) {
  if (conn.ad_account_id) {
    const sent = await entities.AdPublish.filter({ tenant_id: conn.tenant_id, platform: conn.platform, ad_account_id: conn.ad_account_id }, "-created_date", PAGE);
    for (const p of sent) await entities.AdPublish.update(p.id, publishErase(p, now));
    const events = await entities.ActivityEvent.filter({ tenant_id: conn.tenant_id, target_type: "ad_account", target_id: conn.ad_account_id }, "-created_date", PAGE);
    for (const e of events) await entities.ActivityEvent.update(e.id, activityErase(conn.platform));
  }
  await entities.AdAccountConnection.update(conn.id, connectionErase(now));
}

/** The 15-minute run: starts the clock on newly disconnected connections, and erases those past 30 days. Counts only. */
export async function runPlatformDataCleanup({ entities, now = Date.now() }) {
  const rows = [
    ...(await entities.AdAccountConnection.filter({ status: "disconnected" }, "created_date", PAGE)),
    ...(await entities.AdAccountConnection.filter({ status: "pending" }, "created_date", PAGE)),
  ];
  let stamped = 0;
  let erased = 0;
  let failed = 0;
  for (const conn of rows) {
    const action = cleanupAction(conn, now);
    try {
      if (action === "stamp") {
        await entities.AdAccountConnection.update(conn.id, { disconnected_at: new Date(now).toISOString() });
        stamped += 1;
      } else if (action === "erase") {
        await erasePlatformConnection({ entities, conn, now });
        erased += 1;
      }
    } catch (error) {
      failed += 1;
      console.error("platform data cleanup failed for one connection", String(error?.message ?? "").slice(0, 200));
    }
  }
  if (failed) throw new Error(`${failed} connection(s) couldn't be cleaned up; retried next run`);
  return { stamped, erased };
}
