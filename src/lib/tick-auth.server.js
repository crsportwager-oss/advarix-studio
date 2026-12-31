// Checks that a wake-up call really came from the ledger: an HMAC-SHA256 signature over
// `${timestamp}.POST.${path}.${body}` with LEDGER_SHARED_SECRET, at most five minutes old.
// The headers are read only to check the signature; they are never stored, logged or returned.
import { readCapped } from "@/lib/read-body";

const enc = new TextEncoder();
const MAX_SKEW_SECONDS = 300;

async function hmacHex(secret, message) {
  const key = await crypto.subtle.importKey("raw", enc.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(message));
  return Array.from(new Uint8Array(sig), (b) => b.toString(16).padStart(2, "0")).join("");
}
const sameHex = (a, b) => {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
};

export async function verifyTick({ request, secret, nowSeconds = Math.floor(Date.now() / 1000) }) {
  if (!secret || secret.length < 32 || request.method !== "POST") return null;
  const ts = request.headers.get("x-advarix-timestamp");
  const given = request.headers.get("x-advarix-signature");
  if (!ts || !given || !/^\d{1,12}$/.test(ts) || Math.abs(nowSeconds - Number(ts)) > MAX_SKEW_SECONDS) return null;
  const body = await readCapped(request, 1000); // the ledger sends "{}"; anything larger is refused unread
  if (body === null) return null;
  const path = new URL(request.url).pathname;
  return sameHex(await hmacHex(secret, `${ts}.POST.${path}.${body}`), given.toLowerCase()) ? { source: "ledger" } : null;
}
