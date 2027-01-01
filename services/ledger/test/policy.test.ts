/** Workspace notification settings set by owners and admins (notify.js, notify.server.js, digest.server.js). */
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript module from the Base44 app
import * as N from '../../../src/lib/notify.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { runDigestSweep } from '../../../src/lib/digest.server.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { sendNotifications } from '../../../src/lib/notify.server.js';
// @ts-expect-error plain JavaScript module from the Base44 app
import { handleUnsubscribe } from '../../../src/lib/unsubscribe-page.server.js';

type Rec = Record<string, any>;
const APP = 'https://studio.example.com';
const at = (iso: string) => Date.parse(iso);
const ALL_ON = { mention: true, assignment: true, reply: true, review_feedback: true, ad_connection: true, due_reminder: true, escalation: true };

function world(policy: Rec | null = null) {
  const tables: Record<string, Map<string, Rec>> = { Workspace: new Map(), Membership: new Map(), EmailNotification: new Map(), PushSubscription: new Map(), InboxItem: new Map() };
  let n = 0;
  const match = (r: Rec, q: Rec) => Object.entries(q).every(([k, v]) => (v && typeof v === 'object' && !Array.isArray(v) ? (!('$in' in v) || v.$in.includes(r[k])) : r[k] === v));
  const entity = (name: string) => ({
    get: async (id: string) => { const r = tables[name]!.get(id); if (!r) throw new Error('not found'); return r; },
    update: async (id: string, c: Rec) => { const r = { ...tables[name]!.get(id), ...c }; tables[name]!.set(id, r); return r; },
    delete: async (id: string) => { tables[name]!.delete(id); },
    create: async (d: Rec) => { n += 1; const r = { id: `${name}-${n}`, created_date: new Date(at('2027-01-01T00:00:00Z') + n).toISOString(), ...d }; tables[name]!.set(r.id, r); return r; },
    filter: async (q: Rec) => [...tables[name]!.values()].filter((r) => match(r, q)).reverse(),
  });
  const entities = Object.fromEntries(Object.keys(tables).map((k) => [k, entity(k)]));
  tables.Workspace!.set('ws1', { id: 'ws1', name: 'Golden Touch', status: 'active', notification_policy: policy, default_email_delivery: policy?.defaults?.delivery });
  const member = (id: string, email: string, o: Rec = {}) => tables.Membership!.set(id, { id, tenant_id: 'ws1', user_email: email, status: 'active', role: 'editor', reminder_timezone: 'Europe/London', ...o });
  member('m1', 'ada@example.com'); // on the defaults
  member('m2', 'kofi@example.com', { email_prefs: ALL_ON }); // chose their own
  member('m4', 'new@example.com', { status: 'invited' });
  const sent: Rec[] = [];
  const send = async (m: Rec) => { sent.push(m); };
  const notify = (kind: string, to: string[], now = at('2027-01-12T15:00:00Z'), o: Rec = {}) => sendNotifications({ entities, send, vapid: null, tenantId: 'ws1', kind, recipients: to, ref: `${kind}-${now}`, appUrl: APP, now, data: { projectId: 'p1', projectName: 'Spring', actorName: 'Lena', body: 'Look', taskTitle: 'Retouch' }, ...o });
  return { tables, entities, sent, send, notify };
}

describe('policy rules', () => {
  it('fills in everything on, one email at a time, and ignores junk', () => {
    const p = N.normalizePolicy(null);
    expect(p).toMatchObject({ email: true, push: true, defaults: { email: ALL_ON, push: ALL_ON, delivery: 'instant' }, delivery_since: null });
    expect(N.normalizePolicy({ email: 'no', defaults: { delivery: 'hourly', email: { mention: false } } })).toMatchObject({ email: true, defaults: { delivery: 'instant', email: { ...ALL_ON, mention: false } } });
  });
  it('members on the defaults follow them; members\' own choices win; the workspace switches win over both', () => {
    const policy = { defaults: { email: { mention: false }, delivery: 'daily' } };
    const onDefaults = {};
    const own = { email_prefs: { mention: true }, email_delivery: 'instant' };
    expect(N.wants(onDefaults, 'mention', policy)).toBe(false);
    expect(N.wants(onDefaults, 'reply', policy)).toBe(true);
    expect(N.wants(own, 'mention', policy)).toBe(true);
    expect(N.deliveryOf(onDefaults, policy)).toBe('daily');
    expect(N.deliveryOf(own, policy)).toBe('instant');
    expect(N.heldForDigest(onDefaults, 'reply', policy)).toBe(true);
    expect(N.usesDefaults(onDefaults)).toBe(true);
    expect(N.usesDefaults(own)).toBe(false);
    const off = { email: false, push: false };
    expect(N.wants(own, 'mention', off)).toBe(false);
    expect(N.wants(own, 'invitation', off)).toBe(true);
    expect(N.wantsPush(own, 'mention', off)).toBe(false);
    // A kind added later, missing from saved choices, takes the default.
    expect(N.emailPrefs({ email_prefs: { mention: true } }, { defaults: { email: { due_reminder: false } } }).due_reminder).toBe(false);
  });
});

describe('sending under a workspace policy', () => {
  it('sends no notification emails when the admins turn them off, but still invites and fills the inbox', async () => {
    const w = world({ email: false });
    const r = await w.notify('mention', ['ada@example.com', 'kofi@example.com']);
    expect(r).toMatchObject({ sent: 0, inboxed: 2 });
    expect(w.sent).toHaveLength(0);
    await w.notify('invitation', ['new@example.com']);
    expect(w.sent.map((m) => m.to)).toEqual(['new@example.com']);
  });
  it('applies the default choices to members who haven\'t made their own', async () => {
    const w = world({ defaults: { email: { mention: false } } });
    await w.notify('mention', ['ada@example.com', 'kofi@example.com']);
    expect(w.sent.map((m) => m.to)).toEqual(['kofi@example.com']);
  });
  it('holds emails for a default daily summary, and the summary finds those members', async () => {
    const policy = { defaults: { delivery: 'daily' }, delivery_since: '2027-01-12T10:00:00.000Z' };
    const w = world(policy);
    w.tables.Membership!.set('m2', { ...w.tables.Membership!.get('m2')!, email_delivery: 'instant' }); // saving pins the delivery too
    await w.notify('mention', ['ada@example.com', 'kofi@example.com']);
    expect(w.sent.map((m) => m.to)).toEqual(['kofi@example.com']); // Kofi saved his own settings, so he keeps instant emails
    // Ada had an item before the default changed: it's not repeated in her first summary.
    w.tables.InboxItem!.set('old', { id: 'old', tenant_id: 'ws1', user_email: 'ada@example.com', kind: 'reply', title: 'Old reply', body: '', read: false, last_at: '2027-01-12T09:00:00.000Z' });
    const s = await runDigestSweep({ entities: w.entities, send: w.send, appUrl: APP, now: at('2027-01-13T08:10:00Z') });
    expect(s).toMatchObject({ emails: 1 });
    const summary = w.sent.find((m) => m.to === 'ada@example.com')!;
    expect(summary.text).toContain('Lena mentioned you');
    expect(summary.text).not.toContain('Old reply');
  });
  it('unsubscribing from one kind keeps the other defaults as the member\'s own choices', async () => {
    const w = world({ defaults: { email: { reply: false } } });
    w.tables.Membership!.set('m1', { ...w.tables.Membership!.get('m1')!, email_unsubscribe_token: 'a'.repeat(43) });
    const res = await handleUnsubscribe({ method: 'POST', token: 'a'.repeat(43), search: new URLSearchParams(), form: new URLSearchParams({ kind: 'mention' }), deps: { entities: w.entities } });
    expect(res.status).toBe(200);
    expect(w.tables.Membership!.get('m1')!.email_prefs).toEqual({ ...ALL_ON, mention: false, reply: false });
  });
});

describe('team overview', () => {
  it('counts members, defaults, summaries, emails turned off and push devices, without names', () => {
    const policy = { defaults: { delivery: 'weekly', email: { reply: false } } };
    const members = [
      { user_email: 'a@x.com' },
      { user_email: 'B@x.com', email_delivery: 'daily', email_prefs: { ...ALL_ON, mention: false } },
      { user_email: 'c@x.com', email_delivery: 'instant', email_prefs: ALL_ON },
    ];
    const o = N.policyOverview(members, [{ user_email: 'b@x.com' }, { user_email: 'b@x.com' }, { user_email: 'gone@x.com' }], policy);
    expect(o).toEqual({ members: 3, usingDefaults: 1, delivery: { instant: 1, daily: 1, weekly: 1 }, emailOff: { mention: 1, assignment: 0, reply: 1, review_feedback: 0, ad_connection: 0, due_reminder: 0, escalation: 0 }, quietHours: 0, withPush: 1 });
    expect(JSON.stringify(o)).not.toContain('@');
  });
});
