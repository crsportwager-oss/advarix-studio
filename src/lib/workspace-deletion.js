// Deleting a workspace (owner decisions, 2026-12-31): owners can undo for 7 days; then everything is
// erased except billing records (credit purchases and subscriptions), which are kept without names or
// emails. Unused credits are lost, and the delete screen says so first. Pure: no Base44 or ledger calls.
import { oneLine } from "@/lib/notify";

export const DELETION_GRACE_DAYS = 7;
/** Statuses in which a workspace is out of use: nobody can open it and no emails or reminders go out. */
const INACTIVE = new Set(["closed", "deleting", "erased"]);
export const isLiveWorkspace = (ws) => Boolean(ws) && !INACTIVE.has(ws.status);

/** Subscription states that are still billing or about to: the plan must be cancelled before deleting. */
export const BILLING_SUBSCRIPTION = new Set(["started", "pending", "active"]);

/** Erased when the undo window ends. Every workspace-owned entity is either here or in KEEP_STRIPPED. */
export const ERASE_ENTITIES = [
  "Comment", "ReviewComment", "ReviewLink", "Task", "Ad", "AdPublish", "AdAccountConnection", "Generation", "ScriptVersion", "Script", "Storyboard", "AudioMix", "Localization", "PerformanceResult", "ViralTest", "VirtualInfluencer", "Testimonial", "Product", "IdentityCheck", "Character", "AssetVersion", "Asset", "Collection",
  "Brief", "Project", "ApprovedClaim", "ConsentRecord", "Licence", "Brand", "EscalationEvent",
  "InboxItem", "EmailNotification", "PushSubscription", "Team", "ActivityEvent", "Membership",
];
/** Kept as billing records, with these person fields emptied. */
export const KEEP_STRIPPED = {
  CreditPurchase: ["buyer_email"],
  Subscription: ["buyer_email", "canceled_by"],
  // The decision and amounts stay as the billing record; what the customer wrote and sent is removed.
  RefundRequest: ["requested_by_email", "details", "attachments"],
  // Tax records must be kept for the tax authorities; they hold no personal data.
  TaxRecord: [],
  TaxExemption: [],
  // Evidence of the terms agreed to at purchase; the email is removed if the person deletes their account.
  AgreementAcceptance: [],
};
/** Workspace fields cleared when it's erased; id, type, status and dates stay so billing records still resolve. */
export const WORKSPACE_CLEAR = ["notification_policy", "default_email_delivery", "escalation_rules", "escalations_on", "email_templates", "onboarding", "deletion_requested_by"];
export const ERASED_NAME = "Erased workspace";

export function deletionDue(now = new Date()) {
  return new Date(now.getTime() + DELETION_GRACE_DAYS * 86_400_000).toISOString();
}

/** Why the owner can't delete yet, or null. */
export function deletionBlocker({ subscriptions = [] }) {
  const billing = subscriptions.find((s) => BILLING_SUBSCRIPTION.has(s.status));
  if (billing) return `Cancel the ${billing.plan_name ?? "current"} plan first, so you aren't charged again. You can delete the workspace once it's cancelled.`;
  return null;
}

/** The workspace name must be typed exactly (ignoring outer spaces) to confirm. */
export const nameConfirms = (typed, name) => typeof typed === "string" && typed.trim() === String(name ?? "").trim() && typed.trim() !== "";

/** For the owner's restore card: days left, rounded up, never below 0. */
export function daysLeft(dueAt, now = new Date()) {
  return Math.max(0, Math.ceil((Date.parse(dueAt) - now.getTime()) / 86_400_000));
}

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

/**
 * Sent to every owner when deletion is requested, so a mistaken or unauthorised request is noticed in time.
 * Never names who asked by email (owners can see that in the app); says when it happens and how to undo.
 */
export function deletionRequestedEmail({ workspaceName, dueAt, creditsLost = 0, appUrl = null }) {
  const when = new Date(dueAt).toUTCString().replace(/ \d\d:\d\d:\d\d GMT$/, "");
  const link = appUrl ? `${appUrl}/workspaces` : null;
  const subject = oneLine(`${workspaceName} will be deleted on ${when}`, 150);
  const lines = [
    `An owner asked to delete the workspace "${workspaceName}". It's locked now: nobody can open it, and no emails or reminders go out from it.`,
    `On ${when} its projects, assets, brand kits, comments, tasks and members will be erased for good. Billing records are kept, without names or emails.`,
    ...(creditsLost > 0 ? [`Its ${creditsLost.toLocaleString("en-US")} unused credits will be lost.`] : []),
    "Any owner can restore it before then from the workspace list.",
  ];
  const text = [...lines, ...(link ? ["", `Restore it: ${link}`] : [])].join("\n\n");
  const html = `<!DOCTYPE html><html><body style="margin:0;background:#f4f5f9;font:15px/1.5 system-ui,-apple-system,Segoe UI,Roboto,sans-serif;color:#1b1e2b">
<div style="max-width:560px;margin:0 auto;padding:24px"><div style="background:#fff;border-radius:12px;padding:24px">
<p style="margin:0 0 12px;font-weight:600;color:#4f46e5">Advarix Studio</p>
${lines.map((l) => `<p>${esc(l)}</p>`).join("\n")}
${link ? `<p><a href="${esc(link)}" style="display:inline-block;background:#4f46e5;color:#fff;padding:10px 16px;border-radius:8px;text-decoration:none">Restore the workspace</a></p>` : ""}
</div><p style="color:#8b90a5;font-size:12px;text-align:center">Sent to every owner of this workspace.</p></div></body></html>`;
  return { subject, text, html };
}
