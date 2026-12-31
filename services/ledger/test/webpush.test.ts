/** Web Push encryption and VAPID (src/lib/webpush.server.js). */
import { createDecipheriv, createECDH, createHmac, createPublicKey, verify as verifySig } from 'node:crypto';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript module from the Base44 app
import * as W from '../../../src/lib/webpush.server.js';

const b = (s: string) => Buffer.from(s, 'base64url');
const hkdf = (salt: Buffer, ikm: Buffer, info: Buffer, len: number) => {
  const prk = createHmac('sha256', salt).update(ikm).digest();
  return createHmac('sha256', prk).update(Buffer.concat([info, Buffer.from([1])])).digest().subarray(0, len);
};
/** An independent decryptor written from RFC 8291, using Node's crypto rather than Web Crypto. */
function decrypt(body: Uint8Array, uaPrivate: Buffer, uaPublic: Buffer, auth: Buffer) {
  const buf = Buffer.from(body);
  const salt = buf.subarray(0, 16);
  const idlen = buf[20]!;
  const asPublic = buf.subarray(21, 21 + idlen);
  const cipher = buf.subarray(21 + idlen);
  const ecdh = createECDH('prime256v1');
  ecdh.setPrivateKey(uaPrivate);
  const secret = ecdh.computeSecret(asPublic);
  const ikm = hkdf(auth, secret, Buffer.concat([Buffer.from('WebPush: info\0'), uaPublic, asPublic]), 32);
  const cek = hkdf(salt, ikm, Buffer.from('Content-Encoding: aes128gcm\0'), 16);
  const nonce = hkdf(salt, ikm, Buffer.from('Content-Encoding: nonce\0'), 12);
  const d = createDecipheriv('aes-128-gcm', cek, nonce);
  d.setAuthTag(cipher.subarray(cipher.length - 16));
  const plain = Buffer.concat([d.update(cipher.subarray(0, cipher.length - 16)), d.final()]);
  expect(plain[plain.length - 1]).toBe(2);
  return { text: plain.subarray(0, -1).toString(), rs: buf.readUInt32BE(16) };
}

describe('payload encryption', () => {
  it('matches the RFC 8291 Appendix A example exactly', async () => {
    const asPriv = b('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw');
    const asPub = b('BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8');
    const jwk = { kty: 'EC', crv: 'P-256', x: asPub.subarray(1, 33).toString('base64url'), y: asPub.subarray(33).toString('base64url'), d: asPriv.toString('base64url') };
    const serverKeys = {
      privateKey: await crypto.subtle.importKey('jwk', jwk, { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']),
      publicKey: await crypto.subtle.importKey('raw', asPub, { name: 'ECDH', namedCurve: 'P-256' }, true, []),
    };
    const body = await W.encryptPayload({
      p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
      auth: 'BTBZMqHH6r4Tts7J_aSIgg', payload: 'When I grow up, I want to be a watermelon', salt: b('DGv6ra1nlYgDCS1FRnbzlw'), serverKeys,
    });
    expect(W.b64url(body)).toBe('DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN');
  });
  it('round-trips with fresh keys through an independent decryptor', async () => {
    const ua = createECDH('prime256v1');
    ua.generateKeys();
    const auth = Buffer.from(crypto.getRandomValues(new Uint8Array(16)));
    const body = await W.encryptPayload({ p256dh: ua.getPublicKey().toString('base64url'), auth: auth.toString('base64url'), payload: JSON.stringify({ title: 'Hi ✓' }) });
    expect(decrypt(body, ua.getPrivateKey(), ua.getPublicKey(), auth)).toEqual({ text: '{"title":"Hi ✓"}', rs: 4096 });
  });
});

describe('VAPID', () => {
  it('signs an ES256 token for the push service origin', async () => {
    const kp = createECDH('prime256v1');
    kp.generateKeys();
    const pub = kp.getPublicKey().toString('base64url');
    const signingKey = await W.importVapidKey(pub, kp.getPrivateKey().toString('base64url'));
    const auth = await W.vapidAuthorization({ endpoint: 'https://fcm.googleapis.com/fcm/send/abc', publicKey: pub, signingKey, subject: 'https://studio.example.com', now: 1_800_000_000_000 });
    const [, token, k] = /^vapid t=([^,]+), k=(.+)$/.exec(auth)!;
    expect(k).toBe(pub);
    const [h, c, s] = token!.split('.');
    expect(JSON.parse(b(c!).toString())).toEqual({ aud: 'https://fcm.googleapis.com', exp: 1_800_000_000 + 43200, sub: 'https://studio.example.com' });
    const raw = kp.getPublicKey();
    const key = createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: raw.subarray(1, 33).toString('base64url'), y: raw.subarray(33).toString('base64url') }, format: 'jwk' });
    expect(verifySig('sha256', Buffer.from(`${h}.${c}`), { key, dsaEncoding: 'ieee-p1363' }, b(s!))).toBe(true);
  });
});

describe('VAPID keys', () => {
  it('accepts a private key whose leading zero bytes were dropped', async () => {
    // Find a key starting with a zero byte, as Node's getPrivateKey() then returns 31 bytes.
    let kp = createECDH('prime256v1');
    for (let i = 0; i < 5000; i += 1) { kp = createECDH('prime256v1'); kp.generateKeys(); if (kp.getPrivateKey().length < 32) break; }
    const short = kp.getPrivateKey();
    expect(short.length).toBeLessThan(32);
    const key = await W.importVapidKey(kp.getPublicKey().toString('base64url'), short.toString('base64url'));
    const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode('x'));
    const raw = kp.getPublicKey();
    const pub = createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: raw.subarray(1, 33).toString('base64url'), y: raw.subarray(33).toString('base64url') }, format: 'jwk' });
    expect(verifySig('sha256', Buffer.from('x'), { key: pub, dsaEncoding: 'ieee-p1363' }, Buffer.from(sig))).toBe(true);
    await expect(W.importVapidKey(kp.getPublicKey().toString('base64url'), Buffer.alloc(33, 1).toString('base64url'))).rejects.toThrow('malformed');
  });
});

describe('subscriptions', () => {
  const ua = createECDH('prime256v1');
  ua.generateKeys();
  const keys = { p256dh: ua.getPublicKey().toString('base64url'), auth: Buffer.alloc(16, 1).toString('base64url') };
  it('accepts the big push services and nothing else', () => {
    for (const endpoint of ['https://fcm.googleapis.com/fcm/send/x', 'https://updates.push.services.mozilla.com/wpush/v2/x', 'https://web.push.apple.com/Q', 'https://wns2-par02p.notify.windows.com/w/?token=x']) {
      expect(W.checkSubscription({ endpoint, keys }), endpoint).toEqual([]);
    }
    expect(W.checkSubscription({ endpoint: 'https://169.254.169.254/latest', keys })).toEqual(["This browser's push service isn't supported."]);
    expect(W.checkSubscription({ endpoint: 'http://fcm.googleapis.com/x', keys })).toEqual(["The push address isn't valid."]);
    expect(W.checkSubscription({ endpoint: 'https://fcm.googleapis.com.evil.com/x', keys })).toHaveLength(1);
    expect(W.checkSubscription({ endpoint: 'https://fcm.googleapis.com:444/x', keys })).toHaveLength(1);
    expect(W.checkSubscription({ endpoint: 'https://fcm.googleapis.com/x', keys: { p256dh: 'AAAA', auth: 'AAAA' } })).toHaveLength(2);
  });
  it('sends with the right headers and reports gone subscriptions', async () => {
    const kp = createECDH('prime256v1');
    kp.generateKeys();
    const vapid = { publicKey: kp.getPublicKey().toString('base64url'), signingKey: await W.importVapidKey(kp.getPublicKey().toString('base64url'), kp.getPrivateKey().toString('base64url')), subject: 'https://studio.example.com' };
    let seen: any = null;
    const ok = await W.sendWebPush({ subscription: { endpoint: 'https://fcm.googleapis.com/fcm/send/x', keys }, payload: { title: 'T' }, vapid, fetchImpl: async (u: string, init: any) => { seen = { u, ...init }; return { status: 201 }; } });
    expect(ok).toEqual({ ok: true, gone: false, status: 201 });
    expect(seen.headers).toMatchObject({ 'Content-Encoding': 'aes128gcm', TTL: '86400', Urgency: 'normal' });
    expect(seen.headers.Authorization).toMatch(/^vapid t=.+, k=/);
    expect(decrypt(seen.body, ua.getPrivateKey(), ua.getPublicKey(), Buffer.alloc(16, 1)).text).toBe('{"title":"T"}');
    expect(await W.sendWebPush({ subscription: { endpoint: 'https://fcm.googleapis.com/x', keys }, payload: {}, vapid, fetchImpl: async () => ({ status: 410 }) })).toEqual({ ok: false, gone: true, status: 410 });
    expect(await W.sendWebPush({ subscription: { endpoint: 'https://fcm.googleapis.com/x', keys }, payload: {}, vapid, fetchImpl: async () => { throw new Error('net'); } })).toEqual({ ok: false, gone: false, status: 0 });
  });
});
