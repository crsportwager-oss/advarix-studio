// An owner's or admin's own escalation summary email: the setting and a preview.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireUser } from "@/lib/auth-middleware";
import { ESCALATION_DIGEST, digestModeOf } from "@/lib/escalation-digest";
import { previewEscalationDigestEmail } from "@/lib/escalation-digest.server";
import { normalizePolicy, validTimeZone } from "@/lib/notify";
import { readAppUrl } from "@/lib/notify.server";
import { CAN, requireWorkspaceRole } from "@/lib/workspace.server";

const id = z.string().min(1).max(64);

export const getEscalationDigest = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id }))
  .handler(async ({ data, context }) => {
    const { workspace, membership } = await requireWorkspaceRole(context, data.tenantId, CAN.manageWorkspace);
    return { mode: digestModeOf(membership), emailAllowed: normalizePolicy(workspace.notification_policy).email };
  });

/** Only ever changes the signed-in owner's or admin's own setting. */
export const saveEscalationDigest = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, mode: z.enum(Object.keys(ESCALATION_DIGEST)), timeZone: z.string().max(64).optional() }))
  .handler(async ({ data, context }) => {
    const { entities, membership } = await requireWorkspaceRole(context, data.tenantId, CAN.manageWorkspace);
    const turningOn = data.mode !== "off" && digestModeOf(membership) === "off";
    // Starting fresh: the first summary covers one period back, not from an old summary.
    // The browser's time zone, so the summary arrives around 8:00 where they are.
    const zone = validTimeZone(data.timeZone);
    await entities.Membership.update(membership.id, {
      escalation_digest: data.mode,
      ...(turningOn ? { escalation_digest_last_at: null, escalation_digest_last_date: null } : {}),
      ...(zone && zone !== membership.reminder_timezone ? { reminder_timezone: zone } : {}),
    });
    return { mode: data.mode };
  });

export const previewEscalationDigest = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, period: z.enum(["daily", "weekly"]) }))
  .handler(async ({ data, context }) => {
    const { entities, workspace, membership } = await requireWorkspaceRole(context, data.tenantId, CAN.manageWorkspace);
    return previewEscalationDigestEmail({ entities, workspace, membership, appUrl: readAppUrl(), period: data.period });
  });
