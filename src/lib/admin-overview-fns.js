// Platform admins: the overview page. Reads with the service role after the admin check; counts only.
import { createServerFn } from "@tanstack/react-start";
import { READ_CAP, buildOverview } from "@/lib/admin-overview";
import { requireUser } from "@/lib/auth-middleware";
import { requirePlatformAdmin } from "@/lib/payments.server";
import { setupChecklist } from "@/lib/setup-status";

const fields = (rows, keep) => rows.map((r) => Object.fromEntries(keep.map((k) => [k, r[k] ?? null])));

export const getAdminOverview = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .handler(async ({ context }) => {
    const entities = requirePlatformAdmin(context);
    const { setupFacts } = await import("@/lib/setup-status.server");
    const { isLedgerOffline, ledger } = await import("@/lib/ledger.server");
    const read = (name) => entities[name].filter({}, "-created_date", READ_CAP).catch(() => []);
    const [workspaces, generations, purchases, support, tickRuns, facts] = await Promise.all([
      read("Workspace"), read("Generation"), read("CreditPurchase"), read("SupportRequest"),
      entities.TickRun.filter({}, "-started_at", 10).catch(() => []),
      setupFacts({ context }).catch(() => null),
    ]);
    let breakers = null;
    try {
      breakers = await ledger.breakers(50);
    } catch (error) {
      breakers = isLedgerOffline(error) ? { offline: true } : null;
    }
    const overview = buildOverview({
      workspaces: fields(workspaces, ["status", "created_date"]),
      generations: fields(generations, ["state", "created_date", "output_asset_ids", "charged_credits"]),
      purchases: fields(purchases, ["status", "credited_at", "created_date", "amount_minor", "currency"]),
      support: fields(support, ["status", "created_date", "last_message_at"]),
      tickRuns,
      breakers,
      setupItems: facts ? setupChecklist(facts) : [],
    });
    return { ...overview, checkedAt: new Date().toISOString() };
  });
