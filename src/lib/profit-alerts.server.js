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
export const PROFIT_CHECK_MINUTES = 60; // the figures cover a whole day, so once an hour is enough

export async function runProfitAlerts({ entities, send, appUrl, addresses = alertAddresses(secrets.get("ADMIN_ALERT_EMAILS")), now = Date.now(), load = loadProfitInputs }) {
  if (!addresses.length) return { alerts: 0, emails: 0, off: true };
  // Reading every payment record and the ledger report is heavy: do it at most once an hour.
  const [row] = await entities.PlatformSetting.filter({ key: PROFIT_ALERTS_KEY }, "-updated_date", 1);
  const saved = row?.value?.sent ? row.value : { sent: row?.value ?? {} };
  if (saved.checked_at && now - Date.parse(saved.checked_at) < PROFIT_CHECK_MINUTES * 60_000) return { alerts: 0, emails: 0, skipped: true };
  const store = async (value) => (row ? entities.PlatformSetting.update(row.id, { value }) : entities.PlatformSetting.create({ key: PROFIT_ALERTS_KEY, value }));
  let inputs;
  try {
    inputs = await load(entities, { since: new Date(now - 86_400_000).toISOString(), until: new Date(now).toISOString() });
  } catch (error) {
    if (isLedgerOffline(error)) return { alerts: 0, emails: 0, off: true };
    throw error;
  }
  const names = { models: Object.fromEntries(MODELS.map((m) => [m.id, m.label])) };
  const { alerts } = buildProfitReport({ ...inputs, names, now });
  const { due, sent } = dueAlerts(alerts, saved.sent, now);
  // Saved before emailing: a repeated run must not email twice even if sending fails part-way.
  await store({ sent, checked_at: new Date(now).toISOString() });
  if (!due.length) return { alerts: alerts.length, emails: 0 };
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
