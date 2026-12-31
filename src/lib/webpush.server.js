// Standard Web Push with Web Crypto only (works in workerd and Node), no third-party service:
// - payload encryption: RFC 8291 (Message Encryption for Web Push) with RFC 8188 aes128gcm
// - sender identity: RFC 8292 (VAPID), an ES256-signed JWT
// The browser's push service (Google, Mozilla, Apple, Microsoft) only ever sees ciphertext.

const enc = new TextEncoder();

export const b64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
export const fromB64url = (s) => {
  const bin = atob(String(s).replace(/-/g, "+").replace(/_/g, "/") + "===".slice((String(s).length + 3) % 4));
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
};
const concat = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let i = 0;
  for (const p of parts) { out.set(p, i); i += p.length; }
  return out;
};

/** Push services a subscription may point at. Anything else is refused, so the server never posts to an arbitrary address. */
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^android\.googleapis\.com$/, /^updates\.push\.services\.mozilla\.com$/, /(^|\.)push\.services\.mozilla\.com$/, /^web\.push\.apple\.com$/, /(^|\.)push\.apple\.com$/, /(^|\.)notify\.windows\.com$/];

/** Checks a browser PushSubscription before it's stored. Returns a list of problems. */
export function checkSubscription(sub) {
  const problems = [];
  let url = null;
  try { url = new URL(sub?.endpoint); } catch { /* reported below */ }
  if (!url || url.protocol !== "https:" || url.username || url.password || url.port || String(sub.endpoint).length > 1000) problems.push("The push address isn't valid.");
  else if (!PUSH_HOSTS.some((re) => re.test(url.hostname))) problems.push("This browser's push service isn't supported.");
  try {
    const key = fromB64url(sub?.keys?.p256dh ?? "");
    if (key.length !== 65 || key[0] !== 4) problems.push("The browser's push key isn't valid.");
  } catch { problems.push("The browser's push key isn't valid."); }
  try {
    if (fromB64url(sub?.keys?.auth ?? "").length !== 16) problems.push("The browser's push secret isn't valid.");
  } catch { problems.push("The browser's push secret isn't valid."); }
  return problems;
}

async function hkdf(salt, ikm, info, length) {
  const key = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt, info }, key, length * 8));
}

/**
 * Encrypt a payload for one subscription (RFC 8291 §3.4, one aes128gcm record).
 * `salt` and `serverKeys` can be supplied for the RFC test vector; normally they're random.
 */
export async function encryptPayload({ p256dh, auth, payload, salt = crypto.getRandomValues(new Uint8Array(16)), serverKeys = null }) {
  const uaPublic = fromB64url(p256dh);
  const authSecret = fromB64url(auth);
  const keys = serverKeys ?? await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const asPublic = new Uint8Array(await crypto.subtle.exportKey("raw", keys.publicKey));
  const uaKey = await crypto.subtle.importKey("raw", uaPublic, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const ecdhSecret = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: uaKey }, keys.privateKey, 256));

  const ikm = await hkdf(authSecret, ecdhSecret, concat(enc.encode("WebPush: info\0"), uaPublic, asPublic), 32);
  const cek = await hkdf(salt, ikm, enc.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, enc.encode("Content-Encoding: nonce\0"), 12);

  const plain = concat(typeof payload === "string" ? enc.encode(payload) : payload, new Uint8Array([2])); // 0x02: last record
  const aes = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const cipher = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, aes, plain));
  const rs = new Uint8Array([0, 0, 0x10, 0]); // record size 4096
  return concat(salt, rs, new Uint8Array([asPublic.length]), asPublic, cipher);
}

/** Import the VAPID key pair from its base64url raw forms (public: 65 bytes, private: 32 bytes). */
export async function importVapidKey(publicKey, privateKey) {
  const pub = fromB64url(publicKey);
  const raw = fromB64url(privateKey);
  if (pub.length !== 65 || pub[0] !== 4 || raw.length < 28 || raw.length > 32) throw new Error("VAPID keys are malformed");
  // Some tools drop leading zero bytes from the private key; put them back.
  const d = concat(new Uint8Array(32 - raw.length), raw);
  return crypto.subtle.importKey("jwk", { kty: "EC", crv: "P-256", x: b64url(pub.slice(1, 33)), y: b64url(pub.slice(33)), d: b64url(d), ext: false }, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
}

/** The Authorization header for one push service (RFC 8292). Valid for 12 hours. */
export async function vapidAuthorization({ endpoint, publicKey, signingKey, subject, now = Date.now() }) {
  const header = b64url(enc.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const claims = b64url(enc.encode(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: subject })));
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, signingKey, enc.encode(`${header}.${claims}`));
  return `vapid t=${header}.${claims}.${b64url(sig)}, k=${publicKey}`;
}

/**
 * Send one notification. Resolves to { ok, gone, status }: `gone` means the browser unsubscribed
 * or the subscription expired, so it should be deleted. Never throws.
 */
export async function sendWebPush({ subscription, payload, vapid, fetchImpl = fetch, ttl = 24 * 3600, urgency = "normal", now = Date.now() }) {
  try {
    if (checkSubscription(subscription).length) return { ok: false, gone: true, status: 0 };
    const body = await encryptPayload({ p256dh: subscription.keys.p256dh, auth: subscription.keys.auth, payload: JSON.stringify(payload) });
    const res = await fetchImpl(subscription.endpoint, {
      method: "POST",
      headers: {
        Authorization: await vapidAuthorization({ endpoint: subscription.endpoint, publicKey: vapid.publicKey, signingKey: vapid.signingKey, subject: vapid.subject, now }),
        "Content-Encoding": "aes128gcm",
        "Content-Type": "application/octet-stream",
        TTL: String(ttl),
        Urgency: urgency,
      },
      body,
    });
    return { ok: res.status >= 200 && res.status < 300, gone: res.status === 404 || res.status === 410, status: res.status };
  } catch {
    return { ok: false, gone: false, status: 0 };
  }
}
