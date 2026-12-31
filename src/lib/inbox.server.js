// Writes to the in-app inbox. Best effort: a failure here never stops the action or the emails.
import { INBOX, collapses, inboxFields } from "@/lib/inbox";
import { oneLine } from "@/lib/notify";

/** Add (or fold into an existing unread item) one inbox item for a member. Returns true when written. */
export async function addToInbox({ entities, tenantId, email, kind, ref = null, data = {}, now = Date.now(), quietly = false }) {
  try {
    let existing = null;
    if (quietly && ref) {
      // A snoozed thread: fold into its latest item, and only mark it unread if it already was.
      const latest = await entities.InboxItem.filter({ tenant_id: tenantId, user_email: email, kind, ref_id: ref }, "-last_at", 1);
      const prior = latest[0] ?? null;
      const fields = inboxFields(kind, data, { existing: prior, now });
      if (!fields) return false;
      const read = prior ? prior.read !== false : true;
      const quiet = read ? { ...fields, read: true, read_at: new Date(now).toISOString() } : fields;
      if (prior) await entities.InboxItem.update(prior.id, quiet);
      else await entities.InboxItem.create({ tenant_id: tenantId, user_email: email, ref_id: ref, ...quiet });
      return true;
    }
    if (ref && collapses(kind)) {
      const open = await entities.InboxItem.filter({ tenant_id: tenantId, user_email: email, kind, ref_id: ref, read: false }, "-last_at", 1);
      existing = open[0] ?? null;
    }
    const fields = inboxFields(kind, data, { existing, now });
    if (!fields) return false;
    if (existing) await entities.InboxItem.update(existing.id, fields);
    else await entities.InboxItem.create({ tenant_id: tenantId, user_email: email, ref_id: ref, ...fields });
    return true;
  } catch (error) {
    console.error("inbox write failed", kind, error?.name ?? "Error");
    return false;
  }
}

/**
 * A comment was edited or deleted: update its quoted text in everyone's inbox, so a deleted
 * comment's words don't live on there. `text` null means deleted.
 */
export async function updateCommentText({ entities, tenantId, commentId, text, projectName }) {
  try {
    const items = await entities.InboxItem.filter({ tenant_id: tenantId, source_id: commentId }, "-last_at", 500);
    const body = text == null ? "This comment was deleted." : `${oneLine(projectName || "a project", 40)}: ${oneLine(text, 120)}`;
    await Promise.all(items.map((i) => entities.InboxItem.update(i.id, text == null ? { body, source_id: null } : { body })));
  } catch (error) {
    console.error("inbox text update failed", error?.name ?? "Error");
  }
}

/** Clear read items older than INBOX.KEEP_READ_DAYS. Run from the 15-minute sweep. */
export async function pruneInbox(entities, now = Date.now()) {
  try {
    const cutoff = new Date(now - INBOX.KEEP_READ_DAYS * 86400_000).toISOString();
    const old = await entities.InboxItem.filter({ read: true, last_at: { $lt: cutoff } }, "last_at", 500);
    const gone = old.filter((i) => i.read === true && i.last_at < cutoff);
    await Promise.all(gone.map((i) => entities.InboxItem.delete(i.id).catch(() => null)));
    return gone.length;
  } catch {
    return 0;
  }
}
