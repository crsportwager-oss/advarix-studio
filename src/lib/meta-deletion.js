// Meta's data deletion callback: when someone removes Advarix Studio in Facebook and asks for their data
// to be deleted, Meta POSTs a signed_request here. Studio checks it was signed with the app secret, deletes
// what it holds for that Meta user, and answers with a status page address and a confirmation code.
// Pure helpers (no secrets, no data): the signature check, codes, what gets erased, and the status page.
import { safeEqual } from "@/lib/review-crypto";

const enc = new TextEncoder();
const b64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
function fromB64url(s) {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/");
  return atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4));
}

export const DELETION_PATH = "/api/public-routes/meta/deletion";
export const DELETION_STATUS_PATH = "/api/public-routes/meta/deletion-status";
export const MAX_SIGNED_REQUEST_BYTES = 8_000;

/**
 * The Meta user id in a signed_request ("<signature>.<payload>", both base64url), or null unless it was
 * signed with `appSecret` using HMAC-SHA256 over the payload part, as Meta documents.
 */
export async function parseSignedRequest(signedRequest, appSecret) {
  if (typeof signedRequest !== "string" || !appSecret || signedRequest.length > MAX_SIGNED_REQUEST_BYTES) return null;
  const parts = signedRequest.split(".");
  if (parts.length !== 2 || !/^[A-Za-z0-9_-]+={0,2}$/.test(parts[0]) || !/^[A-Za-z0-9_-]+={0,2}$/.test(parts[1])) return null;
  const key = await crypto.subtle.importKey("raw", enc.encode(appSecret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const expected = b64url(await crypto.subtle.sign("HMAC", key, enc.encode(parts[1])));
  if (!safeEqual(expected, parts[0].replace(/=+$/, ""))) return null;
  let payload;
  try {
    payload = JSON.parse(fromB64url(parts[1]));
  } catch {
    return null;
  }
  if (String(payload?.algorithm ?? "").toUpperCase() !== "HMAC-SHA256") return null;
  const userId = String(payload?.user_id ?? "");
  return /^\d{1,32}$/.test(userId) ? { userId } : null;
}

const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // no 0/O or 1/I, so it can be read out
/** 20 random characters (100 bits): unguessable, so the status page needs no sign-in. */
export function newConfirmationCode() {
  return [...crypto.getRandomValues(new Uint8Array(20))].map((b) => CODE_ALPHABET[b % 32]).join("");
}
export const isWellFormedCode = (code) => typeof code === "string" && /^[A-HJ-NP-Z2-9]{20}$/.test(code);
export const deletionStatusUrl = (appUrl, code) => `${String(appUrl ?? "").replace(/\/$/, "")}${DELETION_STATUS_PATH}/${code}`;

/** The workspace connection that person made: disconnected, and everything Meta sent erased. */
export const META_CONNECTION_ERASE = {
  status: "disconnected", token_encrypted: "", token_expires_at: null, oauth_nonce_hash: "", oauth_nonce_expires_at: null,
  provider_user_id: null, provider_user_name: null, ad_account_id: "", ad_account_name: "", currency: "", page_id: "", page_name: "",
  auth_failed_at: null, auth_notice_at: null, checked_at: null,
};
/** Ads sent through it keep Studio's own record (what, when, by whom, the result) without Meta's ids. */
export const metaPublishErase = (publish, now = Date.now()) => ({
  campaign_id: "", adset_id: "", ad_ids: [], pending_videos: [], ad_account_id: "",
  ...(publish.status === "sending" ? { status: "failed", error_message: "Stopped: the Meta account's data was deleted at its owner's request.", finished_at: new Date(now).toISOString() } : {}),
});
/** Activity entries about that ad account keep what happened, without Meta's account id and name. */
export const META_ACTIVITY_ERASE = { target_id: "", target_name: "Meta ad account" };

const escapeHtml = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const day = (iso) => (iso ? new Date(iso).toLocaleDateString("en-US", { year: "numeric", month: "long", day: "numeric", timeZone: "UTC" }) : "");

/** The status page for a confirmation code: the same for anyone holding the code, and no personal data. */
export function deletionStatusHtml(code, record) {
  const body = !record
    ? `<p>We couldn't find a data deletion request with this confirmation code. Check the code, or email customerservice@advarixtechnologies.com with the subject “Data deletion request”.</p>`
    : record.status === "completed"
      ? `<p><strong>Completed</strong> on ${escapeHtml(day(record.completed_at))} (UTC). Advarix Studio has deleted the data it received from Meta for this account.</p>`
      : `<p><strong>Received</strong> on ${escapeHtml(day(record.requested_at))} (UTC) and being processed. Deletion normally finishes within minutes, and always within 30 days.</p>`;
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Data deletion request · Advarix Studio</title>
<style>
body{margin:0;background:#0b0d12;color:#e7e9ee;font:16px/1.6 system-ui,-apple-system,"Segoe UI",sans-serif}
main{max-width:40rem;margin:0 auto;padding:3rem 1.5rem}h1{font-size:1.6rem;line-height:1.25;margin:0 0 1rem}
a{color:#67e8f9}code{font-size:1rem;word-break:break-all}
</style>
</head>
<body>
<main>
<p><a href="/">Advarix Studio</a></p>
<h1>Data deletion request</h1>
<p>Confirmation code: <code>${escapeHtml(code)}</code></p>
${body}
<p><a href="/api/public-routes/legal/privacy#data-deletion">How Advarix Studio deletes your data</a></p>
</main>
</body>
</html>`;
}
