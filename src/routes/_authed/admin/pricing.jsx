import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, createFileRoute } from "@tanstack/react-router";
import { AlertTriangle, ArrowLeft, CalendarClock, History, Pencil } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { AccountMenu } from "@/components/studio/AccountMenu";
import { AdvarixLogo } from "@/components/studio/Brand";
import { LiveChangeReview } from "@/components/studio/LiveChangeReview";
import { MarginCell } from "@/components/studio/MarginCell";
import { ErrorState, Loading, PageHeader, formatCredits, formatDate, friendlyError } from "@/components/studio/parts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { priceLiveChanges } from "@/lib/live-change";
import { DEFAULT_ALLOWANCE, DEFAULT_MARGIN, projectPrice, usd } from "@/lib/pricing-admin";
import { getModelPriceHistory, getPricingCentre, rollbackModelPrice, saveModelPrice } from "@/lib/pricing-admin-fns";
import { listAdminAudit } from "@/lib/staff-fns";
import { ROLE_LABELS } from "@/lib/staff";
import { useStaff } from "@/lib/useStaff";

export const Route = createFileRoute("/_authed/admin/pricing")({
  head: () => ({ meta: [{ title: "Model prices · Advarix Studio admin" }] }),
  component: PricingCentre,
});

const KEY = ["admin", "pricing"];
const ALERT_TEXT = {
  retiring: (a) => `retires on ${formatDate(a.date)}`,
  retired: (a) => `passed its retirement date (${formatDate(a.date)}) and can't be used`,
  unverified: (a) => (a.date ? `price last checked ${formatDate(a.date)}; check it again` : "price never checked against the provider's page"),
};
const FIELD_LABELS = { status: "Available", credits_per_unit: "Credits per unit", min_credits: "Minimum credits per job" };

function PricingCentre() {
  const { can, pending } = useStaff();
  const allowed = can("pricing.view");
  const { data, error, isPending, refetch } = useQuery({ queryKey: KEY, queryFn: () => getPricingCentre(), enabled: allowed });
  const [editing, setEditing] = useState(null);
  const [history, setHistory] = useState(null);
  const labelOf = (id) => data?.models.find((m) => m.id === id)?.label ?? id;

  return (
    <div className="min-h-screen">
      <header className="flex items-center justify-between border-b border-border px-6 py-4"><AdvarixLogo /><AccountMenu /></header>
      <main id="main" tabIndex={-1} className="mx-auto max-w-6xl px-6 py-10">
        <Link to="/workspaces" className="mb-6 inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="h-4 w-4" /> Workspaces</Link>
        <PageHeader
          title="Model prices"
          description="What each AI model costs Studio and what customers are charged in credits. Changes apply to new jobs at once, or from a date you choose; approved jobs keep their price. Every change is kept, so any earlier price can be brought back."
        />
        {pending ? <Loading /> : !allowed ? (
          <p className="rounded-xl border border-border bg-card p-6 text-sm text-muted-foreground">Only Advarix Studio administrators and finance staff can manage model prices.</p>
        ) : isPending ? <Loading /> : error ? <ErrorState error={error} onRetry={refetch} /> : !data.connected ? (
          <p className="rounded-xl border border-border bg-card p-6 text-sm text-muted-foreground">Billing isn't connected yet, so model prices can't be read. Connect the credit ledger first (Admin &gt; Setup status).</p>
        ) : (
          <div className="space-y-8">
            <p className="text-sm text-muted-foreground">
              {data.lowestMicros
                ? <>Margins use the lowest price a customer pays per credit: <strong className="text-foreground">{usd(data.lowestMicros)}</strong>, from your plans and packs on sale (drafts count while nothing is on sale).</>
                : "Add a plan or credit pack first: margins are worked out from the lowest price a customer pays per credit."}
            </p>
            {data.alerts.length > 0 && (
              <section aria-labelledby="alerts-h" className="rounded-xl border border-border p-4">
                <h2 id="alerts-h" className="mb-2 flex items-center gap-2 font-medium"><AlertTriangle className="h-4 w-4 text-destructive" aria-hidden /> Needs checking</h2>
                <ul className="space-y-1 text-sm">
                  {data.alerts.map((a) => <li key={`${a.provider_model_id}-${a.kind}`}><strong>{labelOf(a.provider_model_id)}</strong> {ALERT_TEXT[a.kind](a)}{a.replacement_model_id ? `; replacement: ${labelOf(a.replacement_model_id)}` : ""}.</li>)}
                </ul>
              </section>
            )}
            <div className="overflow-x-auto rounded-xl border border-border">
              <table className="w-full text-sm">
                <thead className="bg-secondary/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                  <tr>
                    <th scope="col" className="px-4 py-3 font-medium">Model</th>
                    <th scope="col" className="px-4 py-3 text-right font-medium">Cost per unit</th>
                    <th scope="col" className="px-4 py-3 text-right font-medium">Credits per unit</th>
                    <th scope="col" className="px-4 py-3 text-right font-medium"><abbr title="Gross margin per unit at the lowest price a customer pays per credit">Margin</abbr></th>
                    <th scope="col" className="px-4 py-3 font-medium">Status</th>
                    <th scope="col" className="px-4 py-3 font-medium">Checked</th>
                    <th scope="col" className="px-4 py-3"><span className="sr-only">Actions</span></th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border tabular-nums">
                  {data.models.map((m) => (
                    <tr key={m.id}>
                      <td className="px-4 py-3">
                        <div className="font-medium">{m.label}</div>
                        <div className="text-xs text-muted-foreground">{m.current?.provider ? `${m.current.provider}${m.current.model_name ? ` · ${m.current.model_name}` : ""} · ` : ""}per {m.unit_label}</div>
                        {m.scheduled.map((s) => <div key={s.id} className="mt-1 flex items-center gap-1 text-xs text-primary"><CalendarClock className="h-3 w-3" aria-hidden /> {formatCredits(s.credits_per_unit)} credits{s.status === "inactive" ? ", switched off," : ""} from {formatDate(s.effective_from)}</div>)}
                      </td>
                      <td className="px-4 py-3 text-right">{m.current ? usd(m.current.cost_micros) : "—"}</td>
                      <td className="px-4 py-3 text-right">{m.current ? formatCredits(m.current.credits_per_unit) : "Not priced"}</td>
                      <td className="px-4 py-3 text-right">{m.current ? <MarginCell value={m.margin} /> : "—"}</td>
                      <td className="px-4 py-3"><Badge variant={m.current?.status === "active" ? "default" : "secondary"}>{!m.current ? "Not priced" : m.current.status === "active" ? "On" : "Off"}</Badge></td>
                      <td className="px-4 py-3 text-muted-foreground">{m.current?.verified_at ? formatDate(m.current.verified_at) : "Never"}</td>
                      <td className="whitespace-nowrap px-4 py-3 text-right">
                        {m.current && <Button size="icon" variant="ghost" aria-label={`Price history for ${m.label}`} onClick={() => setHistory(m)}><History className="h-4 w-4" /></Button>}
                        {data.canEdit && <Button size="icon" variant="ghost" aria-label={`Change the price of ${m.label}`} onClick={() => setEditing(m)}><Pencil className="h-4 w-4" /></Button>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <AdminHistory labelOf={labelOf} />
          </div>
        )}
      </main>
      {editing && <PriceDialog model={editing} lowestMicros={data.lowestMicros} onClose={() => setEditing(null)} />}
      {history && <HistoryDialog model={history} canEdit={data.canEdit} onClose={() => setHistory(null)} />}
    </div>
  );
}

const toLocalInput = (iso) => (iso ? new Date(iso).toISOString().slice(0, 10) : "");

function PriceDialog({ model, lowestMicros, onClose }) {
  const c = model.current;
  const [form, setForm] = useState({
    cost: c ? String(c.cost_micros / 1e6) : "", credits: c ? String(c.credits_per_unit) : "", useFormula: !c,
    minCredits: String(c?.min_credits ?? 0), margin: String(Math.round((c?.margin_target ?? DEFAULT_MARGIN) * 100)),
    on: c ? c.status === "active" : true, sourceUrl: c?.source_url ?? "", verifiedNow: false, retiresAt: toLocalInput(c?.retires_at),
    note: "", when: "now", from: "",
  });
  const [reviewing, setReviewing] = useState(false);
  const set = (k) => (v) => setForm((f) => ({ ...f, [k]: v }));
  const queryClient = useQueryClient();
  const costMicros = Math.round(Number(form.cost) * 1e6);
  const credits = form.useFormula ? null : Number(form.credits);
  const marginTarget = Number(form.margin) / 100;
  const proj = projectPrice({ costMicros, credits, allowance: c?.allowance ?? DEFAULT_ALLOWANCE, marginTarget, unit: model.unit, lowestMicros });
  const next = { status: form.on ? "active" : "inactive", credits_per_unit: proj.credits, min_credits: Number(form.minCredits) || 0 };
  const changes = priceLiveChanges(c, next);
  const fromIso = form.when === "later" && form.from ? new Date(form.from).toISOString() : null;
  const valid = form.cost !== "" && costMicros >= 0 && (form.useFormula || (Number.isInteger(credits) && credits > 0)) && marginTarget > 0 && marginTarget < 1
    && (form.when === "now" || (fromIso && Date.parse(fromIso) > Date.now())) && (!form.sourceUrl || /^https:\/\/\S+$/.test(form.sourceUrl));
  const save = useMutation({
    mutationFn: () => saveModelPrice({ data: {
      modelId: model.id, unit: model.unit, costMicros, credits, allowance: c?.allowance ?? DEFAULT_ALLOWANCE, marginTarget, minCredits: next.min_credits,
      status: next.status, sourceUrl: form.sourceUrl || null, verifiedNow: form.verifiedNow, retiresAt: form.retiresAt ? new Date(form.retiresAt).toISOString() : null,
      replacementModelId: c?.replacement_model_id ?? null, note: form.note || null, effectiveFrom: fromIso, confirmed: changes.length > 0,
    } }),
    onSuccess: async () => { await queryClient.invalidateQueries({ queryKey: KEY }); await queryClient.invalidateQueries({ queryKey: ["admin", "audit"] }); toast.success(fromIso ? "Price change scheduled" : "Price saved"); onClose(); },
    onError: (e) => toast.error(friendlyError(e)),
  });
  const below = proj.belowTarget ? `At ${usd(lowestMicros ?? 0)} per credit this keeps ${Math.floor(proj.margin * 100)}%, below the ${form.margin}% target.${proj.floor ? ` Charge at least ${formatCredits(proj.floor)} credits per ${model.unit_label}.` : ""}` : null;

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-lg">
        <form onSubmit={(e) => { e.preventDefault(); if (!valid) return; if (changes.length && !reviewing) setReviewing(true); else save.mutate(); }}>
          <DialogHeader>
            <DialogTitle>{model.label}: price per {model.unit_label}</DialogTitle>
            <DialogDescription>Approved jobs keep their price. The old price stays in the history.</DialogDescription>
          </DialogHeader>
          {reviewing ? (
            <LiveChangeReview
              changes={changes}
              labels={FIELD_LABELS}
              format={(f, v) => (v == null ? "—" : f === "status" ? (v === "active" ? "On" : "Off") : formatCredits(v))}
              warning={below && next.status === "active" ? `${below} The ledger will refuse it.` : null}
              note={fromIso ? `Takes effect ${formatDate(fromIso)}.` : "Takes effect for new jobs straight away."}
            />
          ) : (
            <div className="mt-6 space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2"><Label htmlFor="pr-cost">Provider cost per {model.unit_label} (USD)</Label><Input id="pr-cost" type="number" min={0} step="any" value={form.cost} onChange={(e) => set("cost")(e.target.value)} /></div>
                <div className="space-y-2"><Label htmlFor="pr-credits">Credits per {model.unit_label}</Label><Input id="pr-credits" type="number" min={1} step={1} disabled={form.useFormula} value={form.useFormula ? String(proj.credits) : form.credits} onChange={(e) => set("credits")(e.target.value)} /></div>
              </div>
              <div className="flex items-center gap-2"><Checkbox id="pr-formula" checked={form.useFormula} onCheckedChange={(v) => set("useFormula")(v === true)} /><Label htmlFor="pr-formula">Use the standard formula (cost × 1.2 × 1,000, rounded up)</Label></div>
              <p className="text-sm" aria-live="polite">
                Margin per {model.unit_label}: <MarginCell value={proj.margin} />{proj.floor != null && <span className="text-muted-foreground"> · at least {formatCredits(proj.floor)} credits keeps {form.margin}%</span>}
              </p>
              {below && <p className="flex items-start gap-2 text-sm text-destructive"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />{below}</p>}
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2"><Label htmlFor="pr-margin">Margin target (%)</Label><Input id="pr-margin" type="number" min={1} max={99} step={1} value={form.margin} onChange={(e) => set("margin")(e.target.value)} /></div>
                <div className="space-y-2"><Label htmlFor="pr-min">Minimum credits per job</Label><Input id="pr-min" type="number" min={0} step={1} value={form.minCredits} onChange={(e) => set("minCredits")(e.target.value)} /></div>
              </div>
              <div className="flex items-center gap-3"><Switch id="pr-on" checked={form.on} onCheckedChange={set("on")} /><Label htmlFor="pr-on">Customers can use this model</Label></div>
              <div className="space-y-2"><Label htmlFor="pr-src">Provider's pricing page</Label><Input id="pr-src" type="url" placeholder="https://" value={form.sourceUrl} onChange={(e) => set("sourceUrl")(e.target.value)} /></div>
              <div className="flex items-center gap-2"><Checkbox id="pr-ver" checked={form.verifiedNow} onCheckedChange={(v) => set("verifiedNow")(v === true)} /><Label htmlFor="pr-ver">I checked this cost on the provider's page today</Label></div>
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2"><Label htmlFor="pr-ret">Provider retires it on</Label><Input id="pr-ret" type="date" value={form.retiresAt} onChange={(e) => set("retiresAt")(e.target.value)} /></div>
                <div className="space-y-2"><Label htmlFor="pr-note">Note</Label><Input id="pr-note" maxLength={500} value={form.note} onChange={(e) => set("note")(e.target.value)} /></div>
              </div>
              <fieldset className="space-y-2">
                <legend className="text-sm font-medium">When</legend>
                <div className="flex flex-wrap items-center gap-4 text-sm">
                  <label className="flex items-center gap-2"><input type="radio" name="when" checked={form.when === "now"} onChange={() => set("when")("now")} /> Now</label>
                  <label className="flex items-center gap-2"><input type="radio" name="when" checked={form.when === "later"} onChange={() => set("when")("later")} /> From</label>
                  <Input aria-label="Start date and time" type="datetime-local" className="w-auto" disabled={form.when !== "later"} value={form.from} onChange={(e) => set("from")(e.target.value)} />
                </div>
              </fieldset>
            </div>
          )}
          <DialogFooter className="mt-6">
            {reviewing ? <Button type="button" variant="ghost" onClick={() => setReviewing(false)}>Back</Button> : <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>}
            <Button type="submit" disabled={!valid || save.isPending}>{save.isPending ? "Saving…" : reviewing ? "Confirm change" : changes.length ? "Review change" : fromIso ? "Schedule" : "Save price"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function HistoryDialog({ model, canEdit, onClose }) {
  const queryClient = useQueryClient();
  const { data, error, isPending, refetch } = useQuery({ queryKey: ["admin", "pricing", "history", model.id], queryFn: () => getModelPriceHistory({ data: { modelId: model.id } }) });
  const [confirm, setConfirm] = useState(null);
  const now = Date.now();
  const undo = useMutation({
    mutationFn: ({ entry, effectiveFrom }) => rollbackModelPrice({ data: { modelId: model.id, entryId: entry.id, effectiveFrom: effectiveFrom ?? null, confirmed: true } }),
    onSuccess: async () => { await queryClient.invalidateQueries({ queryKey: ["admin"] }); toast.success(confirm?.cancel ? "Scheduled change cancelled" : "Earlier price brought back"); setConfirm(null); },
    onError: (e) => toast.error(friendlyError(e)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{model.label}: price history</DialogTitle>
          <DialogDescription>Newest first. Bringing back an earlier price adds it as a new entry; nothing is deleted.</DialogDescription>
        </DialogHeader>
        {confirm ? (
          <div className="mt-4 space-y-4">
            <p className="text-sm">
              {confirm.cancel
                ? <>Cancel the change planned for {formatDate(confirm.effectiveFrom)}? The current price, {formatCredits(model.current.credits_per_unit)} credits per {model.unit_label}, will carry on.</>
                : <>Bring back {formatCredits(confirm.entry.credits_per_unit)} credits per {model.unit_label} (cost {usd(confirm.entry.cost_micros)}, {confirm.entry.status === "active" ? "on" : "off"}) from {formatDate(confirm.entry.effective_from)}? It applies to new jobs now.</>}
            </p>
            <DialogFooter>
              <Button variant="ghost" onClick={() => setConfirm(null)}>Back</Button>
              <Button onClick={() => undo.mutate(confirm.cancel ? { entry: model.current, effectiveFrom: confirm.effectiveFrom } : { entry: confirm.entry })} disabled={undo.isPending}>{confirm.cancel ? "Confirm cancel" : "Confirm"}</Button>
            </DialogFooter>
          </div>
        ) : isPending ? <Loading /> : error ? <ErrorState error={error} onRetry={refetch} /> : (
          <ul className="mt-4 divide-y divide-border rounded-lg border border-border text-sm">
            {data.entries.map((e) => {
              const future = Date.parse(e.effective_from) > now;
              const isCurrent = e.id === model.current?.id;
              return (
                <li key={e.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                  <div>
                    <div className="tabular-nums"><strong>{formatCredits(e.credits_per_unit)}</strong> credits · cost {usd(e.cost_micros)} · {e.status === "active" ? "on" : "off"}</div>
                    <div className="text-xs text-muted-foreground">{future ? "Starts" : "From"} {formatDate(e.effective_from)}{e.note ? ` · ${e.note}` : ""}</div>
                  </div>
                  <div className="flex items-center gap-2">
                    {isCurrent && <Badge>Current</Badge>}
                    {future && <Badge variant="secondary">Scheduled</Badge>}
                    {canEdit && future && model.current && <Button size="sm" variant="outline" onClick={() => setConfirm({ cancel: true, effectiveFrom: e.effective_from })}>Cancel change</Button>}
                    {canEdit && !future && !isCurrent && <Button size="sm" variant="outline" onClick={() => setConfirm({ entry: e })}>Use this price again</Button>}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  );
}

const ACTION_LABELS = {
  "price.set": "changed the price of", "price.schedule": "scheduled a price change for", "price.rollback": "brought back an earlier price for",
  "plan.create": "created the plan", "plan.update": "changed the plan", "pack.create": "created the pack", "pack.update": "changed the pack",
  "free_credits.save": "changed", "pricing.preset_added": "added", "staff.add": "added staff member", "staff.change": "changed the role of", "staff.remove": "removed staff member",
  "profit.settings": "changed", "model.pause": "paused", "model.resume": "resumed",
  "competitor.create": "added competitor", "competitor.update": "updated competitor", "competitor.archive": "archived competitor", "competitor.restore": "restored competitor",
  "recommendation.approved": "approved the suggestion", "recommendation.dismissed": "dismissed the suggestion",
};

function AdminHistory({ labelOf = (t) => t }) {
  const { data, error, isPending, refetch } = useQuery({ queryKey: ["admin", "audit"], queryFn: () => listAdminAudit() });
  return (
    <section aria-labelledby="audit-h">
      <h2 id="audit-h" className="mb-3 font-medium">Recent admin changes</h2>
      {isPending ? <Loading /> : error ? <ErrorState error={error} onRetry={refetch} /> : data.events.length === 0 ? (
        <p className="rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground">No changes yet. Changes to prices, plans, packs, free credits and staff appear here.</p>
      ) : (
        <ul className="divide-y divide-border rounded-xl border border-border text-sm">
          {data.events.map((e) => (
            <li key={e.id} className="flex flex-wrap justify-between gap-2 px-4 py-2">
              <span><strong>{e.actor_email ?? "Deleted user"}</strong> <span className="text-muted-foreground">({ROLE_LABELS[e.actor_role] ?? e.actor_role})</span> {ACTION_LABELS[e.action] ?? e.action} <strong>{e.action.startsWith("price.") || e.action.startsWith("model.") ? labelOf(e.target) : e.target === "profit_settings" ? "profit alert settings" : e.target}</strong></span>
              <span className="text-muted-foreground">{formatDate(e.created_date)}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
