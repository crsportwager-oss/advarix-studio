// Customer support (Section 43): rules and emails. Pure.
import { oneLine } from "@/lib/notify";

export const SUPPORT_CATEGORIES = {
  billing: "Billing and credits",
  problem: "Something isn't working",
  account: "My account or sign-in",
  safety: "Report content or a safety concern",
  other: "Something else",
};
export const SUPPORT_STATUS = { open: "Waiting for support", answered: "Answered", closed: "Closed" };
export const SUPPORT_LIMITS = { subject: 120, body: 4000, openPerPerson: 5, newPerDay: 10, messages: 50 };

/** Why this person can't open another request now, or null. existing: their requests. */
export function submitBlocker(existing, now = Date.now()) {
  if (existing.filter((r) => r.status !== "closed").length >= SUPPORT_LIMITS.openPerPerson) {
    return `You have ${SUPPORT_LIMITS.openPerPerson} requests open. Add to one of them, or close one you no longer need.`;
  }
  const dayAgo = now - 24 * 3600 * 1000;
  if (existing.filter((r) => Date.parse(r.created_date ?? 0) > dayAgo).length >= SUPPORT_LIMITS.newPerDay) {
    return "You've sent a lot of requests today. Add to an existing one, or try again tomorrow.";
  }
  return null;
}

/** Whether another message fits in the conversation. */
export const canAddMessage = (request) => (request.messages ?? []).length < SUPPORT_LIMITS.messages;

/** The request after a message from the customer or support; closing only when support asks. */
export function withMessage(request, { from, body, close = false }, now = new Date()) {
  const at = now.toISOString();
  return {
    messages: [...(request.messages ?? []), { from, body: body.trim(), at }],
    last_message_at: at,
    status: close ? "closed" : from === "support" ? "answered" : "open",
    closed_at: close ? at : null,
  };
}

const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const para = (t) => esc(t).replace(/\n/g, "<br>");

/** To support staff: a new request or a customer's follow-up. */
export function staffEmail(request, { body, followUp = false, appUrl = null }) {
  const category = SUPPORT_CATEGORIES[request.category] ?? request.category;
  const who = `${request.requester_name ? `${request.requester_name} ` : ""}<${request.requester_email}>`;
  const where = request.workspace_name ? ` · workspace: ${request.workspace_name}` : "";
  const link = appUrl ? `${appUrl}/admin/support` : null;
  const subject = oneLine(`${followUp ? "Follow-up" : "New support request"}: ${request.subject}`, 150);
  return {
    subject,
    text: `${followUp ? "Follow-up on" : "New request"} "${request.subject}"\nFrom: ${who}\n${category}${where}\n\n${body}\n\n${link ? `Answer it in the support inbox: ${link}` : "Answer it in the support inbox (account menu)."}`,
    html: `<p><strong>${esc(request.subject)}</strong><br>From: ${esc(who)}<br>${esc(category)}${esc(where)}</p><p>${para(body)}</p><p>${link ? `<a href="${esc(link)}">Answer it in the support inbox</a>` : "Answer it in the support inbox (account menu)."}</p>`,
  };
}

/** To the customer: support's reply. */
export function customerEmail(request, { body, closed = false, appUrl = null }) {
  const link = appUrl ? `${appUrl}/help` : null;
  const foot = closed ? "We've closed this request. Reply from the Help page if you need anything else." : "Reply from the Help page in Advarix Studio.";
  return {
    subject: oneLine(`Re: ${request.subject}`, 150),
    text: `${body}\n\n— Advarix support\n\n${foot}${link ? ` ${link}` : ""}`,
    html: `<p>${para(body)}</p><p>— Advarix support</p><p style="color:#666">${esc(foot)}${link ? ` <a href="${esc(link)}">Open Help</a>` : ""}</p>`,
  };
}
