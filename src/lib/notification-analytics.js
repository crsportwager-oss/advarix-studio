// Notification analytics for owners and admins: counts and rates only, never names or addresses.
// Shared by the server function (which computes it) and the tests.
import { kindLabel } from "@/lib/notification-export";

export const ANALYTICS_RANGES = { 7: "Last 7 days", 30: "Last 30 days", 90: "Last 90 days" };
export const ANALYTICS_MAX = 20000;

const day = (iso) => String(iso ?? "").slice(0, 10);
const pct = (part, whole) => (whole ? Math.round((part / whole) * 1000) / 10 : null);

function median(values) {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/** The UTC days in the range, oldest first, ending today. */
export function rangeDays(days, now = Date.now()) {
  const today = Date.UTC(new Date(now).getUTCFullYear(), new Date(now).getUTCMonth(), new Date(now).getUTCDate());
  return Array.from({ length: days }, (_, i) => new Date(today - (days - 1 - i) * 864e5).toISOString().slice(0, 10));
}

/**
 * Everything the dashboard shows, from the workspace's delivery records and inbox items in the range.
 * Only `kind`, `channel`, `status` and times are read: names, addresses and text never leave here.
 */
export function notificationAnalytics({ deliveries, inbox, days, now = Date.now() }) {
  const dates = rangeDays(days, now);
  const first = dates[0];
  const inRange = (iso) => day(iso) >= first;
  // Admins' test sends (ref "test:…") aren't real notifications.
  const sentOnes = deliveries.filter((d) => inRange(d.created_date) && !String(d.ref_id ?? "").startsWith("test:"));
  const daily = new Map(dates.map((d) => [d, { date: d, email: 0, push: 0, failed: 0 }]));
  const kinds = new Map();
  let email = 0, push = 0, failed = 0;
  for (const d of sentOnes) {
    const row = daily.get(day(d.created_date));
    const k = kinds.get(d.kind) ?? { kind: d.kind, label: kindLabel(d.kind), sent: 0, failed: 0 };
    if (d.status === "sent") {
      const ch = d.channel === "push" ? "push" : "email";
      if (ch === "push") push += 1; else email += 1;
      if (row) row[ch] += 1;
      k.sent += 1;
    } else {
      failed += 1;
      if (row) row.failed += 1;
      k.failed += 1;
    }
    kinds.set(d.kind, k);
  }

  const items = inbox.filter((i) => inRange(i.last_at ?? i.created_date));
  const readTimes = [];
  const inboxKinds = new Map();
  let read = 0;
  for (const i of items) {
    const k = inboxKinds.get(i.kind) ?? { kind: i.kind, label: kindLabel(i.kind), items: 0, read: 0 };
    k.items += 1;
    if (i.read) {
      read += 1;
      k.read += 1;
      const minutes = (Date.parse(i.read_at) - Date.parse(i.last_at)) / 6e4;
      if (Number.isFinite(minutes) && minutes >= 0) readTimes.push(minutes);
    }
    inboxKinds.set(i.kind, k);
  }

  const attempted = email + push + failed;
  return {
    days,
    totals: { sent: email + push, email, push, failed, successRate: pct(email + push, attempted) },
    daily: [...daily.values()],
    byKind: [...kinds.values()].sort((a, b) => b.sent + b.failed - (a.sent + a.failed) || a.label.localeCompare(b.label)),
    inbox: {
      items: items.length,
      read,
      readRate: pct(read, items.length),
      medianMinutesToRead: readTimes.length ? Math.round(median(readTimes)) : null,
      byKind: [...inboxKinds.values()].map((k) => ({ ...k, readRate: pct(k.read, k.items) })).sort((a, b) => b.items - a.items || a.label.localeCompare(b.label)),
    },
  };
}

/** "12 min", "3 h", "2 days" */
export function durationLabel(minutes) {
  if (minutes == null) return "—";
  if (minutes < 60) return `${Math.max(1, Math.round(minutes))} min`;
  if (minutes < 48 * 60) return `${Math.round(minutes / 60)} h`;
  return `${Math.round(minutes / 1440)} days`;
}
