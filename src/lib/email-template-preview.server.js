// The email-wording preview: an email rendered with unsaved wording and made-up details. Server only.
import { SAMPLE_ITEMS, inertHtml } from "@/lib/digest-preview.server";
import { checkTemplates, cleanTemplates } from "@/lib/email-templates";
import { renderEmail } from "@/lib/notify";

/** Made-up details for each email, so a preview never shows anyone's real comments or tasks. */
export const SAMPLE_DATA = {
  mention: { actorName: "A teammate", projectName: "Sample project", body: "Could you check the hero image before Friday?" },
  reply: { actorName: "A teammate", projectName: "Sample project", body: "Sounds good, I'll update the colours." },
  assignment: { actorName: "A teammate", projectName: "Sample project", taskTitle: "Write the launch captions", dueDate: "Jan 15" },
  review_feedback: { actorName: "An outside reviewer", projectName: "Sample project", linkTitle: "Banner v2", decision: "changes_requested", body: "The logo needs more space around it." },
  due_reminder: { items: [{ stage: "today", title: "Export final assets", projectName: "Sample project" }] },
  escalation: { items: [{ title: "Export final assets", detail: "3 days overdue", projectName: "Sample project", projectId: "sample", assignee: "a teammate", rule: "Overdue tasks" }] },
  digest: { period: "daily", items: SAMPLE_ITEMS },
  invitation: { actorName: "A teammate", roleLabel: "Editor", expires: "in 14 days" },
};

/** Parts that need a fix are left out, so the preview shows the standard wording for them. */
export function buildTemplatePreview({ workspace, kind, templates, appUrl }) {
  const problems = checkTemplates(templates);
  const usable = cleanTemplates({
    kinds: Object.fromEntries(Object.entries(templates.kinds ?? {}).filter(([k]) => !problems[k])),
    signoff: problems.signoff ? "" : templates.signoff,
  });
  const details = { tenantId: workspace.id, projectId: "sample", workspaceName: workspace.name, ...SAMPLE_DATA[kind] };
  const email = renderEmail(kind, details, { appUrl, unsubscribeUrl: kind === "invitation" || !appUrl ? null : `${appUrl}/unsubscribe-link-appears-here`, templates: usable });
  const standard = renderEmail(kind, details, { appUrl });
  return { subject: email.subject, html: inertHtml(email.html), text: email.text, problems, standard: { subject: standard.subject, lead: standard.text.split("\n")[0] } };
}
