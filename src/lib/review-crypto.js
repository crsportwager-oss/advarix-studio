// Review link secrets, with Web Crypto (Base44's workerd and Node both have it).
// - The link token is 32 random bytes; only its SHA-256 hash is stored, so the link is shown once.
// - Passwords are stored as PBKDF2-SHA256 hashes with a random salt.
// - After the right password, the reviewer gets a cookie signed with a key derived from that link's
//   password hash: changing or removing the password, or revoking the link, makes old cookies useless.

const enc = new TextEncoder();
export const PBKDF2_ITERATIONS = 100_000;
export const SESSION_HOURS = 12;

const b64url = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
const fromHex = (s) => new Uint8Array((s.match(/../g) ?? []).map((h) => parseInt(h, 16)));

/** Constant-time comparison of two strings. */
export function safeEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export const newToken = () => b64url(crypto.getRandomValues(new Uint8Array(32)));
export const hashToken = async (token) => hex(await crypto.subtle.digest("SHA-256", enc.encode(token)));

export async function hashPassword(password, saltHex = null) {
  const salt = saltHex ? fromHex(saltHex) : crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: PBKDF2_ITERATIONS }, key, 256);
  return { salt: hex(salt), hash: hex(bits) };
}

export async function verifyPassword(password, link) {
  if (!link?.password_hash || !link?.password_salt || typeof password !== "string") return false;
  const { hash } = await hashPassword(password, link.password_salt);
  return safeEqual(hash, link.password_hash);
}

async function sign(link, payload) {
  const key = await crypto.subtle.importKey("raw", enc.encode(`review-session:${link.password_hash}`), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return b64url(new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(payload))));
}

/** A signed "this browser gave the right password" value for one link. */
export async function makeSession(link, now = Date.now()) {
  const exp = Math.floor(now / 1000) + SESSION_HOURS * 3600;
  return `${exp}.${await sign(link, `${link.id}.${exp}`)}`;
}

export async function checkSession(link, value, now = Date.now()) {
  if (!link?.password_hash || typeof value !== "string") return false;
  const [expStr, sig] = value.split(".");
  const exp = Number(expStr);
  if (!Number.isInteger(exp) || exp * 1000 <= now || !sig) return false;
  return safeEqual(sig, await sign(link, `${link.id}.${exp}`));
}
