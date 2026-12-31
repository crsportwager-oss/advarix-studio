// In-app notification inbox: shared rules for the server and the screens.
import { renderPush } from "@/lib/notify";

export const INBOX = {
  PAGE: 30,
  BELL_ITEMS: 8,
  UNREAD_CAP: 99, // the bell shows "99+" beyond this
  KEEP_READ_DAYS: 90, // read items older than this are cleared by the 15-minute sweep
  POLL_MS: 60_000,
};

/** Kinds that collapse into one unread item per ref (a busy thread, a review link with lots of feedback). */
const COLLAPSE_TITLE = {
  reply: (n) => `${n} new replies`,
  review_feedback: (n) => `${n} new reviewer responses`,
};
/** Kinds where a newer notification replaces the unread one (today's reminder list, re-sent after a retry). */
const REPLACES = new Set(["due_reminder"]);

/**
 * The fields for a new or collapsed inbox item. `existing` is the member's unread item with the
 * same kind and ref, if any. Returns null for kinds that don't go to the inbox (invitations).
 */
export function inboxFields(kind, data, { existing = null, now = Date.now() } = {}) {
  const view = renderPush(kind, data);
  if (!view || !view.url?.startsWith("/w/")) return null;
  const count = existing && COLLAPSE_TITLE[kind] ? (existing.count ?? 1) + 1 : 1;
  return {
    kind,
    title: count > 1 ? COLLAPSE_TITLE[kind](count) : view.title,
    body: view.body ?? "",
    url: view.url,
    actor_name: data.actorName || null,
    source_id: data.commentId ?? null,
    count,
    read: false,
    read_at: null,
    last_at: new Date(now).toISOString(),
  };
}

/** Whether a new notification should be folded into an existing unread item rather than added. */
export const collapses = (kind) => Boolean(COLLAPSE_TITLE[kind]) || REPLACES.has(kind);

export const unreadLabel = (n) => (n > INBOX.UNREAD_CAP ? `${INBOX.UNREAD_CAP}+` : String(n));

/** Only ever navigate to a path inside this workspace. */
export function safeInboxPath(url, tenantId) {
  const base = `/w/${encodeURIComponent(tenantId)}`;
  return typeof url === "string" && (url === base || url.startsWith(`${base}/`) || url.startsWith(`${base}?`)) && !url.includes("//", 1) ? url : `${base}/work`;
}

/** "just now", "5 min ago", "3 h ago", "yesterday", then a date. */
export function timeAgo(iso, now = Date.now()) {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "";
  const s = Math.max(0, Math.round((now - t) / 1000));
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  if (s < 172800) return "yesterday";
  return new Date(t).toLocaleDateString(undefined, { day: "numeric", month: "short", year: new Date(t).getFullYear() === new Date(now).getFullYear() ? undefined : "numeric" });
}
