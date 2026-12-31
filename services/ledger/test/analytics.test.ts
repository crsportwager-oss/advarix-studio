/** Notification analytics (src/lib/notification-analytics.js). */
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript module from the Base44 app
import * as A from '../../../src/lib/notification-analytics.js';

const now = Date.parse('2027-01-12T15:00:00Z');
const d = (created_date: string, kind: string, channel: string, status: string) => ({ created_date, kind, channel, status, recipient_email: 'ada@example.com', error: status === 'failed' ? 'mailbox full' : undefined });
const item = (last_at: string, kind: string, read_at?: string) => ({ last_at, kind, read: Boolean(read_at), read_at: read_at ?? null, title: 'Kofi mentioned you', user_email: 'ada@example.com' });

describe('notification analytics', () => {
  const deliveries = [
    d('2027-01-12T09:00:00Z', 'mention', 'email', 'sent'),
    d('2027-01-12T09:00:01Z', 'mention', 'push', 'sent'),
    d('2027-01-12T10:00:00Z', 'reply', 'email', 'failed'),
    d('2027-01-10T08:00:00Z', 'digest', 'email', 'sent'),
    d('2027-01-02T08:00:00Z', 'mention', 'email', 'sent'), // before a 7-day range
  ];
  const inbox = [
    item('2027-01-12T09:00:00Z', 'mention', '2027-01-12T09:10:00Z'),
    item('2027-01-12T10:00:00Z', 'reply', '2027-01-12T12:00:00Z'),
    item('2027-01-11T10:00:00Z', 'reply'),
    item('2027-01-11T10:00:00Z', 'reply', '2027-01-11T09:00:00Z'), // read time before arrival is ignored
  ];
  it('totals, success rate and a zero-filled day for every day in the range', () => {
    const r = A.notificationAnalytics({ deliveries, inbox, days: 7, now });
    expect(r.totals).toEqual({ sent: 3, email: 2, push: 1, failed: 1, successRate: 75 });
    expect(r.daily.map((x: any) => x.date)).toEqual(['2027-01-06', '2027-01-07', '2027-01-08', '2027-01-09', '2027-01-10', '2027-01-11', '2027-01-12']);
    expect(r.daily.at(-1)).toEqual({ date: '2027-01-12', email: 1, push: 1, failed: 1 });
    expect(r.daily[4]).toEqual({ date: '2027-01-10', email: 1, push: 0, failed: 0 });
    expect(r.daily[0]).toEqual({ date: '2027-01-06', email: 0, push: 0, failed: 0 });
  });
  it('breaks down by kind and measures inbox reading', () => {
    const r = A.notificationAnalytics({ deliveries, inbox, days: 7, now });
    expect(r.byKind).toEqual([
      { kind: 'mention', label: 'Mentions', sent: 2, failed: 0 },
      { kind: 'reply', label: 'Replies', sent: 0, failed: 1 }, // ties sort by name
      { kind: 'digest', label: 'Summary email', sent: 1, failed: 0 },
    ]);
    expect(r.inbox).toMatchObject({ items: 4, read: 3, readRate: 75, medianMinutesToRead: 65 });
    expect(r.inbox.byKind).toEqual([
      { kind: 'reply', label: 'Replies', items: 3, read: 2, readRate: 66.7 },
      { kind: 'mention', label: 'Mentions', items: 1, read: 1, readRate: 100 },
    ]);
  });
  it('never carries names, addresses or text', () => {
    const json = JSON.stringify(A.notificationAnalytics({ deliveries, inbox, days: 30, now }));
    expect(json).not.toContain('example.com');
    expect(json).not.toContain('mentioned you');
    expect(json).not.toContain('mailbox full');
  });
  it('copes with nothing at all', () => {
    const r = A.notificationAnalytics({ deliveries: [], inbox: [], days: 7, now });
    expect(r.totals.successRate).toBeNull();
    expect(r.inbox).toMatchObject({ readRate: null, medianMinutesToRead: null });
    expect(r.daily).toHaveLength(7);
  });
  it('labels durations', () => {
    expect([A.durationLabel(null), A.durationLabel(0.2), A.durationLabel(42), A.durationLabel(180), A.durationLabel(4320)]).toEqual(['—', '1 min', '42 min', '3 h', '3 days']);
  });
});
