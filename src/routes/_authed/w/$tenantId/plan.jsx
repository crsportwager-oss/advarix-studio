import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { BadgeCheck, CalendarClock, Check, Coins, Loader2, PlugZap } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { z } from "zod";
import { ErrorState, Loading, PageHeader, formatCredits, formatDate, friendlyError } from "@/components/studio/parts";
import { addMonths } from "@/lib/subscriptions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { formatMoney } from "@/lib/billing";
import { cancelPlan, confirmSubscription, getPlanTerms, startSubscription } from "@/lib/plan-fns";
import { CheckoutReview } from "@/components/studio/CheckoutReview";
import { plansQuery } from "@/lib/studio-queries";
import { TAX_DISCLOSURE } from "@/lib/tax";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_authed/w/$tenantId/plan")({
  head: () => ({ meta: [{ title: "Plan · Advarix Studio" }] }),
  // The payment provider sends buyers back here with ?subscription=<id>, or ?cancelled=1.
  validateSearch: z.object({ subscription: z.string().max(100).optional().catch(undefined), cancelled: z.coerce.number().optional().catch(undefined) }),
  component: PlanPage,
});

const STATUS = {
  active: { label: "Active", className: "bg-primary/15 text-primary hover:bg-primary/15" },
  canceling: { label: "Ends soon", className: "bg-amber-500/15 text-amber-400 hover:bg-amber-500/15" },
  pending: { label: "Confirming payment", className: "bg-amber-500/15 text-amber-400 hover:bg-amber-500/15" },
  ended: { label: "Ended", className: "bg-secondary text-muted-foreground hover:bg-secondary" },
  replaced: { label: "Upgraded", className: "bg-secondary text-muted-foreground hover:bg-secondary" },
  canceled: { label: "Checkout cancelled", className: "bg-secondary text-muted-foreground hover:bg-secondary" },
  failed: { label: "Payment failed", className: "bg-destructive/15 text-destructive hover:bg-destructive/15" },
};
const per = (interval) => (interval === "year" ? "year" : "month");

function PlanPage() {
  const { tenantId } = Route.useParams();
  const { subscription: returned, cancelled } = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const { data, error, isPending, refetch } = useQuery(plansQuery(tenantId));
  const queryClient = useQueryClient();
  const [interval, setBillingInterval] = useState("month");
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [confirming, setConfirming] = useState(Boolean(returned));
  const handled = useRef(false);
  const clearSearch = useCallback(() => navigate({ search: {}, replace: true }), [navigate]);
  const refresh = () => Promise.all(["plans", "credits", "billing"].map((k) => queryClient.invalidateQueries({ queryKey: ["ws", tenantId, k] })));

  useEffect(() => {
    if (cancelled) { toast.message("Checkout cancelled. You weren't charged."); clearSearch(); }
  }, [cancelled, clearSearch]);

  useEffect(() => {
    if (!returned || handled.current) return;
    handled.current = true;
    let stop = false;
    (async () => {
      for (let attempt = 0; attempt < 8 && !stop; attempt += 1) {
        try {
          const { subscription: s } = await confirmSubscription({ data: { tenantId, subscriptionId: returned } });
          if (s.status === "active") { toast.success(`You're on ${s.plan_name}. ${formatCredits(s.monthly_credits)} credits added.`); break; }
          if (["failed", "canceled"].includes(s.status)) { toast.error("The payment didn't go through. You weren't charged."); break; }
          if (attempt === 7) toast.message("Your payment is still processing. The plan starts automatically once it clears.");
        } catch (e) { toast.error(friendlyError(e)); break; }
        await new Promise((r) => setTimeout(r, 2500));
      }
      if (stop) return;
      setConfirming(false);
      await Promise.all(["plans", "credits", "billing"].map((k) => queryClient.invalidateQueries({ queryKey: ["ws", tenantId, k] })));
      clearSearch();
    })();
    return () => { stop = true; };
  }, [returned, tenantId, queryClient, clearSearch]);

  const [reviewing, setReviewing] = useState(null);
  const subscribe = useMutation({
    mutationFn: ({ planId, termsSha256 }) => startSubscription({ data: { tenantId, planId, interval, termsSha256 } }),
    onSuccess: ({ url }) => window.location.assign(url),
    onError: (e) => toast.error(friendlyError(e)),
  });
  const cancel = useMutation({
    mutationFn: () => cancelPlan({ data: { tenantId } }),
    onSuccess: async ({ subscription: s }) => { setConfirmCancel(false); await refresh(); toast.success(`Cancelled. Your plan stays active until ${formatDate(s.ended_at)}.`); },
    onError: (e) => toast.error(friendlyError(e)),
  });

  if (isPending) return <><PageHeader title="Plan" /><Loading /></>;
  if (error) return <><PageHeader title="Plan" /><ErrorState error={error} onRetry={refetch} /></>;
  const { plans, current, history, canManage, connected } = data;
  const anyYearly = plans.some((p) => p.yearly_minor);
  const anyMonthly = plans.some((p) => p.monthly_minor);
  const currentEq = current ? current.amount_minor / (current.interval === "year" ? 12 : 1) : 0;

  return (
    <>
      <PageHeader title="Plan" description="A plan adds credits every month. Cancel any time; it stays active until the end of the period you've paid for." />

      {confirming && (
        <div className="mb-6 flex items-center gap-3 rounded-xl border border-primary/40 bg-primary/5 p-4 text-sm" role="status">
          <Loader2 className="h-4 w-4 animate-spin text-primary" /> Confirming your payment with the payment provider…
        </div>
      )}
      {!connected && (
        <div className="mb-6 flex items-start gap-3 rounded-xl border border-border bg-card p-4 text-sm">
          <PlugZap className="h-5 w-5 shrink-0 text-primary" />
          <p>Billing isn't connected yet, so plans can't be bought. Nothing will be charged.</p>
        </div>
      )}

      <section aria-labelledby="cur-h" className="mb-10 rounded-2xl border border-border bg-card p-6">
        <h2 id="cur-h" className="text-sm font-medium text-muted-foreground">Current plan</h2>
        {current ? (
          <div className="mt-3 flex flex-col gap-5 lg:flex-row lg:items-end lg:justify-between">
            <div>
              <p className="flex flex-wrap items-center gap-2 text-2xl font-semibold">{current.plan_name} <Badge className={STATUS[current.status]?.className}>{STATUS[current.status]?.label}</Badge></p>
              <p className="mt-1 text-sm text-muted-foreground">{formatMoney(current.amount_minor, current.currency)} per {per(current.interval)} · {formatCredits(current.monthly_credits)} credits every month</p>
              <dl className="mt-4 grid gap-x-8 gap-y-2 text-sm sm:grid-cols-3">
                <div><dt className="text-xs text-muted-foreground">Started</dt><dd>{formatDate(current.started_at)}</dd></div>
                <div>
                  <dt className="text-xs text-muted-foreground">{current.status === "canceling" ? "Ends" : "Paid through"}</dt>
                  <dd>{formatDate(current.status === "canceling" ? current.ended_at : current.confirmed_until)}</dd>
                </div>
                <div>
                  <dt className="text-xs text-muted-foreground">Next credits</dt>
                  <dd>{current.next_credit_at ? formatDate(current.next_credit_at) : current.status === "canceling" ? "None, the plan is ending" : "Once the renewal is confirmed"}</dd>
                </div>
              </dl>
            </div>
            {canManage && current.status === "active" && <Button variant="outline" onClick={() => setConfirmCancel(true)}>Cancel plan</Button>}
          </div>
        ) : (
          <p className="mt-3 text-sm">No plan. You can still buy one-time credit packs on the Credits page.</p>
        )}
      </section>

      <section aria-labelledby="plans-h">
        <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <h2 id="plans-h" className="font-medium">{current ? "Change plan" : "Choose a plan"}</h2>
          {anyMonthly && anyYearly && (
            <div className="inline-flex rounded-lg bg-secondary p-1 text-sm" role="radiogroup" aria-label="Billing period">
              {["month", "year"].map((i) => (
                <button key={i} type="button" role="radio" aria-checked={interval === i} onClick={() => setBillingInterval(i)}
                  className={cn("rounded-md px-3 py-1.5", interval === i ? "bg-background font-medium shadow" : "text-muted-foreground")}>
                  {i === "month" ? "Monthly" : "Yearly"}
                </button>
              ))}
            </div>
          )}
        </div>
        {plans.length === 0 ? (
          <p className="rounded-xl border border-dashed border-border py-10 text-center text-sm text-muted-foreground">No plans are on sale yet.</p>
        ) : (
          <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
            {plans.map((p) => {
              const price = interval === "year" ? p.yearly_minor : p.monthly_minor;
              const isCurrent = current && current.plan_id === p.id && current.interval === interval;
              const eq = price ? price / (interval === "year" ? 12 : 1) : 0;
              const upgrade = !current || eq > currentEq;
              return (
                <li key={p.id} className={cn("flex flex-col rounded-2xl border bg-card p-6", isCurrent ? "border-primary/60" : "border-border")}>
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="text-lg font-medium">{p.name}</h3>
                    {interval === "year" && p.yearly_saving > 0 && <Badge className="bg-primary/15 text-primary hover:bg-primary/15">Save {p.yearly_saving}%</Badge>}
                  </div>
                  {p.description && <p className="mt-1 text-sm text-muted-foreground">{p.description}</p>}
                  {price ? (
                    <p className="mt-4"><span className="text-3xl font-semibold">{formatMoney(price)}</span><span className="text-sm text-muted-foreground"> / {per(interval)}</span></p>
                  ) : (
                    <p className="mt-4 text-sm text-muted-foreground">Not available {interval === "year" ? "yearly" : "monthly"}.</p>
                  )}
                  {interval === "year" && price && <p className="text-xs text-muted-foreground">{formatMoney(Math.round(price / 12))} a month, billed yearly</p>}
                  <ul className="mt-5 flex-1 space-y-2 text-sm">
                    <li className="flex gap-2"><Coins className="mt-0.5 h-4 w-4 shrink-0 text-primary" /> {formatCredits(p.included_credits)} credits every month</li>
                    {p.features.map((f) => <li key={f} className="flex gap-2"><Check className="mt-0.5 h-4 w-4 shrink-0 text-primary" /> <span className="first-letter:uppercase">{f}</span></li>)}
                  </ul>
                  {price && !isCurrent && (!current || upgrade) && (
                    <p className="mt-5 text-xs text-muted-foreground">
                      {formatMoney(price)} USD today, then every {interval === "year" ? "year" : "month"} from {formatDate(addMonths(Date.now(), interval === "year" ? 12 : 1).toISOString())} until you cancel. {TAX_DISCLOSURE}
                    </p>
                  )}
                  <Button className="mt-3" variant={isCurrent ? "outline" : "default"}
                    disabled={!price || isCurrent || !canManage || !connected || subscribe.isPending || confirming || (current && !upgrade)}
                    onClick={() => setReviewing(p.id)}>
                    {subscribe.isPending && subscribe.variables?.planId === p.id && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}
                    {isCurrent ? "Current plan" : !current ? "Subscribe" : upgrade ? "Upgrade now" : "Available after your plan ends"}
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
        {reviewing && (
          <CheckoutReview queryKey={["ws", tenantId, "plan-terms", reviewing, interval]} load={() => getPlanTerms({ data: { tenantId, planId: reviewing, interval } })}
            pending={subscribe.isPending} onClose={() => setReviewing(null)} onConfirm={(termsSha256) => subscribe.mutate({ planId: reviewing, termsSha256 })} />
        )}
        <div className="mt-4 space-y-1 text-xs text-muted-foreground">
          {!canManage && <p>Only owners, admins and billing members can change the plan.</p>}
          <p>Plans renew automatically until cancelled. Upgrading starts the new plan now and ends the current one once the new payment clears; the unused time on the current plan isn't credited automatically, and you keep the credits it added. To move to a cheaper plan, cancel and choose it after your current plan ends.</p>
          <p>Plan credits are added at the start of each month of your plan and expire when that month ends: unused plan credits don't roll over. Credits bought in packs never expire, and Studio uses the credits that expire soonest first. Prices are in US dollars; you pay on the payment provider's secure checkout, and you can cancel here at any time.</p>
        </div>
      </section>

      {history.length > 1 && (
        <section aria-labelledby="hist-h" className="mt-10">
          <h2 id="hist-h" className="mb-3 flex items-center gap-2 font-medium"><CalendarClock className="h-4 w-4" /> Plan history</h2>
          <ul className="divide-y divide-border rounded-xl border border-border text-sm">
            {history.map((s) => (
              <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 px-4 py-3">
                <span>{s.plan_name} · {formatMoney(s.amount_minor, s.currency)} per {per(s.interval)}</span>
                <span className="flex items-center gap-3 text-muted-foreground">
                  {s.started_at ? `${formatDate(s.started_at)}${s.ended_at ? ` – ${formatDate(s.ended_at)}` : ""}` : formatDate(s.created_date)} · {s.credited_months} month{s.credited_months === 1 ? "" : "s"} credited
                  <Badge className={STATUS[s.status]?.className}>{STATUS[s.status]?.label ?? s.status}</Badge>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {confirmCancel && current && (
        <Dialog open onOpenChange={(o) => !o && setConfirmCancel(false)}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2"><BadgeCheck className="h-5 w-5 text-primary" /> Cancel {current.plan_name}?</DialogTitle>
              <DialogDescription>
                It won't renew. Your plan stays active until {formatDate(current.confirmed_until)}, and credits for months already paid for are still added. Credits you have now stay in your balance.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter className="mt-4 gap-2">
              <Button variant="ghost" onClick={() => setConfirmCancel(false)}>Keep my plan</Button>
              <Button variant="destructive" disabled={cancel.isPending} onClick={() => cancel.mutate()}>{cancel.isPending ? "Cancelling…" : "Cancel plan"}</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}
