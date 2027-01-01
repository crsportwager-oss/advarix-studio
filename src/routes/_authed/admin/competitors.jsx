import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, createFileRoute } from "@tanstack/react-router";
import { Archive, ArchiveRestore, ArrowLeft, Check, ExternalLink, Lightbulb, ListPlus, Pencil, Plus, Trash2, X } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { AccountMenu } from "@/components/studio/AccountMenu";
import { AdvarixLogo } from "@/components/studio/Brand";
import { ErrorState, Loading, PageHeader, formatDate, friendlyError } from "@/components/studio/parts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { addDocumentCompetitors, archiveCompetitor, decideRecommendation, listCompetitors, saveCompetitor } from "@/lib/competitor-fns";
import { checkCompetitor } from "@/lib/competitors";
import { useStaff } from "@/lib/useStaff";

export const Route = createFileRoute("/_authed/admin/competitors")({
  head: () => ({ meta: [{ title: "Competitors · Advarix Studio admin" }] }),
  component: Competitors,
});

const KEY = ["admin", "competitors"];
const FRESH = { fresh: ["Checked", "default"], stale: ["Check again", "destructive"], unverified: ["Never checked", "secondary"] };
const METHOD = { manual: "Read by hand from the public page", permitted_source: "A source whose terms allow this use" };
const usd = (v) => (v == null ? "—" : `$${Number(v).toFixed(2)}`);

function Competitors() {
  const { can, pending } = useStaff();
  const allowed = can("pricing.view");
  const { data, error, isPending, refetch } = useQuery({ queryKey: KEY, queryFn: () => listCompetitors(), enabled: allowed });
  const [editing, setEditing] = useState(null);
  const [showArchived, setShowArchived] = useState(false);
  const queryClient = useQueryClient();
  const refresh = () => queryClient.invalidateQueries({ queryKey: KEY });
  const addDoc = useMutation({
    mutationFn: () => addDocumentCompetitors(),
    onSuccess: (r) => { toast.success(r.added ? `Added ${r.added} platforms from the pricing document` : "They're already on the list"); refresh(); },
    onError: (e) => toast.error(friendlyError(e)),
  });
  const archive = useMutation({
    mutationFn: (v) => archiveCompetitor({ data: v }),
    onSuccess: (_r, v) => { toast.success(v.archived ? "Archived" : "Restored"); refresh(); },
    onError: (e) => toast.error(friendlyError(e)),
  });

  return (
    <div className="min-h-screen">
      <header className="flex items-center justify-between border-b border-border px-6 py-4"><AdvarixLogo /><AccountMenu /></header>
      <main id="main" tabIndex={-1} className="mx-auto max-w-6xl px-6 py-10">
        <Link to="/workspaces" className="mb-6 inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="h-4 w-4" /> Workspaces</Link>
        <PageHeader
          title="Competitors"
          description="Other platforms' public prices, entered by staff, for comparison. Studio never changes its prices from these: it suggests reviews, and you approve or dismiss each one."
          actions={data?.canEdit && (
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" disabled={addDoc.isPending} onClick={() => addDoc.mutate()}><ListPlus className="mr-1 h-4 w-4" /> Add the document's five</Button>
              <Button onClick={() => setEditing({})}><Plus className="mr-1 h-4 w-4" /> Add competitor</Button>
            </div>
          )}
        />
        {pending ? <Loading /> : !allowed ? (
          <p className="rounded-xl border border-border bg-card p-6 text-sm text-muted-foreground">Only Advarix Studio administrators and finance staff can see competitor prices.</p>
        ) : isPending ? <Loading /> : error ? <ErrorState error={error} onRetry={refetch} /> : (
          <div className="space-y-8">
            <p className="rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground">
              Collect prices by hand from public pages, or from a source whose terms allow it. Don&apos;t add logos or wording that suggests a partnership or endorsement. Any comparison shown to customers must say when it was checked.
            </p>
            <Suggestions data={data} />
            <section aria-labelledby="list-h">
              <h2 id="list-h" className="mb-3 font-medium">Platforms</h2>
              {data.competitors.length === 0 ? (
                <p className="rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground">No competitors yet. Add one, or add the five the pricing document names and fill in their prices.</p>
              ) : (
                <div className="overflow-x-auto rounded-xl border border-border" tabIndex={0} role="region" aria-label="Competitor platforms">
                  <table className="w-full text-sm">
                    <thead className="bg-secondary/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                      <tr>
                        <th scope="col" className="px-4 py-3 font-medium">Platform</th>
                        <th scope="col" className="px-4 py-3 font-medium">Plans (monthly)</th>
                        <th scope="col" className="px-4 py-3 font-medium">Offers</th>
                        <th scope="col" className="px-4 py-3 font-medium">Checked</th>
                        <th scope="col" className="px-4 py-3"><span className="sr-only">Actions</span></th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {data.competitors.map((c) => (
                        <tr key={c.id} className="align-top">
                          <td className="px-4 py-3">
                            <div className="font-medium">{c.name}</div>
                            {c.source_url && <a href={c.source_url} target="_blank" rel="noopener noreferrer nofollow" className="inline-flex items-center gap-1 text-xs text-primary hover:underline">Source <ExternalLink className="h-3 w-3" aria-hidden /><span className="sr-only">(opens in a new tab)</span></a>}
                          </td>
                          <td className="px-4 py-3 tabular-nums">
                            {c.plans.length ? c.plans.map((p) => <div key={p.name}>{p.name}: {usd(p.monthly_usd)}{p.allowance ? <span className="text-muted-foreground"> · {p.allowance}</span> : ""}</div>) : <span className="text-muted-foreground">No prices yet</span>}
                          </td>
                          <td className="px-4 py-3 text-muted-foreground">{c.promotions || "—"}</td>
                          <td className="px-4 py-3">
                            <Badge variant={FRESH[c.freshness][1]}>{FRESH[c.freshness][0]}</Badge>
                            {c.verified_at && <div className="mt-1 text-xs text-muted-foreground">{formatDate(c.verified_at)}</div>}
                          </td>
                          <td className="whitespace-nowrap px-4 py-3 text-right">
                            {data.canEdit && <>
                              <Button size="icon" variant="ghost" aria-label={`Edit ${c.name}`} onClick={() => setEditing(c)}><Pencil className="h-4 w-4" /></Button>
                              <Button size="icon" variant="ghost" aria-label={`Archive ${c.name}`} onClick={() => archive.mutate({ competitorId: c.id, archived: true })}><Archive className="h-4 w-4" /></Button>
                            </>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {data.archived.length > 0 && (
                <div className="mt-3">
                  <Button variant="ghost" size="sm" onClick={() => setShowArchived((v) => !v)} aria-expanded={showArchived}>{showArchived ? "Hide" : "Show"} archived ({data.archived.length})</Button>
                  {showArchived && (
                    <ul className="mt-2 divide-y divide-border rounded-xl border border-border text-sm">
                      {data.archived.map((c) => (
                        <li key={c.id} className="flex items-center justify-between px-4 py-2">
                          <span>{c.name}</span>
                          {data.canEdit && <Button size="sm" variant="ghost" onClick={() => archive.mutate({ competitorId: c.id, archived: false })}><ArchiveRestore className="mr-1 h-4 w-4" /> Restore</Button>}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </section>
          </div>
        )}
      </main>
      {editing && <CompetitorDialog competitor={editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function Suggestions({ data }) {
  const queryClient = useQueryClient();
  const decide = useMutation({
    mutationFn: (v) => decideRecommendation({ data: v }),
    onSuccess: (_r, v) => {
      toast.success(v.decision === "approved" ? "Approved. Nothing has changed yet: edit the plan to make the change." : "Dismissed");
      queryClient.invalidateQueries({ queryKey: KEY });
    },
    onError: (e) => toast.error(friendlyError(e)),
  });
  return (
    <section aria-labelledby="sugg-h">
      <h2 id="sugg-h" className="mb-1 flex items-center gap-2 font-medium"><Lightbulb className="h-4 w-4 text-primary" aria-hidden /> Suggestions</h2>
      <p className="mb-3 text-sm text-muted-foreground">Compared with your monthly plans on sale, using competitor prices checked in the last 180 days. Approving records your decision; change prices yourself on the Plans page.</p>
      {data.recommendations.length === 0 ? (
        <p className="rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground">Nothing to review. Suggestions appear once at least two comparable competitor plans have checked prices.</p>
      ) : (
        <ul className="space-y-2">
          {data.recommendations.map((r) => (
            <li key={r.key} className="flex flex-wrap items-start justify-between gap-3 rounded-xl border border-border bg-card p-4 text-sm">
              <span className="max-w-3xl">{r.text}</span>
              {data.canEdit && (
                <span className="flex shrink-0 gap-2">
                  {r.kind !== "check" && <Button size="sm" asChild variant="ghost"><Link to="/admin/plans">Open plans</Link></Button>}
                  <Button size="sm" variant="outline" disabled={decide.isPending} onClick={() => decide.mutate({ key: r.key, text: r.text, decision: "dismissed" })}><X className="mr-1 h-3.5 w-3.5" /> Dismiss</Button>
                  <Button size="sm" disabled={decide.isPending} onClick={() => decide.mutate({ key: r.key, text: r.text, decision: "approved" })}><Check className="mr-1 h-3.5 w-3.5" /> {r.kind === "check" ? "Done" : "Approve"}</Button>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {data.decided.length > 0 && (
        <details className="mt-3 text-sm">
          <summary className="cursor-pointer text-muted-foreground">Earlier decisions ({data.decided.length})</summary>
          <ul className="mt-2 divide-y divide-border rounded-xl border border-border">
            {data.decided.map((d) => (
              <li key={d.key} className="flex flex-wrap justify-between gap-2 px-4 py-2">
                <span>{d.text}</span>
                <span className="text-muted-foreground">{d.decision === "approved" ? "Approved" : "Dismissed"} {formatDate(d.at)}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

const emptyPlan = { name: "", monthly_usd: "", yearly_usd: "", allowance: "", credits_per_month: "", images_per_month: "" };
const num = (v) => (v === "" || v == null ? null : Number(v));
const lines = (t) => t.split("\n").map((l) => l.trim()).filter(Boolean);

function CompetitorDialog({ competitor: c, onClose }) {
  const [form, setForm] = useState({
    name: c.name ?? "", website: c.website ?? "", source_url: c.source_url ?? "", collection_method: c.collection_method ?? "",
    plans: (c.plans ?? []).map((p) => Object.fromEntries(Object.entries({ ...emptyPlan, ...p }).map(([k, v]) => [k, v ?? ""]))),
    models: (c.models ?? []).join("\n"), features: (c.features ?? []).join("\n"), promotions: c.promotions ?? "", notes: c.notes ?? "", verifiedNow: false,
  });
  const set = (k) => (v) => setForm((f) => ({ ...f, [k]: v }));
  const setPlan = (i, k) => (e) => setForm((f) => ({ ...f, plans: f.plans.map((p, j) => (j === i ? { ...p, [k]: e.target.value } : p)) }));
  const queryClient = useQueryClient();
  const payload = {
    name: form.name, website: form.website || null, source_url: form.source_url || null, collection_method: form.collection_method || null,
    verifiedNow: form.verifiedNow,
    plans: form.plans.filter((p) => p.name.trim()).map((p) => ({ name: p.name.trim(), monthly_usd: num(p.monthly_usd), yearly_usd: num(p.yearly_usd), allowance: p.allowance.trim(), credits_per_month: num(p.credits_per_month), images_per_month: num(p.images_per_month) })),
    models: lines(form.models), features: lines(form.features), promotions: form.promotions, notes: form.notes,
  };
  const problems = checkCompetitor(payload);
  const save = useMutation({
    mutationFn: () => saveCompetitor({ data: { competitorId: c.id, competitor: payload } }),
    onSuccess: () => { toast.success("Competitor saved"); queryClient.invalidateQueries({ queryKey: KEY }); onClose(); },
    onError: (e) => toast.error(friendlyError(e)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-2xl">
        <form onSubmit={(e) => { e.preventDefault(); if (!problems.length) save.mutate(); }}>
          <DialogHeader>
            <DialogTitle>{c.id ? `Edit ${c.name}` : "Add competitor"}</DialogTitle>
            <DialogDescription>Public prices only, in US dollars. Tick "checked today" when you've compared every figure with the source.</DialogDescription>
          </DialogHeader>
          <div className="mt-6 space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2"><Label htmlFor="co-name">Name</Label><Input id="co-name" maxLength={80} value={form.name} onChange={(e) => set("name")(e.target.value)} /></div>
              <div className="space-y-2"><Label htmlFor="co-web">Website</Label><Input id="co-web" type="url" placeholder="https://" value={form.website} onChange={(e) => set("website")(e.target.value)} /></div>
              <div className="space-y-2"><Label htmlFor="co-src">Pricing page the figures came from</Label><Input id="co-src" type="url" placeholder="https://" value={form.source_url} onChange={(e) => set("source_url")(e.target.value)} /></div>
              <div className="space-y-2">
                <Label>How they were collected</Label>
                <Select value={form.collection_method} onValueChange={set("collection_method")}>
                  <SelectTrigger aria-label="How they were collected"><SelectValue placeholder="Choose" /></SelectTrigger>
                  <SelectContent>{Object.entries(METHOD).map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}</SelectContent>
                </Select>
              </div>
            </div>
            <fieldset className="space-y-3">
              <legend className="text-sm font-medium">Plans</legend>
              {form.plans.map((p, i) => (
                <div key={i} className="grid grid-cols-2 gap-2 rounded-lg border border-border p-3 sm:grid-cols-6">
                  <div className="col-span-2 space-y-1"><Label htmlFor={`cp-name-${i}`} className="text-xs">Plan</Label><Input id={`cp-name-${i}`} maxLength={80} value={p.name} onChange={setPlan(i, "name")} /></div>
                  <div className="space-y-1"><Label htmlFor={`cp-m-${i}`} className="text-xs">$ / month</Label><Input id={`cp-m-${i}`} type="number" min={0} step={0.01} value={p.monthly_usd} onChange={setPlan(i, "monthly_usd")} /></div>
                  <div className="space-y-1"><Label htmlFor={`cp-y-${i}`} className="text-xs">$ / year</Label><Input id={`cp-y-${i}`} type="number" min={0} step={0.01} value={p.yearly_usd} onChange={setPlan(i, "yearly_usd")} /></div>
                  <div className="space-y-1"><Label htmlFor={`cp-img-${i}`} className="text-xs">Images / month</Label><Input id={`cp-img-${i}`} type="number" min={0} step={1} value={p.images_per_month} onChange={setPlan(i, "images_per_month")} /></div>
                  <div className="flex items-end"><Button type="button" size="icon" variant="ghost" aria-label={`Remove plan ${p.name || i + 1}`} onClick={() => setForm((f) => ({ ...f, plans: f.plans.filter((_x, j) => j !== i) }))}><Trash2 className="h-4 w-4" /></Button></div>
                  <div className="col-span-2 space-y-1 sm:col-span-4"><Label htmlFor={`cp-a-${i}`} className="text-xs">Allowance, as stated</Label><Input id={`cp-a-${i}`} maxLength={200} placeholder="e.g. 4,000 credits a month" value={p.allowance} onChange={setPlan(i, "allowance")} /></div>
                  <div className="col-span-2 space-y-1"><Label htmlFor={`cp-c-${i}`} className="text-xs">Their credits / month</Label><Input id={`cp-c-${i}`} type="number" min={0} step={1} value={p.credits_per_month} onChange={setPlan(i, "credits_per_month")} /></div>
                </div>
              ))}
              {form.plans.length < 12 && <Button type="button" variant="outline" size="sm" onClick={() => setForm((f) => ({ ...f, plans: [...f.plans, { ...emptyPlan }] }))}><Plus className="mr-1 h-4 w-4" /> Add plan</Button>}
            </fieldset>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2"><Label htmlFor="co-models">Models offered, one per line</Label><Textarea id="co-models" rows={3} value={form.models} onChange={(e) => set("models")(e.target.value)} /></div>
              <div className="space-y-2"><Label htmlFor="co-feat">Notable features, one per line</Label><Textarea id="co-feat" rows={3} value={form.features} onChange={(e) => set("features")(e.target.value)} /></div>
            </div>
            <div className="space-y-2"><Label htmlFor="co-promo">Current offers</Label><Input id="co-promo" maxLength={500} value={form.promotions} onChange={(e) => set("promotions")(e.target.value)} /></div>
            <div className="space-y-2"><Label htmlFor="co-notes">Notes</Label><Textarea id="co-notes" rows={2} maxLength={1000} value={form.notes} onChange={(e) => set("notes")(e.target.value)} /></div>
            <div className="flex items-center gap-2">
              <Checkbox id="co-verified" checked={form.verifiedNow} onCheckedChange={(v) => set("verifiedNow")(v === true)} />
              <Label htmlFor="co-verified" className="font-normal">I checked every figure against the source today{c.verified_at ? ` (last checked ${formatDate(c.verified_at)})` : ""}</Label>
            </div>
            {problems.length > 0 && form.name && <ul className="list-disc space-y-1 pl-5 text-xs text-destructive" aria-live="polite">{problems.map((p) => <li key={p}>{p}</li>)}</ul>}
          </div>
          <DialogFooter className="mt-6">
            <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={problems.length > 0 || save.isPending}>{save.isPending ? "Saving…" : "Save"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
