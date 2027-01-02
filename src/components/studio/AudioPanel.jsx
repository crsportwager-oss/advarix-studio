// Audio tab (Section 27): multi-track mixes of narration, dialogue, music, sound effects and ambience, each
// track with its rights record (where it came from, the provider, the licence and any voice consent).
// Mixing, clean-up and loudness normalization run in the browser; the export is a ZIP with the full mix
// and a stem per track, as WAV and/or MP3, and rights.json. The server checks every track's rights first.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { AudioLines, Download, Loader2, Play, Plus, ShieldCheck, ShieldAlert, Sparkles, Square, Trash2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { EmptyState, ErrorState, Loading, formatDate, friendlyError } from "@/components/studio/parts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { approveSound, deleteAudioMix, estimateSound, getAudioSources, prepareAudioExport, saveAudioMix } from "@/lib/audio-fns";
import { AUDIO_LIMITS, MIX_USES, TRACK_KINDS, audibleTracks, cleanTrack, mixProblems, mixSeconds, trackRights } from "@/lib/audio-rules";
import { cancelGeneration } from "@/lib/job-fns";
import { audioQuery } from "@/lib/studio-queries";

const NO_VIDEO = "__none";
const NO_CONSENT = "__none";
const secs = (n) => (n == null ? "—" : `${Math.round(n * 10) / 10} s`);

function saveBytes(filename, bytes, type) {
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Fetch and decode each file at 48 kHz (the browser's decoder resamples), as the engine expects. */
async function decodeAll(urls) {
  const ctx = new OfflineAudioContext(2, 1, AUDIO_LIMITS.sampleRate);
  const out = new Map();
  for (const [assetId, url] of Object.entries(urls)) {
    if (!url) throw new Error("An audio file couldn't be opened. Try again.");
    const res = await fetch(url);
    if (!res.ok) throw new Error("An audio file couldn't be downloaded. Try again.");
    const buf = await ctx.decodeAudioData(await res.arrayBuffer());
    out.set(assetId, { sampleRate: buf.sampleRate, channels: Array.from({ length: Math.min(2, buf.numberOfChannels) }, (_, c) => buf.getChannelData(c)) });
  }
  return out;
}

export function AudioPanel({ tenantId, projectId }) {
  const q = useQuery(audioQuery(tenantId, projectId));
  const [openId, setOpenId] = useState(null);
  const [creating, setCreating] = useState(false);
  if (q.isPending) return <Loading label="Loading audio…" />;
  if (q.isError) return <ErrorState error={q.error} onRetry={q.refetch} />;
  const d = q.data;
  const mix = creating ? { id: null, title: "New mix", use: "advertising", target_id: "social_video", reference_asset_id: null, length_seconds: null, tracks: [] } : d.mixes.find((m) => m.id === openId);
  if (mix) return <MixEditor key={mix.id ?? "new"} tenantId={tenantId} projectId={projectId} d={d} mix={mix} onBack={() => { setOpenId(null); setCreating(false); }} onCreated={(id) => { setCreating(false); setOpenId(id); }} />;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-medium">Audio</h2>
          <p className="text-sm text-muted-foreground">Mix narration, dialogue, music, sound effects and ambience on one timeline, normalized to the channel you're delivering to. Each export has the full mix, a stem per track and every track's rights record.</p>
        </div>
        {d.canEdit && <Button onClick={() => setCreating(true)}><Plus className="h-4 w-4" />New mix</Button>}
      </div>
      {d.mixes.length === 0 ? (
        <EmptyState icon={AudioLines} title="No mixes yet" description={d.audio.length ? "Start a mix and add the project's audio files as tracks." : "Upload audio in the Assets tab, or make a voice-over in Create, then start a mix here."} />
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2">
          {d.mixes.map((m) => {
            const blocked = audibleTracks(m.tracks).filter((t) => !t.rights?.ok).length;
            return (
              <li key={m.id}>
                <button type="button" onClick={() => setOpenId(m.id)} className="w-full rounded-xl border border-border bg-card p-4 text-left hover:border-primary/60 focus-visible:outline-2 focus-visible:outline-primary">
                  <div className="flex items-center justify-between gap-2"><span className="font-medium">{m.title}</span>{blocked ? <Badge variant="destructive">{blocked} rights to fix</Badge> : m.tracks.length ? <Badge variant="secondary">Rights OK</Badge> : null}</div>
                  <p className="mt-1 text-xs text-muted-foreground">{m.tracks.length} track{m.tracks.length === 1 ? "" : "s"} · {d.targets[m.target_id]?.label ?? m.target_id} · {m.last_exported_at ? `exported ${formatDate(m.last_exported_at)}` : "not exported yet"}</p>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {d.canEdit && <SoundMaker tenantId={tenantId} projectId={projectId} sound={d.sound} />}
    </div>
  );
}

function MixEditor({ tenantId, projectId, d, mix, onBack, onCreated }) {
  const qc = useQueryClient();
  const [title, setTitle] = useState(mix.title);
  const [use, setUse] = useState(mix.use);
  const [targetId, setTargetId] = useState(mix.target_id);
  const [refId, setRefId] = useState(mix.reference_asset_id);
  const [tracks, setTracks] = useState(mix.tracks);
  const [formats, setFormats] = useState({ wav: true, mp3: true });
  const [busy, setBusy] = useState(null);
  const [playing, setPlaying] = useState(null);
  const player = useRef(null);
  useEffect(() => () => { player.current?.pause(); if (player.current?.src) URL.revokeObjectURL(player.current.src); }, []);
  const refresh = () => qc.invalidateQueries({ queryKey: audioQuery(tenantId, projectId).queryKey });

  const assetOf = (id) => d.audio.find((a) => a.id === id);
  const durationOf = (id) => assetOf(id)?.duration_seconds ?? 0;
  const video = d.videos.find((v) => v.id === refId);
  const draft = { id: mix.id, title, use, target_id: targetId, length_seconds: video?.duration_seconds ?? null, tracks };
  // A live rights preview from what the page knows; the server works it out again on save and export.
  const liveRights = useMemo(() => Object.fromEntries(tracks.map((t) => {
    const asset = assetOf(t.asset_id);
    const licence = asset?.licence_id ? d.licences.find((l) => l.id === asset.licence_id) : null;
    const cid = t.consent_id ?? asset?.provenance?.consent_ids?.[0];
    const consent = cid ? d.consents.find((c) => c.id === cid) : null;
    return [t.id, trackRights(t, asset ? { ...asset, status: "ready" } : null, { licence, consent, use })];
  // eslint-disable-next-line react-hooks/exhaustive-deps
  })), [tracks, use, d]);
  const problems = mixProblems(draft, { rightsOf: (t) => liveRights[t.id], durationOf });
  const length = mixSeconds(draft, durationOf);
  const dirty = JSON.stringify({ title, use, targetId, refId, tracks: tracks.map(({ rights, ...t }) => t) }) !== JSON.stringify({ title: mix.title, use: mix.use, targetId: mix.target_id, refId: mix.reference_asset_id, tracks: mix.tracks.map(({ rights, ...t }) => t) });

  const save = useMutation({
    mutationFn: () => saveAudioMix({ data: { tenantId, projectId, mixId: mix.id, mix: { title: title.trim() || "Mix", use, target_id: targetId, reference_asset_id: refId, tracks: tracks.map(({ rights, ...t }) => t) } } }),
    onSuccess: (r) => { toast.success("Mix saved."); refresh(); if (!mix.id) onCreated(r.mix.id); else setTracks(r.mix.tracks); },
    onError: (e) => toast.error(friendlyError(e)),
  });
  const remove = useMutation({
    mutationFn: () => deleteAudioMix({ data: { tenantId, mixId: mix.id } }),
    onSuccess: () => { toast.success("Mix deleted."); refresh(); onBack(); },
    onError: (e) => toast.error(friendlyError(e)),
  });

  const addTrack = (assetId) => {
    const a = assetOf(assetId);
    const kind = a?.tags?.includes("voice") ? "narration" : a?.tags?.includes("ambience") ? "ambience" : a?.tags?.includes("sfx") ? "sfx" : "music";
    setTracks((ts) => [...ts, cleanTrack({ asset_id: assetId, name: (a?.name ?? "Track").replace(/\.[a-z0-9]+$/i, ""), kind, start: 0 })]);
  };
  const setTrack = (id, patch) => setTracks((ts) => ts.map((t) => (t.id === id ? { ...t, ...patch } : t)));

  async function preview() {
    if (playing) { player.current?.pause(); setPlaying(null); return; }
    setBusy("preview");
    try {
      const { urls } = await getAudioSources({ data: { tenantId, mixId: mix.id } });
      const [{ normalize, renderMix }, { encodeWav }] = await Promise.all([import("@/lib/audio-engine"), import("@/lib/audio-files")]);
      const buffers = await decodeAll(urls);
      const target = { id: targetId, ...d.targets[targetId] };
      const out = normalize(renderMix({ tracks, buffers, seconds: Math.max(0.5, length), sampleRate: AUDIO_LIMITS.sampleRate }), target);
      const wav = encodeWav(out.mix, AUDIO_LIMITS.sampleRate, { bits: 16 });
      if (player.current?.src) URL.revokeObjectURL(player.current.src);
      player.current = new Audio(URL.createObjectURL(new Blob([wav], { type: "audio/wav" })));
      player.current.onended = () => setPlaying(null);
      await player.current.play();
      setPlaying(out.loudness);
    } catch (e) {
      toast.error(friendlyError(e));
    } finally {
      setBusy(null);
    }
  }

  async function exportMix() {
    setBusy("export");
    try {
      const prepared = await prepareAudioExport({ data: { tenantId, mixId: mix.id } });
      const list = Object.entries(formats).filter(([, on]) => on).map(([f]) => f);
      const [{ buildAudioExport }, lame] = await Promise.all([import("@/lib/audio-export"), list.includes("mp3") ? import("@breezystack/lamejs") : Promise.resolve(null)]);
      const buffers = await decodeAll(prepared.urls);
      const x = buildAudioExport({ mix: { ...mix, title, use, tracks }, buffers, prepared, formats: list, Mp3Encoder: lame?.Mp3Encoder ?? null });
      saveBytes(x.filename, x.zip, "application/zip");
      const l = x.loudness;
      toast.success(l.finalLufs == null ? "Exported without normalizing." : `Exported at ${l.finalLufs} LUFS, true peak ${l.finalTruePeak} dBTP${l.heldBack ? " (held back to stay under the peak ceiling)" : ""}.`);
      refresh();
    } catch (e) {
      toast.error(friendlyError(e));
      refresh();
    } finally {
      setBusy(null);
    }
  }

  const unusedAudio = d.audio;
  return (
    <div className="space-y-4">
      <Button variant="ghost" size="sm" onClick={onBack}>← All mixes</Button>
      <section aria-labelledby="mix-settings" className="rounded-xl border border-border bg-card p-4">
        <h2 id="mix-settings" className="sr-only">Mix settings</h2>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="space-y-1"><Label htmlFor="mix-title">Name</Label><Input id="mix-title" value={title} maxLength={AUDIO_LIMITS.title} onChange={(e) => setTitle(e.target.value)} disabled={!d.canEdit} /></div>
          <div className="space-y-1">
            <Label htmlFor="mix-use">Used for</Label>
            <Select value={use} onValueChange={setUse} disabled={!d.canEdit}><SelectTrigger id="mix-use"><SelectValue /></SelectTrigger><SelectContent>{Object.entries(MIX_USES).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}</SelectContent></Select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="mix-target">Loudness target</Label>
            <Select value={targetId} onValueChange={setTargetId} disabled={!d.canEdit}><SelectTrigger id="mix-target"><SelectValue /></SelectTrigger><SelectContent>{Object.entries(d.targets).map(([k, t]) => <SelectItem key={k} value={k}>{t.label}{t.lufs != null ? ` · ${t.lufs} LUFS, ${t.truePeak} dBTP` : ""}</SelectItem>)}</SelectContent></Select>
          </div>
          <div className="space-y-1">
            <Label htmlFor="mix-video">Sync to video</Label>
            <Select value={refId ?? NO_VIDEO} onValueChange={(v) => setRefId(v === NO_VIDEO ? null : v)} disabled={!d.canEdit}><SelectTrigger id="mix-video"><SelectValue /></SelectTrigger><SelectContent><SelectItem value={NO_VIDEO}>No video: length from the tracks</SelectItem>{d.videos.map((v) => <SelectItem key={v.id} value={v.id}>{v.name} · {secs(v.duration_seconds)}</SelectItem>)}</SelectContent></Select>
          </div>
        </div>
        <p className="mt-2 text-xs text-muted-foreground">Length {secs(length)}{video ? `, from ${video.name}` : ""}. Tracks start at the time you set, in seconds from the start of the video.</p>
      </section>

      <section aria-labelledby="mix-tracks" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="mix-tracks" className="font-medium">Tracks <span className="text-sm font-normal text-muted-foreground">({tracks.length} of {AUDIO_LIMITS.tracks})</span></h2>
          {d.canEdit && tracks.length < AUDIO_LIMITS.tracks && (unusedAudio.length ? (
            <Select value="" onValueChange={addTrack}><SelectTrigger className="w-64" aria-label="Add a track"><SelectValue placeholder="Add a track…" /></SelectTrigger><SelectContent>{unusedAudio.map((a) => <SelectItem key={a.id} value={a.id}>{a.name} · {secs(a.duration_seconds)}</SelectItem>)}</SelectContent></Select>
          ) : <span className="text-xs text-muted-foreground">Upload audio in the Assets tab to add tracks.</span>)}
        </div>
        {tracks.length > 0 && <Timeline tracks={tracks} length={Math.max(length, 1)} durationOf={durationOf} />}
        {tracks.map((t) => <TrackRow key={t.id} tenantId={tenantId} t={t} asset={assetOf(t.asset_id)} rights={liveRights[t.id]} consents={d.consents} canEdit={d.canEdit} onChange={(p) => setTrack(t.id, p)} onRemove={() => setTracks((ts) => ts.filter((x) => x.id !== t.id))} />)}
      </section>

      {(problems.errors.length > 0 || problems.warnings.length > 0) && (
        <ul className="space-y-1 rounded-lg border border-border p-3 text-sm" aria-label="Before exporting">
          {problems.errors.map((p, i) => <li key={`e${i}`} className="text-destructive">{p.message}</li>)}
          {problems.warnings.map((p, i) => <li key={`w${i}`} className="text-amber-400">{p.message}</li>)}
        </ul>
      )}

      {d.canEdit && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-card p-4">
          <Button onClick={() => save.mutate()} disabled={save.isPending || (!dirty && mix.id)}>{save.isPending && <Loader2 className="h-4 w-4 animate-spin" />}Save mix</Button>
          <Button variant="outline" onClick={preview} disabled={!mix.id || dirty || busy === "export" || !audibleTracks(tracks).length}>{busy === "preview" ? <Loader2 className="h-4 w-4 animate-spin" /> : playing ? <Square className="h-4 w-4" /> : <Play className="h-4 w-4" />}{playing ? "Stop" : "Preview mix"}</Button>
          <fieldset className="flex items-center gap-3 text-sm">
            <legend className="sr-only">Export formats</legend>
            {["wav", "mp3"].map((f) => <label key={f} className="flex items-center gap-1.5"><Checkbox checked={formats[f]} onCheckedChange={(v) => setFormats((x) => ({ ...x, [f]: v === true }))} />{f.toUpperCase()}</label>)}
          </fieldset>
          <Button onClick={exportMix} disabled={!mix.id || dirty || !problems.ready || busy != null || !(formats.wav || formats.mp3)}>{busy === "export" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}Export mix and stems</Button>
          {mix.id && <Button variant="ghost" className="ml-auto text-destructive" onClick={() => remove.mutate()} disabled={remove.isPending}><Trash2 className="h-4 w-4" />Delete mix</Button>}
          <p className="w-full text-xs text-muted-foreground">
            {dirty ? "Save the mix to preview or export it. " : ""}
            {playing ? `Playing at ${playing.finalLufs ?? playing.measured} LUFS. ` : ""}
            The export is a ZIP: the full mix and one stem per track (the stems add up to the mix), WAV 24-bit 48 kHz and/or MP3 192 kbps, with rights.json and CREDITS.txt. Each file names its sources and licences in its metadata.
          </p>
        </div>
      )}
    </div>
  );
}

function Timeline({ tracks, length, durationOf }) {
  return (
    <div className="rounded-lg border border-border p-3" aria-hidden>
      {tracks.map((t) => {
        const dur = Math.max(0, (t.trim_out ?? durationOf(t.asset_id)) - t.trim_in);
        return (
          <div key={t.id} className="relative my-1 h-4 rounded bg-muted/40">
            <div className={`absolute inset-y-0 rounded ${t.mute ? "bg-muted" : t.rights?.ok === false ? "bg-destructive/60" : "bg-primary/60"}`} style={{ left: `${Math.min(100, (t.start / length) * 100)}%`, width: `${Math.max(0.5, Math.min(100 - (t.start / length) * 100, (dur / length) * 100))}%` }} />
            <span className="absolute left-1 top-0 text-[10px] leading-4">{t.name}</span>
          </div>
        );
      })}
    </div>
  );
}

function NumberField({ id, label, value, onChange, step = 0.1, min, max, disabled }) {
  return (
    <div className="space-y-1">
      <Label htmlFor={id} className="text-xs">{label}</Label>
      <Input id={id} type="number" step={step} min={min} max={max} value={value ?? ""} disabled={disabled} onChange={(e) => onChange(e.target.value === "" ? null : Number(e.target.value))} />
    </div>
  );
}

function TrackRow({ tenantId, t, asset, rights, consents, canEdit, onChange, onRemove }) {
  const p = `trk-${t.id}`;
  const voice = TRACK_KINDS[t.kind].voice && !asset?.provenance?.job_id;
  return (
    <article aria-labelledby={`${p}-h`} className={`rounded-xl border p-4 ${rights?.ok === false && !t.mute ? "border-destructive/60" : "border-border"} bg-card`}>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <h3 id={`${p}-h`} className="font-medium">{t.name}</h3>
        <Badge variant="outline">{TRACK_KINDS[t.kind].label}</Badge>
        {rights?.ok ? <Badge variant="secondary"><ShieldCheck className="h-3 w-3" />Rights OK</Badge> : <Badge variant="destructive"><ShieldAlert className="h-3 w-3" />Rights needed</Badge>}
        {canEdit && <Button variant="ghost" size="sm" className="ml-auto" onClick={onRemove} aria-label={`Remove ${t.name}`}><Trash2 className="h-4 w-4" /></Button>}
      </div>
      <div className="grid gap-3 sm:grid-cols-3 lg:grid-cols-6">
        <div className="space-y-1 sm:col-span-2"><Label htmlFor={`${p}-name`} className="text-xs">Track name</Label><Input id={`${p}-name`} value={t.name} maxLength={AUDIO_LIMITS.name} disabled={!canEdit} onChange={(e) => onChange({ name: e.target.value })} /></div>
        <div className="space-y-1">
          <Label htmlFor={`${p}-kind`} className="text-xs">Kind</Label>
          <Select value={t.kind} onValueChange={(v) => onChange({ kind: v })} disabled={!canEdit}><SelectTrigger id={`${p}-kind`}><SelectValue /></SelectTrigger><SelectContent>{Object.entries(TRACK_KINDS).map(([k, v]) => <SelectItem key={k} value={k}>{v.label}</SelectItem>)}</SelectContent></Select>
        </div>
        <NumberField id={`${p}-start`} label="Starts at (s)" value={t.start} min={0} disabled={!canEdit} onChange={(v) => onChange({ start: Math.max(0, v ?? 0) })} />
        <NumberField id={`${p}-in`} label="Trim start (s)" value={t.trim_in} min={0} disabled={!canEdit} onChange={(v) => onChange({ trim_in: Math.max(0, v ?? 0) })} />
        <NumberField id={`${p}-out`} label={`Trim end (s, of ${secs(asset?.duration_seconds)})`} value={t.trim_out} min={0} disabled={!canEdit} onChange={(v) => onChange({ trim_out: v })} />
        <NumberField id={`${p}-gain`} label="Gain (dB)" value={t.gain_db} step={0.5} min={-60} max={12} disabled={!canEdit} onChange={(v) => onChange({ gain_db: Math.min(12, Math.max(-60, v ?? 0)) })} />
        <NumberField id={`${p}-pan`} label="Pan (−1 left, 1 right)" value={t.pan} step={0.1} min={-1} max={1} disabled={!canEdit} onChange={(v) => onChange({ pan: Math.min(1, Math.max(-1, v ?? 0)) })} />
        <NumberField id={`${p}-fi`} label="Fade in (s)" value={t.fade_in} min={0} max={30} disabled={!canEdit} onChange={(v) => onChange({ fade_in: Math.min(30, Math.max(0, v ?? 0)) })} />
        <NumberField id={`${p}-fo`} label="Fade out (s)" value={t.fade_out} min={0} max={30} disabled={!canEdit} onChange={(v) => onChange({ fade_out: Math.min(30, Math.max(0, v ?? 0)) })} />
        <div className="flex flex-col justify-end gap-1.5 text-sm sm:col-span-2">
          <label className="flex items-center gap-1.5"><Checkbox checked={t.mute} disabled={!canEdit} onCheckedChange={(v) => onChange({ mute: v === true })} />Mute</label>
          <label className="flex items-center gap-1.5"><Checkbox checked={t.solo} disabled={!canEdit} onCheckedChange={(v) => onChange({ solo: v === true })} />Solo</label>
          <label className="flex items-center gap-1.5"><Checkbox checked={t.cleanup} disabled={!canEdit} onCheckedChange={(v) => onChange({ cleanup: v === true })} />Clean up (cut rumble, quiet the noise between words)</label>
        </div>
      </div>
      {(voice || t.consent_id) && (
        <div className="mt-3 max-w-md space-y-1">
          <Label htmlFor={`${p}-consent`} className="text-xs">Voice consent of the person speaking</Label>
          <Select value={t.consent_id ?? NO_CONSENT} onValueChange={(v) => onChange({ consent_id: v === NO_CONSENT ? null : v })} disabled={!canEdit}>
            <SelectTrigger id={`${p}-consent`}><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value={NO_CONSENT}>None linked</SelectItem>{consents.map((c) => <SelectItem key={c.id} value={c.id}>{c.subject_name} · {c.scope === "both" ? "likeness and voice" : "voice"}</SelectItem>)}</SelectContent>
          </Select>
        </div>
      )}
      <RightsRecord tenantId={tenantId} rights={rights} />
    </article>
  );
}

function RightsRecord({ tenantId, rights: r }) {
  if (!r) return null;
  return (
    <dl className="mt-3 grid gap-x-4 gap-y-1 rounded-lg bg-muted/30 p-3 text-xs sm:grid-cols-4">
      <div><dt className="text-muted-foreground">Source</dt><dd>{r.source === "generated" ? "Generated" : r.source === "upload" ? "Uploaded" : "—"}</dd></div>
      <div><dt className="text-muted-foreground">Provider</dt><dd>{r.provider ? `${r.provider}${r.voice ? `, voice ${r.voice}` : ""}` : r.source === "upload" ? "Not applicable" : "—"}</dd></div>
      <div><dt className="text-muted-foreground">Licence</dt><dd>{r.licence ? `${r.licence.type ?? "Licence"}${r.licence.commercial_use ? ", commercial use" : ", no commercial use"}${r.licence.attribution ? ` · credit: ${r.licence.attribution}` : ""}` : r.source === "generated" ? "Provider's terms" : "None linked"}</dd></div>
      <div><dt className="text-muted-foreground">Consent</dt><dd>{r.consent ? `${r.consent.subject} · ${r.consent.status}` : "Not needed or none linked"}</dd></div>
      {!r.ok && <p className="text-destructive sm:col-span-4">{r.reason} <Link to="/w/$tenantId/rights" params={{ tenantId }} className="text-primary underline underline-offset-2 hover:decoration-2">Licences and consent</Link></p>}
    </dl>
  );
}

function SoundMaker({ tenantId, projectId, sound }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState("sfx");
  const [prompt, setPrompt] = useState("");
  const [seconds, setSeconds] = useState(5);
  const [job, setJob] = useState(null);
  const [key, setKey] = useState(() => crypto.randomUUID());
  const reset = () => { setJob(null); setKey(crypto.randomUUID()); };
  const estimate = useMutation({ mutationFn: () => estimateSound({ data: { tenantId, projectId, kind, prompt, seconds, idempotencyKey: key } }), onSuccess: (r) => setJob(r.job), onError: (e) => toast.error(friendlyError(e)) });
  const approve = useMutation({
    mutationFn: () => approveSound({ data: { tenantId, generationId: job.id } }),
    onSuccess: (r) => {
      setJob(r.job);
      if (r.job.output_asset_ids.length) { toast.success("Sound saved to the project. Add it as a track."); qc.invalidateQueries({ queryKey: audioQuery(tenantId, projectId).queryKey }); setOpen(false); reset(); setPrompt(""); }
      else toast.error(r.job.error_message ?? "The sound couldn't be made. You weren't charged.");
    },
    onError: (e) => toast.error(friendlyError(e)),
  });
  const cancel = useMutation({ mutationFn: () => cancelGeneration({ data: { tenantId, generationId: job.id } }), onSettled: reset });
  return (
    <section aria-labelledby="sound-h" className="rounded-xl border border-border bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 id="sound-h" className="font-medium">Sound effects and ambience</h2>
          <p className="text-sm text-muted-foreground">{sound.available ? `Describe a sound and it's made for you, priced at ${sound.creditsPerSecond} credits a second. It's saved to the project as a generated file.` : sound.configured ? "Sound effects have no price yet, so they can't run. An admin sets it in Admin › Model prices." : "Not switched on yet: sound effects need the ElevenLabs key. Upload your own sounds in the Assets tab meanwhile."}</p>
        </div>
        <Button variant="outline" disabled={!sound.available} onClick={() => setOpen(true)}><Sparkles className="h-4 w-4" />Make a sound</Button>
      </div>
      <Dialog open={open} onOpenChange={(v) => { setOpen(v); if (!v && job?.state === "estimated") cancel.mutate(); }}>
        <DialogContent>
          <DialogHeader><DialogTitle>Make a sound</DialogTitle><DialogDescription>You'll see the price before anything is charged.</DialogDescription></DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1"><Label htmlFor="sfx-kind">Kind</Label><Select value={kind} onValueChange={setKind} disabled={Boolean(job)}><SelectTrigger id="sfx-kind"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="sfx">Sound effect</SelectItem><SelectItem value="ambience">Ambience</SelectItem></SelectContent></Select></div>
            <div className="space-y-1"><Label htmlFor="sfx-prompt">Describe it</Label><Textarea id="sfx-prompt" value={prompt} maxLength={AUDIO_LIMITS.sfxPrompt} disabled={Boolean(job)} onChange={(e) => setPrompt(e.target.value)} placeholder={kind === "sfx" ? "A glass jar lid twisting open, close up" : "A busy outdoor market in the afternoon, distant chatter"} /></div>
            <div className="space-y-1"><Label htmlFor="sfx-seconds">Length (seconds, {AUDIO_LIMITS.sfxSeconds[0]}–{AUDIO_LIMITS.sfxSeconds[1]})</Label><Input id="sfx-seconds" type="number" step={0.5} min={AUDIO_LIMITS.sfxSeconds[0]} max={AUDIO_LIMITS.sfxSeconds[1]} value={seconds} disabled={Boolean(job)} onChange={(e) => setSeconds(Number(e.target.value))} /></div>
            {job?.state === "estimated" && <p className="text-sm">Price: up to <strong>{job.estimated_credits}</strong> credits. Nothing's charged until you approve.</p>}
          </div>
          <DialogFooter>
            {!job ? (
              <Button disabled={prompt.trim().length < 3 || !(seconds >= AUDIO_LIMITS.sfxSeconds[0] && seconds <= AUDIO_LIMITS.sfxSeconds[1]) || estimate.isPending} onClick={() => estimate.mutate()}>{estimate.isPending && <Loader2 className="h-4 w-4 animate-spin" />}See the price</Button>
            ) : (
              <>
                <Button variant="ghost" onClick={() => cancel.mutate()} disabled={approve.isPending}>Change it</Button>
                <Button onClick={() => approve.mutate()} disabled={approve.isPending || job.state !== "estimated"}>{approve.isPending && <Loader2 className="h-4 w-4 animate-spin" />}Approve and make it</Button>
              </>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
