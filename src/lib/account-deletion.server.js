// Erases a deleted account's data from every workspace it belonged to. Resumable: an AccountDeletion
// record stays until everything is done, and the 15-minute tick retries it. Logs counts only.
import { secrets } from "base44:runtime";
import { DELETED_USER, PERSON_CLEAR, PERSON_DELETE, PERSON_GLOBAL_CLEAR, PERSON_GLOBAL_DELETE } from "@/lib/account-deletion";
import { ledger } from "@/lib/ledger.server";

const PAGE = 100;
const ledgerConfigured = () => Boolean(secrets.get("LEDGER_URL") && secrets.get("LEDGER_SHARED_SECRET"));

/** Every record matching query, a page at a time (skip-based; nothing is removed while paging). */
async function each(handler, query, fn) {
  for (let skip = 0; ; skip += PAGE) {
    const page = await handler.filter(query, "created_date", PAGE, skip);
    for (const r of page) await fn(r);
    if (page.length < PAGE) return;
  }
}

/** Every workspace holding the person's email in any field erasure touches, across all workspaces. */
export async function findPersonTenants(entities, email) {
  const found = new Set();
  const fields = [["Comment", "author_email"], ...PERSON_CLEAR.map(([e, f]) => [e, f]), ...PERSON_DELETE];
  for (const [entity, field] of fields) {
    await each(entities[entity], { [field]: email }, async (r) => { if (typeof r.tenant_id === "string") found.add(r.tenant_id); });
  }
  return [...found];
}

/** Returns true once nothing of the person is left. */
export async function eraseAccount({ entities, marker, ledgerApi = ledger, ledgerOn = ledgerConfigured(), now = new Date() }) {
  const email = String(marker.user_email ?? "").trim().toLowerCase();
  if (!email.includes("@")) return true;
  const name = marker.user_name?.trim() || null;
  const known = await findPersonTenants(entities, email);
  const tenants = [...new Set([...(marker.tenant_ids ?? []), ...known])].filter((t) => typeof t === "string" && t.length >= 6);
  const counts = { deleted: 0, cleared: 0, kept: 0 };

  if (ledgerOn) await ledgerApi.erasePerson(email); // throws if one of their jobs is still running: retried later

  for (const tenantId of tenants) {
    // Their comments go (owner decision). A thread they started that others replied to stays as a
    // deleted placeholder, so the replies still show; otherwise the comment is removed.
    for (;;) {
      const mine = await entities.Comment.filter({ tenant_id: tenantId, author_email: email }, "created_date", PAGE);
      if (!mine.length) break;
      for (const c of mine) {
        const replies = c.parent_id ? [] : await entities.Comment.filter({ tenant_id: tenantId, parent_id: c.id }, "created_date", 200);
        if (replies.some((r) => r.author_email !== email && !r.deleted_at)) {
          await entities.Comment.update(c.id, { body: "", mentions: [], deleted_at: c.deleted_at ?? now.toISOString(), deleted_by: null, author_email: null, author_name: DELETED_USER });
          counts.kept += 1;
        } else {
          await entities.Comment.delete(c.id);
          counts.deleted += 1;
        }
      }
    }
    // Others' comments that mentioned them.
    await each(entities.Comment, { tenant_id: tenantId }, async (c) => {
      if ((c.mentions ?? []).some((m) => String(m).toLowerCase() === email)) {
        await entities.Comment.update(c.id, { mentions: c.mentions.filter((m) => String(m).toLowerCase() !== email) });
        counts.cleared += 1;
      }
    });
    for (const [entity, field, replacement] of PERSON_CLEAR) {
      await each(entities[entity], { tenant_id: tenantId, [field]: email }, async (r) => {
        const patch = typeof replacement === "string" ? { [field]: replacement } : { [field]: null, ...(replacement ?? {}) };
        await entities[entity].update(r.id, patch);
        counts.cleared += 1;
      });
    }
    // Others' notifications that showed their name.
    if (name) {
      await each(entities.InboxItem, { tenant_id: tenantId, actor_name: name }, async (r) => {
        await entities.InboxItem.update(r.id, { actor_name: DELETED_USER, title: String(r.title ?? "").split(name).join(DELETED_USER) });
        counts.cleared += 1;
      });
    }
    const ws = await entities.Workspace.get(tenantId).catch(() => null);
    if (ws?.deletion_requested_by && String(ws.deletion_requested_by).toLowerCase() === email) await entities.Workspace.update(tenantId, { deletion_requested_by: null });
    for (const [entity, field] of PERSON_DELETE) {
      const r = await entities[entity].deleteMany({ tenant_id: tenantId, [field]: email });
      counts.deleted += Number(r?.deleted ?? 0);
    }
  }
  // Platform-wide records, by email alone (they have no workspace).
  for (const [entity, field] of PERSON_GLOBAL_CLEAR) {
    await each(entities[entity], { [field]: email }, async (r) => {
      await entities[entity].update(r.id, { [field]: null });
      counts.cleared += 1;
    });
  }
  for (const [entity, field] of PERSON_GLOBAL_DELETE) {
    counts.deleted += Number((await entities[entity].deleteMany({ [field]: email }))?.deleted ?? 0);
  }
  for (const [entity, field] of [...PERSON_GLOBAL_CLEAR, ...PERSON_GLOBAL_DELETE]) {
    if ((await entities[entity].filter({ [field]: email }, "created_date", 1)).length) throw new Error(`${entity}.${field} not clear`);
  }
  // Their support requests (they belong to the person, not a workspace).
  counts.deleted += Number((await entities.SupportRequest.deleteMany({ requester_email: email }))?.deleted ?? 0);
  if ((await entities.SupportRequest.filter({ requester_email: email }, "created_date", 1)).length) throw new Error("SupportRequest not clear");
  // Confirm nothing that identifies them is left in their workspaces.
  for (const tenantId of tenants) {
    for (const [entity, field] of [...PERSON_DELETE, ...PERSON_CLEAR.filter(([, , r]) => typeof r !== "string"), ["Comment", "author_email"]]) {
      if ((await entities[entity].filter({ tenant_id: tenantId, [field]: email }, "created_date", 1)).length) throw new Error(`${entity}.${field} not clear`);
    }
  }
  console.log("account erased", JSON.stringify(counts));
  return true;
}

/** From the 15-minute tick: finish any account erasure that stopped short. */
export async function runAccountErasures({ entities, ledgerApi, ledgerOn, now = new Date() }) {
  const summary = { done: 0, waiting: 0, abandoned: 0 };
  const pending = await entities.AccountDeletion.filter({}, "requested_at", 10);
  for (const marker of pending) {
    try {
      if (!marker.account_removed) {
        // Still being deleted, or the request stopped between the record and the account removal.
        if (now.getTime() - Date.parse(marker.requested_at) < 10 * 60_000) { summary.waiting += 1; continue; }
        const stillThere = (await entities.User.filter({ email: marker.user_email }, "-created_date", 1)).length > 0;
        if (stillThere) { await entities.AccountDeletion.delete(marker.id); summary.abandoned += 1; continue; }
        await entities.AccountDeletion.update(marker.id, { account_removed: true });
      }
      await eraseAccount({ entities, marker, ledgerApi, ledgerOn, now });
      await entities.AccountDeletion.delete(marker.id);
      summary.done += 1;
    } catch (error) {
      await entities.AccountDeletion.update(marker.id, { attempts: (marker.attempts ?? 0) + 1, last_error: String(error?.code ?? error?.message ?? "error").replace(/\S+@\S+/g, "[address]").slice(0, 120) }).catch(() => {});
      summary.waiting += 1;
    }
  }
  return summary;
}
