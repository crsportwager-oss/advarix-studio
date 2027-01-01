// Server side of Meta's data deletion callback (see meta-deletion.js). Reached only through routes under
// /api/public-routes/meta/: the callback, which verifyCaller lets through only with a signed_request
// signed with META_APP_SECRET, and the status page, which needs a well-formed confirmation code.
import { secrets } from "base44:runtime";
import { readCapped } from "@/lib/read-body";
import {
  META_ACTIVITY_ERASE, META_CONNECTION_ERASE, MAX_SIGNED_REQUEST_BYTES, metaPublishErase, newConfirmationCode, parseSignedRequest,
} from "@/lib/meta-deletion";

const PAGE = 500;
const readSecret = () => {
  try {
    return String(secrets.get("META_APP_SECRET") ?? "").trim();
  } catch {
    return "";
  }
};

/** verifyCaller check: the Meta user id from a correctly signed request, or null (401). */
export async function verifyMetaDeletion({ request, appSecret = readSecret() }) {
  if (request.method !== "POST" || appSecret.length < 16) return null;
  const body = await readCapped(request, MAX_SIGNED_REQUEST_BYTES + 100);
  if (body == null) return null;
  const signed = new URLSearchParams(body).get("signed_request");
  return parseSignedRequest(signed, appSecret);
}

/**
 * Erases what Studio holds from Meta for this Meta user: each workspace connection they made, the Meta ids
 * on ads sent through it, and the ad account's id and name in that workspace's activity. The connection
 * is cleared last, because it's how the rest is found, so a retry after a failure finishes the job.
 * Returns how many connections held their data.
 */
export async function eraseMetaUser({ entities, userId, now = Date.now() }) {
  const connections = await entities.AdAccountConnection.filter({ platform: "meta", provider_user_id: userId }, "-created_date", PAGE);
  for (const conn of connections) {
    if (conn.ad_account_id) {
      const sent = await entities.AdPublish.filter({ tenant_id: conn.tenant_id, platform: "meta", ad_account_id: conn.ad_account_id }, "-created_date", PAGE);
      for (const p of sent) await entities.AdPublish.update(p.id, metaPublishErase(p, now));
      const events = await entities.ActivityEvent.filter({ tenant_id: conn.tenant_id, target_type: "ad_account", target_id: conn.ad_account_id }, "-created_date", PAGE);
      for (const e of events) await entities.ActivityEvent.update(e.id, META_ACTIVITY_ERASE);
    }
    await entities.AdAccountConnection.update(conn.id, META_CONNECTION_ERASE);
  }
  return connections.length;
}

async function finish({ entities, request, now }) {
  const cleared = await eraseMetaUser({ entities, userId: request.meta_user_id, now });
  await entities.DataDeletionRequest.update(request.id, {
    status: "completed", completed_at: new Date(now).toISOString(), meta_user_id: "", connections_cleared: cleared, attempts: (request.attempts ?? 0) + 1,
  });
}

/**
 * Records the request first, so the code Meta is given always leads to a status, then deletes at once.
 * If deleting fails, the request stays "received" and the 15-minute tick retries it.
 */
export async function receiveMetaDeletion({ entities, userId, now = Date.now(), newCode = newConfirmationCode }) {
  const code = newCode();
  const request = await entities.DataDeletionRequest.create({
    platform: "meta", confirmation_code: code, status: "received", meta_user_id: userId, requested_at: new Date(now).toISOString(), attempts: 0,
  });
  try {
    await finish({ entities, request, now });
  } catch (error) {
    console.error("meta data deletion will be retried", String(error?.message ?? "").slice(0, 200));
    await entities.DataDeletionRequest.update(request.id, { attempts: 1 }).catch(() => {});
  }
  return { code };
}

/** The 15-minute tick: finishes any deletion that failed when Meta asked. Counts only. */
export async function runMetaDeletions({ entities, now = Date.now() }) {
  const pending = await entities.DataDeletionRequest.filter({ status: "received" }, "requested_at", 50);
  let completed = 0;
  let failed = 0;
  for (const request of pending) {
    try {
      await finish({ entities, request, now });
      completed += 1;
    } catch (error) {
      failed += 1;
      console.error("meta data deletion retry failed", String(error?.message ?? "").slice(0, 200));
      await entities.DataDeletionRequest.update(request.id, { attempts: (request.attempts ?? 0) + 1 }).catch(() => {});
    }
  }
  return { pending: pending.length, completed, failed };
}

/** The record for a confirmation code, or null. */
export async function deletionRequestByCode({ entities, code }) {
  const [row] = await entities.DataDeletionRequest.filter({ confirmation_code: code }, "-created_date", 1);
  return row ?? null;
}
