// Reading a web page the member gave us without letting that page reach anything private (SSRF, Section 45).
// Used by the product import (Section 25). Pure apart from the injected fetch, so it's tested directly.
//
// The server runs in Cloudflare workerd, which has no DNS API and can't pin a connection to an address, so the
// defence is layered:
// 1. The address: https on port 443 only, no user name or password, a public domain name (never an IP
//    address in any notation, localhost, .local, .internal and similar private names, or a one-word host).
// 2. The name: it's resolved over DNS-over-HTTPS first, and refused if any A or AAAA answer is a private,
//    loopback, link-local, shared, reserved or cloud-metadata address (this catches names like
//    169.254.169.254.nip.io). workerd's own fetch also can't reach the host's private network.
// 3. Redirects are followed by hand, at most 3, and every new address goes through 1 and 2 again.
// 4. The answer: HTML only, at most 1.5 MB, within 10 seconds, with no cookies or credentials sent.

export const FETCH_LIMITS = { bytes: 1_500_000, ms: 10_000, redirects: 3 };
export const USER_AGENT = "AdvarixStudio-ProductImport/1.0";

export class UnsafeUrlError extends Error {
  constructor(message) {
    super(message);
    this.name = "UnsafeUrlError";
  }
}

const PRIVATE_SUFFIXES = [".localhost", ".local", ".internal", ".intranet", ".lan", ".home", ".corp", ".home.arpa", ".test", ".invalid", ".example", ".onion", ".localdomain"];

/** Is this hostname an IP address in any notation (dotted, decimal, hex, octal, IPv6)? */
function looksLikeIp(host) {
  if (host.startsWith("[") || host.includes(":")) return true;
  if (/^[0-9.]+$/.test(host)) return true; // 127.1, 2130706433, 10.0.0.1
  if (/^0x[0-9a-f]+$/i.test(host)) return true;
  // Any label that's all hex-ish digits with 0x, or an octal-looking last label, makes the whole thing an IP for some parsers.
  return host.split(".").every((l) => /^(0x[0-9a-f]+|\d+)$/i.test(l));
}

/** Check an address before any request. Returns the parsed URL, or throws UnsafeUrlError with a plain reason. */
export function checkUrl(raw) {
  let u;
  try {
    u = new URL(String(raw ?? "").trim());
  } catch {
    throw new UnsafeUrlError("That isn't a web address. Paste the full address, starting with https://.");
  }
  if (u.protocol !== "https:") throw new UnsafeUrlError("Only https:// addresses can be read.");
  if (u.username || u.password) throw new UnsafeUrlError("Addresses with a user name or password can't be read.");
  if (u.port && u.port !== "443") throw new UnsafeUrlError("Only the standard https port can be read.");
  const host = u.hostname.toLowerCase().replace(/\.$/, "");
  if (!host || looksLikeIp(host)) throw new UnsafeUrlError("Use the site's domain name, not an IP address.");
  if (!host.includes(".") || host === "localhost" || PRIVATE_SUFFIXES.some((s) => host.endsWith(s) || host === s.slice(1))) throw new UnsafeUrlError("That address isn't a public website.");
  if (!/^[a-z0-9.-]+$/.test(host) || host.split(".").some((l) => !l || l.length > 63 || l.startsWith("-") || l.endsWith("-"))) throw new UnsafeUrlError("That domain name isn't valid.");
  u.hash = "";
  return u;
}

const v4 = (ip) => {
  const m = String(ip).match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  return m ? m.slice(1).map(Number) : null;
};

/** Is this resolved address one a server must never be made to call? */
export function isPrivateAddress(ip) {
  const s = String(ip ?? "").toLowerCase().trim();
  const a = v4(s);
  if (a) {
    const [x, y] = a;
    return x === 0 || x === 10 || x === 127 || (x === 100 && y >= 64 && y <= 127) || (x === 169 && y === 254) || (x === 172 && y >= 16 && y <= 31)
      || (x === 192 && y === 168) || (x === 192 && y === 0) || (x === 198 && (y === 18 || y === 19)) || (x === 198 && y === 51) || (x === 203 && y === 0) || x >= 224;
  }
  if (!s.includes(":")) return true; // not an address at all: refuse
  if (s === "::" || s === "::1") return true;
  const mapped = s.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return isPrivateAddress(mapped[1]);
  if (/^::ffff:/.test(s)) return true; // mapped, in hex form
  const first = parseInt(s.split(":")[0] || "0", 16);
  return (first & 0xfe00) === 0xfc00 || (first & 0xffc0) === 0xfe80 || (first & 0xff00) === 0xff00 || s.startsWith("64:ff9b:") || s.startsWith("2001:db8:") || s.startsWith("100::") || s.startsWith("2002:");
}

/** Resolve a name over DNS-over-HTTPS (A and AAAA). Returns the addresses; none means it doesn't resolve. */
export async function resolveOverHttps(host, fetchFn = fetch) {
  const out = [];
  for (const type of ["A", "AAAA"]) {
    const res = await fetchFn(`https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(host)}&type=${type}`, { headers: { accept: "application/dns-json" }, signal: AbortSignal.timeout(5000) });
    if (!res.ok) throw new UnsafeUrlError("The site's address couldn't be looked up. Try again in a moment.");
    const body = await res.json();
    for (const ans of body.Answer ?? []) if (ans.type === 1 || ans.type === 28) out.push(String(ans.data));
  }
  return out;
}

async function checkHost(u, resolve) {
  const addrs = await resolve(u.hostname);
  if (!addrs.length) throw new UnsafeUrlError("That site's address doesn't exist.");
  if (addrs.some(isPrivateAddress)) throw new UnsafeUrlError("That address points to a private network, so it can't be read.");
}

/**
 * Fetch a public HTML page safely. Returns { url (final), html }. `fetchFn` and `resolve` are injectable for tests.
 * Throws UnsafeUrlError with a plain message for anything refused.
 */
export async function fetchPublicPage(raw, { fetchFn = fetch, resolve = (h) => resolveOverHttps(h, fetchFn) } = {}) {
  let u = checkUrl(raw);
  for (let hop = 0; hop <= FETCH_LIMITS.redirects; hop++) {
    await checkHost(u, resolve);
    const res = await fetchFn(u.toString(), {
      redirect: "manual", credentials: "omit",
      headers: { accept: "text/html,application/xhtml+xml", "user-agent": USER_AGENT },
      signal: AbortSignal.timeout(FETCH_LIMITS.ms),
    });
    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get("location");
      if (!loc) throw new UnsafeUrlError("The page redirected without saying where.");
      u = checkUrl(new URL(loc, u).toString());
      continue;
    }
    if (!res.ok) throw new UnsafeUrlError(`The page answered with an error (${res.status}).`);
    const type = String(res.headers.get("content-type") ?? "").toLowerCase();
    if (!/text\/html|application\/xhtml\+xml/.test(type)) throw new UnsafeUrlError("That address isn't a web page.");
    const declared = Number(res.headers.get("content-length") ?? 0);
    if (declared > FETCH_LIMITS.bytes) throw new UnsafeUrlError("The page is too large to read.");
    const reader = res.body?.getReader?.();
    if (!reader) return { url: u.toString(), html: (await res.text()).slice(0, FETCH_LIMITS.bytes) };
    const chunks = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > FETCH_LIMITS.bytes) {
        await reader.cancel().catch(() => {});
        throw new UnsafeUrlError("The page is too large to read.");
      }
      chunks.push(value);
    }
    const all = new Uint8Array(size);
    let at = 0;
    for (const c of chunks) { all.set(c, at); at += c.byteLength; }
    return { url: u.toString(), html: new TextDecoder().decode(all) };
  }
  throw new UnsafeUrlError("The page redirected too many times.");
}

// ── reading product facts from the page ──

const decode = (s) => String(s ?? "")
  .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Math.min(Number(n), 0x10ffff)))
  .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(Math.min(parseInt(n, 16), 0x10ffff)))
  .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&");
const clean = (s, n) => decode(s).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, n);

function meta(html, key) {
  const re = new RegExp(`<meta\\s[^>]*(?:property|name)\\s*=\\s*["']${key}["'][^>]*>`, "i");
  const tag = html.match(re)?.[0];
  return tag ? tag.match(/content\s*=\s*["']([^"']*)["']/i)?.[1] ?? null : null;
}

function jsonLdProducts(html) {
  const out = [];
  for (const m of html.matchAll(/<script[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)) {
    let data;
    try { data = JSON.parse(m[1].trim()); } catch { continue; }
    const stack = [data];
    while (stack.length && out.length < 5) {
      const x = stack.pop();
      if (Array.isArray(x)) { stack.push(...x); continue; }
      if (!x || typeof x !== "object") continue;
      const type = [].concat(x["@type"] ?? []).map(String);
      if (type.includes("Product")) out.push(x);
      if (x["@graph"]) stack.push(x["@graph"]);
    }
  }
  return out;
}

/**
 * The product facts a page states about itself: name, description, price and currency, brand, features.
 * Everything is treated as data: trimmed, length-capped and never followed as instructions.
 */
export function readProductPage(html, url) {
  const p = jsonLdProducts(html)[0] ?? null;
  const offer = p ? [].concat(p.offers ?? [])[0] ?? null : null;
  const offerPrice = offer?.price ?? offer?.lowPrice ?? offer?.priceSpecification?.price ?? null;
  const metaPrice = meta(html, "product:price:amount") ?? meta(html, "og:price:amount");
  const priceRaw = offerPrice ?? metaPrice;
  const price = priceRaw != null && /^\d+(\.\d+)?$/.test(String(priceRaw).replace(/,/g, "").trim()) ? Number(String(priceRaw).replace(/,/g, "")) : null;
  const currency = String(offer?.priceCurrency ?? meta(html, "product:price:currency") ?? meta(html, "og:price:currency") ?? "").toUpperCase().slice(0, 3) || null;
  const title = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1];
  const features = [];
  for (const prop of [].concat(p?.additionalProperty ?? [])) {
    if (prop?.name && prop?.value != null) features.push(clean(`${prop.name}: ${prop.value}`, 120));
  }
  return {
    name: clean(p?.name ?? meta(html, "og:title") ?? title, 120) || null,
    description: clean(p?.description ?? meta(html, "og:description") ?? meta(html, "description"), 1000) || null,
    brand: clean(typeof p?.brand === "string" ? p.brand : p?.brand?.name, 80) || null,
    price: price != null && price >= 0 && price < 1e7 ? price : null,
    currency: currency && /^[A-Z]{3}$/.test(currency) ? currency : null,
    features: features.filter(Boolean).slice(0, 10),
    url,
  };
}
