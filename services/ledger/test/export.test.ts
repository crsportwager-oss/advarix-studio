/** Notification history exports (src/lib/notification-export.js). */
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain JavaScript module from the Base44 app
import * as X from '../../../src/lib/notification-export.js';

const parse = (csv: string) => csv.replace(/^\uFEFF/, '').split('\r\n').map((line) => [...line.matchAll(/"((?:[^"]|"")*)"/g)].map((m) => m[1]!.replace(/""/g, '"')));

describe('member history', () => {
  const inbox = [
    { kind: 'reply', title: '3 new replies', body: 'Spring glow launch: "agreed"', count: 3, read: false, last_at: '2027-01-12T10:30:00Z' },
    { kind: 'mention', title: 'Kofi mentioned you', body: '=HYPERLINK("http://evil")', count: 1, read: true, last_at: '2027-01-10T08:00:00Z' },
  ];
  const deliveries = [
    { kind: 'mention', channel: 'email', status: 'sent', created_date: '2027-01-10T08:00:05Z', recipient_email: 'ada@example.com' },
    { kind: 'digest', channel: 'email', status: 'failed', error: 'mailbox full', created_date: '2027-01-11T08:01:00Z' },
    { kind: 'reply', channel: 'push', status: 'sent', created_date: '2027-01-12T10:30:01Z' },
  ];
  it('lists inbox items and deliveries newest first, with readable labels and no addresses', () => {
    const csv = X.memberHistoryCsv({ inbox, deliveries });
    expect(csv.startsWith('\uFEFF')).toBe(true);
    const rows = parse(csv);
    expect(rows[0]).toEqual(['Date (UTC)', 'Where', 'Kind', 'Title', 'Details', 'Count', 'Status', 'Problem']);
    expect(rows.slice(1).map((r) => [r[0], r[1], r[2], r[6]])).toEqual([
      ['2027-01-12 10:30', 'Push', 'Replies', 'Sent'],
      ['2027-01-12 10:30', 'Inbox', 'Replies', 'Unread'],
      ['2027-01-11 08:01', 'Email', 'Summary email', 'Failed'],
      ['2027-01-10 08:00', 'Email', 'Mentions', 'Sent'],
      ['2027-01-10 08:00', 'Inbox', 'Mentions', 'Read'],
    ]);
    expect(rows[2]![3]).toBe('3 new replies');
    expect(rows[2]![4]).toBe('Spring glow launch: "agreed"');
    expect(rows[2]![5]).toBe('3');
    expect(rows[3]![7]).toBe('mailbox full');
    expect(csv).not.toContain('ada@example.com');
  });
  it('defuses spreadsheet formulas in titles and details', () => {
    const rows = parse(X.memberHistoryCsv({ inbox, deliveries: [] }));
    expect(rows[2]![4]).toBe('\'=HYPERLINK("http://evil")');
  });
  it('still has a header when there is nothing to export', () => {
    expect(parse(X.memberHistoryCsv({ inbox: [], deliveries: [] }))).toHaveLength(1);
  });
});

describe('workspace delivery summary', () => {
  it('counts by day, kind, channel and status, without names', () => {
    const d = (created_date: string, kind: string, channel: string, status: string, recipient_email = 'x@example.com') => ({ created_date, kind, channel, status, recipient_email });
    const deliveries = [
      d('2027-01-12T09:00:00Z', 'mention', 'email', 'sent', 'ada@example.com'),
      d('2027-01-12T11:00:00Z', 'mention', 'email', 'sent', 'kofi@example.com'),
      d('2027-01-12T11:00:00Z', 'mention', 'push', 'sent'),
      d('2027-01-12T12:00:00Z', 'mention', 'email', 'failed'),
      d('2027-01-11T12:00:00Z', 'invitation', 'email', 'sent'),
      d('2027-01-11T13:00:00Z', 'weird', 'email', 'sent'),
    ];
    expect(X.deliverySummary(deliveries)).toEqual([
      ['2027-01-12', 'Mentions', 'Email', 'Failed', 1],
      ['2027-01-12', 'Mentions', 'Email', 'Sent', 2],
      ['2027-01-12', 'Mentions', 'Push', 'Sent', 1],
      ['2027-01-11', 'Invitation', 'Email', 'Sent', 1],
      ['2027-01-11', 'Other', 'Email', 'Sent', 1],
    ]);
    const csv = X.deliverySummaryCsv(deliveries);
    expect(parse(csv)[0]).toEqual(['Date (UTC)', 'Kind', 'Channel', 'Status', 'Count']);
    expect(csv).not.toMatch(/@example\.com/);
  });
});

describe('file names and ranges', () => {
  it('makes safe file names and range start times', () => {
    const now = Date.parse('2027-01-12T15:00:00Z');
    expect(X.exportFilename('advarix-my-notifications', 'Golden Touch Cosmetics!', now)).toBe('advarix-my-notifications-golden-touch-cosmetics-2027-01-12.csv');
    expect(X.exportFilename('x', 'Café ../../etc', now)).toBe('x-cafe-etc-2027-01-12.csv');
    expect(X.exportFilename('x', '', now)).toBe('x-workspace-2027-01-12.csv');
    expect(X.sinceFor(30, now)).toBe('2026-12-13T15:00:00.000Z');
    expect(Object.keys(X.EXPORT_RANGES)).toEqual(['30', '90', '365']);
  });
});
