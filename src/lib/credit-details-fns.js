// The customer billing summary on the Credits page (pricing v2.1, Section 24). Each part loads on its
// own, so one that can't be read (billing offline, a role that can't see it) doesn't hide the rest.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireUser } from "@/lib/auth-middleware";
import { creditCalculator, groupLots, monthStart, storageUse } from "@/lib/credit-summary";
import { ledger } from "@/lib/ledger.server";
import { MODELS } from "@/lib/models";
import { confirmedUntil, nextCreditDate } from "@/lib/subscriptions";
import { normalizeEmail, requireWorkspaceRole } from "@/lib/workspace.server";

const id = z.string().min(1).max(100);
const soft = (p) => p.catch(() => null);

export const getCreditDetails = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId);
    const email = normalizeEmail(context.user.email);
    const { videoConfigured } = await import("@/lib/providers/runway-video.server");
    const { voiceConfigured } = await import("@/lib/providers/elevenlabs-voice.server");
    const on = { video: videoConfigured(), voice: voiceConfigured(), sfx: voiceConfigured(), music: voiceConfigured(), transcription: voiceConfigured() };
    const offered = MODELS.filter((m) => on[m.kind] ?? true);

    const [balance, lots, prices, spend, subs, assets, plan] = await Promise.all([
      soft(ledger.balance(workspace.id, email)),
      soft(ledger.lots(workspace.id, email).then((r) => r.lots)),
      soft(ledger.prices(offered.map((m) => m.id))),
      soft(ledger.projectSpend(workspace.id, email, monthStart()).then((r) => r.projects)),
      soft(entities.Subscription.filter({ tenant_id: workspace.id }, "-created_date", 5)),
      soft(entities.Asset.filter({ tenant_id: workspace.id }, "-created_date", 5000)),
      workspace.plan_id ? soft(entities.Plan.get(workspace.plan_id)) : null,
    ]);

    const current = (subs ?? []).find((s) => ["active", "canceling"].includes(s.status)) ?? null;
    let projects = null;
    if (spend) {
      const names = Object.fromEntries((await soft(entities.Project.filter({ tenant_id: workspace.id }, "-created_date", 500)) ?? []).map((p) => [p.id, p.name]));
      projects = spend.map((s) => ({ ...s, name: names[s.project_id] ?? "Deleted project" }));
    }
    return {
      credits: lots ? groupLots(lots) : null,
      plan: current && {
        name: current.plan_name, interval: current.interval, amount_minor: current.amount_minor, status: current.status,
        next_credits_at: nextCreditDate(current, current.paid_until)?.toISOString() ?? null,
        // When the next payment is due, or when the plan ends if it's cancelled.
        renews_at: current.status === "canceling" ? null : (confirmedUntil(current, current.paid_until)?.toISOString() ?? null),
        ends_at: current.status === "canceling" ? current.ended_at : null,
        monthly_credits: current.monthly_credits,
      },
      storage: assets ? storageUse(assets, plan?.limits?.storage_gb ?? null) : null,
      calculator: balance && prices ? creditCalculator(balance.available, offered, prices) : null,
      projects,
      month_start: monthStart(),
    };
  });
