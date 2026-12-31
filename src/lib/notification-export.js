// Notification history exports: what goes in each CSV. Shared by the server functions and the tests.
import { toCsv } from "@/lib/activity";
import { EMAIL_KINDS } from "@/lib/notify";

export const EXPORT_RANGES = { 30: "Last 30 days", 90: "Last 90 days", 365: "Last 12 months" };
export const EXPORT_MAX_ROWS = 5000;

const KIND_LABEL = { ...Object.fromEntries(Object.entries(EMAIL_KINDS).map(([k, v]) => [k, v.label])), invitation: "Invitation", digest: "Summary email", escalation_digest: "Escalation summary", test: "Test" };
export const kindLabel = (kind) => KIND_LABEL[kind] ?? "Other";
const CHANNEL = { email: "Email", push: "Push" };
const utc = (iso) => (iso ? new Date(iso).toISOString().replace("T", " ").slice(0, 16) : "");

/** The ISO time `days` before `now`. */
export const sinceFor = (days, now = Date.now()) => new Date(now - Number(days) * 864e5).toISOString();

/** A file name like advarix-notifications-golden-touch-2027-01-12.csv. Only letters, digits and dashes. */
export function exportFilename(prefix, workspaceName, now = Date.now(), ext = "csv") {
  const slug = String(workspaceName ?? "").toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "workspace";
  return `${prefix}-${slug}-${new Date(now).toISOString().slice(0, 10)}.${ext === "json" ? "json" : "csv"}`;
}

// A byte-order mark so spreadsheet apps read names with accents correctly.
const withBom = (csv) => `\uFEFF${csv}`;

/**
 * One member's own history: what reached their inbox, and each email or push sent to them.
 * Newest first. Delivery rows carry no message text; inbox rows show what the inbox shows.
 */
export function memberHistoryCsv({ inbox, deliveries }) {
  const rows = [
    ...inbox.map((i) => ({ at: i.last_at ?? i.created_date, cells: ["Inbox", kindLabel(i.kind), i.title ?? "", i.body ?? "", i.count > 1 ? i.count : 1, i.read ? "Read" : "Unread", ""] })),
    ...deliveries.map((d) => ({ at: d.created_date, cells: [CHANNEL[d.channel] ?? "Email", String(d.ref_id ?? "").startsWith("test:") ? `${kindLabel(d.kind)} (test)` : kindLabel(d.kind), "", "", 1, d.status === "sent" ? "Sent" : "Failed", d.status === "sent" ? "" : String(d.error ?? "").slice(0, 200)] })),
  ].sort((a, b) => String(b.at).localeCompare(String(a.at)));
  return withBom(toCsv([["Date (UTC)", "Where", "Kind", "Title", "Details", "Count", "Status", "Problem"], ...rows.map((r) => [utc(r.at), ...r.cells])]));
}

/** The workspace's deliveries counted by day, kind, channel and status. No names or addresses. */
export function deliverySummary(deliveries) {
  const counts = new Map();
  for (const d of deliveries) {
    if (String(d.ref_id ?? "").startsWith("test:")) continue; // admins' test sends
    const key = [String(d.created_date ?? "").slice(0, 10), kindLabel(d.kind), CHANNEL[d.channel] ?? "Email", d.status === "sent" ? "Sent" : "Failed"].join("\u0000");
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts.entries()].map(([k, n]) => [...k.split("\u0000"), n]).sort((a, b) => b[0].localeCompare(a[0]) || a[1].localeCompare(b[1]) || a[2].localeCompare(b[2]) || a[3].localeCompare(b[3]));
}

export const deliverySummaryCsv = (deliveries) => withBom(toCsv([["Date (UTC)", "Kind", "Channel", "Status", "Count"], ...deliverySummary(deliveries)]));
