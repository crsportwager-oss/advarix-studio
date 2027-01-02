// Loudness targets (Section 27): each channel's integrated loudness and true-peak ceiling, as the audio
// studio normalizes exports to them. Editable configuration, so a channel's new delivery spec can be
// applied without a release. Administrators only; every change is in the admin audit log.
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
import { getLoudnessTargets, saveLoudnessTarget } from "@/lib/audio-fns";
import { useAuth } from "@/lib/AuthContext";

export const Route = createFileRoute("/_authed/admin/loudness")({
  head: () => ({ meta: [{ title: "Loudness targets · Advarix Studio admin" }] }),
  component: LoudnessAdmin,
});

function LoudnessAdmin() {
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";
  const { data, error, isPending, refetch } = useQuery({ queryKey: ["admin", "loudness"], queryFn: () => getLoudnessTargets({ data: {} }), enabled: isAdmin });
  return (
    <div className="min-h-screen">
      <header className="flex items-center justify-between border-b border-border px-6 py-4"><AdvarixLogo /><AccountMenu /></header>
      <main id="main" tabIndex={-1} className="mx-auto max-w-4xl px-6 py-10">
        <Link to="/admin" className="mb-6 inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="h-4 w-4" aria-hidden /> Admin</Link>
        <PageHeader title="Loudness targets" description="The loudness each channel expects, as audio exports are normalized to it. When a channel publishes a new delivery spec, update it here with the page you read it on." />
        {!isAdmin ? (
          <p className="rounded-xl border border-border bg-card p-6 text-sm text-muted-foreground">Only Advarix Studio administrators can change loudness targets.</p>
        ) : isPending ? <Loading /> : error ? <ErrorState error={error} onRetry={refetch} /> : (
          <div className="space-y-4">{data.targets.map((t) => <TargetForm key={t.id} target={t} />)}</div>
        )}
      </main>
    </div>
  );
}

function TargetForm({ target: t }) {
  const qc = useQueryClient();
  const [lufs, setLufs] = useState(String(t.lufs));
  const [peak, setPeak] = useState(String(t.truePeak));
  const [source, setSource] = useState(t.source?.startsWith("https://") ? t.source : "");
  const done = () => qc.invalidateQueries({ queryKey: ["admin", "loudness"] });
  const save = useMutation({
    mutationFn: () => saveLoudnessTarget({ data: { target: t.id, lufs: Number(lufs), truePeak: Number(peak), ...(source ? { source } : {}) } }),
    onSuccess: () => { toast.success(`${t.label}: saved. Exports use it now.`); done(); },
    onError: (e) => toast.error(friendlyError(e)),
  });
  const reset = useMutation({ mutationFn: () => saveLoudnessTarget({ data: { target: t.id, reset: true } }), onSuccess: () => { toast.success("Back to the built-in figures."); done(); }, onError: (e) => toast.error(friendlyError(e)) });
  return (
    <section aria-labelledby={`h-${t.id}`} className="rounded-xl border border-border bg-card p-5">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 id={`h-${t.id}`} className="font-medium">{t.label}</h2>
        {t.changed ? <Badge variant="outline">Edited · built-in {t.default_lufs} LUFS, {t.default_true_peak} dBTP</Badge> : <Badge variant="secondary">Built-in figures</Badge>}
      </div>
      <div className="grid gap-3 sm:grid-cols-[8rem_8rem_1fr]">
        <div className="space-y-1"><Label htmlFor={`${t.id}-lufs`}>Loudness (LUFS)</Label><Input id={`${t.id}-lufs`} type="number" step="0.5" min={-31} max={-5} value={lufs} onChange={(e) => setLufs(e.target.value)} /></div>
        <div className="space-y-1"><Label htmlFor={`${t.id}-tp`}>True peak (dBTP)</Label><Input id={`${t.id}-tp`} type="number" step="0.5" min={-9} max={0} value={peak} onChange={(e) => setPeak(e.target.value)} /></div>
        <div className="space-y-1"><Label htmlFor={`${t.id}-src`}>Where the spec is published (https)</Label><Input id={`${t.id}-src`} value={source} onChange={(e) => setSource(e.target.value)} placeholder="https://" /></div>
      </div>
      <div className="mt-3 flex gap-2">
        <Button disabled={save.isPending || lufs === "" || peak === ""} onClick={() => save.mutate()}>Save target</Button>
        {t.changed && <Button variant="ghost" disabled={reset.isPending} onClick={() => reset.mutate()}>Use built-in figures</Button>}
      </div>
    </section>
  );
}
