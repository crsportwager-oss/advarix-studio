import { useQuery } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect } from "react";
import { toast } from "sonner";
import { z } from "zod";
import { BuyCredits } from "@/components/studio/BuyCredits";
import { CreditDetails } from "@/components/studio/CreditDetails";
import { RefundRequests } from "@/components/studio/RefundRequests";
import { Coins, Lock, PlugZap, Wallet } from "lucide-react";
import { ErrorState, Loading, PageHeader, StatCard, formatCredits } from "@/components/studio/parts";
import { creditsQuery, workspaceQuery } from "@/lib/studio-queries";
import { BILLING_ROLES } from "@/lib/billing";

export const Route = createFileRoute("/_authed/w/$tenantId/credits")({
  head: () => ({ meta: [{ title: "Credits · Advarix Studio" }] }),
  // The payment provider sends buyers back here with ?purchase=<id>, or ?cancelled=1.
  validateSearch: z.object({ purchase: z.string().max(100).optional().catch(undefined), cancelled: z.coerce.number().optional().catch(undefined) }),
  component: CreditsPage,
});

const TYPE_LABELS = {
  grant: "Credits added",
  purchase: "Credits bought",
  reserve: "Held for a job",
  consume: "Charged for a job",
  release: "Unused hold returned",
  restore: "Credits restored",
  overrun_reserve: "Extra hold approved",
  adjust: "Adjustment",
  refund: "Refunded",
  expire: "Expired",
};

function CreditsPage() {
  const { tenantId } = Route.useParams();
  const { purchase, cancelled } = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const { data, error, isPending, refetch } = useQuery(creditsQuery(tenantId));
  const { data: ws } = useQuery(workspaceQuery(tenantId));
  const canBill = Boolean(ws && BILLING_ROLES.includes(ws.role));
  const clearSearch = useCallback(() => navigate({ search: {}, replace: true }), [navigate]);
  useEffect(() => {
    if (cancelled) { toast.message("Checkout cancelled. You weren't charged."); clearSearch(); }
  }, [cancelled, clearSearch]);
  return (
    <>
      <PageHeader title="Credits" description="Every paid job shows its price first. Credits are held while it runs, you're charged only for what's used, and failed work isn't charged." />
      {isPending && <Loading />}
      {error && <ErrorState error={error} onRetry={refetch} />}
      {data && !data.connected && (
        <div className="flex items-start gap-4 rounded-2xl border border-border bg-card p-6">
          <PlugZap className="mt-0.5 h-6 w-6 shrink-0 text-primary" aria-hidden="true" />
          <div>
            <h2 className="font-medium">Billing isn't connected yet</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              No credits can be bought or spent until it is, and nothing will be charged. Your projects, brand kits and team work normally in the meantime.
            </p>
          </div>
        </div>
      )}
      {data?.connected && (
        <>
          <div className="grid gap-4 sm:grid-cols-3">
            <StatCard label="Available" value={formatCredits(data.balance.available)} icon={Wallet} />
            <StatCard label="Held for running jobs" value={formatCredits(data.balance.reserved)} icon={Lock} hint="Returned if a job uses less or fails" />
            <StatCard label="Total" value={formatCredits(data.balance.available + data.balance.reserved)} icon={Coins} />
          </div>
          <CreditDetails tenantId={tenantId} />
          <section className="mt-8" aria-labelledby="hist-h">
            <h2 id="hist-h" className="mb-3 font-medium">History</h2>
            {data.entries.length === 0 ? (
              <p className="rounded-xl border border-dashed border-border py-10 text-center text-sm text-muted-foreground">No credit activity yet.</p>
            ) : (
              <div className="overflow-hidden rounded-xl border border-border">
                <table className="w-full text-sm">
                  <thead className="bg-secondary/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                    <tr>
                      <th scope="col" className="px-4 py-3 font-medium">When</th>
                      <th scope="col" className="px-4 py-3 font-medium">What</th>
                      <th scope="col" className="hidden px-4 py-3 font-medium md:table-cell">Model</th>
                      <th scope="col" className="px-4 py-3 text-right font-medium">Credits</th>
                      <th scope="col" className="hidden px-4 py-3 text-right font-medium sm:table-cell">Available after</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border tabular-nums">
                    {data.entries.map((e) => {
                      const spend = e.type === "consume";
                      const neutral = e.type === "reserve" || e.type === "overrun_reserve";
                      return (
                        <tr key={e.id}>
                          <td className="px-4 py-3 text-muted-foreground">{new Date(e.created_at).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}</td>
                          <td className="px-4 py-3">{TYPE_LABELS[e.type] ?? e.type}</td>
                          <td className="hidden px-4 py-3 text-muted-foreground md:table-cell">{e.provider_model_id ?? "—"}</td>
                          <td className={`px-4 py-3 text-right ${spend ? "text-destructive" : neutral ? "text-muted-foreground" : "text-primary"}`}>
                            {spend ? "−" : neutral ? "" : "+"}{formatCredits(Math.abs(e.amount))}
                          </td>
                          <td className="hidden px-4 py-3 text-right text-muted-foreground sm:table-cell">{formatCredits(e.available_after)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
      {data && (
        <div className="mt-10">
          <BuyCredits tenantId={tenantId} connected={data.connected} returnedPurchase={purchase} onReturnHandled={clearSearch} />
        </div>
      )}
      {canBill && <RefundRequests tenantId={tenantId} />}
    </>
  );
}
