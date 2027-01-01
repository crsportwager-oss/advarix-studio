import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, CreditCard, Loader2, Receipt } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { ErrorState, Loading, formatCredits, formatDate, friendlyError } from "@/components/studio/parts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { formatMoney } from "@/lib/billing";
import { confirmCreditPurchase, getPackTerms, startCreditPurchase } from "@/lib/billing-fns";
import { CheckoutReview } from "@/components/studio/CheckoutReview";
import { billingQuery } from "@/lib/studio-queries";
import { TAX_DISCLOSURE } from "@/lib/tax";
import { cn } from "@/lib/utils";

const STATUS = {
  paid: { label: "Paid", className: "bg-primary/15 text-primary hover:bg-primary/15" },
  pending: { label: "Processing", className: "bg-amber-500/15 text-amber-400 hover:bg-amber-500/15" },
  started: { label: "Not finished", className: "bg-secondary text-muted-foreground hover:bg-secondary" },
  canceled: { label: "Cancelled", className: "bg-secondary text-muted-foreground hover:bg-secondary" },
  failed: { label: "Failed", className: "bg-destructive/15 text-destructive hover:bg-destructive/15" },
  refunded: { label: "Refunded", className: "bg-secondary text-muted-foreground hover:bg-secondary" },
};

/**
 * Credit packs for sale and this workspace's purchases. `returnedPurchase` is the purchase id the
 * checkout sent the buyer back with; it's confirmed with the server, retrying while the payment processes.
 */
export function BuyCredits({ tenantId, connected, returnedPurchase, onReturnHandled }) {
  const { data, error, isPending, refetch } = useQuery(billingQuery(tenantId));
  const queryClient = useQueryClient();
  const [confirming, setConfirming] = useState(Boolean(returnedPurchase));
  const handled = useRef(false);

  const [reviewing, setReviewing] = useState(null);
  const buy = useMutation({
    mutationFn: ({ packId, termsSha256 }) => startCreditPurchase({ data: { tenantId, packId, termsSha256 } }),
    onSuccess: ({ url }) => { window.location.assign(url); },
    onError: (e) => toast.error(friendlyError(e)),
  });

  useEffect(() => {
    if (!returnedPurchase || handled.current) return;
    handled.current = true;
    let cancelled = false;
    (async () => {
      for (let attempt = 0; attempt < 8 && !cancelled; attempt += 1) {
        try {
          const { purchase } = await confirmCreditPurchase({ data: { tenantId, purchaseId: returnedPurchase } });
          if (purchase.status === "paid") {
            toast.success(`Payment received. ${formatCredits(purchase.credits)} credits added.`);
            break;
          }
          if (["failed", "canceled", "refunded"].includes(purchase.status)) {
            toast.error("The payment didn't go through. You weren't charged.");
            break;
          }
          if (attempt === 7) toast.message("Your payment is still processing. Credits are added automatically once it clears; check back here shortly.");
        } catch (e) {
          toast.error(friendlyError(e));
          break;
        }
        await new Promise((r) => setTimeout(r, 2500));
      }
      if (cancelled) return;
      setConfirming(false);
      await Promise.all(["billing", "credits"].map((k) => queryClient.invalidateQueries({ queryKey: ["ws", tenantId, k] })));
      onReturnHandled?.();
    })();
    return () => { cancelled = true; };
  }, [returnedPurchase, tenantId, queryClient, onReturnHandled]);

  if (isPending) return <Loading />;
  if (error) return <ErrorState error={error} onRetry={refetch} />;
  const { packs, purchases, canBuy } = data;

  return (
    <div className="space-y-8">
      <section aria-labelledby="buy-h">
        <div className="mb-3 flex items-end justify-between gap-3">
          <h2 id="buy-h" className="font-medium">Buy credits</h2>
          <p className="text-xs text-muted-foreground">One-time payment · credits don't expire · secure checkout by our payment provider</p>
        </div>
        {confirming && (
          <div className="mb-4 flex items-center gap-3 rounded-xl border border-primary/40 bg-primary/5 p-4 text-sm" role="status">
            <Loader2 className="h-4 w-4 animate-spin text-primary" /> Confirming your payment with the payment provider…
          </div>
        )}
        {packs.length === 0 ? (
          <p className="rounded-xl border border-dashed border-border py-10 text-center text-sm text-muted-foreground">No credit packs are on sale yet.</p>
        ) : (
          <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {packs.map((p, i) => {
              const best = packs.length > 1 && i === packs.length - 1;
              return (
                <li key={p.id} className={cn("flex flex-col rounded-2xl border bg-card p-5", best ? "border-primary/60" : "border-border")}>
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="font-medium">{p.name}</h3>
                    {best && <Badge className="bg-primary/15 text-primary hover:bg-primary/15">Best value</Badge>}
                  </div>
                  <p className="mt-3 text-3xl font-semibold tabular-nums">{formatCredits(p.credits)}<span className="ml-1 text-sm font-normal text-muted-foreground">credits</span></p>
                  <p className="mt-1 text-sm text-muted-foreground">{formatMoney(p.price_minor, p.currency)} · {formatMoney((p.price_minor / p.credits) * 100, p.currency).replace(/\.00$/, "")} per 100 credits</p>
                  {p.description && <p className="mt-3 text-sm text-muted-foreground">{p.description}</p>}
                  <Button className="mt-5" variant={best ? "default" : "outline"} disabled={!canBuy || !connected || buy.isPending || confirming} onClick={() => setReviewing(p.id)}>
                    {buy.isPending && buy.variables?.packId === p.id ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <CreditCard className="mr-1 h-4 w-4" />}
                    Buy for {formatMoney(p.price_minor, p.currency)}
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
        {!canBuy && <p className="mt-3 text-xs text-muted-foreground">Only owners, admins and billing members can buy credits.</p>}
        {canBuy && !connected && packs.length > 0 && <p className="mt-3 text-xs text-muted-foreground">Buying is switched off until billing is connected.</p>}
        {reviewing && (
          <CheckoutReview queryKey={["ws", tenantId, "pack-terms", reviewing]} load={() => getPackTerms({ data: { tenantId, packId: reviewing } })}
            pending={buy.isPending} onClose={() => setReviewing(null)} onConfirm={(termsSha256) => buy.mutate({ packId: reviewing, termsSha256 })} />
        )}
        <p className="mt-3 text-xs text-muted-foreground">Prices are in US dollars. {TAX_DISCLOSURE} Your card details go only to the payment provider, never to Advarix.</p>
      </section>

      {canBuy && (
        <section aria-labelledby="pur-h">
          <h2 id="pur-h" className="mb-3 flex items-center gap-2 font-medium"><Receipt className="h-4 w-4" /> Purchases</h2>
          {purchases.length === 0 ? (
            <p className="rounded-xl border border-dashed border-border py-8 text-center text-sm text-muted-foreground">No purchases yet.</p>
          ) : (
            <div className="overflow-hidden rounded-xl border border-border">
              <table className="w-full text-sm">
                <thead className="bg-secondary/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                  <tr>
                    <th scope="col" className="px-4 py-3 font-medium">Date</th>
                    <th scope="col" className="px-4 py-3 font-medium">Pack</th>
                    <th scope="col" className="px-4 py-3 text-right font-medium">Credits</th>
                    <th scope="col" className="px-4 py-3 text-right font-medium">Amount</th>
                    <th scope="col" className="px-4 py-3 font-medium">Status</th>
                    <th scope="col" className="hidden px-4 py-3 font-medium md:table-cell">Bought by</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border tabular-nums">
                  {purchases.map((p) => (
                    <tr key={p.id}>
                      <td className="px-4 py-3 text-muted-foreground">{formatDate(p.created_date)}</td>
                      <td className="px-4 py-3">{p.pack_name}</td>
                      <td className="px-4 py-3 text-right">{formatCredits(p.credits)}</td>
                      <td className="px-4 py-3 text-right">{formatMoney(p.amount_minor, p.currency)}</td>
                      <td className="px-4 py-3">
                        <Badge className={STATUS[p.status]?.className}>{STATUS[p.status]?.label ?? p.status}</Badge>
                        {p.credited_at && <CheckCircle2 className="ml-1.5 inline h-3.5 w-3.5 text-primary" aria-label="Credits added" />}
                      </td>
                      <td className="hidden px-4 py-3 text-muted-foreground md:table-cell">{p.buyer_email}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <p className="mt-2 text-xs text-muted-foreground">Receipts are emailed by the payment provider to the address used at checkout. The terms you agreed to are listed under Your account, Legal.</p>
        </section>
      )}
    </div>
  );
}
