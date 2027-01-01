// Ads tab, Google Ads card: send a ready ad to the connected Google Ads account as a paused Display
// campaign, and see past sends. Owners and admins only, since a send sets a daily budget.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ExternalLink, Loader2, Send } from "lucide-react";
import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { toast } from "sonner";
import { googleQuery } from "@/components/studio/GoogleConnection";
import { formatDate, friendlyError } from "@/components/studio/parts";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { publishAdToGoogle } from "@/lib/google-fns";
import { CURRENCY_UNITS } from "@/lib/providers/meta-ads";

const money = (minor, currency) => {
  const units = CURRENCY_UNITS[currency] ?? 100;
  try {
    return new Intl.NumberFormat("en-US", { style: "currency", currency }).format(minor / units);
  } catch {
    return `${minor / units} ${currency}`;
  }
};

export function GoogleSend({ tenantId, ad, ready, dirty, hasFile }) {
  const qc = useQueryClient();
  const q = useQuery(googleQuery(tenantId, ad?.id ?? null));
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ budget: "20", cpc: "1", countries: "CA", ok: false });
  const send = useMutation({
    mutationFn: () => publishAdToGoogle({ data: {
      tenantId, adId: ad.id, dailyBudget: Number(form.budget), maxCpc: Number(form.cpc),
      countries: form.countries.split(/[\s,]+/).map((c) => c.trim().toUpperCase()).filter(Boolean), notEuPolitical: form.ok,
    } }),
    onSuccess: async (r) => {
      await qc.invalidateQueries({ queryKey: ["ws", tenantId, "google"] });
      if (r.publish.status === "paused") { setOpen(false); toast.success(`Sent to Google Ads, paused, in account ${r.publish.account}. Turn it on in Google Ads when you're ready.`); }
      else toast.error(r.publish.error_message ?? "Sending to Google Ads failed.");
    },
    onError: (e) => toast.error(friendlyError(e)),
  });
  if (!q.data || !ad) return null;
  const { configured, connection: conn, canManage, publishes } = q.data;
  if (!configured) return null;
  const linked = Boolean(conn?.adAccount) && !conn.needsReconnect;
  const currency = conn?.adAccount?.currency ?? "";

  return (
    <div className="space-y-2 border-t border-border pt-2">
      {conn?.needsReconnect ? (
        <p className="text-xs text-destructive">
          Google Ads refused Studio's access. To send this ad to Google Ads, {canManage ? <Link to="/w/$tenantId/settings" params={{ tenantId }} className="underline">connect again in Settings</Link> : "an owner or admin needs to connect again in Settings"}.
        </p>
      ) : !linked ? (
        <p className="text-xs text-muted-foreground">
          To send this ad to Google Ads, {canManage ? <Link to="/w/$tenantId/settings" params={{ tenantId }} className="underline">connect a Google Ads account in Settings</Link> : "an owner or admin needs to connect a Google Ads account"}.
        </p>
      ) : canManage ? (
        <Button size="sm" className="w-full" disabled={!ready || dirty || !hasFile || publishes.some((p) => p.status === "sending")} onClick={() => setOpen(true)}>
          <Send className="h-4 w-4" />Send to Google Ads, paused
        </Button>
      ) : <p className="text-xs text-muted-foreground">Owners and admins can send this ad to Google Ads.</p>}

      {publishes.length > 0 && (
        <ul className="space-y-1 text-xs">
          {publishes.slice(0, 5).map((p) => (
            <li key={p.id} className="text-muted-foreground">
              {p.status === "paused" ? (
                <>Sent {formatDate(p.finished_at ?? p.created_date)} to {p.account}: {money(p.daily_budget_minor, p.currency)}/day, paused.{" "}
                  <a href={p.google_ads_url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-0.5 underline">Open Google Ads<ExternalLink className="h-3 w-3" aria-hidden="true" /></a></>
              ) : p.status === "failed" ? (
                <span className="text-destructive">Failed {formatDate(p.finished_at ?? p.created_date)}: {p.error_message}</span>
              ) : (
                <span className="inline-flex items-center gap-1"><Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />Sending…</span>
              )}
            </li>
          ))}
        </ul>
      )}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Send "{ad.name}" to Google Ads</DialogTitle>
            <DialogDescription>
              Studio creates a Display campaign, an ad group and one responsive display ad in {linked ? `${conn.adAccount.name} (${conn.adAccount.label})` : "your account"}, in one step: it all arrives or none of it does. Everything is <strong>paused</strong>: nothing runs or spends until you turn it on in Google Ads.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-3">
              <div className="space-y-1.5">
                <Label htmlFor="google-budget">Daily budget ({currency})</Label>
                <Input id="google-budget" type="number" min="1" step="1" inputMode="decimal" value={form.budget} onChange={(e) => setForm((f) => ({ ...f, budget: e.target.value }))} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="google-cpc">Most per click ({currency})</Label>
                <Input id="google-cpc" type="number" min="0.01" step="0.01" inputMode="decimal" value={form.cpc} onChange={(e) => setForm((f) => ({ ...f, cpc: e.target.value }))} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="google-countries">Countries</Label>
                <Input id="google-countries" value={form.countries} maxLength={80} onChange={(e) => setForm((f) => ({ ...f, countries: e.target.value }))} aria-describedby="google-countries-hint" />
                <p id="google-countries-hint" className="text-xs text-muted-foreground">Two-letter codes, such as CA, US</p>
              </div>
            </div>
            <p className="text-xs text-muted-foreground">Bidding is manual: you pay at most the amount per click you set. The ad uses the chosen landscape and square images, headline, long headline, description and business name. You can change any of it in Google Ads before turning it on. Google charges your Google Ads account, not Studio credits.</p>
            <label className="flex items-start gap-2 text-sm">
              <Checkbox checked={form.ok} onCheckedChange={(v) => setForm((f) => ({ ...f, ok: Boolean(v) }))} className="mt-0.5" />
              <span>This ad isn't political advertising aimed at the European Union. (Google asks every campaign to declare this.)</span>
            </label>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
            <Button onClick={() => send.mutate()} disabled={send.isPending || !form.ok || !(Number(form.budget) >= 1) || !(Number(form.cpc) > 0) || !form.countries.trim()}>
              {send.isPending && <Loader2 className="h-4 w-4 animate-spin" />}Send, paused
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
