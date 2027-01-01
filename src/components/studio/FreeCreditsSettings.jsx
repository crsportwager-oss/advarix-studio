import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Gift, Loader2 } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { ErrorState, Loading, formatCredits, friendlyError } from "@/components/studio/parts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { getFreeCredits, saveFreeCredits } from "@/lib/promo-fns";

const KEY = ["admin", "free-credits"];

/** Free introductory credits for new accounts (pricing v2.1, Section 5): amount, monthly budget, expiry. */
export function FreeCreditsSettings() {
  const queryClient = useQueryClient();
  const { data, error, isPending, refetch } = useQuery({ queryKey: KEY, queryFn: () => getFreeCredits() });
  const [draft, setDraft] = useState(null);
  useEffect(() => { if (data && !draft) setDraft({ enabled: data.enabled, credits: String(data.credits), budget: String(data.monthly_budget_credits), expires: data.expires_days ? String(data.expires_days) : "" }); }, [data, draft]);
  const save = useMutation({
    mutationFn: () => saveFreeCredits({ data: {
      enabled: draft.enabled, credits: Number(draft.credits), monthly_budget_credits: Number(draft.budget), expires_days: draft.expires ? Number(draft.expires) : null,
    } }),
    onSuccess: (r) => { queryClient.setQueryData(KEY, r); toast.success("Free credits saved"); },
    onError: (e) => toast.error(friendlyError(e)),
  });
  const budget = Number(draft?.budget) || 0;
  const credits = Number(draft?.credits) || 0;
  return (
    <section aria-labelledby="free-h" className="mt-10 rounded-xl border border-border p-5">
      <h2 id="free-h" className="flex items-center gap-2 font-medium"><Gift className="h-4 w-4" /> Free credits for new accounts</h2>
      <p className="mt-1 text-sm text-muted-foreground">Each person gets these once, in their first workspace, while this month's budget lasts. When the budget runs out, new accounts get none until next month and admins on ADMIN_ALERT_EMAILS are emailed.</p>
      {isPending || !draft ? <Loading /> : error ? <ErrorState error={error} onRetry={refetch} /> : (
        <form className="mt-4 grid gap-4 sm:grid-cols-2" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
          <div className="flex items-center gap-3 sm:col-span-2">
            <Switch id="free-on" checked={draft.enabled} onCheckedChange={(v) => setDraft({ ...draft, enabled: v })} />
            <Label htmlFor="free-on">Give free credits to new accounts</Label>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="free-credits">Credits per person</Label>
            <Input id="free-credits" type="number" min={1} max={10000} value={draft.credits} onChange={(e) => setDraft({ ...draft, credits: e.target.value })} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="free-budget">Monthly budget (credits)</Label>
            <Input id="free-budget" type="number" min={0} value={draft.budget} onChange={(e) => setDraft({ ...draft, budget: e.target.value })} aria-describedby="free-budget-help" />
            <p id="free-budget-help" className="text-xs text-muted-foreground">
              Up to ${(budget / 1000).toFixed(2)} of generation a month, enough for {credits ? Math.floor(budget / credits).toLocaleString("en-US") : 0} new accounts. Used this month: {formatCredits(data.used_this_month)}.
            </p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="free-expires">Expire after (days)</Label>
            <Input id="free-expires" type="number" min={1} placeholder="Never" value={draft.expires} onChange={(e) => setDraft({ ...draft, expires: e.target.value })} />
          </div>
          <div className="flex items-end">
            <Button type="submit" disabled={save.isPending}>{save.isPending && <Loader2 className="mr-1 h-4 w-4 animate-spin" />} Save free credits</Button>
          </div>
        </form>
      )}
    </section>
  );
}
