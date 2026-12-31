// Section 36: emails platform admins about automatic circuit breaker openings, from the 15-minute run.
import { secrets } from "base44:runtime";
import { alertAddresses, breakerAlertEmail } from "@/lib/breakers";
import { isLedgerOffline, ledger } from "@/lib/ledger.server";
import { reason } from "@/lib/notify.server";

/** Claims new openings from the ledger and emails them in one message. Without addresses, claims nothing. */
export async function runBreakerAlerts({ entities, send, appUrl, ledgerApi = ledger, addresses = alertAddresses(secrets.get("ADMIN_ALERT_EMAILS")) }) {
  if (!addresses.length) return { alerts: 0, emails: 0, off: true };
  let alerts;
  try {
    ({ alerts } = await ledgerApi.claimBreakerAlerts());
  } catch (error) {
    if (isLedgerOffline(error)) return { alerts: 0, emails: 0, off: true };
    throw error;
  }
  if (!alerts?.length) return { alerts: 0, emails: 0 };
  const names = {};
  for (const a of alerts.filter((x) => x.scope === "tenant")) {
    names[a.scopeId] ??= (await entities.Workspace.get(a.scopeId).catch(() => null))?.name ?? a.scopeId;
  }
  const email = breakerAlertEmail(alerts, { names, appUrl });
  let emails = 0;
  for (const to of addresses) {
    try {
      await send({ to, subject: email.subject, html: email.html, text: email.text, from_name: "Advarix Studio" });
      emails += 1;
    } catch (error) {
      console.error("breaker alert email failed", reason(error));
    }
  }
  // Claimed alerts are on the Safety page even if every email failed.
  return { alerts: alerts.length, emails };
}
