// Ads tab, Meta card: send a ready ad to the connected Meta ad account as a paused campaign, and see
// past sends. Owners and admins only, since a send sets a daily budget.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ExternalLink, Loader2, Send } from "lucide-react";
import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { toast } from "sonner";
import { metaQuery } from "@/components/studio/MetaConnection";
import { formatDate, friendlyError } from "@/components/studio/parts";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { publishAdToMeta } from "@/lib/meta-fns";
import { CURRENCY_UNITS } from "@/lib/providers/meta-ads";

const money = (minor, currency) => {
  const units = CURRENCY_UNITS[currency] ?? 100;
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(minor / units);
  } catch {
    return `${minor / units} ${currency}`;
  }
};

export function MetaSend({ tenantId, ad, ready, dirty, hasImage }) {
  const qc = useQueryClient();
  const q = useQuery(metaQuery(tenantId, ad?.id ?? null));
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ budget: "20", countries: "CA", ok: false });
  const send = useMutation({
    mutationFn: () => publishAdToMeta({ data: {
      tenantId, adId: ad.id, dailyBudget: Number(form.budget),
      countries: form.countries.split(/[\s,]+/).map((c) => c.trim().toUpperCase()).filter(Boolean), notSpecialCategory: form.ok,
    } }),
    onSuccess: async (r) => {
      await qc.invalidateQueries({ queryKey: ["ws", tenantId, "meta"] });
      if (r.publish.status === "paused") { setOpen(false); toast.success(`Sent to Meta, paused: ${r.publish.ad_count} ad${r.publish.ad_count === 1 ? "" : "s"}. Turn it on in Ads Manager when you're ready.`); }
      else toast.error(r.publish.error_message ?? "Sending to Meta failed.");
    },
    onError: (e) => toast.error(friendlyError(e)),
  });
  if (!q.data || !ad) return null;
  const { configured, connection: conn, canManage, publishes } = q.data;
  if (!configured) return null;
  const linked = conn && conn.adAccount && conn.page && !conn.expired;

  return (
    <div className="space-y-2 border-t border-border pt-2">
      {!linked ? (
        <p className="text-xs text-muted-foreground">
          To send this ad to Meta, {canManage ? <Link to="/w/$tenantId/settings" params={{ tenantId }} className="underline">connect a Meta ad account in Settings</Link> : "an owner or admin needs to connect a Meta ad account"}.
        </p>
      ) : canManage ? (
        <>
          <Button size="sm" className="w-full" disabled={!ready || dirty || !hasImage} onClick={() => setOpen(true)}>
            <Send className="h-4 w-4" />Send to Meta, paused
          </Button>
          {!hasImage && ready && <p className="text-xs text-muted-foreground">Sending takes images for now; videos are coming next.</p>}
        </>
      ) : <p className="text-xs text-muted-foreground">Owners and admins can send this ad to Meta.</p>}

      {publishes.length > 0 && (
        <ul className="space-y-1 text-xs">
          {publishes.slice(0, 5).map((p) => (
            <li key={p.id} className="text-muted-foreground">
              {p.status === "paused" ? (
                <>Sent {formatDate(p.finished_at ?? p.created_date)}: {p.ad_count} ad{p.ad_count === 1 ? "" : "s"}, {money(p.daily_budget_minor, p.currency)}/day, paused.{" "}
                  {p.ads_manager_url && <a href={p.ads_manager_url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-0.5 underline">Open in Ads Manager<ExternalLink className="h-3 w-3" aria-hidden="true" /></a>}</>
              ) : p.status === "failed" ? (
                <span className="text-destructive">Failed {formatDate(p.finished_at ?? p.created_date)}: {p.error_message}{p.cleaned_up === false ? " Part of it may still be in Ads Manager; check and delete it there." : ""}</span>
              ) : <span>Sending…</span>}
            </li>
          ))}
        </ul>
      )}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Send "{ad.name}" to Meta</DialogTitle>
            <DialogDescription>
              Studio creates a campaign, an ad set and one ad per image in {linked ? `${conn.adAccount.name}, for ${conn.page.name}` : "your ad account"}. Everything arrives <strong>paused</strong>: nothing runs or spends until you turn it on in Meta Ads Manager.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="meta-budget">Daily budget ({conn?.adAccount?.currency})</Label>
                <Input id="meta-budget" type="number" min="1" step="1" inputMode="decimal" value={form.budget} onChange={(e) => setForm((f) => ({ ...f, budget: e.target.value }))} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="meta-countries">Countries</Label>
                <Input id="meta-countries" value={form.countries} maxLength={80} onChange={(e) => setForm((f) => ({ ...f, countries: e.target.value }))} aria-describedby="meta-countries-hint" />
                <p id="meta-countries-hint" className="text-xs text-muted-foreground">Two-letter codes, such as CA, US</p>
              </div>
            </div>
            <p className="text-xs text-muted-foreground">Set to people 18 and over in those countries, optimised for link clicks. You can change any of it in Ads Manager before turning it on. Meta charges your ad account, not Studio credits.</p>
            <label className="flex items-start gap-2 text-sm">
              <Checkbox checked={form.ok} onCheckedChange={(v) => setForm((f) => ({ ...f, ok: Boolean(v) }))} className="mt-0.5" />
              <span>This ad isn't about credit, jobs, housing, or social issues, elections or politics.</span>
            </label>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
            <Button onClick={() => send.mutate()} disabled={send.isPending || !form.ok || !(Number(form.budget) >= 1) || !form.countries.trim()}>
              {send.isPending && <Loader2 className="h-4 w-4 animate-spin" />}Send, paused
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
