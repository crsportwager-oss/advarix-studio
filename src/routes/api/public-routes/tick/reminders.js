// Wake-up call from the ledger, every 15 minutes, to send due-date reminders, escalations, daily or weekly summary emails, quiet-hours catch-up emails, escalation summaries, circuit breaker and profit alerts to platform admins, to erase workspaces whose undo period has ended, and to finish erasing deleted accounts. Public (under
// /api/public-routes/) because no user is signed in; verifyCaller accepts only calls signed with
// LEDGER_SHARED_SECRET. The reply holds counts only, never names or addresses.
import { runAdConnectionCheck } from "@/lib/ad-connection-check.server";
import { runRefundCheck } from "@/lib/refund-check.server";
import { runRefundConfirmations } from "@/lib/refund-confirm.server";
import { runTaxRecords } from "@/lib/tax-records.server";
import { runSubscriptionSettle } from "@/lib/stripe-webhook.server";
import { adConnectionProbes } from "@/lib/ad-connection-probes.server";
import { createFileRoute } from "@tanstack/react-router";
import { secrets } from "base44:runtime";
import { verifyCaller } from "@/lib/auth-middleware";
import { emailSender, readAppUrl } from "@/lib/notify.server";
import { runDigestSweep, runQuietCatchUp } from "@/lib/digest.server";
import { runBreakerAlerts } from "@/lib/breaker-alerts.server";
import { runProfitAlerts } from "@/lib/profit-alerts.server";
import { runEscalationDigests } from "@/lib/escalation-digest.server";
import { runEscalationSweep } from "@/lib/escalation.server";
import { runReminderSweep } from "@/lib/reminders.server";
import { verifyTick } from "@/lib/tick-auth.server";
import { runWorkspaceErasure } from "@/lib/workspace-deletion.server";
import { runAccountErasures } from "@/lib/account-deletion.server";
import { runTickSteps } from "@/lib/tick-run.server";
import { runMetaSweep } from "@/lib/meta-sweep.server";
import { runMetaDeletions } from "@/lib/meta-deletion.server";
import { runPlatformDataCleanup } from "@/lib/platform-data.server";
import { runVideoSweep } from "@/lib/video-jobs.server";
import { ledger } from "@/lib/ledger.server";
import { serviceEntities } from "@/lib/workspace.server";

const verify = ({ request }) => verifyTick({ request, secret: secrets.get("LEDGER_SHARED_SECRET") });

async function run({ context }) {
  try {
    const deps = { entities: serviceEntities(context), send: emailSender(context), appUrl: readAppUrl() };
    // Each step runs on its own: one failing doesn't stop the rest. Reminders first, so today's reminder
    // is in a daily summary sent in the same run. The run is recorded for Setup status (counts only).
    const record = await runTickSteps({
      entities: deps.entities,
      steps: [
        // Videos first: a finished video is saved and charged even when nobody has the page open.
        ["videos", () => runVideoSweep({ context, entities: deps.entities, ledger })],
        ["metaVideos", () => runMetaSweep({ entities: deps.entities })],
        // Plan credits due this month, and plans that have ended, even if nobody opens the Plan page.
        ["subscriptions", () => runSubscriptionSettle({ context, entities: deps.entities })],
        ["refunds", () => runRefundCheck({ context, entities: deps.entities })],
        // Approved refund requests still waiting for the payment processor to confirm.
        ["refundRequests", () => runRefundConfirmations({ context, entities: deps.entities })],
        // A tax record for every sale and refund (records now, collection later).
        ["taxRecords", () => runTaxRecords({ entities: deps.entities })],
        ["adConnections", () => runAdConnectionCheck({ ...deps, probes: adConnectionProbes() })],
        ["reminders", () => runReminderSweep(deps)],
        ["escalations", () => runEscalationSweep(deps)],
        ["digests", () => runDigestSweep(deps)],
        ["quiet", () => runQuietCatchUp(deps)],
        ["escalationDigests", () => runEscalationDigests(deps)],
        ["breakerAlerts", () => runBreakerAlerts(deps)],
        ["profitAlerts", () => runProfitAlerts(deps)],
        ["erasure", () => runWorkspaceErasure({ entities: deps.entities })],
        ["accounts", () => runAccountErasures({ entities: deps.entities })],
        // Meta data deletion requests that failed when Meta sent them.
        ["metaDeletions", () => runMetaDeletions({ entities: deps.entities })],
        // What Meta, TikTok and Google sent, 30 days after a connection is disconnected.
        ["platformData", () => runPlatformDataCleanup({ entities: deps.entities })],
      ],
    });
    return Response.json({ ok: record.ok, failed: record.failed_steps, ...record.steps });
  } catch (error) {
    console.error("background run failed", String(error?.message ?? "").slice(0, 200));
    return Response.json({ ok: false }, { status: 500 });
  }
}

export const Route = createFileRoute("/api/public-routes/tick/reminders")({
  server: {
    middleware: [verifyCaller(verify)],
    handlers: { POST: run },
  },
});
