/** Sound and vibration: per-device push settings (notify.js, notify.server.js), the service worker and in-app alerts. */
import { createDecipheriv, createECDH, createHmac } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript module from the Base44 app
import * as N from '../../../src/lib/notify.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { newestUnread } from '../../../src/lib/in-app-alerts.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { sendNotifications } from '../../../src/lib/notify.server.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { importVapidKey } from '../../../src/lib/webpush.server.js';

type Rec = Record<string, any>;
const hkdf = (salt: Buffer, ikm: Buffer, info: Buffer, len: number) => createHmac('sha256', createHmac('sha256', salt).update(ikm).digest()).update(Buffer.concat([info, Buffer.from([1])])).digest().subarray(0, len);
function decrypt(body: Uint8Array, ua: ReturnType<typeof createECDH>, auth: Buffer) {
  const buf = Buffer.from(body);
  const salt = buf.subarray(0, 16);
  const idlen = buf[20]!;
  const asPublic = buf.subarray(21, 21 + idlen);
  const cipher = buf.subarray(21 + idlen);
  const ikm = hkdf(auth, ua.computeSecret(asPublic), Buffer.concat([Buffer.from('WebPush: info\0'), ua.getPublicKey(), asPublic]), 32);
  const d = createDecipheriv('aes-128-gcm', hkdf(salt, ikm, Buffer.from('Content-Encoding: aes128gcm\0'), 16), hkdf(salt, ikm, Buffer.from('Content-Encoding: nonce\0'), 12));
  d.setAuthTag(cipher.subarray(cipher.length - 16));
  const plain = Buffer.concat([d.update(cipher.subarray(0, cipher.length - 16)), d.final()]);
  return JSON.parse(plain.subarray(0, -1).toString());
}

describe('device alert rules', () => {
  it('defaults to sound for every kind and the device vibration, and cleans junk', () => {
    expect(N.deviceAlerts({})).toEqual({ soundKinds: Object.keys(N.EMAIL_KINDS), vibration: 'default' });
    expect(N.deviceAlerts({ sound_kinds: ['mention', 'bogus', 'mention'], vibration: 'earthquake' })).toEqual({ soundKinds: ['mention'], vibration: 'default' });
    expect(N.deviceAlerts({ sound_kinds: [] }).soundKinds).toEqual([]);
  });
  it('makes unticked kinds silent, adds the vibration pattern only to sounding ones, and always sounds for a test', () => {
    const device = { sound_kinds: ['mention'], vibration: 'double' };
    expect(N.alertFor(device, 'mention')).toEqual({ silent: false, vibrate: [100, 80, 100] });
    expect(N.alertFor(device, 'reply')).toEqual({ silent: true });
    expect(N.alertFor({ sound_kinds: [] }, 'test')).toEqual({ silent: false });
    expect(N.alertFor({}, 'reply')).toEqual({ silent: false });
  });
});

describe('push with each device\'s settings', () => {
  it('sends each device its own silent and vibration choices', async () => {
    const v = createECDH('prime256v1'); v.generateKeys();
    const vapid = { publicKey: v.getPublicKey().toString('base64url'), signingKey: await importVapidKey(v.getPublicKey().toString('base64url'), v.getPrivateKey().toString('base64url')), subject: 'https://studio.example.com' };
    const tables: Record<string, Map<string, Rec>> = { Workspace: new Map(), Membership: new Map(), EmailNotification: new Map(), PushSubscription: new Map(), InboxItem: new Map() };
    let n = 0;
    const entity = (name: string) => ({
      get: async (id: string) => tables[name]!.get(id),
      update: async (id: string, c: Rec) => { tables[name]!.set(id, { ...tables[name]!.get(id), ...c }); },
      delete: async (id: string) => { tables[name]!.delete(id); },
      create: async (d: Rec) => { n += 1; const r = { id: `${name}-${n}`, created_date: new Date(Date.UTC(2027, 0, 1) + n).toISOString(), ...d }; tables[name]!.set(r.id, r); return r; },
      filter: async (q: Rec) => [...tables[name]!.values()].filter((r) => Object.entries(q).every(([k, val]) => r[k] === val)),
    });
    const entities = Object.fromEntries(Object.keys(tables).map((k) => [k, entity(k)]));
    tables.Workspace!.set('ws1', { id: 'ws1', name: 'Golden Touch', status: 'active' });
    tables.Membership!.set('m1', { id: 'm1', tenant_id: 'ws1', user_email: 'ada@example.com', status: 'active', role: 'editor', email_prefs: { mention: false, reply: false } });
    const phone = createECDH('prime256v1'); phone.generateKeys();
    const laptop = createECDH('prime256v1'); laptop.generateKeys();
    const auth = Buffer.alloc(16, 7);
    const add = (id: string, ua: ReturnType<typeof createECDH>, endpoint: string, extra: Rec) => tables.PushSubscription!.set(id, { id, tenant_id: 'ws1', user_email: 'ada@example.com', endpoint, p256dh: ua.getPublicKey().toString('base64url'), auth: auth.toString('base64url'), ...extra });
    add('d1', phone, 'https://fcm.googleapis.com/fcm/send/phone', { sound_kinds: ['mention'], vibration: 'long' });
    add('d2', laptop, 'https://updates.push.services.mozilla.com/wpush/v2/laptop', {});
    const bodies: Record<string, Uint8Array> = {};
    const pushFetch = async (url: string, init: Rec) => { bodies[url] = init.body; return { status: 201 }; };
    const send = async () => {};
    const notify = (kind: string, ref: string) => sendNotifications({ entities, send, vapid, pushFetch, tenantId: 'ws1', kind, recipients: ['ada@example.com'], ref, now: Date.UTC(2027, 0, 12, 12), data: { projectId: 'p1', projectName: 'Spring', actorName: 'Kofi', body: 'Look' } });

    expect(await notify('mention', 'c1')).toMatchObject({ pushed: 1 });
    expect(decrypt(bodies['https://fcm.googleapis.com/fcm/send/phone']!, phone, auth)).toMatchObject({ title: 'Kofi mentioned you', silent: false, vibrate: [450] });
    const laptopMention = decrypt(bodies['https://updates.push.services.mozilla.com/wpush/v2/laptop']!, laptop, auth);
    expect(laptopMention).toMatchObject({ silent: false });
    expect(laptopMention.vibrate).toBeUndefined();

    await notify('reply', 't1');
    const phoneReply = decrypt(bodies['https://fcm.googleapis.com/fcm/send/phone']!, phone, auth);
    expect(phoneReply).toMatchObject({ title: 'Kofi replied', silent: true });
    expect(phoneReply.vibrate).toBeUndefined();
    expect(decrypt(bodies['https://updates.push.services.mozilla.com/wpush/v2/laptop']!, laptop, auth)).toMatchObject({ silent: false });
  });
});

describe('service worker', () => {
  function worker() {
    const handlers: Record<string, (e: Rec) => void> = {};
    const shown: Rec[] = [];
    const self = {
      addEventListener: (type: string, fn: (e: Rec) => void) => { handlers[type] = fn; },
      registration: { showNotification: async (title: string, options: Rec) => { shown.push({ title, ...options }); } },
      skipWaiting: () => {}, clients: { claim: async () => {} }, location: { origin: 'https://studio.example.com' },
    };
    runInNewContext(readFileSync(new URL('../../../public/push-sw.js', import.meta.url), 'utf8'), { self, URL });
    const push = async (data: Rec) => { let wait: Promise<unknown> = Promise.resolve(); handlers.push!({ data: { json: () => data }, waitUntil: (p: Promise<unknown>) => { wait = p; } }); await wait; return shown.at(-1)!; };
    return { push };
  }
  it('applies silent, vibration and re-alerting, and ignores unsafe vibration patterns', async () => {
    const w = worker();
    expect(await w.push({ title: 'A', tag: 'thread-1', silent: false, vibrate: [100, 80, 100] })).toMatchObject({ silent: false, renotify: true, vibrate: [100, 80, 100] });
    const quiet = await w.push({ title: 'B', tag: 'thread-1', silent: true, vibrate: [450] });
    expect(quiet).toMatchObject({ silent: true, renotify: false });
    expect(quiet.vibrate).toBeUndefined();
    expect((await w.push({ title: 'C', vibrate: Array(20).fill(1000) })).vibrate).toBeUndefined();
    expect((await w.push({ title: 'D', vibrate: [60000] })).vibrate).toBeUndefined();
    expect(await w.push({ title: 'E' })).toMatchObject({ silent: false, renotify: false });
  });
});

describe('in-app alerts', () => {
  it('only counts unread items, so snoozed replies (added already read) never chime', () => {
    expect(newestUnread([{ read: true, lastAt: '2027-01-12T12:05:00Z' }, { read: false, lastAt: '2027-01-12T12:01:00Z' }, { read: false, lastAt: '2027-01-12T12:03:00Z' }])).toBe('2027-01-12T12:03:00Z');
    expect(newestUnread([{ read: true, lastAt: '2027-01-12T12:05:00Z' }])).toBe('');
    expect(newestUnread(undefined)).toBe('');
  });
});
