// Languages tab (Section 29): one video or recording made into language versions. Transcribe it (or import
// subtitles), check the flagged lines, translate with brand terms kept as written, correct what's flagged,
// dub in stock voices or, with consent, the speaker's own voice, and export every language at once.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { AlertTriangle, Check, Download, Film, Languages, Loader2, Mic, Plus, Trash2, Upload } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { EmptyState, ErrorState, Loading, friendlyError } from "@/components/studio/parts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { cancelGeneration } from "@/lib/job-fns";
import {
  approveLocalize, continueDub, correctLines, deleteLocalization, estimateLocalize, getLocalizationMedia, importSubtitles, prepareLanguageExport,
  preserveVoice, removePreservedVoice, saveLocalization, saveTranscript, setDubVoices, setLanguages,
} from "@/lib/localize-fns";
import { LOCALIZE_LIMITS, needsReview, sourceFlags, toSrt, toVtt, translationFlags, variantSegments, variantStatus, voicePreservation } from "@/lib/localize-rules";
import { localizeQuery } from "@/lib/studio-queries";

const NONE = "__none";
const time = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, "0")}.${String(Math.floor((t % 1) * 10))}`;
function saveBlob(filename, data, type) {
  const url = URL.createObjectURL(data instanceof Blob ? data : new Blob([data], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
const fileBase = (s) => String(s).replace(/[^\p{L}\p{N} _-]+/gu, "").trim().replace(/\s+/g, "-").slice(0, 60) || "project";

export function LocalizePanel({ tenantId, projectId }) {
  const q = useQuery(localizeQuery(tenantId, projectId));
  const [openId, setOpenId] = useState(null);
  if (q.isPending) return <Loading label="Loading language versions…" />;
  if (q.isError) return <ErrorState error={q.error} onRetry={q.refetch} />;
  const d = q.data;
  const loc = d.localizations.find((l) => l.id === openId);
  if (loc) return <LocEditor tenantId={tenantId} projectId={projectId} d={d} loc={loc} onBack={() => setOpenId(null)} />;
  return (
    <div className="space-y-4">
      <div>
        <h2 className="font-medium">Languages</h2>
        <p className="text-sm text-muted-foreground">Make language versions of a video: transcript, translated subtitles (SRT and VTT, or burned in) and dubbing, from one project. Unsure lines are highlighted for you to check, and {d.glossary.length ? <>brand terms ({d.glossary.slice(0, 3).join(", ")}{d.glossary.length > 3 ? "…" : ""})</> : "brand terms from the brand kit's glossary"} stay as written.</p>
      </div>
      {d.localizations.length > 0 && (
        <ul className="grid gap-3 sm:grid-cols-2">
          {d.localizations.map((l) => (
            <li key={l.id}>
              <button type="button" onClick={() => setOpenId(l.id)} className="w-full rounded-xl border border-border bg-card p-4 text-left hover:border-primary/60 focus-visible:outline-2 focus-visible:outline-primary">
                <span className="font-medium">{l.title}</span>
                <p className="mt-1 text-xs text-muted-foreground">{d.languages[l.source_language]?.label} · {l.segments.length} lines · {Object.keys(l.variants).map((k) => d.languages[k]?.label).join(", ") || "no languages yet"}</p>
              </button>
            </li>
          ))}
        </ul>
      )}
      {d.canEdit ? <NewLoc tenantId={tenantId} projectId={projectId} d={d} onCreated={setOpenId} /> : d.localizations.length === 0 && <EmptyState icon={Languages} title="No language versions yet" description="An editor can start one from a video in this project." />}
    </div>
  );
}

function NewLoc({ tenantId, projectId, d, onCreated }) {
  const qc = useQueryClient();
  const [title, setTitle] = useState("");
  const [asset, setAsset] = useState(d.media[0]?.id ?? NONE);
  const [lang, setLang] = useState("en");
  const save = useMutation({
    mutationFn: () => saveLocalization({ data: { tenantId, projectId, title: title.trim() || d.media.find((m) => m.id === asset)?.name?.replace(/\.[a-z0-9]+$/i, "") || "Language versions", sourceAssetId: asset === NONE ? null : asset, sourceLanguage: lang } }),
    onSuccess: (r) => { qc.invalidateQueries({ queryKey: localizeQuery(tenantId, projectId).queryKey }); onCreated(r.localization.id); },
    onError: (e) => toast.error(friendlyError(e)),
  });
  return (
    <section aria-labelledby="loc-new" className="rounded-xl border border-border bg-card p-4">
      <h2 id="loc-new" className="mb-3 font-medium">Start language versions</h2>
      <div className="grid gap-3 sm:grid-cols-[1fr_1fr_12rem_auto] sm:items-end">
        <div className="space-y-1"><Label htmlFor="loc-title">Name</Label><Input id="loc-title" value={title} maxLength={LOCALIZE_LIMITS.title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Winter launch video" /></div>
        <div className="space-y-1">
          <Label htmlFor="loc-asset">Video or recording</Label>
          <Select value={asset} onValueChange={setAsset}><SelectTrigger id="loc-asset"><SelectValue /></SelectTrigger><SelectContent><SelectItem value={NONE}>None: I'll import subtitles</SelectItem>{d.media.map((m) => <SelectItem key={m.id} value={m.id}>{m.name}{m.duration_seconds ? ` · ${Math.round(m.duration_seconds)} s` : ""}</SelectItem>)}</SelectContent></Select>
        </div>
        <div className="space-y-1">
          <Label htmlFor="loc-lang">Spoken in</Label>
          <Select value={lang} onValueChange={setLang}><SelectTrigger id="loc-lang"><SelectValue /></SelectTrigger><SelectContent>{Object.entries(d.languages).map(([k, v]) => <SelectItem key={k} value={k}>{v.label}</SelectItem>)}</SelectContent></Select>
        </div>
        <Button onClick={() => save.mutate()} disabled={save.isPending}><Plus className="h-4 w-4" />Start</Button>
      </div>
    </section>
  );
}

/** Price, approve and (for dubbing) keep going until done. */
function PaidStep({ tenantId, locId, step, lang = null, label, price, onDone, disabled, note }) {
  const qc = useQueryClient();
  const [job, setJob] = useState(null);
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [progress, setProgress] = useState(null);
  const reset = () => { setJob(null); setKey(crypto.randomUUID()); setProgress(null); };
  const estimate = useMutation({ mutationFn: () => estimateLocalize({ data: { tenantId, locId, step, lang, idempotencyKey: key } }), onSuccess: (r) => setJob(r.job), onError: (e) => toast.error(friendlyError(e)) });
  const approve = useMutation({
    mutationFn: async () => {
      let r = await approveLocalize({ data: { tenantId, generationId: job.id } });
      while (step === "dub" && r.job.state === "running") {
        setProgress(r.job.remaining);
        r = await continueDub({ data: { tenantId, generationId: job.id } });
      }
      return r;
    },
    onSuccess: (r) => {
      if (["succeeded", "partially_succeeded"].includes(r.job.state)) toast.success(`${label}: done.${r.job.charged_credits != null ? ` ${r.job.charged_credits} credits.` : ""}`);
      else toast.error(r.job.error_message ?? `${label} didn't finish. You weren't charged.`);
      reset();
      qc.invalidateQueries({ queryKey: ["ws", tenantId] });
      onDone?.();
    },
    onError: (e) => { toast.error(friendlyError(e)); reset(); qc.invalidateQueries({ queryKey: ["ws", tenantId] }); },
  });
  const cancel = useMutation({ mutationFn: () => cancelGeneration({ data: { tenantId, generationId: job.id } }), onSettled: reset });
  if (price == null) return <p className="text-xs text-muted-foreground">{label}: not switched on yet{note ? ` (${note})` : ""}.</p>;
  if (!job) return <Button variant="outline" size="sm" disabled={disabled || estimate.isPending} onClick={() => estimate.mutate()}>{estimate.isPending && <Loader2 className="h-4 w-4 animate-spin" />}{label}: see the price</Button>;
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      {approve.isPending ? <span className="flex items-center gap-1.5"><Loader2 className="h-4 w-4 animate-spin" />{progress != null ? `${progress} lines to go…` : "Working…"}</span> : (
        <>
          <span>{label}: up to <strong>{job.estimated_credits}</strong> credits.</span>
          <Button size="sm" onClick={() => approve.mutate()}>Approve</Button>
          <Button size="sm" variant="ghost" onClick={() => cancel.mutate()}>Cancel</Button>
        </>
      )}
    </div>
  );
}

function ImportButton({ tenantId, locId, lang = null, label, onDone, needsReplace }) {
  const input = useRef(null);
  const run = useMutation({
    mutationFn: async (file) => importSubtitles({ data: { tenantId, locId, lang, text: await file.text(), replace: Boolean(needsReplace && window.confirm("Replacing the transcript removes its translations. Go ahead?")) } }),
    onSuccess: (r) => { toast.success(`Imported ${r.imported} lines.`); onDone?.(); },
    onError: (e) => toast.error(friendlyError(e)),
  });
  return (
    <>
      <input ref={input} type="file" accept=".srt,.vtt,text/vtt,application/x-subrip" className="sr-only" aria-label={label} onChange={(e) => { const f = e.target.files?.[0]; if (f) run.mutate(f); e.target.value = ""; }} />
      <Button variant="outline" size="sm" onClick={() => input.current?.click()} disabled={run.isPending}><Upload className="h-4 w-4" />{label}</Button>
    </>
  );
}

function LocEditor({ tenantId, projectId, d, loc, onBack }) {
  const qc = useQueryClient();
  const refresh = () => qc.invalidateQueries({ queryKey: localizeQuery(tenantId, projectId).queryKey });
  const [langTab, setLangTab] = useState(Object.keys(loc.variants)[0] ?? null);
  const [adding, setAdding] = useState("");
  const addLang = useMutation({ mutationFn: (l) => setLanguages({ data: { tenantId, locId: loc.id, add: [l] } }), onSuccess: (_, l) => { refresh(); setLangTab(l); setAdding(""); }, onError: (e) => toast.error(friendlyError(e)) });
  const removeLang = useMutation({ mutationFn: (l) => setLanguages({ data: { tenantId, locId: loc.id, remove: [l] } }), onSuccess: () => { refresh(); setLangTab(null); }, onError: (e) => toast.error(friendlyError(e)) });
  const del = useMutation({ mutationFn: () => deleteLocalization({ data: { tenantId, locId: loc.id } }), onSuccess: () => { refresh(); onBack(); }, onError: (e) => toast.error(friendlyError(e)) });
  const sourceWaiting = loc.segments.filter((s) => needsReview(sourceFlags(s), s)).length;
  const sourceAsset = d.media.find((m) => m.id === loc.source_asset_id);
  const available = Object.entries(d.languages).filter(([k]) => k !== loc.source_language && !loc.variants[k]);
  return (
    <div className="space-y-4">
      <Button variant="ghost" size="sm" onClick={onBack}>← All language versions</Button>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-medium">{loc.title}</h2>
          <p className="text-sm text-muted-foreground">{sourceAsset?.name ?? "No file"} · spoken in {d.languages[loc.source_language]?.label}</p>
        </div>
        {d.canEdit && <Button variant="ghost" size="sm" className="text-destructive" onClick={() => window.confirm("Delete these language versions? Preserved voices are deleted too.") && del.mutate()}><Trash2 className="h-4 w-4" />Delete</Button>}
      </div>

      <section aria-labelledby="loc-transcript" className="space-y-3 rounded-xl border border-border bg-card p-4">
        <div className="flex flex-wrap items-center gap-2">
          <h3 id="loc-transcript" className="mr-auto font-medium">Transcript {sourceWaiting > 0 ? <Badge variant="destructive">{sourceWaiting} to check</Badge> : loc.segments.length > 0 && <Badge variant="secondary">Checked</Badge>}</h3>
          {d.canEdit && loc.source_asset_id && Object.keys(loc.variants).length === 0 && <PaidStep tenantId={tenantId} locId={loc.id} step="transcribe" label="Transcribe" price={d.status.configured ? d.status.prices.transcribe : null} note="needs the ElevenLabs key and a price" onDone={refresh} />}
          {d.canEdit && <ImportButton tenantId={tenantId} locId={loc.id} label="Import SRT or VTT" needsReplace={Object.keys(loc.variants).length > 0} onDone={refresh} />}
        </div>
        {loc.segments.length === 0 ? <p className="text-sm text-muted-foreground">Transcribe the file, or import its subtitles, to begin.</p> : (
          <>
            <Speakers tenantId={tenantId} d={d} loc={loc} onDone={refresh} />
            <TranscriptLines tenantId={tenantId} d={d} loc={loc} onDone={refresh} />
          </>
        )}
      </section>

      {loc.segments.length > 0 && (
        <section aria-labelledby="loc-langs" className="space-y-3 rounded-xl border border-border bg-card p-4">
          <div className="flex flex-wrap items-center gap-2">
            <h3 id="loc-langs" className="mr-auto font-medium">Languages</h3>
            {d.canEdit && available.length > 0 && (
              <Select value={adding} onValueChange={(l) => addLang.mutate(l)}><SelectTrigger className="w-56" aria-label="Add a language"><SelectValue placeholder="Add a language…" /></SelectTrigger><SelectContent>{available.map(([k, v]) => <SelectItem key={k} value={k}>{v.label}{v.dub ? "" : " (subtitles only)"}</SelectItem>)}</SelectContent></Select>
            )}
          </div>
          {sourceWaiting > 0 && <p className="text-sm text-amber-400">Check the transcript's flagged lines first, so mistakes aren't translated.</p>}
          <div role="tablist" aria-label="Languages" className="flex flex-wrap gap-1.5">
            {Object.keys(loc.variants).map((l) => {
              const st = variantStatus(loc, l, d.glossary);
              return (
                <Button key={l} role="tab" aria-selected={langTab === l} size="sm" variant={langTab === l ? "default" : "outline"} onClick={() => setLangTab(l)}>
                  {st.label}
                  {st.waiting > 0 ? <Badge variant="destructive" className="ml-1">{st.waiting}</Badge> : st.subtitlesReady ? <Check className="h-3.5 w-3.5" aria-label="ready" /> : null}
                </Button>
              );
            })}
          </div>
          {langTab && loc.variants[langTab] && <Variant key={langTab} tenantId={tenantId} d={d} loc={loc} lang={langTab} onDone={refresh} onRemove={() => removeLang.mutate(langTab)} blocked={sourceWaiting > 0} />}
        </section>
      )}

      {Object.keys(loc.variants).length > 0 && <ExportAll tenantId={tenantId} d={d} loc={loc} onDone={refresh} />}
    </div>
  );
}

function Speakers({ tenantId, d, loc, onDone }) {
  const [names, setNames] = useState(Object.fromEntries(loc.speakers.map((s) => [s.id, { name: s.name, consent_id: s.consent_id }])));
  const [sample, setSample] = useState({});
  const save = useMutation({ mutationFn: () => saveTranscript({ data: { tenantId, locId: loc.id, speakers: loc.speakers.map((s) => ({ id: s.id, name: names[s.id]?.name?.trim() || s.name, consent_id: names[s.id]?.consent_id ?? null })) } }), onSuccess: () => { toast.success("Speakers saved."); onDone(); }, onError: (e) => toast.error(friendlyError(e)) });
  const preserve = useMutation({ mutationFn: (sid) => preserveVoice({ data: { tenantId, locId: loc.id, speakerId: sid, sampleAssetId: sample[sid] } }), onSuccess: () => { toast.success("Voice preserved for dubbing."); onDone(); }, onError: (e) => toast.error(friendlyError(e)) });
  const remove = useMutation({ mutationFn: (sid) => removePreservedVoice({ data: { tenantId, locId: loc.id, speakerId: sid } }), onSuccess: () => { toast.success("Preserved voice deleted."); onDone(); }, onError: (e) => toast.error(friendlyError(e)) });
  const dirty = loc.speakers.some((s) => names[s.id]?.name !== s.name || (names[s.id]?.consent_id ?? null) !== (s.consent_id ?? null));
  return (
    <fieldset className="space-y-2 rounded-lg border border-border p-3">
      <legend className="px-1 text-sm font-medium">Speakers</legend>
      {loc.speakers.map((s) => {
        const consent = d.consents.find((c) => c.id === s.consent_id);
        const vp = voicePreservation(s, consent);
        return (
          <div key={s.id} className="grid gap-2 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
            <div className="space-y-1"><Label htmlFor={`sp-${s.id}`} className="text-xs">Name</Label><Input id={`sp-${s.id}`} value={names[s.id]?.name ?? ""} maxLength={LOCALIZE_LIMITS.speakerName} disabled={!d.canEdit} onChange={(e) => setNames((x) => ({ ...x, [s.id]: { ...x[s.id], name: e.target.value } }))} /></div>
            <div className="space-y-1">
              <Label htmlFor={`spc-${s.id}`} className="text-xs">Their consent (to be dubbed in their voice)</Label>
              <Select value={names[s.id]?.consent_id ?? NONE} onValueChange={(v) => setNames((x) => ({ ...x, [s.id]: { ...x[s.id], consent_id: v === NONE ? null : v } }))} disabled={!d.canEdit}>
                <SelectTrigger id={`spc-${s.id}`}><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value={NONE}>None linked</SelectItem>{d.consents.map((c) => <SelectItem key={c.id} value={c.id}>{c.subject_name}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="text-xs">
              {s.preserved_voice_id ? (
                <span className="flex items-center gap-2"><Badge variant="secondary"><Mic className="h-3 w-3" />Own voice preserved</Badge>{d.canEdit && <Button size="sm" variant="ghost" onClick={() => remove.mutate(s.id)}>Delete it</Button>}</span>
              ) : s.consent_id && vp.ok && d.canEdit ? (
                <span className="flex items-center gap-2">
                  <Select value={sample[s.id] ?? ""} onValueChange={(v) => setSample((x) => ({ ...x, [s.id]: v }))}><SelectTrigger className="w-44" aria-label={`Recording of ${s.name}`}><SelectValue placeholder="Recording of them…" /></SelectTrigger><SelectContent>{d.media.map((m) => <SelectItem key={m.id} value={m.id}>{m.name}</SelectItem>)}</SelectContent></Select>
                  <Button size="sm" variant="outline" disabled={!sample[s.id] || preserve.isPending} onClick={() => preserve.mutate(s.id)}>Preserve voice</Button>
                </span>
              ) : s.consent_id ? <span className="text-amber-400">{vp.reason}</span> : <span className="text-muted-foreground">Stock voices only. <Link to="/w/$tenantId/rights" params={{ tenantId }} className="text-primary underline underline-offset-2">Record consent</Link> to dub them in their own voice.</span>}
            </div>
          </div>
        );
      })}
      {d.canEdit && <Button size="sm" onClick={() => save.mutate()} disabled={!dirty || save.isPending}>Save speakers</Button>}
    </fieldset>
  );
}

function Flags({ flags }) {
  if (!flags.length) return null;
  return <ul className="mt-1 space-y-0.5">{flags.map((f, i) => <li key={i} className="flex gap-1 text-xs text-amber-400"><AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" aria-hidden />{f.message}</li>)}</ul>;
}

function TranscriptLines({ tenantId, d, loc, onDone }) {
  const [edits, setEdits] = useState({});
  const [onlyFlagged, setOnlyFlagged] = useState(false);
  const save = useMutation({
    mutationFn: (list) => saveTranscript({ data: { tenantId, locId: loc.id, segments: list } }),
    onSuccess: () => { setEdits({}); onDone(); },
    onError: (e) => toast.error(friendlyError(e)),
  });
  const speakerName = (sid) => loc.speakers.find((s) => s.id === sid)?.name ?? sid;
  const rows = loc.segments.filter((s) => !onlyFlagged || needsReview(sourceFlags(s), s));
  const changed = Object.entries(edits).filter(([sid, t]) => t !== loc.segments.find((s) => s.id === sid)?.text);
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <label className="flex items-center gap-1.5"><Checkbox checked={onlyFlagged} onCheckedChange={(v) => setOnlyFlagged(v === true)} />Only lines to check</label>
        {d.canReview && changed.length > 0 && <Button size="sm" onClick={() => save.mutate(changed.map(([sid, text]) => ({ id: sid, text })))} disabled={save.isPending}>Save {changed.length} correction{changed.length === 1 ? "" : "s"}</Button>}
      </div>
      <ol className="max-h-[32rem] space-y-1.5 overflow-y-auto pr-1" aria-label="Transcript lines">
        {rows.map((s) => {
          const flags = sourceFlags(s);
          const waiting = needsReview(flags, s);
          return (
            <li key={s.id} aria-label={`Line at ${time(s.start)}`} className={`rounded-lg border p-2 ${waiting ? "border-amber-400/70 bg-amber-400/5" : "border-border"}`}>
              <div className="flex items-center gap-2 text-xs text-muted-foreground"><span>{time(s.start)}–{time(s.end)}</span><span>{speakerName(s.speaker)}</span>{s.reviewed && <Badge variant="outline">Checked</Badge>}</div>
              <div className="mt-1 flex gap-2">
                <Input aria-label={`Text at ${time(s.start)}`} value={edits[s.id] ?? s.text} maxLength={LOCALIZE_LIMITS.text} disabled={!d.canReview} onChange={(e) => setEdits((x) => ({ ...x, [s.id]: e.target.value }))} />
                {d.canReview && waiting && edits[s.id] == null && <Button size="sm" variant="outline" onClick={() => save.mutate([{ id: s.id, confirm: true }])} disabled={save.isPending}>It's right</Button>}
              </div>
              {waiting && <Flags flags={flags} />}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function Variant({ tenantId, d, loc, lang, onDone, onRemove, blocked }) {
  const st = variantStatus(loc, lang, d.glossary);
  const v = loc.variants[lang];
  const [edits, setEdits] = useState({});
  const [onlyFlagged, setOnlyFlagged] = useState(false);
  const lines = new Map((v.lines ?? []).map((l) => [l.id, l]));
  const save = useMutation({
    mutationFn: (list) => correctLines({ data: { tenantId, locId: loc.id, lang, lines: list } }),
    onSuccess: (_, list) => { setEdits({}); toast.success(list.some((l) => l.text != null) ? "Corrections saved." : "Marked as checked."); onDone(); },
    onError: (e) => toast.error(friendlyError(e)),
  });
  const changed = Object.entries(edits).filter(([sid, t]) => t !== (lines.get(sid)?.text ?? ""));
  const rows = loc.segments.filter((s) => s.text && (!onlyFlagged || needsReview(st.flagsById[s.id] ?? [], lines.get(s.id))));
  const segs = variantSegments(loc, lang);
  const base = `${fileBase(loc.title)}-${lang}`;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="mr-auto">{st.translated} of {st.total} lines translated{st.flagged ? ` · ${st.flagged} flagged` : ""}{st.waiting ? ` · ${st.waiting} waiting for review` : ""}</span>
        {d.canEdit && <PaidStep tenantId={tenantId} locId={loc.id} step="translate" lang={lang} label="Translate" price={d.status.prices.translate} note="needs a price" disabled={blocked || st.translated === st.total} onDone={onDone} />}
        {d.canEdit && <ImportButton tenantId={tenantId} locId={loc.id} lang={lang} label={`Import ${st.label} SRT or VTT`} onDone={onDone} />}
        {d.canEdit && <Button size="sm" variant="ghost" className="text-destructive" onClick={onRemove}>Remove {st.label}</Button>}
      </div>
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <label className="flex items-center gap-1.5"><Checkbox checked={onlyFlagged} onCheckedChange={(x) => setOnlyFlagged(x === true)} />Only lines to check</label>
        {d.canReview && changed.length > 0 && <Button size="sm" onClick={() => save.mutate(changed.map(([sid, text]) => ({ id: sid, text })))} disabled={save.isPending}>Save {changed.length} correction{changed.length === 1 ? "" : "s"}</Button>}
      </div>
      <ol className="max-h-[36rem] space-y-1.5 overflow-y-auto pr-1" aria-label={`${st.label} lines`}>
        {rows.map((s) => {
          const line = lines.get(s.id);
          const flags = st.flagsById[s.id] ?? (line ? translationFlags(line, s, d.glossary) : []);
          const waiting = line?.text ? needsReview(flags, line) : false;
          return (
            <li key={s.id} aria-label={`${st.label} line at ${time(s.start)}`} className={`grid gap-2 rounded-lg border p-2 sm:grid-cols-2 ${waiting ? "border-amber-400/70 bg-amber-400/5" : "border-border"}`}>
              <p className="text-sm text-muted-foreground"><span className="mr-2 text-xs">{time(s.start)}</span>{s.text}</p>
              <div>
                <div className="flex gap-2">
                  <Input aria-label={`${st.label} text at ${time(s.start)}`} value={edits[s.id] ?? line?.text ?? ""} placeholder="Not translated yet" maxLength={LOCALIZE_LIMITS.text} disabled={!d.canReview} onChange={(e) => setEdits((x) => ({ ...x, [s.id]: e.target.value }))} />
                  {d.canReview && waiting && edits[s.id] == null && <Button size="sm" variant="outline" onClick={() => save.mutate([{ id: s.id, text: null }])} disabled={save.isPending}>It's right</Button>}
                </div>
                {line?.reviewed && <span className="text-xs text-muted-foreground">{line.edited ? "Corrected" : "Checked"}{line.reviewed_by ? ` by ${line.reviewed_by}` : ""}</span>}
                {waiting && <Flags flags={flags} />}
              </div>
            </li>
          );
        })}
      </ol>
      <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
        <Button size="sm" variant="outline" disabled={!st.subtitlesReady} onClick={() => saveBlob(`${base}.srt`, toSrt(segs, { terms: d.glossary }), "application/x-subrip")}><Download className="h-4 w-4" />SRT</Button>
        <Button size="sm" variant="outline" disabled={!st.subtitlesReady} onClick={() => saveBlob(`${base}.vtt`, toVtt(segs, { language: lang, terms: d.glossary }), "text/vtt")}><Download className="h-4 w-4" />VTT</Button>
        <BurnIn tenantId={tenantId} loc={loc} lang={lang} segs={segs} terms={d.glossary} ready={st.subtitlesReady} />
        {!st.subtitlesReady && <span className="text-xs text-muted-foreground">Subtitles download once every line is translated and none is waiting for review.</span>}
      </div>
      {st.dubbable ? <Dubbing tenantId={tenantId} d={d} loc={loc} lang={lang} st={st} onDone={onDone} /> : <p className="text-xs text-muted-foreground">{st.label} gets subtitles only: the voice model doesn't speak it yet.</p>}
    </div>
  );
}

function BurnIn({ tenantId, loc, lang, segs, terms, ready }) {
  const [p, setP] = useState(null);
  const run = useMutation({
    mutationFn: async () => {
      const { source } = await getLocalizationMedia({ data: { tenantId, locId: loc.id } });
      if (!source?.url || source.type !== "video") throw new Error("Burning in needs the original video.");
      const { burnInSubtitles } = await import("@/lib/burn-in");
      return burnInSubtitles({ videoUrl: source.url, segments: segs, terms, onProgress: setP });
    },
    onSuccess: (blob) => { saveBlob(`${fileBase(loc.title)}-${lang}-subtitled.webm`, blob); setP(null); toast.success("Video with subtitles downloaded."); },
    onError: (e) => { setP(null); toast.error(friendlyError(e)); },
  });
  const video = loc.source_asset_id != null;
  return (
    <Button size="sm" variant="outline" disabled={!ready || !video || run.isPending} onClick={() => run.mutate()} title="Plays the video once, in real time, to record it">
      {run.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Film className="h-4 w-4" />}{run.isPending ? `Burning in… ${Math.round((p ?? 0) * 100)}%` : "Burn in (WebM)"}
    </Button>
  );
}

function Dubbing({ tenantId, d, loc, lang, st, onDone }) {
  const v = loc.variants[lang];
  const [voices, setVoices] = useState(v.dub?.voices ?? {});
  const save = useMutation({ mutationFn: () => setDubVoices({ data: { tenantId, locId: loc.id, lang, voices } }), onSuccess: () => { toast.success("Voices saved."); onDone(); }, onError: (e) => toast.error(friendlyError(e)) });
  const used = [...new Set(loc.segments.map((s) => s.speaker))];
  const dirty = JSON.stringify(voices) !== JSON.stringify(v.dub?.voices ?? {});
  const allSet = used.every((sid) => v.dub?.voices?.[sid]);
  return (
    <fieldset className="space-y-2 rounded-lg border border-border p-3">
      <legend className="px-1 text-sm font-medium">Dubbing {st.dubReady ? <Badge variant="secondary">All {st.dubbed} lines dubbed</Badge> : st.dubbed ? <Badge variant="outline">{st.dubbed} of {st.total}</Badge> : null}</legend>
      {used.map((sid) => {
        const sp = loc.speakers.find((s) => s.id === sid);
        const canOwn = sp?.preserved_voice_id && voicePreservation(sp, d.consents.find((c) => c.id === sp.consent_id)).ok;
        const value = voices[sid]?.type === "preserved" ? "preserved" : voices[sid]?.voice_id ?? "";
        return (
          <div key={sid} className="flex flex-wrap items-center gap-2 text-sm">
            <span className="w-32 shrink-0">{sp?.name ?? sid}</span>
            <Select value={value} onValueChange={(x) => setVoices((o) => ({ ...o, [sid]: x === "preserved" ? { type: "preserved", voice_id: null, name: "" } : { type: "stock", voice_id: x, name: d.voices.find((vv) => vv.id === x)?.name ?? "" } }))} disabled={!d.canEdit}>
              <SelectTrigger className="w-64" aria-label={`Voice for ${sp?.name ?? sid}`}><SelectValue placeholder="Choose a voice…" /></SelectTrigger>
              <SelectContent>
                {canOwn && <SelectItem value="preserved">Their own voice (consented)</SelectItem>}
                {d.voices.map((vv) => <SelectItem key={vv.id} value={vv.id}>{vv.name}{vv.description ? ` · ${vv.description}` : ""}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
        );
      })}
      {d.voices.length === 0 && <p className="text-xs text-muted-foreground">Stock voices appear once the ElevenLabs key is set.</p>}
      {d.canEdit && (
        <div className="flex flex-wrap items-center gap-2">
          <Button size="sm" variant="outline" onClick={() => save.mutate()} disabled={!dirty || save.isPending}>Save voices</Button>
          <PaidStep tenantId={tenantId} locId={loc.id} step="dub" lang={lang} label={`Dub in ${st.label}`} price={d.status.configured ? d.status.prices.dub : null} note="needs the ElevenLabs key and a voice price" disabled={!st.subtitlesReady || !allSet || dirty || st.dubReady} onDone={onDone} />
        </div>
      )}
      <p className="text-xs text-muted-foreground">Each dubbed line starts where the original line starts. Lip sync isn't available yet.</p>
    </fieldset>
  );
}

async function decodeUrls(urls) {
  const ctx = new OfflineAudioContext(2, 1, 48_000);
  const out = new Map();
  for (const [k, url] of Object.entries(urls)) {
    if (!url) continue;
    const res = await fetch(url);
    if (!res.ok) throw new Error("A file couldn't be downloaded. Try again.");
    const buf = await ctx.decodeAudioData(await res.arrayBuffer());
    out.set(k, { sampleRate: buf.sampleRate, channels: Array.from({ length: Math.min(2, buf.numberOfChannels) }, (_, c) => buf.getChannelData(c)) });
  }
  return out;
}

function ExportAll({ tenantId, d, loc, onDone }) {
  const statuses = useMemo(() => Object.keys(loc.variants).map((l) => variantStatus(loc, l, d.glossary)), [loc, d.glossary]);
  const ready = statuses.filter((s) => s.subtitlesReady).map((s) => s.lang);
  const [chosen, setChosen] = useState(ready);
  const [formats, setFormats] = useState({ wav: true, mp3: false });
  const [keep, setKeep] = useState(false);
  const run = useMutation({
    mutationFn: async () => {
      const langs = chosen.filter((l) => ready.includes(l));
      const prepared = await prepareLanguageExport({ data: { tenantId, locId: loc.id, langs, keepOriginal: keep } });
      const list = Object.entries(formats).filter(([, on]) => on).map(([f]) => f);
      const [{ buildLanguageExport }, lame] = await Promise.all([import("@/lib/localize-export"), list.includes("mp3") ? import("@breezystack/lamejs") : Promise.resolve(null)]);
      const buffers = await decodeUrls(prepared.urls);
      return buildLanguageExport({ loc, langs, buffers, prepared, formats: list.length ? list : ["wav"], Mp3Encoder: lame?.Mp3Encoder ?? null, keepOriginalDb: keep ? -15 : null });
    },
    onSuccess: (x) => { saveBlob(x.filename, x.zip, "application/zip"); toast.success(`Exported ${x.manifest.variants.length} language version${x.manifest.variants.length === 1 ? "" : "s"}.`); onDone(); },
    onError: (e) => toast.error(friendlyError(e)),
  });
  return (
    <section aria-labelledby="loc-export" className="space-y-3 rounded-xl border border-border bg-card p-4">
      <h3 id="loc-export" className="font-medium">Export language versions</h3>
      <fieldset className="flex flex-wrap gap-3 text-sm">
        <legend className="sr-only">Languages to export</legend>
        {statuses.map((s) => (
          <label key={s.lang} className="flex items-center gap-1.5">
            <Checkbox checked={chosen.includes(s.lang)} disabled={!s.subtitlesReady} onCheckedChange={(x) => setChosen((c) => (x === true ? [...c, s.lang] : c.filter((y) => y !== s.lang)))} />
            {s.label} {s.subtitlesReady ? (s.dubReady ? "· subtitles and dub" : "· subtitles") : `· ${s.waiting ? `${s.waiting} to review` : "not translated yet"}`}
          </label>
        ))}
      </fieldset>
      <div className="flex flex-wrap items-center gap-4 text-sm">
        {["wav", "mp3"].map((f) => <label key={f} className="flex items-center gap-1.5"><Checkbox checked={formats[f]} onCheckedChange={(x) => setFormats((o) => ({ ...o, [f]: x === true }))} />Dub as {f.toUpperCase()}</label>)}
        <label className="flex items-center gap-1.5"><Checkbox checked={keep} onCheckedChange={(x) => setKeep(x === true)} />Also a version with the original sound underneath (−15 dB)</label>
      </div>
      <Button onClick={() => run.mutate()} disabled={run.isPending || chosen.filter((l) => ready.includes(l)).length === 0}>{run.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}Export {chosen.filter((l) => ready.includes(l)).length} language{chosen.filter((l) => ready.includes(l)).length === 1 ? "" : "s"}</Button>
      <p className="text-xs text-muted-foreground">One ZIP: for each language, subtitles as SRT and VTT and, where dubbed, the dub track on the original timeline; with the original's subtitles and a manifest of every line checked or corrected.</p>
    </section>
  );
}
