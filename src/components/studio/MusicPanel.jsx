// Music tab (Section 28): original jingles, soundtracks, instrumentals and ambient tracks, with mood, tempo,
// instrument and length controls. A request that copies a song or imitates a named artist's voice is
// stopped as it's typed and again on the server. Every track has a licence record to download.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FileText, Loader2, Music, ShieldAlert, Sparkles } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { EmptyState, ErrorState, Loading, formatDate, friendlyError } from "@/components/studio/parts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { cancelGeneration } from "@/lib/job-fns";
import { approveMusic, estimateMusic, getMusicLicence } from "@/lib/music-fns";
import { INSTRUMENTS, MOODS, MUSIC_KINDS, MUSIC_LIMITS, cleanMusicRequest, musicRequestProblems } from "@/lib/music-rules";
import { musicQuery } from "@/lib/studio-queries";

function saveFile(filename, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function MusicPanel({ tenantId, projectId }) {
  const q = useQuery(musicQuery(tenantId, projectId));
  if (q.isPending) return <Loading label="Loading music…" />;
  if (q.isError) return <ErrorState error={q.error} onRetry={q.refetch} />;
  const d = q.data;
  return (
    <div className="space-y-4">
      <div>
        <h2 className="font-medium">Music</h2>
        <p className="text-sm text-muted-foreground">Original jingles, soundtracks, instrumentals and ambient tracks for your videos and ads. Every track comes with a licence record you can download. Use a track in a mix from the Audio tab.</p>
      </div>
      {d.canEdit && <MusicForm tenantId={tenantId} projectId={projectId} d={d} />}
      <section aria-labelledby="music-tracks" className="space-y-3">
        <h2 id="music-tracks" className="font-medium">Tracks</h2>
        {d.tracks.length === 0 ? <EmptyState icon={Music} title="No music yet" description="Tracks you make appear here, each with its licence record." /> : (
          <ul className="space-y-3">{d.tracks.map((t) => <TrackItem key={t.id} tenantId={tenantId} t={t} />)}</ul>
        )}
      </section>
    </div>
  );
}

function StatusNote({ status }) {
  if (status.available) return null;
  const text = !status.configured ? "Music isn't switched on yet: it needs the ElevenLabs key."
    : !status.termsConfirmed ? "Music isn't switched on yet: an administrator needs to confirm the music provider's commercial terms for this account's plan."
      : "Music has no price yet, so it can't run. An admin sets it in Admin › Model prices.";
  return <p role="status" className="rounded-lg border border-border p-3 text-sm text-muted-foreground">{text}</p>;
}

function MusicForm({ tenantId, projectId, d }) {
  const qc = useQueryClient();
  const [f, setF] = useState({ kind: "jingle", title: "", moods: [], bpm: "", instruments: [], description: "", seconds: MUSIC_KINDS.jingle.seconds, vocals: false, lyrics: "", lyrics_confirmed: false });
  const [extra, setExtra] = useState("");
  const [job, setJob] = useState(null);
  const [key, setKey] = useState(() => crypto.randomUUID());
  const set = (patch) => { setF((x) => ({ ...x, ...patch })); if (job) { setJob(null); setKey(crypto.randomUUID()); } };
  const req = useMemo(() => cleanMusicRequest({ ...f, bpm: f.bpm === "" ? null : Number(f.bpm) }), [f]);
  const problems = musicRequestProblems(req);
  const policy = problems.filter((p) => p.code === "POLICY_BLOCKED");
  const toggle = (list, v, max) => (list.includes(v) ? list.filter((x) => x !== v) : list.length < max ? [...list, v] : list);
  const payload = { ...req, bpm: req.bpm ?? null };

  const estimate = useMutation({ mutationFn: () => estimateMusic({ data: { tenantId, projectId, request: payload, idempotencyKey: key } }), onSuccess: (r) => setJob(r.job), onError: (e) => toast.error(friendlyError(e)) });
  const approve = useMutation({
    mutationFn: () => approveMusic({ data: { tenantId, generationId: job.id } }),
    onSuccess: (r) => {
      if (r.job.output_asset_ids.length) {
        toast.success(`"${req.title}" is ready, with its licence record.`);
        qc.invalidateQueries({ queryKey: musicQuery(tenantId, projectId).queryKey });
        setJob(null); setKey(crypto.randomUUID());
      } else {
        setJob(r.job);
        toast.error(r.job.error_code === "failed_policy" || r.job.state === "failed_policy" ? "The music provider refused this request. You weren't charged. Describe the sound without naming artists or songs." : r.job.error_message ?? "The track couldn't be made. You weren't charged.");
      }
    },
    onError: (e) => toast.error(friendlyError(e)),
  });
  const cancel = useMutation({ mutationFn: () => cancelGeneration({ data: { tenantId, generationId: job.id } }), onSettled: () => { setJob(null); setKey(crypto.randomUUID()); } });

  return (
    <section aria-labelledby="music-new" className="space-y-4 rounded-xl border border-border bg-card p-4">
      <h2 id="music-new" className="font-medium">Make a track</h2>
      <StatusNote status={d.status} />
      <div className="grid gap-3 sm:grid-cols-3">
        <div className="space-y-1">
          <Label htmlFor="mu-kind">Kind</Label>
          <Select value={f.kind} onValueChange={(v) => set({ kind: v, seconds: MUSIC_KINDS[v].seconds, vocals: v === "ambient" ? false : f.vocals })}>
            <SelectTrigger id="mu-kind"><SelectValue /></SelectTrigger>
            <SelectContent>{Object.entries(MUSIC_KINDS).map(([k, v]) => <SelectItem key={k} value={k}>{v.label}: {v.hint.toLowerCase()}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        <div className="space-y-1"><Label htmlFor="mu-title">Name</Label><Input id="mu-title" value={f.title} maxLength={MUSIC_LIMITS.title} onChange={(e) => set({ title: e.target.value })} placeholder={`${MUSIC_KINDS[f.kind].label} for…`} /></div>
        <div className="grid grid-cols-2 gap-2">
          <div className="space-y-1"><Label htmlFor="mu-seconds">Length (s)</Label><Input id="mu-seconds" type="number" min={MUSIC_LIMITS.seconds[0]} max={MUSIC_LIMITS.seconds[1]} value={f.seconds} onChange={(e) => set({ seconds: Number(e.target.value) })} /></div>
          <div className="space-y-1"><Label htmlFor="mu-bpm">Tempo (BPM)</Label><Input id="mu-bpm" type="number" min={MUSIC_LIMITS.bpm[0]} max={MUSIC_LIMITS.bpm[1]} value={f.bpm} placeholder="Any" onChange={(e) => set({ bpm: e.target.value })} /></div>
        </div>
      </div>
      <fieldset>
        <legend className="mb-1.5 text-sm font-medium">Mood <span className="font-normal text-muted-foreground">(up to 3)</span></legend>
        <div className="flex flex-wrap gap-1.5">{MOODS.map((m) => <Button key={m} type="button" size="sm" variant={f.moods.includes(m) ? "default" : "outline"} aria-pressed={f.moods.includes(m)} onClick={() => set({ moods: toggle(f.moods, m, 3) })}>{m}</Button>)}</div>
      </fieldset>
      <fieldset>
        <legend className="mb-1.5 text-sm font-medium">Instruments <span className="font-normal text-muted-foreground">(up to {MUSIC_LIMITS.instruments})</span></legend>
        <div className="flex flex-wrap gap-1.5">
          {[...new Set([...INSTRUMENTS, ...f.instruments])].map((i) => <Button key={i} type="button" size="sm" variant={f.instruments.includes(i) ? "default" : "outline"} aria-pressed={f.instruments.includes(i)} onClick={() => set({ instruments: toggle(f.instruments, i, MUSIC_LIMITS.instruments) })}>{i}</Button>)}
        </div>
        <div className="mt-2 flex max-w-sm gap-2">
          <Input aria-label="Another instrument" value={extra} maxLength={MUSIC_LIMITS.instrument} onChange={(e) => setExtra(e.target.value)} placeholder="Another instrument" />
          <Button type="button" variant="outline" disabled={!extra.trim() || f.instruments.length >= MUSIC_LIMITS.instruments} onClick={() => { set({ instruments: [...f.instruments, extra.trim().toLowerCase()] }); setExtra(""); }}>Add</Button>
        </div>
      </fieldset>
      <div className="space-y-1">
        <Label htmlFor="mu-desc">Describe the sound</Label>
        <Textarea id="mu-desc" value={f.description} maxLength={MUSIC_LIMITS.description} onChange={(e) => set({ description: e.target.value })} placeholder="Bright West African highlife feel, warm and confident, building to a big finish for the logo." />
        <p className="text-xs text-muted-foreground">Describe genre, era, instruments and feel. Don't name artists or songs: Studio makes original music only, and won't copy a song or imitate anyone's voice.</p>
      </div>
      {f.kind !== "ambient" && (
        <div className="space-y-2">
          <label className="flex items-center gap-2 text-sm"><Switch checked={f.vocals} onCheckedChange={(v) => set({ vocals: v })} aria-label="Sung vocals" />Sung vocals (your own lyrics)</label>
          {f.vocals && (
            <>
              <Textarea aria-label="Lyrics" value={f.lyrics} maxLength={MUSIC_LIMITS.lyrics} onChange={(e) => set({ lyrics: e.target.value })} placeholder="Golden Touch, glow so much…" />
              <label className="flex items-start gap-2 text-sm"><Checkbox checked={f.lyrics_confirmed} onCheckedChange={(v) => set({ lyrics_confirmed: v === true })} className="mt-0.5" />I wrote these lyrics, or we have the rights to use them. They're not taken from an existing song.</label>
              <p className="text-xs text-muted-foreground">The voice is a new, generated singer. Studio won't make music in a real person's voice.</p>
            </>
          )}
        </div>
      )}
      {problems.length > 0 && (
        <ul className="space-y-1 text-sm" aria-label="Before this can be made">
          {problems.map((p, i) => <li key={i} className={p.code === "POLICY_BLOCKED" ? "flex gap-1.5 text-destructive" : "text-amber-400"}>{p.code === "POLICY_BLOCKED" && <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />}{p.message}</li>)}
        </ul>
      )}
      <div className="flex flex-wrap items-center gap-3">
        {!job ? (
          <Button disabled={!d.status.available || problems.length > 0 || estimate.isPending} onClick={() => estimate.mutate()}>{estimate.isPending && <Loader2 className="h-4 w-4 animate-spin" />}See the price</Button>
        ) : job.state === "estimated" ? (
          <>
            <p className="text-sm">Up to <strong>{job.estimated_credits}</strong> credits for {req.seconds} seconds. Nothing's charged until you approve.</p>
            <Button onClick={() => approve.mutate()} disabled={approve.isPending}>{approve.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}Approve and make it</Button>
            <Button variant="ghost" onClick={() => cancel.mutate()} disabled={approve.isPending}>Cancel</Button>
          </>
        ) : null}
        {policy.length === 0 && d.terms && <p className="text-xs text-muted-foreground">Licensed for: {d.terms.permitted_uses.join(", ")}. Not for: {d.terms.excluded_uses.join(", ") || "no exclusions"}.</p>}
      </div>
    </section>
  );
}

function TrackItem({ tenantId, t }) {
  const download = useMutation({
    mutationFn: () => getMusicLicence({ data: { tenantId, assetId: t.id } }),
    onSuccess: (r) => {
      saveFile(`${r.filename}.txt`, r.text, "text/plain;charset=utf-8");
      saveFile(`${r.filename}.json`, `${JSON.stringify(r.json, null, 2)}\n`, "application/json");
      toast.success(`Licence record downloaded for ${t.name}.`);
    },
    onError: (e) => toast.error(friendlyError(e)),
  });
  return (
    <li aria-label={t.name} className="rounded-xl border border-border bg-card p-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{t.request?.title ?? t.name}</span>
        {t.request?.kind && <Badge variant="outline">{MUSIC_KINDS[t.request.kind]?.label}</Badge>}
        {t.licence ? <Badge variant="secondary">Licence {t.licence.commercial_use ? "· commercial use" : ""}</Badge> : <Badge variant="destructive">No licence recorded</Badge>}
        <span className="text-xs text-muted-foreground">{t.duration_seconds ? `${Math.round(t.duration_seconds)} s · ` : ""}{formatDate(t.created_date)}</span>
        <Button size="sm" variant="outline" className="ml-auto" onClick={() => download.mutate()} disabled={download.isPending}><FileText className="h-4 w-4" />Licence record</Button>
      </div>
      {t.request && <p className="mt-1 text-xs text-muted-foreground">{[t.request.moods?.join(", "), t.request.bpm ? `${t.request.bpm} BPM` : null, t.request.instruments?.join(", "), t.request.vocals ? "vocals" : "instrumental"].filter(Boolean).join(" · ")}</p>}
      {t.licence?.attribution_required && <p className="mt-1 text-xs">Credit: {t.licence.attribution_text}</p>}
      {t.url && <audio controls preload="none" src={t.url} className="mt-2 w-full" aria-label={`Play ${t.name}`} />}
    </li>
  );
}
