// Deleting your own account (owner decision 2026-12-31): the account is removed and the person's data
// is erased from every workspace, including their comments. Billing records stay without their email.
// Pure: what to erase and when deleting must wait. No Base44 or ledger calls.

export const DELETED_USER = "Deleted user";

/** Fields that hold the person's email in other records: emptied (or set to "Deleted user" where shown as a name). */
export const PERSON_CLEAR = [
  ["Comment", "resolved_by"], ["Comment", "deleted_by"], ["ReviewComment", "resolved_by"],
  ["ApprovedClaim", "approved_by"], ["Brief", "approved_by"],
  ["Generation", "requested_by"], ["Generation", "approved_by"],
  ["Script", "created_by"], ["Script", "updated_by"], ["ScriptVersion", "created_by"],
  ["Storyboard", "created_by"], ["Storyboard", "updated_by"],
  ["Character", "created_by"], ["Character", "updated_by"], ["IdentityCheck", "reviewed_by"], ["VirtualInfluencer", "created_by"], ["Product", "created_by"], ["Product", "updated_by"], ["Testimonial", "created_by"], ["Localization", "created_by"], ["Localization", "updated_by"], ["AudioMix", "created_by"], ["AudioMix", "updated_by"], ["ViralTest", "created_by"], ["ViralTest", "updated_by"], ["PerformanceResult", "imported_by"], ["VirtualInfluencer", "updated_by"],
  ["ConsentRecord", "recorded_by"], ["ConsentRecord", "withdrawn_by"],
  ["ReviewLink", "created_by_email"], ["ReviewLink", "revoked_by"],
  ["Task", "assignee_email"], ["Task", "created_by_email"], ["Task", "completed_by"],
  ["Ad", "created_by_email"], ["Ad", "updated_by_email"],
  ["AdPublish", "sent_by_email"],
  // Their Meta sign-in stops being used: the connection is disconnected and its token erased.
  ["AdAccountConnection", "connected_by_email", { status: "disconnected", token_encrypted: "", token_expires_at: null, provider_user_id: null, provider_user_name: null, oauth_nonce_hash: "", identity_id: "", identity_name: "", auth_failed_at: null, auth_notice_at: null }],
  ["Membership", "invited_by"],
  ["CreditPurchase", "buyer_email"], ["Subscription", "buyer_email"], ["Subscription", "canceled_by"], ["RefundRequest", "requested_by_email"], ["AgreementAcceptance", "user_email"],
  ["ActivityEvent", "actor_email", { actor_name: DELETED_USER }],
  ["ActivityEvent", "target_name", DELETED_USER],
];
/** Records that belong to the person: deleted. Membership last, because it lists their workspaces. */
export const PERSON_DELETE = [
  ["InboxItem", "user_email"], ["PushSubscription", "user_email"], ["EmailNotification", "recipient_email"],
  ["ReviewComment", "member_email"], ["Membership", "user_email"],
];
/**
 * Platform-wide records (no workspace): erased by email alone, whether or not the person belonged to a
 * workspace. Their staff role goes; their email is cleared from the admin history (as the person who made
 * a change, or as the staff member a change was about) and from competitor records they edited.
 */
export const PERSON_GLOBAL_DELETE = [["PlatformStaff", "email"]];
export const PERSON_GLOBAL_CLEAR = [["PlatformStaff", "added_by"], ["AdminAudit", "actor_email"], ["AdminAudit", "target"], ["Competitor", "updated_by"]];

/**
 * Workspaces that would be left without an owner. memberships: the person's; ownersByTenant: active owner
 * emails per workspace; workspaces: by id. Workspaces already scheduled for deletion don't count.
 */
export function accountBlockers({ email, memberships, ownersByTenant, workspaces }) {
  return memberships
    .filter((m) => m.status === "active" && m.role === "owner")
    .map((m) => workspaces[m.tenant_id])
    .filter((ws) => ws && !["closed", "deleting", "erased"].includes(ws.status))
    .filter((ws) => !(ownersByTenant[ws.id] ?? []).some((o) => o !== email))
    .map((ws) => ({ tenantId: ws.id, name: ws.name }));
}

export const emailConfirms = (typed, email) => typeof typed === "string" && typed.trim().toLowerCase() === String(email ?? "").trim().toLowerCase() && typed.trim() !== "";
