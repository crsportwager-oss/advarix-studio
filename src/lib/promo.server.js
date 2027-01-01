// Gives a new person's first workspace its free introductory credits (pricing v2.1, Section 5).
import { secrets } from "base44:runtime";
import { alertAddresses } from "@/lib/breakers";
import { sha256Hex } from "@/lib/file-types";
import { FREE_CREDITS_KEY, freeCreditsDecision, freeCreditsSettings, utcMonth } from "@/lib/promo";
import { normalizeEmail } from "@/lib/workspace.server";

export const personHash = async (email) => sha256Hex(new TextEncoder().encode(`advarix-promo:${normalizeEmail(email)}`));

export async function readFreeCreditsSettings(entities) {
  const [row] = await entities.PlatformSetting.filter({ key: FREE_CREDITS_KEY }, "-updated_date", 1);
  return { row: row ?? null, settings: freeCreditsSettings(row?.value) };
}

/** Credits given this month (UTC), for the monthly budget. */
export async function freeCreditsUsed(entities, now = Date.now()) {
  const rows = await entities.PromoGrant.filter({ month: utcMonth(now), status: "granted" }, "-created_date", 5000);
  return rows.reduce((s, r) => s + (Number(r.credits) || 0), 0);
}

/**
 * Give the free credits once per person, within the monthly budget. Never throws: a workspace is created
 * whether or not credits could be given. When the budget runs out, admins are emailed once that month.
 * Returns what happened: "granted", "off", "already_given", "budget_reached" or "failed".
 */
export async function giveFreeCredits({ entities, ledgerApi, email, tenantId, now = Date.now(), send = null, addresses = alertAddresses(secrets.get("ADMIN_ALERT_EMAILS")) }) {
  try {
    const { row, settings } = await readFreeCreditsSettings(entities);
    if (!settings.enabled) return "off";
    const hash = await personHash(email);
    const already = (await entities.PromoGrant.filter({ person_hash: hash, status: "granted" }, "-created_date", 1)).length > 0;
    const decision = freeCreditsDecision(settings, { already, usedThisMonth: await freeCreditsUsed(entities, now) });
    const month = utcMonth(now);
    if (!decision.give) {
      if (decision.reason === "budget_reached") {
        await entities.PromoGrant.create({ person_hash: hash, credits: 0, month, status: "skipped_budget" });
        if (row && row.value?.budget_alerted_month !== month) {
          await entities.PlatformSetting.update(row.id, { value: { ...row.value, budget_alerted_month: month } });
          for (const to of addresses) {
            await send?.({
              to, from_name: "Advarix Studio", subject: "Free credits paused: this month's budget is used",
              text: `New accounts stopped getting free credits because this month's budget of ${settings.monthly_budget_credits.toLocaleString("en-US")} credits is used. They start again next month, or raise the budget in Admin > Credit packs > Free credits.`,
              html: `<p>New accounts stopped getting free credits because this month's budget of ${settings.monthly_budget_credits.toLocaleString("en-US")} credits is used.</p><p>They start again next month, or raise the budget in Admin &gt; Credit packs &gt; Free credits.</p>`,
            }).catch(() => null);
          }
        }
      }
      return decision.reason;
    }
    const expiresAt = settings.expires_days ? new Date(now + settings.expires_days * 864e5).toISOString() : null;
    // The ledger key is per person, so two workspaces created at once still get one grant between them.
    const result = await ledgerApi.grant({ tenantId, credits: settings.credits, reason: "free_introductory_credits", key: `promo:signup:${hash}`, actorId: "system:promo", kind: "promotional", expiresAt });
    // Another request for the same person got there first: it keeps the record, so the budget counts once.
    if (result?.duplicate) return "already_given";
    await entities.PromoGrant.create({ person_hash: hash, credits: settings.credits, month, status: "granted" });
    return "granted";
  } catch (error) {
    console.error("free credits failed", error?.code ?? String(error?.message ?? "").slice(0, 120));
    return "failed";
  }
}
