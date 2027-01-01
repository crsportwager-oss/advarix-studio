// Section 28: emails platform admins when the last day's costs break the profit thresholds, from the
// 15-minute run. Each alert is sent at most once a day. Without alert addresses, nothing is checked.
import { secrets } from "base44:runtime";
import { alertAddresses } from "@/lib/breakers";
import { isLedgerOffline } from "@/lib/ledger.server";
import { reason } from "@/lib/notify.server";
import { loadProfitInputs } from "@/lib/profit.server";
import { buildProfitReport, dueAlerts, profitAlertEmail } from "@/lib/profitability";
import { MODELS } from "@/lib/models";

export const PROFIT_ALERTS_KEY = "profit_alerts_sent";

export async function runProfitAlerts({ entities, send, appUrl, addresses = alertAddresses(secrets.get("ADMIN_ALERT_EMAILS")), now = Date.now() }) {
  if (!addresses.length) return { alerts: 0, emails: 0, off: true };
  let inputs;
  try {
    inputs = await loadProfitInputs(entities, { since: new Date(now - 86_400_000).toISOString(), until: new Date(now).toISOString() });
  } catch (error) {
    if (isLedgerOffline(error)) return { alerts: 0, emails: 0, off: true };
    throw error;
  }
  const names = { models: Object.fromEntries(MODELS.map((m) => [m.id, m.label])) };
  const { alerts } = buildProfitReport({ ...inputs, names, now });
  const [row] = await entities.PlatformSetting.filter({ key: PROFIT_ALERTS_KEY }, "-updated_date", 1);
  const { due, sent } = dueAlerts(alerts, row?.value ?? {}, now);
  if (!due.length) return { alerts: alerts.length, emails: 0 };
  // Mark as sent first: a repeated run must not email twice even if saving fails afterwards.
  if (row) await entities.PlatformSetting.update(row.id, { value: sent });
  else await entities.PlatformSetting.create({ key: PROFIT_ALERTS_KEY, value: sent });
  const email = profitAlertEmail(due, { appUrl });
  let emails = 0;
  for (const to of addresses) {
    try {
      await send({ to, subject: email.subject, html: email.html, text: email.text, from_name: "Advarix Studio" });
      emails += 1;
    } catch (error) {
      console.error("profit alert email failed", reason(error));
    }
  }
  return { alerts: alerts.length, emails };
}
