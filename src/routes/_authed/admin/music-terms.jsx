// Music terms (Sections 9 and 28): music is made only under commercial terms an administrator has checked
// for the account's ElevenLabs plan. This page records that confirmation; each track's licence record is
// a snapshot of it. Administrators only; every change is in the admin audit log.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, createFileRoute } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { AccountMenu } from "@/components/studio/AccountMenu";
import { AdvarixLogo } from "@/components/studio/Brand";
import { ErrorState, Loading, PageHeader, friendlyError } from "@/components/studio/parts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { getMusicTerms, saveMusicTerms } from "@/lib/music-fns";
import { useAuth } from "@/lib/AuthContext";

export const Route = createFileRoute("/_authed/admin/music-terms")({
  head: () => ({ meta: [{ title: "Music terms · Advarix Studio admin" }] }),
  component: MusicTermsAdmin,
});

function MusicTermsAdmin() {
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";
  const { data, error, isPending, refetch } = useQuery({ queryKey: ["admin", "music-terms"], queryFn: () => getMusicTerms({ data: {} }), enabled: isAdmin });
  return (
    <div className="min-h-screen">
      <header className="flex items-center justify-between border-b border-border px-6 py-4"><AdvarixLogo /><AccountMenu /></header>
      <main id="main" tabIndex={-1} className="mx-auto max-w-3xl px-6 py-10">
        <Link to="/admin" className="mb-6 inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="h-4 w-4" aria-hidden /> Admin</Link>
        <PageHeader title="Music terms" description="Music is made only after you confirm what the music provider's terms allow on this account's plan. Every track's licence record copies this confirmation." />
        {!isAdmin ? (
          <p className="rounded-xl border border-border bg-card p-6 text-sm text-muted-foreground">Only Advarix Studio administrators can confirm music terms.</p>
        ) : isPending ? <Loading /> : error ? <ErrorState error={error} onRetry={refetch} /> : <TermsForm d={data} />}
      </main>
    </div>
  );
}

function TermsForm({ d }) {
  const qc = useQueryClient();
  const t = d.terms;
  const [f, setF] = useState(null);
  useEffect(() => {
    setF({
      plan: t?.plan ?? "", terms_url: t?.terms_url ?? d.sources[0].url, terms_version: t?.terms_version ?? "",
      permitted_uses: t?.permitted_uses ?? [], allowed_exclusions: Object.keys(d.excluded).filter((k) => t && !t.excluded_uses.includes(k)),
      attribution_required: t?.attribution_required ?? false, attribution_text: t?.attribution_text ?? "", territory: t?.territory ?? "Worldwide", notes: t?.notes ?? "", checked: false,
    });
  }, [t, d]);
  const done = () => qc.invalidateQueries({ queryKey: ["admin", "music-terms"] });
  const save = useMutation({
    mutationFn: () => { const { checked, ...terms } = f; return saveMusicTerms({ data: { terms: { ...terms, commercial_use: true } } }); },
    onSuccess: () => { toast.success("Music terms confirmed. Music can be made once it has a price."); done(); },
    onError: (e) => toast.error(friendlyError(e)),
  });
  const withdraw = useMutation({ mutationFn: () => saveMusicTerms({ data: { withdraw: true } }), onSuccess: () => { toast.success("Confirmation withdrawn. No new music can be made."); done(); }, onError: (e) => toast.error(friendlyError(e)) });
  if (!f) return null;
  const toggle = (k, v) => setF((x) => ({ ...x, [k]: x[k].includes(v) ? x[k].filter((y) => y !== v) : [...x[k], v] }));
  const ready = f.checked && f.plan.trim().length >= 2 && /^https:\/\/\S+$/.test(f.terms_url) && f.permitted_uses.length > 0;
  return (
    <div className="space-y-4">
      <section aria-labelledby="mt-status" className="rounded-xl border border-border bg-card p-4">
        <h2 id="mt-status" className="mb-2 font-medium">Status {t ? <Badge variant="secondary">Confirmed {t.confirmed_at.slice(0, 10)} by {t.confirmed_by}</Badge> : <Badge variant="destructive">Not confirmed: music is off</Badge>}</h2>
        <p className="text-sm text-muted-foreground">{d.read}</p>
        <ul className="mt-2 list-disc pl-5 text-sm">{d.sources.map((s) => <li key={s.url}><a href={s.url} target="_blank" rel="noreferrer" className="text-primary underline underline-offset-2">{s.label}</a></li>)}</ul>
      </section>
      <section aria-labelledby="mt-form" className="space-y-3 rounded-xl border border-border bg-card p-4">
        <h2 id="mt-form" className="font-medium">Confirm the terms for this account</h2>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1"><Label htmlFor="mt-plan">ElevenLabs plan</Label><Input id="mt-plan" value={f.plan} maxLength={80} onChange={(e) => setF({ ...f, plan: e.target.value })} placeholder="e.g. Pro" /></div>
          <div className="space-y-1"><Label htmlFor="mt-version">Terms version or date</Label><Input id="mt-version" value={f.terms_version} maxLength={120} onChange={(e) => setF({ ...f, terms_version: e.target.value })} placeholder="e.g. Music terms, 21 November 2025" /></div>
          <div className="space-y-1 sm:col-span-2"><Label htmlFor="mt-url">The terms page you checked (https)</Label><Input id="mt-url" value={f.terms_url} onChange={(e) => setF({ ...f, terms_url: e.target.value })} /></div>
        </div>
        <fieldset>
          <legend className="mb-1 text-sm font-medium">What the plan's terms allow</legend>
          <div className="grid gap-1 sm:grid-cols-2">{Object.entries(d.uses).map(([k, v]) => <label key={k} className="flex items-center gap-2 text-sm"><Checkbox checked={f.permitted_uses.includes(k)} onCheckedChange={() => toggle("permitted_uses", k)} />{v}</label>)}</div>
        </fieldset>
        <fieldset>
          <legend className="mb-1 text-sm font-medium">Usually excluded: tick only if the plan's terms allow it</legend>
          <div className="grid gap-1 sm:grid-cols-2">{Object.entries(d.excluded).map(([k, v]) => <label key={k} className="flex items-center gap-2 text-sm"><Checkbox checked={f.allowed_exclusions.includes(k)} onCheckedChange={() => toggle("allowed_exclusions", k)} />{v}</label>)}</div>
        </fieldset>
        <div className="grid gap-3 sm:grid-cols-2">
          <div className="space-y-1"><Label htmlFor="mt-territory">Territory</Label><Input id="mt-territory" value={f.territory} maxLength={80} onChange={(e) => setF({ ...f, territory: e.target.value })} /></div>
          <div className="space-y-1">
            <label className="flex items-center gap-2 text-sm"><Checkbox checked={f.attribution_required} onCheckedChange={(v) => setF({ ...f, attribution_required: v === true })} />The terms require a credit</label>
            {f.attribution_required && <Input aria-label="Credit line" value={f.attribution_text} maxLength={200} onChange={(e) => setF({ ...f, attribution_text: e.target.value })} placeholder="Music made with ElevenLabs" />}
          </div>
        </div>
        <div className="space-y-1"><Label htmlFor="mt-notes">Notes (shown in each licence record)</Label><Textarea id="mt-notes" value={f.notes} maxLength={600} onChange={(e) => setF({ ...f, notes: e.target.value })} /></div>
        <label className="flex items-start gap-2 text-sm"><Checkbox checked={f.checked} onCheckedChange={(v) => setF({ ...f, checked: v === true })} className="mt-0.5" />I checked the provider's current music terms and rights table for this plan, and they allow commercial use of the outputs for the uses ticked above.</label>
        <div className="flex gap-2">
          <Button disabled={!ready || save.isPending} onClick={() => save.mutate()}>Confirm music terms</Button>
          {t && <Button variant="ghost" disabled={withdraw.isPending} onClick={() => withdraw.mutate()}>Withdraw confirmation</Button>}
        </div>
      </section>
    </div>
  );
}
