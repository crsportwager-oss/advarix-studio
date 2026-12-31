// Summary email previews for owners and admins.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireUser } from "@/lib/auth-middleware";
import { PREVIEW_PERIODS, PREVIEW_SOURCES, buildDigestPreview, inertHtml, sendDigestTest } from "@/lib/digest-preview.server";
import { emailSender, readAppUrl } from "@/lib/notify.server";
import { AccessError, CAN, requireWorkspaceRole } from "@/lib/workspace.server";

const input = z.object({ tenantId: z.string().min(1).max(64), period: z.enum(Object.keys(PREVIEW_PERIODS)), source: z.enum(Object.keys(PREVIEW_SOURCES)) });

export const getDigestPreview = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .validator(input)
  .handler(async ({ data, context }) => {
    const { entities, workspace, membership } = await requireWorkspaceRole(context, data.tenantId, CAN.manageWorkspace);
    const p = await buildDigestPreview({ entities, workspace, membership, period: data.period, source: data.source, appUrl: readAppUrl() });
    return { subject: p.subject, html: inertHtml(p.html), text: p.text, count: p.count, empty: p.empty, emailAllowed: p.emailAllowed, to: membership.user_email };
  });

const WHY = {
  email_off: ["Notification emails are turned off for this workspace, so no summaries go out. Turn them on above to send a test.", 409],
  limit: ["You've sent 5 test summaries today. Try again tomorrow.", 429],
  empty: ["You have no unread items to put in a test. Switch to sample content.", 409],
  failed: ["The email service didn't accept the test. Try again in a few minutes.", 502],
};

export const sendTestDigest = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(input)
  .handler(async ({ data, context }) => {
    const { entities, workspace, membership } = await requireWorkspaceRole(context, data.tenantId, CAN.manageWorkspace);
    const r = await sendDigestTest({ entities, send: emailSender(context), workspace, membership, period: data.period, source: data.source, appUrl: readAppUrl() });
    if (!r.ok) throw new AccessError(...WHY[r.reason]);
    return { to: membership.user_email, left: r.left };
  });
