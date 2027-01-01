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
import { useStaff } from "@/lib/useStaff";
import { MARGIN_TARGET, formatMoney, fullUseMargin } from "@/lib/billing";
import { packLiveChanges } from "@/lib/live-change";
import { LiveChangeReview } from "@/components/studio/LiveChangeReview";
import { FreeCreditsSettings } from "@/components/studio/FreeCreditsSettings";
import { MarginCell } from "@/components/studio/MarginCell";
import { PricingPresetButton } from "@/components/studio/PricingPresetButton";
import { saveCreditPack } from "@/lib/billing-fns";
import { creditPacksAdminQuery } from "@/lib/studio-queries";

export const Route = createFileRoute("/_authed/admin/credit-packs")({
  head: () => ({ meta: [{ title: "Credit packs · Advarix Studio admin" }] }),
  component: CreditPacksAdmin,
});

const PACK_FIELD_LABELS = { status: "Status", price_minor: "Price", currency: "Currency", credits: "Credits" };
const STATUS = { draft: "Draft", active: "On sale", retired: "Retired" };

function CreditPacksAdmin() {
  const { can, pending: staffPending } = useStaff();
  const isAdmin = can("pricing.view");
  const { data, error, isPending, refetch } = useQuery({ ...creditPacksAdminQuery, enabled: isAdmin });
  const [editing, setEditing] = useState(null);

  return (
    <div className="min-h-screen">
      <header className="flex items-center justify-between border-b border-border px-6 py-4">
        <AdvarixLogo />
        <AccountMenu />
      </header>
      <main id="main" tabIndex={-1} className="mx-auto max-w-5xl px-6 py-10">
        <Link to="/workspaces" className="mb-6 inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="h-4 w-4" /> Workspaces</Link>
        <PageHeader
          title="Credit packs"
          description="What workspaces can buy. A pack can only go on sale if its price per credit keeps every model above its margin floor."
          actions={isAdmin && <div className="flex flex-wrap gap-2"><PricingPresetButton /><Button onClick={() => setEditing({})}><Plus className="mr-1 h-4 w-4" /> New pack</Button></div>}
        />
        {staffPending ? <Loading /> : !isAdmin ? (
          <p className="rounded-xl border border-border bg-card p-6 text-sm text-muted-foreground">Only Advarix Studio administrators and finance staff can manage credit packs.</p>
        ) : isPending ? <Loading /> : error ? <ErrorState error={error} onRetry={refetch} /> : data.packs.length === 0 ? (
          <EmptyState icon={Plus} title="No credit packs yet" description="Create the packs workspaces can buy. Set the price from confirmed costs; drafts aren't shown to anyone." action={<Button onClick={() => setEditing({})}>New pack</Button>} />
        ) : (
          <div className="overflow-hidden rounded-xl border border-border">
            <table className="w-full text-sm">
              <thead className="bg-secondary/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th scope="col" className="px-4 py-3 font-medium">Pack</th>
                  <th scope="col" className="px-4 py-3 text-right font-medium">Credits</th>
                  <th scope="col" className="px-4 py-3 text-right font-medium">Price</th>
                  <th scope="col" className="px-4 py-3 text-right font-medium">Per credit</th>
                  <th scope="col" className="px-4 py-3 text-right font-medium"><abbr title="Gross margin if every credit is used at its maximum cost, after card fees (target 60%)">Margin after fees</abbr></th>
                  <th scope="col" className="px-4 py-3 font-medium">Status</th>
                  <th scope="col" className="px-4 py-3"><span className="sr-only">Edit</span></th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border tabular-nums">
                {data.packs.map((p) => (
                  <tr key={p.id}>
                    <td className="px-4 py-3 font-medium">{p.name}</td>
                    <td className="px-4 py-3 text-right">{formatCredits(p.credits)}</td>
                    <td className="px-4 py-3 text-right">{formatMoney(p.price_minor, p.currency)}</td>
                    <td className="px-4 py-3 text-right text-muted-foreground">${(p.price_minor / 100 / p.credits).toFixed(4)}</td>
                    <td className="px-4 py-3 text-right"><MarginCell value={fullUseMargin({ priceUsd: p.price_minor / 100, credits: p.credits })} /></td>
                    <td className="px-4 py-3"><Badge variant={p.status === "active" ? "default" : "secondary"}>{STATUS[p.status]}</Badge></td>
                    <td className="px-4 py-3 text-right"><Button size="icon" variant="ghost" aria-label={`Edit ${p.name}`} onClick={() => setEditing(p)}><Pencil className="h-4 w-4" /></Button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {isAdmin && <FreeCreditsSettings />}
      </main>
      {editing && <PackDialog pack={editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function PackDialog({ pack, onClose }) {
  const [form, setForm] = useState({
    name: pack.name ?? "", description: pack.description ?? "", credits: pack.credits ?? "",
    price: pack.price_minor != null ? (pack.price_minor / 100).toFixed(2) : "", status: pack.status ?? "draft", sort_order: pack.sort_order ?? 0,
  });
  const set = (k) => (v) => setForm((f) => ({ ...f, [k]: v }));
  const queryClient = useQueryClient();
  const credits = Number(form.credits);
  const priceMinor = Math.round(Number(form.price) * 100);
  const [reviewing, setReviewing] = useState(false);
  const next = { name: form.name, description: form.description, credits, price_minor: priceMinor, currency: "usd", status: form.status, sort_order: Number(form.sort_order) || 0 };
  const changes = packLiveChanges(pack.id ? pack : null, next);
  const margin = credits > 0 && priceMinor > 0 ? fullUseMargin({ priceUsd: priceMinor / 100, credits }) : null;
  const save = useMutation({
    mutationFn: () => saveCreditPack({ data: { packId: pack.id, pack: next, confirmed: changes.length > 0 } }),
    onSuccess: async () => { await queryClient.invalidateQueries({ queryKey: ["admin", "credit-packs"] }); toast.success("Pack saved"); onClose(); },
    onError: (e) => toast.error(friendlyError(e)),
  });
  const valid = form.name.trim() && Number.isInteger(credits) && credits > 0 && priceMinor >= 50;

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <form onSubmit={(e) => { e.preventDefault(); if (!valid) return; if (changes.length && !reviewing) setReviewing(true); else save.mutate(); }}>
          <DialogHeader>
            <DialogTitle>{pack.id ? "Edit pack" : "New pack"}</DialogTitle>
            <DialogDescription>Changes apply to new purchases only. Past purchases keep what was paid.</DialogDescription>
          </DialogHeader>
          {reviewing ? (
            <LiveChangeReview
              changes={changes}
              labels={PACK_FIELD_LABELS}
              format={(f, v) => (v == null ? "—" : f === "price_minor" ? formatMoney(v, "usd") : f === "status" ? STATUS[v] : f === "credits" ? formatCredits(v) : String(v).toUpperCase())}
              warning={margin != null && margin < MARGIN_TARGET ? `Margin after fees would be ${Math.floor(margin * 100)}%, below the ${Math.round(MARGIN_TARGET * 100)}% target: it can't go on sale like this.` : null}
              note="Past purchases keep what was paid."
            />
          ) : (
          <div className="mt-6 space-y-4">
            <div className="space-y-2"><Label htmlFor="pk-name">Name</Label><Input id="pk-name" maxLength={80} value={form.name} onChange={(e) => set("name")(e.target.value)} /></div>
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2"><Label htmlFor="pk-credits">Credits</Label><Input id="pk-credits" type="number" min={1} step={1} value={form.credits} onChange={(e) => set("credits")(e.target.value)} /></div>
              <div className="space-y-2"><Label htmlFor="pk-price">Price (USD)</Label><Input id="pk-price" type="number" min={0.5} step={0.01} value={form.price} onChange={(e) => set("price")(e.target.value)} /></div>
            </div>
            {valid && <p className="text-xs text-muted-foreground">${(priceMinor / 100 / credits).toFixed(4)} per credit. Margin after fees if every credit is used: <MarginCell value={margin} /> (target {Math.round(MARGIN_TARGET * 100)}%).</p>}
            <div className="space-y-2"><Label htmlFor="pk-desc">Description</Label><Input id="pk-desc" maxLength={300} value={form.description} onChange={(e) => set("description")(e.target.value)} /></div>
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>Status</Label>
                <Select value={form.status} onValueChange={set("status")}>
                  <SelectTrigger aria-label="Status"><SelectValue /></SelectTrigger>
                  <SelectContent>{Object.entries(STATUS).map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="space-y-2"><Label htmlFor="pk-order">Display order</Label><Input id="pk-order" type="number" min={0} step={1} value={form.sort_order} onChange={(e) => set("sort_order")(e.target.value)} /></div>
            </div>
          </div>
          )}
          <DialogFooter className="mt-6">
            {reviewing ? <Button type="button" variant="ghost" onClick={() => setReviewing(false)}>Back</Button> : <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>}
            <Button type="submit" disabled={!valid || save.isPending}>{save.isPending ? "Saving…" : reviewing ? "Confirm change" : changes.length ? "Review change" : "Save pack"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
