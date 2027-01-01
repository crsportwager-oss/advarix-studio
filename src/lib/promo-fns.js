// Platform admin settings for free introductory credits (pricing v2.1, Section 5).
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireUser } from "@/lib/auth-middleware";
import { adminAudit, requireStaff } from "@/lib/staff.server";
import { budgetCostUsd, FREE_CREDITS_KEY, FREE_CREDITS_LIMITS, freeCreditsSettings } from "@/lib/promo";
import { freeCreditsUsed, readFreeCreditsSettings } from "@/lib/promo.server";

const view = (settings, used) => ({ ...settings, used_this_month: used, budget_cost_usd: budgetCostUsd(settings) });

export const getFreeCredits = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .handler(async ({ context }) => {
    const { entities } = await requireStaff(context, "pricing.view");
    const { settings } = await readFreeCreditsSettings(entities);
    return view(settings, await freeCreditsUsed(entities));
  });

export const saveFreeCredits = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({
    enabled: z.boolean(),
    credits: z.number().int().min(1).max(FREE_CREDITS_LIMITS.maxCredits),
    monthly_budget_credits: z.number().int().min(0).max(FREE_CREDITS_LIMITS.maxBudget),
    expires_days: z.number().int().min(1).max(FREE_CREDITS_LIMITS.maxExpiresDays).nullable(),
  }))
  .handler(async ({ data, context }) => {
    const staff = await requireStaff(context, "pricing.edit");
    const { entities } = staff;
    const { row } = await readFreeCreditsSettings(entities);
    const value = { ...(row?.value ?? {}), ...freeCreditsSettings(data) };
    const by = staff.email;
    if (row) await entities.PlatformSetting.update(row.id, { value, updated_by: by });
    else await entities.PlatformSetting.create({ key: FREE_CREDITS_KEY, value, updated_by: by });
    await adminAudit(staff, "free_credits.save", "Free credits for new accounts", { before: freeCreditsSettings(row?.value), after: freeCreditsSettings(value) });
    return view(freeCreditsSettings(value), await freeCreditsUsed(entities));
  });
