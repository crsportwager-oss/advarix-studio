// Server-only: write one activity event (Section 39). Events are only ever created, never changed or
// deleted by the app. Logging never blocks the action itself: if it fails, the error is reported.
import { categoryOf, cleanDetail } from "@/lib/activity";
import { normalizeEmail } from "@/lib/workspace.server";

/**
 * @param {object} p
 * @param {object} [p.context] server function context with `user` (a signed-in member)
 * @param {object} p.entities  service-role entities
 * @param {string} p.tenantId
 * @param {string} p.action    a key of ACTIONS in src/lib/activity.js
 * @param {{type?: string, id?: string, name?: string}} [p.target]
 * @param {object} [p.detail]  small, non-secret facts (never passwords, tokens or file contents)
 * @param {{type: string, name?: string, email?: string}} [p.actor] for reviewers or the system
 */
export async function logActivity({ context, entities, tenantId, action, target = {}, detail = {}, actor = null }) {
  try {
    const user = context?.user;
    await entities.ActivityEvent.create({
      tenant_id: tenantId,
      actor_type: actor?.type ?? "member",
      actor_email: actor ? (actor.email ?? null) : normalizeEmail(user?.email ?? ""),
      actor_name: String((actor ? actor.name : user?.full_name) ?? "").slice(0, 80) || null,
      action,
      category: categoryOf(action),
      target_type: target.type ?? null,
      target_id: target.id ?? null,
      target_name: target.name != null ? String(target.name).slice(0, 200) : null,
      detail: cleanDetail(detail),
    });
  } catch (error) {
    console.error("activity log failed", action, error?.status ?? "", String(error?.message ?? "").slice(0, 200));
  }
}
