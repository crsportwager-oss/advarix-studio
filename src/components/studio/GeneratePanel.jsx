import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { AlertTriangle, CheckCircle2, Coins, Loader2, Sparkles, UserRound } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { EmptyState, ErrorState, Loading, formatDate, friendlyError } from "@/components/studio/parts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { approveGeneration, cancelGeneration, estimateGeneration } from "@/lib/job-fns";
import { PROMPT_MAX, PROMPT_MIN } from "@/lib/job-rules";
import { JOB_STATES } from "@/lib/models";
import { createOptionsQuery, generationsQuery } from "@/lib/studio-queries";
import { cn } from "@/lib/utils";

const STATE_STYLE = {
  succeeded: "bg-primary/15 text-primary hover:bg-primary/15",
  partially_succeeded: "bg-amber-500/15 text-amber-400 hover:bg-amber-500/15",
  failed_technical: "bg-destructive/15 text-destructive hover:bg-destructive/15",
  failed_policy: "bg-destructive/15 text-destructive hover:bg-destructive/15",
  reconciled: "bg-destructive/15 text-destructive hover:bg-destructive/15",
};
const credits = (n) => `${Number(n ?? 0).toLocaleString()} credit${n === 1 ? "" : "s"}`;

export function GeneratePanel({ tenantId, projectId }) {
  const options = useQuery(createOptionsQuery(tenantId, projectId));
  const history = useQuery(generationsQuery(tenantId, projectId));
  const queryClient = useQueryClient();
  const [form, setForm] = useState({ prompt: "", count: 1, references: [], person: false, consentId: "", brandStyle: true });
  const [pending, setPending] = useState(null); // the estimate waiting for approval
  const [result, setResult] = useState(null);
  const set = (k) => (v) => setForm((f) => ({ ...f, [k]: v }));
  const onError = (e) => toast.error(friendlyError(e));
  const refresh = () => Promise.all(["generations", "assets", "credits", "create"].map((k) => queryClient.invalidateQueries({ queryKey: ["ws", tenantId, k] })));

  const estimate = useMutation({
    mutationFn: () => estimateGeneration({
      data: {
        tenantId, projectId, modelId: model.id, prompt: form.prompt, count: form.count,
        referenceAssetIds: form.references, consentId: form.person ? form.consentId || null : null,
        useBrandStyle: Boolean(brand?.style) && form.brandStyle,
        idempotencyKey: crypto.randomUUID(),
      },
    }),
    onSuccess: (r) => { setResult(null); setPending(r.generation); },
    onError,
  });
  const approve = useMutation({
    mutationFn: () => approveGeneration({ data: { tenantId, generationId: pending.id } }),
    onSuccess: async (r) => {
      setPending(null);
      setResult(r.generation);
      await refresh();
      const g = r.generation;
      if (g.state === "succeeded") toast.success(`Done. ${credits(g.charged_credits)} used.`);
      else if (g.error_message) toast.warning(g.error_message);
    },
    onError: async (e) => { setPending(null); await refresh(); onError(e); },
  });
  const decline = useMutation({
    mutationFn: () => cancelGeneration({ data: { tenantId, generationId: pending.id } }),
    onSuccess: async () => { setPending(null); await refresh(); },
    onError,
  });

  if (options.isPending) return <Loading />;
  if (options.error) return <ErrorState error={options.error} onRetry={options.refetch} />;
  const { models, balance, billing, references, consents, canRun, brand } = options.data;
  const model = models[0];
  const priced = model.credits_per_unit != null;
  const worstCase = priced ? model.credits_per_unit * form.count : null;
  const promptOk = form.prompt.trim().length >= PROMPT_MIN;
  const personOk = !form.person || form.consentId;
  const canEstimate = canRun && billing === "connected" && priced && promptOk && personOk && !pending && !approve.isPending;
  const toggleRef = (rid) => set("references")(form.references.includes(rid) ? form.references.filter((x) => x !== rid) : form.references.length >= model.maxReferences ? form.references : [...form.references, rid]);
  const outputsById = new Map((history.data?.outputs ?? []).map((o) => [o.id, o]));

  return (
    <div className="grid gap-6 lg:grid-cols-5">
      <section className="space-y-5 lg:col-span-3">
        {billing === "offline" && <Notice tone="warn">Billing isn't connected yet, so paid jobs are switched off. Nothing will be charged.</Notice>}
        {billing === "connected" && !priced && <Notice tone="warn">{model.label} generation has no confirmed price yet, so it can't be used. An administrator sets prices once the provider's costs are confirmed.</Notice>}
        {!canRun && <Notice>Your role can view generated work here but can't start paid jobs.</Notice>}

        <div className="rounded-2xl border border-border bg-card p-5">
          <div className="mb-4 flex items-start justify-between gap-3">
            <div>
              <h2 className="font-medium">Make images</h2>
              <p className="text-xs text-muted-foreground">{model.description}</p>
            </div>
            {priced && <Badge variant="secondary" className="shrink-0">{credits(model.credits_per_unit)} per {model.unit}</Badge>}
          </div>

          <fieldset disabled={!canRun || Boolean(pending) || approve.isPending} className="space-y-5">
            <div className="space-y-2">
              <Label htmlFor="g-prompt">Describe what you want</Label>
              <Textarea id="g-prompt" rows={4} maxLength={PROMPT_MAX} placeholder="e.g. A gold serum bottle on white marble, soft morning light, minimal, premium skincare ad" value={form.prompt} onChange={(e) => set("prompt")(e.target.value)} />
              <p className="text-right text-xs text-muted-foreground">{form.prompt.length}/{PROMPT_MAX}</p>
            </div>

            {brand?.style && (
              <div className="rounded-xl border border-border bg-secondary/30 p-4">
                <div className="flex items-center justify-between gap-3">
                  <Label htmlFor="g-brand-style">Use the {brand.name} brand style</Label>
                  <Switch id="g-brand-style" checked={form.brandStyle} onCheckedChange={set("brandStyle")} aria-describedby="g-brand-style-text" />
                </div>
                <p id="g-brand-style-text" className={`mt-2 text-xs ${form.brandStyle ? "text-muted-foreground" : "text-muted-foreground/60 line-through"}`}>
                  Added to your description: {brand.style}
                </p>
              </div>
            )}

            <div className="space-y-2">
              <Label>How many</Label>
              <div className="flex gap-2" role="radiogroup" aria-label="How many images">
                {Array.from({ length: model.maxCount }, (_, i) => i + 1).map((n) => (
                  <Button key={n} type="button" role="radio" aria-checked={form.count === n} variant={form.count === n ? "default" : "outline"} size="sm" className="w-11" onClick={() => set("count")(n)}>{n}</Button>
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <Label>Reference images <span className="font-normal text-muted-foreground">(optional, up to {model.maxReferences})</span></Label>
              {references.length === 0 ? (
                <p className="text-xs text-muted-foreground">Upload images to this project's assets to use them as references.</p>
              ) : (
                <div className="grid grid-cols-4 gap-2 sm:grid-cols-6">
                  {references.map((r) => {
                    const on = form.references.includes(r.id);
                    return (
                      <button key={r.id} type="button" disabled={!r.usable} onClick={() => toggleRef(r.id)} aria-pressed={on}
                        title={r.usable ? r.name : `${r.name}: needs a licence that allows commercial use`}
                        className={cn("relative aspect-square overflow-hidden rounded-lg border-2 bg-secondary", on ? "border-primary" : "border-transparent", !r.usable && "cursor-not-allowed opacity-40")}>
                        {r.preview_url && <img src={r.preview_url} alt={r.name} className="h-full w-full object-cover" />}
                        {on && <CheckCircle2 className="absolute right-1 top-1 h-4 w-4 rounded-full bg-background text-primary" />}
                      </button>
                    );
                  })}
                </div>
              )}
              {references.some((r) => !r.usable) && <p className="text-xs text-muted-foreground">Faded images have no licence allowing commercial use. Set one in the <Link to="/w/$tenantId/assets" params={{ tenantId }} className="text-primary underline underline-offset-2 hover:decoration-2">asset library</Link>.</p>}
            </div>

            <div className="space-y-3 rounded-lg border border-border p-3">
              <div className="flex items-center justify-between gap-3">
                <Label htmlFor="g-person" className="flex items-center gap-2 font-normal"><UserRound className="h-4 w-4" /> Shows a real, identifiable person</Label>
                <Switch id="g-person" checked={form.person} onCheckedChange={set("person")} />
              </div>
              {form.person && (consents.length ? (
                <Select value={form.consentId} onValueChange={set("consentId")}>
                  <SelectTrigger aria-label="Whose consent covers this"><SelectValue placeholder="Choose whose consent covers this" /></SelectTrigger>
                  <SelectContent>{consents.map((c) => <SelectItem key={c.id} value={c.id}>{c.subject_name}{c.expires_at ? ` (until ${formatDate(c.expires_at)})` : ""}</SelectItem>)}</SelectContent>
                </Select>
              ) : (
                <p className="text-xs text-amber-400">No one has active consent for AI-generated images of them. <Link to="/w/$tenantId/rights" params={{ tenantId }} className="text-primary underline underline-offset-2 hover:decoration-2">Record consent</Link> first.</p>
              ))}
            </div>
          </fieldset>

          {!pending && !approve.isPending && (
            <Button className="mt-5 w-full" disabled={!canEstimate || estimate.isPending} onClick={() => estimate.mutate()}>
              {estimate.isPending ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Coins className="mr-1 h-4 w-4" />}
              {worstCase != null ? `Get price (up to ${credits(worstCase)})` : "Get price"}
            </Button>
          )}
        </div>

        {pending && !approve.isPending && (
          <div className="rounded-2xl border border-primary/40 bg-primary/5 p-5" role="region" aria-label="Approve this job">
            <h3 className="font-medium">Approve this job?</h3>
            <dl className="mt-3 grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
              <div><dt className="text-xs text-muted-foreground">Costs up to</dt><dd className="text-lg font-semibold">{credits(pending.estimated_credits)}</dd></div>
              <div><dt className="text-xs text-muted-foreground">Your balance</dt><dd className="text-lg font-semibold">{balance ? credits(balance.available) : "—"}</dd></div>
              {balance && <div><dt className="text-xs text-muted-foreground">After, at most</dt><dd className="text-lg font-semibold">{credits(Math.max(0, balance.available - pending.estimated_credits))}</dd></div>}
            </dl>
            {pending.brand_style && <p className="mt-3 text-xs text-muted-foreground">Includes the brand style: {pending.brand_style}</p>}
            <p className="mt-3 text-xs text-muted-foreground">You're charged only for images that are delivered. If the service fails or refuses the request, you aren't charged.</p>
            {balance && balance.available < pending.estimated_credits && (
              <p className="mt-2 text-sm text-amber-400">Your balance is too low for this job. <Link to="/w/$tenantId/credits" params={{ tenantId }} className="text-primary underline underline-offset-2 hover:decoration-2">Add credits</Link> or make fewer images.</p>
            )}
            <div className="mt-4 flex flex-wrap gap-2">
              <Button disabled={approve.isPending || (balance && balance.available < pending.estimated_credits)} onClick={() => approve.mutate()}><Sparkles className="mr-1 h-4 w-4" /> Approve and generate</Button>
              <Button variant="ghost" disabled={decline.isPending} onClick={() => decline.mutate()}>Cancel</Button>
            </div>
          </div>
        )}

        {approve.isPending && (
          <div className="flex items-center gap-3 rounded-2xl border border-border bg-card p-5 text-sm" role="status">
            <Loader2 className="h-5 w-5 animate-spin text-primary" />
            <div><p className="font-medium">Generating…</p><p className="text-muted-foreground">This usually takes under a minute. Keep this page open. If it doesn't finish, the held credits are released and you aren't charged.</p></div>
          </div>
        )}

        {result && <ResultCard generation={result} outputsById={outputsById} />}
      </section>

      <section className="lg:col-span-2">
        <h2 className="mb-3 text-sm font-medium text-muted-foreground">History</h2>
        {history.isPending ? <Loading /> : history.error ? <ErrorState error={history.error} onRetry={history.refetch} /> : history.data.generations.length === 0 ? (
          <EmptyState icon={Sparkles} title="Nothing generated yet" description="Generated images are saved to this project's assets, with the prompt and model recorded." />
        ) : (
          <ul className="space-y-3">
            {history.data.generations.map((g) => (
              <li key={g.id} className="rounded-xl border border-border bg-card p-3 text-sm">
                <div className="flex items-start justify-between gap-2">
                  <p className="line-clamp-2">{g.prompt}</p>
                  <Badge className={cn("shrink-0", STATE_STYLE[g.state] ?? "bg-secondary text-muted-foreground hover:bg-secondary")}>{JOB_STATES[g.state] ?? g.state}</Badge>
                </div>
                <p className="mt-1 text-xs text-muted-foreground">
                  {formatDate(g.created_date)} · {g.charged_credits != null ? `${credits(g.charged_credits)} charged` : `quoted ${credits(g.estimated_credits)}`} · {g.requested_by}
                </p>
                {g.output_asset_ids.length > 0 && (
                  <div className="mt-2 flex gap-1.5">
                    {g.output_asset_ids.map((oid) => outputsById.get(oid)?.preview_url && <img key={oid} src={outputsById.get(oid).preview_url} alt={outputsById.get(oid).name} className="h-12 w-12 rounded-md object-cover" />)}
                  </div>
                )}
                {g.error_message && <p className="mt-1 text-xs text-amber-400">{g.error_message}</p>}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function ResultCard({ generation: g, outputsById }) {
  const imgs = g.output_asset_ids.map((oid) => outputsById.get(oid)).filter(Boolean);
  return (
    <div className="rounded-2xl border border-border bg-card p-5">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-medium">{JOB_STATES[g.state]}</h3>
        <span className="text-sm text-muted-foreground">{credits(g.charged_credits)} charged</span>
      </div>
      {g.error_message && <p className="mt-1 text-sm text-amber-400">{g.error_message}</p>}
      {imgs.length > 0 && (
        <div className="mt-4 grid grid-cols-2 gap-3">
          {imgs.map((o) => o.preview_url && <img key={o.id} src={o.preview_url} alt={o.name} className="aspect-square w-full rounded-lg object-cover" />)}
        </div>
      )}
      {g.output_asset_ids.length > 0 && <p className="mt-3 text-xs text-muted-foreground">Saved to this project's assets. The model's commercial-use terms aren't confirmed yet, so these have no licence recorded.</p>}
    </div>
  );
}

function Notice({ tone, children }) {
  return (
    <div className={cn("flex gap-3 rounded-xl border p-3 text-sm", tone === "warn" ? "border-amber-500/40 bg-amber-500/10" : "border-border bg-card")}>
      <AlertTriangle className={cn("h-4 w-4 shrink-0", tone === "warn" ? "text-amber-400" : "text-muted-foreground")} />
      <p>{children}</p>
    </div>
  );
}
