// In-app notification inbox: each member sees only their own items in a workspace they belong to.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { isQuiet } from "@/lib/notify";
import { requireUser } from "@/lib/auth-middleware";
import { INBOX, safeInboxPath } from "@/lib/inbox";
import { AccessError, normalizeEmail, requireWorkspaceRole } from "@/lib/workspace.server";

const id = z.string().min(1).max(100);

const view = (item, tenantId) => ({
  id: item.id, kind: item.kind, title: item.title, body: item.body ?? "", url: safeInboxPath(item.url, tenantId),
  actorName: item.actor_name ?? null, count: item.count ?? 1, read: Boolean(item.read), lastAt: item.last_at,
});

async function unreadCount(entities, tenantId, email) {
  const unread = await entities.InboxItem.filter({ tenant_id: tenantId, user_email: email, read: false }, "-last_at", INBOX.UNREAD_CAP + 1);
  return unread.length;
}

/** The bell: unread count and the latest few items. Polled every minute while the app is open. */
export const getInboxSummary = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace, membership } = await requireWorkspaceRole(context, data.tenantId);
    const email = normalizeEmail(context.user.email);
    const [unread, latest] = await Promise.all([
      unreadCount(entities, workspace.id, email),
      entities.InboxItem.filter({ tenant_id: workspace.id, user_email: email }, "-last_at", INBOX.BELL_ITEMS),
    ]);
    // quiet: in-app sounds stay off during the member's quiet hours.
    return { unread, items: latest.map((i) => view(i, workspace.id)), quiet: isQuiet(membership, workspace.notification_policy) };
  });

/** The full inbox, newest first, a page at a time. */
export const getInbox = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, unreadOnly: z.boolean().optional(), cursor: z.string().max(500).optional() }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId);
    const email = normalizeEmail(context.user.email);
    const query = { tenant_id: workspace.id, user_email: email, ...(data.unreadOnly ? { read: false } : {}) };
    let page;
    try {
      page = await entities.InboxItem.filter(query, { sort: "-last_at", limit: INBOX.PAGE, cursor: data.cursor ?? null });
    } catch (error) {
      if (data.cursor) throw new AccessError("Your inbox changed. Reload to start from the newest.", 409);
      throw error;
    }
    const items = (Array.isArray(page) ? page : page.items)
      // Defence in depth: never return someone else's item, whatever the cursor says.
      .filter((i) => i.tenant_id === workspace.id && normalizeEmail(i.user_email) === email);
    return {
      items: items.map((i) => view(i, workspace.id)),
      nextCursor: Array.isArray(page) ? null : (page.has_more ? page.next_cursor : null),
      unread: await unreadCount(entities, workspace.id, email),
    };
  });

/** Mark some items (or all of them) read or unread. Only the caller's own items are touched. */
export const markInbox = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, ids: z.array(id).max(100).optional(), all: z.boolean().optional(), read: z.boolean() }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId);
    const email = normalizeEmail(context.user.email);
    const patch = data.read ? { read: true, read_at: new Date().toISOString() } : { read: false, read_at: null };
    let targets = [];
    if (data.all && data.read) {
      targets = await entities.InboxItem.filter({ tenant_id: workspace.id, user_email: email, read: false }, "-last_at", 500);
    } else if (data.ids?.length) {
      const items = await Promise.all(data.ids.map((i) => entities.InboxItem.get(i).catch(() => null)));
      targets = items.filter((i) => i && i.tenant_id === workspace.id && normalizeEmail(i.user_email) === email && Boolean(i.read) !== data.read);
    }
    await Promise.all(targets.map((i) => entities.InboxItem.update(i.id, patch)));
    return { changed: targets.length, unread: await unreadCount(entities, workspace.id, email) };
  });
