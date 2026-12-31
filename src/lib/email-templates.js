// Custom wording for notification emails, set by a workspace's owners and admins.
// Only the subject and the opening line of each email (and one sign-off note) can change. Links, buttons,
// quotes and the footer stay as they are, and custom text can't contain links or email addresses.

/** The emails whose wording can change, and the fill-ins each one can use. */
export const TEMPLATE_KINDS = {
  mention: { label: "Mentions", placeholders: ["actor", "project", "workspace"] },
  reply: { label: "Replies", placeholders: ["actor", "project", "workspace"] },
  assignment: { label: "Task assignments", placeholders: ["actor", "task", "due", "project", "workspace"] },
  review_feedback: { label: "Reviewer feedback", placeholders: ["actor", "decision", "review", "project", "workspace"] },
  due_reminder: { label: "Due-date reminders", placeholders: ["count", "workspace"] },
  escalation: { label: "Escalations", placeholders: ["count", "workspace"] },
  digest: { label: "Daily and weekly summaries", placeholders: ["count", "period", "workspace"] },
  invitation: { label: "Invitations", placeholders: ["actor", "role", "workspace"] },
};

export const PLACEHOLDER_HELP = {
  actor: "who did it",
  project: "the project's name",
  workspace: "this workspace's name",
  task: "the task's title",
  due: "the due date",
  decision: "what the reviewer did, like \"approved an asset on\"",
  review: "the review link's title",
  count: "how many",
  period: "\"daily\" or \"weekly\"",
  role: "the role they're invited as",
};

export const TEMPLATE_LIMITS = { subject: 120, lead: 400, signoff: 300 };

const LINKISH = /(https?:\/\/|www\.|\b[a-z0-9-]+\.(com|net|org|io|co|app|dev|ly|me|info|biz|xyz|link|click|uk|ca|de)\b)/i;
const EMAILISH = /\S+@\S+\.\S+/;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f]/;
const clean = (v, max) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");

/** Templates with anything unknown dropped. Empty means "use the standard wording". */
export function cleanTemplates(raw) {
  const kinds = {};
  for (const k of Object.keys(TEMPLATE_KINDS)) {
    const t = raw?.kinds?.[k];
    const subject = clean(t?.subject, TEMPLATE_LIMITS.subject);
    const lead = clean(t?.lead, TEMPLATE_LIMITS.lead);
    if (subject || lead) kinds[k] = { subject, lead };
  }
  return { kinds, signoff: clean(raw?.signoff, TEMPLATE_LIMITS.signoff) };
}

function checkText(text, max, allowed, where) {
  const problems = [];
  if (!text) return problems;
  if (text.length > max) problems.push(`${where} is too long (at most ${max} characters).`);
  if (CONTROL.test(text)) problems.push(`${where} has characters that can't be used.`);
  if (LINKISH.test(text) || EMAILISH.test(text)) problems.push(`${where} can't contain links or email addresses. The email already links to the right page.`);
  if (/[<>]/.test(text)) problems.push(`${where} can't contain < or >.`);
  const used = [...text.matchAll(/\{([^{}]*)\}/g)].map((m) => m[1]);
  const unknown = [...new Set(used.filter((p) => !allowed.includes(p)))];
  if (unknown.length) problems.push(`${where} uses ${unknown.map((p) => `{${p}}`).join(", ")}, which this email doesn't have. You can use ${allowed.map((p) => `{${p}}`).join(", ")}.`);
  if (/[{}]/.test(text.replace(/\{[^{}]*\}/g, ""))) problems.push(`${where} has a { or } that doesn't belong to a fill-in.`);
  return problems;
}

/** Problems with the templates as typed, keyed by kind ("signoff" for the sign-off). Empty when all is well. */
export function checkTemplates(raw) {
  const problems = {};
  for (const [k, meta] of Object.entries(TEMPLATE_KINDS)) {
    const t = raw?.kinds?.[k] ?? {};
    const list = [
      ...checkText(String(t.subject ?? "").trim(), TEMPLATE_LIMITS.subject, meta.placeholders, "The subject"),
      ...checkText(String(t.lead ?? "").trim(), TEMPLATE_LIMITS.lead, meta.placeholders, "The opening line"),
    ];
    if (list.length) problems[k] = list;
  }
  const s = checkText(String(raw?.signoff ?? "").trim(), TEMPLATE_LIMITS.signoff, ["workspace"], "The sign-off");
  if (s.length) problems.signoff = s;
  return problems;
}

/** Put the values into a template. Values are plain text; the email escapes everything when it's built. */
export const fillTemplate = (text, vars) => text.replace(/\{(\w+)\}/g, (_, k) => vars[k] ?? "").replace(/\s+/g, " ").trim();
