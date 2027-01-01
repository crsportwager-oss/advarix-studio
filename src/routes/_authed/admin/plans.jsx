import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, createFileRoute } from "@tanstack/react-router";
import { ArrowLeft, Pencil, Plus } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { AccountMenu } from "@/components/studio/AccountMenu";
import { AdvarixLogo } from "@/components/studio/Brand";
import { EmptyState, ErrorState, Loading, PageHeader, formatCredits, friendlyError } from "@/components/studio/parts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { useStaff } from "@/lib/useStaff";
import { MARGIN_TARGET, THIN_MARGIN, formatMoney, fullUseMargin, planMarginProblems, yearlyMargin } from "@/lib/billing";
import { planLiveChanges } from "@/lib/live-change";
import { yearlyRefund } from "@/lib/subscriptions";
import { LiveChangeReview } from "@/components/studio/LiveChangeReview";
import { MarginCell } from "@/components/studio/MarginCell";
import { PricingPresetButton } from "@/components/studio/PricingPresetButton";
import { savePlan } from "@/lib/plan-fns";
import { plansAdminQuery } from "@/lib/studio-queries";

export const Route = createFileRoute("/_authed/admin/plans")({
  head: () => ({ meta: [{ title: "Plans · Advarix Studio admin" }] }),
  component: PlansAdmin,
});

const PLAN_FIELD_LABELS = { status: "Status", monthly_price: "Monthly price", yearly_price: "Yearly price", included_credits: "Credits per month", yearly_enabled: "Yearly on sale", yearly_credits: "Yearly credits per month" };
const STATUS = { draft: "Draft", active: "On sale", retired: "Retired" };

function PlansAdmin() {
  const { can, pending: staffPending } = useStaff();
  const isAdmin = can("pricing.view");
  const { data, error, isPending, refetch } = useQuery({ ...plansAdminQuery, enabled: isAdmin });
  const [editing, setEditing] = useState(null);

  return (
    <div className="min-h-screen">
      <header className="flex items-center justify-between border-b border-border px-6 py-4"><AdvarixLogo /><AccountMenu /></header>
      <main id="main" tabIndex={-1} className="mx-auto max-w-5xl px-6 py-10">
        <Link to="/workspaces" className="mb-6 inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="h-4 w-4" /> Workspaces</Link>
        <PageHeader
          title="Plans"
          description="Subscription plans workspaces can choose. A plan can only go on sale if its price per credit keeps every model above its margin floor. Price changes apply to new subscriptions only."
          actions={isAdmin && <div className="flex flex-wrap gap-2"><PricingPresetButton /><Button onClick={() => setEditing({})}><Plus className="mr-1 h-4 w-4" /> New plan</Button></div>}
        />
        {staffPending ? <Loading /> : !isAdmin ? (
          <p className="rounded-xl border border-border bg-card p-6 text-sm text-muted-foreground">Only Advarix Studio administrators and finance staff can manage plans.</p>
        ) : isPending ? <Loading /> : error ? <ErrorState error={error} onRetry={refetch} /> : data.plans.length === 0 ? (
          <EmptyState icon={Plus} title="No plans yet" description="Create plans from confirmed costs. Drafts aren't shown to anyone." action={<Button onClick={() => setEditing({})}>New plan</Button>} />
        ) : (
          <div className="overflow-hidden rounded-xl border border-border">
            <table className="w-full text-sm">
              <thead className="bg-secondary/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th scope="col" className="px-4 py-3 font-medium">Plan</th>
                  <th scope="col" className="px-4 py-3 text-right font-medium">Credits / month</th>
                  <th scope="col" className="px-4 py-3 text-right font-medium">Monthly</th>
                  <th scope="col" className="px-4 py-3 text-right font-medium">Yearly</th>
                  <th scope="col" className="px-4 py-3 text-right font-medium"><abbr title="Monthly price: gross margin if every credit is used at its maximum cost, after card fees (target 60%)">Margin after fees</abbr></th>
                  <th scope="col" className="px-4 py-3 font-medium">Status</th>
                  <th scope="col" className="px-4 py-3"><span className="sr-only">Edit</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border tabular-nums">
                {data.plans.map((p) => (
                  <tr key={p.id}>
                    <td className="px-4 py-3 font-medium">{p.name}</td>
                    <td className="px-4 py-3 text-right">{formatCredits(p.included_credits)}</td>
                    <td className="px-4 py-3 text-right">{p.monthly_minor ? formatMoney(p.monthly_minor) : "—"}</td>
                    <td className="px-4 py-3 text-right">
                      {p.yearly_minor ? `${formatMoney(p.yearly_minor)}${p.yearly_saving ? ` (−${p.yearly_saving}%)` : ""}` : p.yearly_price ? <span className="text-muted-foreground">{formatMoney(Math.round(p.yearly_price * 100))} · off sale</span> : "—"}
                      {p.yearly_price > 0 && p.yearly_credits !== p.included_credits && <div className="text-xs text-muted-foreground">{formatCredits(p.yearly_credits)} credits / month</div>}
                    </td>
                    <td className="px-4 py-3 text-right">{p.monthly_minor ? <MarginCell value={fullUseMargin({ priceUsd: p.monthly_minor / 100, credits: p.included_credits, recurring: true })} /> : "—"}</td>
                    <td className="px-4 py-3"><Badge variant={p.status === "active" ? "default" : "secondary"}>{STATUS[p.status]}</Badge></td>
                    <td className="px-4 py-3 text-right"><Button size="icon" variant="ghost" aria-label={`Edit ${p.name}`} onClick={() => setEditing(p)}><Pencil className="h-4 w-4" /></Button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {isAdmin && !staffPending && <YearlyRefundCalculator />}
      </main>
      {editing && <PlanDialog plan={editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

const toNum = (v) => (v === "" || v == null ? null : Number(v));

/** Works out a yearly plan's refund under the document's rule; the refund itself is made at the payment provider. */
function YearlyRefundCalculator() {
  const [paid, setPaid] = useState("");
  const [months, setMonths] = useState("");
  const amountMinor = Math.round((toNum(paid) ?? 0) * 100);
  const credited = toNum(months);
  const ready = amountMinor > 0 && credited != null && credited >= 0 && credited <= 12;
  const r = ready ? yearlyRefund({ amountMinor, creditedMonths: credited }) : null;
  return (
    <section aria-labelledby="refund-h" className="mt-8 rounded-xl border border-border bg-card p-5">
      <h2 id="refund-h" className="font-medium">Yearly refund calculator</h2>
      <p className="mt-1 text-sm text-muted-foreground">Months whose plan credits were already added count as used, spent or not; the suggested refund covers the remaining months pro rata. Your refund terms decide whether a refund is given. Make the refund at the payment provider. Months not yet started never get their credits, so nothing needs taking back.</p>
      <div className="mt-4 grid gap-4 sm:grid-cols-3">
        <div className="space-y-2"><Label htmlFor="rf-paid">Yearly price paid (USD)</Label><Input id="rf-paid" type="number" min={0} step={0.01} value={paid} onChange={(e) => setPaid(e.target.value)} /></div>
        <div className="space-y-2"><Label htmlFor="rf-months">Months of credits added</Label><Input id="rf-months" type="number" min={0} max={12} step={1} value={months} onChange={(e) => setMonths(e.target.value)} /></div>
        <div className="space-y-1" aria-live="polite">
          <div className="text-sm text-muted-foreground">Suggested refund</div>
          <div className="text-2xl font-semibold tabular-nums">{r ? formatMoney(r.refundMinor) : "—"}</div>
          {r && <div className="text-xs text-muted-foreground">{r.unusedMonths} unused {r.unusedMonths === 1 ? "month" : "months"}; {formatMoney(r.keptMinor)} kept for {r.usedMonths} used</div>}
        </div>
      </div>
    </section>
  );
}

function PlanDialog({ plan, onClose }) {
  const [form, setForm] = useState({
    name: plan.name ?? "", description: plan.description ?? "", included_credits: plan.included_credits ?? "",
    monthly_price: plan.monthly_price ?? "", yearly_price: plan.yearly_price ?? "",
    yearly_enabled: plan.yearly_enabled ?? false, yearly_credits: plan.yearly_credits_set ?? "",
    yearly_margin: plan.yearly_margin_target ? String(Math.round(plan.yearly_margin_target * 100)) : "",
    features: (plan.features ?? []).join("\n"), status: plan.status ?? "draft", sort_order: plan.sort_order ?? 0,
  });
  const set = (k) => (v) => setForm((f) => ({ ...f, [k]: v }));
  const queryClient = useQueryClient();
  const [reviewing, setReviewing] = useState(false);
  const next = {
    name: form.name, description: form.description, included_credits: Number(form.included_credits),
    monthly_price: toNum(form.monthly_price), yearly_price: toNum(form.yearly_price),
    yearly_enabled: form.yearly_enabled && toNum(form.yearly_price) != null, yearly_credits: toNum(form.yearly_credits),
    yearly_margin_target: toNum(form.yearly_margin) == null ? null : toNum(form.yearly_margin) / 100,
    features: Object.fromEntries(form.features.split("\n").map((l) => l.trim()).filter(Boolean).slice(0, 12).map((l) => [l.slice(0, 120), true])),
    status: form.status, sort_order: Number(form.sort_order) || 0,
  };
  const changes = planLiveChanges(plan.id ? { ...plan, yearly_credits: plan.yearly_credits_set } : null, next);
  const yearly = next.included_credits > 0 ? yearlyMargin({ ...next, margin_target: plan.margin_target }) : null;
  const problems = next.included_credits > 0 ? planMarginProblems(next) : [];
  const save = useMutation({
    mutationFn: () => savePlan({ data: { planId: plan.id, plan: next, confirmed: changes.length > 0 } }),
    onSuccess: async () => { await queryClient.invalidateQueries({ queryKey: ["admin", "plans"] }); toast.success("Plan saved"); onClose(); },
    onError: (e) => toast.error(friendlyError(e)),
  });
  const credits = Number(form.included_credits);
  const m = toNum(form.monthly_price);
  const valid = form.name.trim() && Number.isInteger(credits) && credits > 0 && (m != null || toNum(form.yearly_price) != null);

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-lg">
        <form onSubmit={(e) => { e.preventDefault(); if (!valid) return; if (changes.length && !reviewing) setReviewing(true); else save.mutate(); }}>
          <DialogHeader>
            <DialogTitle>{plan.id ? "Edit plan" : "New plan"}</DialogTitle>
            <DialogDescription>Existing subscribers keep the price and credits they signed up with.</DialogDescription>
          </DialogHeader>
          {reviewing ? (
            <LiveChangeReview
              changes={changes}
              labels={PLAN_FIELD_LABELS}
              format={(f, v) => (v == null ? "—" : f === "status" ? STATUS[v] : f === "yearly_enabled" ? (v ? "On" : "Off") : f === "included_credits" || f === "yearly_credits" ? formatCredits(v) : `$${Number(v).toFixed(2)}`)}
              warning={problems.length ? `${problems.join(" ")} It can't go on sale like this.` : null}
              note="Existing subscribers keep the price and credits they signed up with."
            />
          ) : (
          <div className="mt-6 space-y-4">
            <div className="space-y-2"><Label htmlFor="pl-name">Name</Label><Input id="pl-name" maxLength={80} value={form.name} onChange={(e) => set("name")(e.target.value)} /></div>
            <div className="space-y-2"><Label htmlFor="pl-desc">Description</Label><Input id="pl-desc" maxLength={300} value={form.description} onChange={(e) => set("description")(e.target.value)} /></div>
            <div className="grid grid-cols-3 gap-4">
              <div className="space-y-2"><Label htmlFor="pl-credits">Credits / month</Label><Input id="pl-credits" type="number" min={1} step={1} value={form.included_credits} onChange={(e) => set("included_credits")(e.target.value)} /></div>
              <div className="space-y-2"><Label htmlFor="pl-m">Monthly (USD)</Label><Input id="pl-m" type="number" min={0.5} step={0.01} placeholder="Not sold" value={form.monthly_price} onChange={(e) => set("monthly_price")(e.target.value)} /></div>
              <div className="space-y-2"><Label htmlFor="pl-y">Yearly (USD)</Label><Input id="pl-y" type="number" min={0.5} step={0.01} placeholder="Not sold" value={form.yearly_price} onChange={(e) => set("yearly_price")(e.target.value)} /></div>
            </div>
            {valid && m && <p className="text-xs text-muted-foreground">${(m / credits).toFixed(4)} per credit monthly{toNum(form.yearly_price) ? `, $${(toNum(form.yearly_price) / 12 / (toNum(form.yearly_credits) || credits)).toFixed(4)} yearly` : ""}. Margin after fees if every credit is used: <MarginCell value={fullUseMargin({ priceUsd: m, credits, recurring: true })} /> (target {Math.round(MARGIN_TARGET * 100)}%).</p>}
            <fieldset className="space-y-3 rounded-lg border border-border p-4">
              <legend className="px-1 text-sm font-medium">Yearly billing</legend>
              <div className="flex items-center justify-between gap-4">
                <Label htmlFor="pl-y-on" className="font-normal">Sell the yearly price</Label>
                <Switch id="pl-y-on" checked={form.yearly_enabled} disabled={toNum(form.yearly_price) == null} onCheckedChange={set("yearly_enabled")} />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2"><Label htmlFor="pl-y-credits">Yearly credits / month</Label><Input id="pl-y-credits" type="number" min={1} step={1} placeholder={form.included_credits ? `Same (${form.included_credits})` : "Same as monthly"} value={form.yearly_credits} onChange={(e) => set("yearly_credits")(e.target.value)} /></div>
                <div className="space-y-2"><Label htmlFor="pl-y-margin">Yearly margin target (%)</Label><Input id="pl-y-margin" type="number" min={1} max={99} step={1} placeholder={`Same (${Math.round((plan.margin_target ?? MARGIN_TARGET) * 100)})`} value={form.yearly_margin} onChange={(e) => set("yearly_margin")(e.target.value)} /></div>
              </div>
              {yearly ? (
                <p className="text-xs text-muted-foreground">
                  Yearly margin after fees if every credit is used: <MarginCell value={yearly.margin} target={yearly.target} /> (target {Math.round(yearly.target * 100)}%).
                  {yearly.thin && <span className="text-destructive"> Less than {Math.round(THIN_MARGIN * 100)} points above target leaves almost nothing for storage, hosting and support: consider a smaller discount or fewer yearly credits.</span>}
                </p>
              ) : <p className="text-xs text-muted-foreground">Set a yearly price to see its margin. Yearly stays off sale until you switch it on.</p>}
            </fieldset>
            <div className="space-y-2"><Label htmlFor="pl-feat">Features, one per line</Label><Textarea id="pl-feat" rows={4} placeholder={"Priority queue\nBrand kits\nTeam budgets"} value={form.features} onChange={(e) => set("features")(e.target.value)} /></div>
            <p className="text-xs text-muted-foreground">Features are shown to buyers only. Make sure each one is actually available before listing it.</p>
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>Status</Label>
                <Select value={form.status} onValueChange={set("status")}>
                  <SelectTrigger aria-label="Status"><SelectValue /></SelectTrigger>
                  <SelectContent>{Object.entries(STATUS).map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="space-y-2"><Label htmlFor="pl-order">Display order</Label><Input id="pl-order" type="number" min={0} step={1} value={form.sort_order} onChange={(e) => set("sort_order")(e.target.value)} /></div>
            </div>
          </div>
          )}
          <DialogFooter className="mt-6">
            {reviewing ? <Button type="button" variant="ghost" onClick={() => setReviewing(false)}>Back</Button> : <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>}
            <Button type="submit" disabled={!valid || save.isPending}>{save.isPending ? "Saving…" : reviewing ? "Confirm change" : changes.length ? "Review change" : "Save plan"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
