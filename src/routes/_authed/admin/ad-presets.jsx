// Ad export presets (Section 25): each platform's published limits as editable configuration, so a change
// to Meta, Google Ads or TikTok's specs can be applied without a release. Administrators only.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, createFileRoute } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { AccountMenu } from "@/components/studio/AccountMenu";
import { AdvarixLogo } from "@/components/studio/Brand";
import { ErrorState, Loading, PageHeader, friendlyError } from "@/components/studio/parts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { getAdPresets, saveAdPreset } from "@/lib/ad-preset-fns";
import { useAuth } from "@/lib/AuthContext";

export const Route = createFileRoute("/_authed/admin/ad-presets")({
  head: () => ({ meta: [{ title: "Ad presets · Advarix Studio admin" }] }),
  component: AdPresetsAdmin,
});

function AdPresetsAdmin() {
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";
  const { data, error, isPending, refetch } = useQuery({ queryKey: ["admin", "ad-presets"], queryFn: () => getAdPresets({ data: {} }), enabled: isAdmin });
  return (
    <div className="min-h-screen">
      <header className="flex items-center justify-between border-b border-border px-6 py-4"><AdvarixLogo /><AccountMenu /></header>
      <main id="main" tabIndex={-1} className="mx-auto max-w-4xl px-6 py-10">
        <Link to="/admin" className="mb-6 inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="h-4 w-4" aria-hidden /> Admin</Link>
        <PageHeader title="Ad export presets" description="Each platform's text limits and file sizes, as the ad checks use them. When a platform publishes new specs, update them here with the page you read them on." />
        {!isAdmin ? (
          <p className="rounded-xl border border-border bg-card p-6 text-sm text-muted-foreground">Only Advarix Studio administrators can change ad presets.</p>
        ) : isPending ? <Loading /> : error ? <ErrorState error={error} onRetry={refetch} /> : (
          <div className="space-y-6">{data.platforms.map((p) => <PlatformForm key={p.id} platform={p} />)}</div>
        )}
      </main>
    </div>
  );
}

const n = (v) => (v === "" || v == null ? null : Number(v));

function PlatformForm({ platform: p }) {
  const qc = useQueryClient();
  const [fields, setFields] = useState(Object.fromEntries(p.fields.map((f) => [f.id, { max: f.max ?? "", advise: f.advise ?? "" }])));
  const [placements, setPlacements] = useState(Object.fromEntries(p.placements.map((pl) => [pl.id, { w: pl.min?.[0] ?? "", h: pl.min?.[1] ?? "", s0: pl.seconds?.[0] ?? "", s1: pl.seconds?.[1] ?? "", maxMb: pl.maxMb ?? "" }])));
  const [source, setSource] = useState(p.source ?? "");
  const [checked, setChecked] = useState(p.checked_at?.slice(0, 10) ?? new Date().toISOString().slice(0, 10));
  const done = () => qc.invalidateQueries({ queryKey: ["admin", "ad-presets"] });
  const save = useMutation({
    mutationFn: () => saveAdPreset({
      data: {
        platform: p.id,
        preset: {
          fields: Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, { max: n(v.max), advise: n(v.advise) }])),
          placements: Object.fromEntries(Object.entries(placements).map(([k, v]) => [k, {
            min: v.w !== "" && v.h !== "" ? [n(v.w), n(v.h)] : null, seconds: v.s0 !== "" && v.s1 !== "" ? [n(v.s0), n(v.s1)] : null, maxMb: n(v.maxMb),
          }])),
          source, checked_at: new Date(`${checked}T12:00:00Z`).toISOString(),
        },
      },
    }),
    onSuccess: () => { toast.success(`${p.label}: saved. Ad checks use it now.`); done(); },
    onError: (e) => toast.error(friendlyError(e)),
  });
  const reset = useMutation({ mutationFn: () => saveAdPreset({ data: { platform: p.id, reset: true } }), onSuccess: () => { toast.success("Back to the built-in figures."); done(); }, onError: (e) => toast.error(friendlyError(e)) });
  const ready = /^https:\/\/\S+$/.test(source) && checked;
  return (
    <section aria-labelledby={`h-${p.id}`} className="rounded-xl border border-border bg-card p-5">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 id={`h-${p.id}`} className="font-medium">{p.label}</h2>
        {p.overridden ? <Badge variant="outline">Edited{p.checked_at ? ` · checked ${new Date(p.checked_at).toLocaleDateString()}` : ""}</Badge> : <Badge variant="secondary">Built-in figures</Badge>}
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {p.fields.map((f) => (
          <fieldset key={f.id} className="rounded-lg border border-border p-3">
            <legend className="px-1 text-sm">{f.label}</legend>
            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1"><Label htmlFor={`${p.id}-${f.id}-max`} className="text-xs">Limit (characters)</Label><Input id={`${p.id}-${f.id}-max`} type="number" min={1} max={5000} value={fields[f.id].max} onChange={(e) => setFields((x) => ({ ...x, [f.id]: { ...x[f.id], max: e.target.value } }))} /></div>
              <div className="space-y-1"><Label htmlFor={`${p.id}-${f.id}-adv`} className="text-xs">Cut off after</Label><Input id={`${p.id}-${f.id}-adv`} type="number" min={1} max={5000} value={fields[f.id].advise} onChange={(e) => setFields((x) => ({ ...x, [f.id]: { ...x[f.id], advise: e.target.value } }))} /></div>
            </div>
          </fieldset>
        ))}
        {p.placements.map((pl) => (
          <fieldset key={pl.id} className="rounded-lg border border-border p-3">
            <legend className="px-1 text-sm">{pl.label}</legend>
            <div className="grid grid-cols-3 gap-2">
              <div className="space-y-1"><Label htmlFor={`${p.id}-${pl.id}-w`} className="text-xs">Min width</Label><Input id={`${p.id}-${pl.id}-w`} type="number" value={placements[pl.id].w} onChange={(e) => setPlacements((x) => ({ ...x, [pl.id]: { ...x[pl.id], w: e.target.value } }))} /></div>
              <div className="space-y-1"><Label htmlFor={`${p.id}-${pl.id}-h`} className="text-xs">Min height</Label><Input id={`${p.id}-${pl.id}-h`} type="number" value={placements[pl.id].h} onChange={(e) => setPlacements((x) => ({ ...x, [pl.id]: { ...x[pl.id], h: e.target.value } }))} /></div>
              <div className="space-y-1"><Label htmlFor={`${p.id}-${pl.id}-mb`} className="text-xs">Max MB</Label><Input id={`${p.id}-${pl.id}-mb`} type="number" value={placements[pl.id].maxMb} onChange={(e) => setPlacements((x) => ({ ...x, [pl.id]: { ...x[pl.id], maxMb: e.target.value } }))} /></div>
              {pl.seconds && <>
                <div className="space-y-1"><Label htmlFor={`${p.id}-${pl.id}-s0`} className="text-xs">Min seconds</Label><Input id={`${p.id}-${pl.id}-s0`} type="number" value={placements[pl.id].s0} onChange={(e) => setPlacements((x) => ({ ...x, [pl.id]: { ...x[pl.id], s0: e.target.value } }))} /></div>
                <div className="space-y-1"><Label htmlFor={`${p.id}-${pl.id}-s1`} className="text-xs">Max seconds</Label><Input id={`${p.id}-${pl.id}-s1`} type="number" value={placements[pl.id].s1} onChange={(e) => setPlacements((x) => ({ ...x, [pl.id]: { ...x[pl.id], s1: e.target.value } }))} /></div>
              </>}
            </div>
          </fieldset>
        ))}
      </div>
      <div className="mt-3 grid gap-3 sm:grid-cols-[1fr_auto]">
        <div className="space-y-1"><Label htmlFor={`${p.id}-src`}>Where the platform publishes these specs (https)</Label><Input id={`${p.id}-src`} value={source} onChange={(e) => setSource(e.target.value)} placeholder="https://" /></div>
        <div className="space-y-1"><Label htmlFor={`${p.id}-chk`}>Checked on</Label><Input id={`${p.id}-chk`} type="date" value={checked} onChange={(e) => setChecked(e.target.value)} /></div>
      </div>
      <div className="mt-3 flex gap-2">
        <Button disabled={!ready || save.isPending} onClick={() => save.mutate()}>Save {p.label.split(" ")[0]} preset</Button>
        {p.overridden && <Button variant="ghost" disabled={reset.isPending} onClick={() => reset.mutate()}>Use built-in figures</Button>}
      </div>
    </section>
  );
}
