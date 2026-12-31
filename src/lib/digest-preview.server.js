// Previewing the summary emails, for owners and admins. A preview only ever uses sample content or the
// admin's own unread items; nobody else's inbox is read. Server only.
import { DIGEST_MAX_ITEMS, normalizePolicy, renderEmail, wants } from "@/lib/notify";
import { reason } from "@/lib/notify.server";

export const PREVIEW_PERIODS = { daily: "Daily summary", weekly: "Weekly summary", quiet: "While you were away" };
export const PREVIEW_SOURCES = { sample: "Sample content", mine: "My unread items" };
export const MAX_TESTS_A_DAY = 5;
export const TEST_REF = "test:digest";

/** Made-up content that shows every kind of item. No real people, projects or text. */
export const SAMPLE_ITEMS = [
  { title: "A teammate mentioned you", body: "Sample project: could you check the hero image before Friday?" },
  { title: "3 new replies", body: "Sample project: Sounds good, I'll update the colours." },
  { title: "A teammate assigned you a task", body: "Write the launch captions · due tomorrow · Sample project" },
  { title: "An outside reviewer asked for changes on a review", body: "Banner v2 · Sample project: The logo needs more space around it." },
  { title: "Due today", body: "Due today: Export final assets" },
];

/** The email as a page that can't be clicked through, for showing inside a sandboxed frame. */
export const inertHtml = (html) => html.replace("<html>", `<html><head><meta name="color-scheme" content="light"><style>a{pointer-events:none;cursor:default}</style></head>`);

async function myItems(entities, workspace, membership) {
  const policy = workspace.notification_policy ?? null;
  const unread = await entities.InboxItem.filter({ tenant_id: workspace.id, user_email: membership.user_email, read: false }, "-last_at", 200);
  return unread.filter((i) => i.tenant_id === workspace.id && i.read === false && wants(membership, i.kind, policy));
}

/** The summary email an admin would see, from sample content or their own unread items. */
export async function buildDigestPreview({ entities, workspace, membership, period, source, appUrl }) {
  const fresh = source === "mine" ? await myItems(entities, workspace, membership) : SAMPLE_ITEMS;
  const items = fresh.slice(0, DIGEST_MAX_ITEMS).map((i) => ({ title: i.title, body: i.body ?? "" }));
  const email = renderEmail("digest", { tenantId: workspace.id, workspaceName: workspace.name, period, items, more: fresh.length - items.length },
    // A stand-in unsubscribe link, so the footer looks as it will; preview links can't be followed.
    { appUrl, unsubscribeUrl: appUrl ? `${appUrl}/unsubscribe-link-appears-here` : null, templates: workspace.email_templates });
  return { ...email, count: fresh.length, empty: fresh.length === 0, emailAllowed: normalizePolicy(workspace.notification_policy).email };
}

/** Send the preview to the admin themselves, marked as a test. At most MAX_TESTS_A_DAY a day. */
export async function sendDigestTest({ entities, send, workspace, membership, period, source, appUrl, now = Date.now() }) {
  if (!normalizePolicy(workspace.notification_policy).email) return { ok: false, reason: "email_off" };
  const today = new Date(now).toISOString().slice(0, 10);
  const earlier = await entities.EmailNotification.filter({ tenant_id: workspace.id, recipient_email: membership.user_email, kind: "digest", ref_id: TEST_REF }, "-created_date", MAX_TESTS_A_DAY + 1);
  const used = earlier.filter((e) => String(e.created_date ?? "").slice(0, 10) === today).length;
  if (used >= MAX_TESTS_A_DAY) return { ok: false, reason: "limit" };
  const preview = await buildDigestPreview({ entities, workspace, membership, period, source, appUrl });
  if (preview.empty) return { ok: false, reason: "empty" };
  const record = { tenant_id: workspace.id, recipient_email: membership.user_email, kind: "digest", channel: "email", ref_id: TEST_REF };
  try {
    await send({ to: membership.user_email, subject: `[Test] ${preview.subject}`, html: preview.html, text: `This is a test of the summary email for ${workspace.name}.\n\n${preview.text}`, from_name: "Advarix Studio" });
    await entities.EmailNotification.create({ ...record, status: "sent" }).catch(() => null);
    return { ok: true, left: MAX_TESTS_A_DAY - used - 1 };
  } catch (error) {
    console.error("test summary email failed", reason(error));
    await entities.EmailNotification.create({ ...record, status: "failed", error: reason(error) }).catch(() => null);
    return { ok: false, reason: "failed" };
  }
}
