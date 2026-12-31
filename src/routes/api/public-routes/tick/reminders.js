// Wake-up call from the ledger, every 15 minutes, to send due-date reminders, escalations, daily or weekly summary emails, quiet-hours catch-up emails, escalation summaries and circuit breaker alerts to platform admins, to erase workspaces whose undo period has ended, and to finish erasing deleted accounts. Public (under
// /api/public-routes/) because no user is signed in; verifyCaller accepts only calls signed with
// LEDGER_SHARED_SECRET. The reply holds counts only, never names or addresses.
import { createFileRoute } from "@tanstack/react-router";
import { secrets } from "base44:runtime";
import { verifyCaller } from "@/lib/auth-middleware";
import { emailSender, readAppUrl } from "@/lib/notify.server";
import { runDigestSweep, runQuietCatchUp } from "@/lib/digest.server";
import { runBreakerAlerts } from "@/lib/breaker-alerts.server";
import { runEscalationDigests } from "@/lib/escalation-digest.server";
import { runEscalationSweep } from "@/lib/escalation.server";
import { runReminderSweep } from "@/lib/reminders.server";
import { verifyTick } from "@/lib/tick-auth.server";
import { runWorkspaceErasure } from "@/lib/workspace-deletion.server";
import { runAccountErasures } from "@/lib/account-deletion.server";
import { serviceEntities } from "@/lib/workspace.server";

const verify = ({ request }) => verifyTick({ request, secret: secrets.get("LEDGER_SHARED_SECRET") });

async function run({ context }) {
  try {
    const deps = { entities: serviceEntities(context), send: emailSender(context), appUrl: readAppUrl() };
    // Reminders first, so today's reminder is in a daily summary sent in the same run.
    const reminders = await runReminderSweep(deps);
    const escalations = await runEscalationSweep(deps).catch((error) => {
      console.error("escalation sweep failed", String(error?.message ?? "").slice(0, 200));
      return { failed: 1 };
    });
    const digests = await runDigestSweep(deps).catch((error) => {
      console.error("summary sweep failed", String(error?.message ?? "").slice(0, 200));
      return { failed: 1 };
    });
    const quiet = await runQuietCatchUp(deps).catch((error) => {
      console.error("quiet-hours sweep failed", String(error?.message ?? "").slice(0, 200));
      return { failed: 1 };
    });
    const escalationDigests = await runEscalationDigests(deps).catch((error) => {
      console.error("escalation summary sweep failed", String(error?.message ?? "").slice(0, 200));
      return { failed: 1 };
    });
    const breakerAlerts = await runBreakerAlerts(deps).catch((error) => {
      console.error("breaker alerts failed", String(error?.message ?? "").slice(0, 200));
      return { failed: 1 };
    });
    const erasure = await runWorkspaceErasure({ entities: deps.entities }).catch((error) => {
      console.error("workspace erasure failed", String(error?.message ?? "").slice(0, 200));
      return { failed: 1 };
    });
    const accounts = await runAccountErasures({ entities: deps.entities }).catch((error) => {
      console.error("account erasure failed", String(error?.message ?? "").slice(0, 200));
      return { failed: 1 };
    });
    return Response.json({ ok: true, ...reminders, escalations, digests, quiet, escalationDigests, breakerAlerts, erasure, accounts });
  } catch (error) {
    console.error("reminder sweep failed", String(error?.message ?? "").slice(0, 200));
    return Response.json({ ok: false }, { status: 500 });
  }
}

export const Route = createFileRoute("/api/public-routes/tick/reminders")({
  server: {
    middleware: [verifyCaller(verify)],
    handlers: { POST: run },
  },
});
