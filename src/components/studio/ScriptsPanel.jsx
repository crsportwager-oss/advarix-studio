// Scripts tab (Section 21): write a script with AI, read it as scenes and lines, lock approved lines,
// edit it, revise it with AI, and compare or restore versions. AI writing is a paid job with the same
// price → approve → charge flow as the Create tab; everything else is free.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, ArrowLeft, Clock, Coins, Copy, FileText, History, Loader2, Lock, Pencil, Plus, RotateCcw, Sparkles, Trash2, Unlock, Wand2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { EmptyState, ErrorState, Loading, formatDate, friendlyError } from "@/components/studio/parts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { JOB_STATES } from "@/lib/models";
import { approveScript, deleteScript, estimateScript, restoreScriptVersion, saveScriptEdit, setLineLock } from "@/lib/script-fns";
import { LANGUAGES, LINE_KINDS, SCRIPT_FORMATS, SCRIPT_LIMITS, TARGET_SECONDS, diffVersions, estimateSeconds, lockedChanges, scriptUnits, spokenText } from "@/lib/script-rules";
import { cancelGeneration } from "@/lib/job-fns";
import { scriptQuery, scriptsQuery } from "@/lib/studio-queries";
import { cn } from "@/lib/utils";

const credits = (n) => `${Number(n ?? 0).toLocaleString()} credit${n === 1 ? "" : "s"}`;
const length = (s) => (s < 60 ? `${s} s` : s % 60 ? `${Math.floor(s / 60)} min ${s % 60} s` : `${s / 60} min`);
const SOURCES = { ai_draft: "AI draft", ai_revision: "AI revision", edit: "Edited", restore: "Restored" };
const EMPTY_REQUEST = { title: "", format: "video_ad", audience: "", tone: "", language: "en", target_seconds: 30, notes: "", use_brief: false };

export function ScriptsPanel({ tenantId, projectId }) {
  const overview = useQuery(scriptsQuery(tenantId, projectId));
  const [openId, setOpenId] = useState(null);
  const [creating, setCreating] = useState(false);

  if (overview.isPending) return <Loading />;
  if (overview.error) return <ErrorState error={overview.error} onRetry={overview.refetch} />;
  const o = overview.data;
  const ctx = { tenantId, projectId, overview: o };

  if (openId) return <ScriptView {...ctx} scriptId={openId} onBack={() => setOpenId(null)} />;
  if (creating) return <NewScript {...ctx} onCancel={() => setCreating(false)} onDone={(sid) => { setCreating(false); setOpenId(sid); }} />;

  return (
    <div className="space-y-4">
      <PriceNotices overview={o} />
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="font-medium">Scripts</h2>
          <p className="text-xs text-muted-foreground">Ad scripts, voice-overs, dialogue, shot lists, outlines and ad copy, written as scenes and lines.</p>
        </div>
        {o.canRun && <Button size="sm" onClick={() => setCreating(true)}><Plus className="mr-1 h-4 w-4" aria-hidden="true" />New script</Button>}
      </div>
      {o.scripts.length === 0 ? (
        <EmptyState icon={FileText} title="No scripts yet" description="Write one with AI from a few notes or the project brief, then edit it, lock the lines you approve and revise the rest." />
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2">
          {o.scripts.map((s) => (
            <li key={s.id}>
              <button type="button" onClick={() => setOpenId(s.id)} className="w-full rounded-xl border border-border bg-card p-4 text-left hover:border-primary/60">
                <p className="font-medium">{s.title}</p>
                <p className="mt-1 text-xs text-muted-foreground">
                  {SCRIPT_FORMATS[s.format]?.label} · {LANGUAGES[s.language]?.label} · {length(s.target_seconds)} · version {s.current_version}{s.locked_lines.length ? ` · ${s.locked_lines.length} locked` : ""}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">Updated {formatDate(s.updated_date)}</p>
              </button>
            </li>
          ))}
        </ul>
      )}
      {o.jobs.length > 0 && <JobHistory jobs={o.jobs} />}
    </div>
  );
}

function PriceNotices({ overview: o }) {
  return (
    <>
      {o.billing === "offline" && <Notice tone="warn">Billing isn't connected yet, so AI writing is switched off. You can still edit, lock and compare scripts.</Notice>}
      {o.billing === "connected" && o.price == null && <Notice tone="warn">AI script writing has no confirmed price yet, so it can't be used. An administrator sets it in Admin › Model prices.</Notice>}
      {!o.canRun && <Notice>Your role can read scripts here but can't write or change them.</Notice>}
    </>
  );
}

function JobHistory({ jobs }) {
  return (
    <section>
      <h3 className="mb-2 text-sm font-medium text-muted-foreground">AI writing jobs</h3>
      <ul className="space-y-2">
        {jobs.map((j) => (
          <li key={j.id} className="rounded-lg border border-border bg-card p-3 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span>{j.mode === "revise" ? `Revision: ${j.instructions.slice(0, 80)}` : `Draft${j.title ? `: ${j.title}` : ""}`}</span>
              <Badge variant="secondary">{JOB_STATES[j.state] ?? j.state}</Badge>
            </div>
            <p className="mt-1 text-muted-foreground">{formatDate(j.created_date)} · {j.charged_credits != null ? `${credits(j.charged_credits)} charged` : `quoted ${credits(j.estimated_credits)}`} · {j.requested_by}</p>
            {j.error_message && <p className="mt-1 text-amber-400">{j.error_message}</p>}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Price → approve → write, for a draft or a revision. */
function usePaidWriting({ tenantId, projectId, onWritten }) {
  const queryClient = useQueryClient();
  const [pending, setPending] = useState(null);
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["ws", tenantId] });
  const estimate = useMutation({
    mutationFn: (input) => estimateScript({ data: { tenantId, projectId, idempotencyKey: crypto.randomUUID(), ...input } }),
    onSuccess: (r) => setPending(r.job),
    onError: (e) => toast.error(friendlyError(e)),
  });
  const approve = useMutation({
    mutationFn: () => approveScript({ data: { tenantId, generationId: pending.id } }),
    onSuccess: async (r) => {
      setPending(null);
      await refresh();
      if (r.job.state === "succeeded") {
        toast.success(`Written. ${credits(r.job.charged_credits)} used.${r.refused ? ` ${r.refused === 1 ? "A locked line was" : `${r.refused} locked lines were`} kept as approved.` : ""}`);
        onWritten?.(r.job);
      } else if (r.job.error_message) toast.warning(r.job.error_message);
    },
    onError: async (e) => { setPending(null); await refresh(); toast.error(friendlyError(e)); },
  });
  const decline = useMutation({
    mutationFn: () => cancelGeneration({ data: { tenantId, generationId: pending.id } }),
    onSuccess: async () => { setPending(null); await refresh(); },
    onError: (e) => toast.error(friendlyError(e)),
  });
  return { pending, estimate, approve, decline, busy: estimate.isPending || approve.isPending };
}

function ApproveCard({ job, balance, writing, what }) {
  if (writing.approve.isPending) {
    return (
      <div className="flex items-center gap-3 rounded-2xl border border-border bg-card p-5 text-sm" role="status">
        <Loader2 className="h-5 w-5 animate-spin text-primary" aria-hidden="true" />
        <div><p className="font-medium">Writing…</p><p className="text-muted-foreground">This usually takes under a minute. Keep this page open. If it doesn't finish, the held credits are released and you aren't charged.</p></div>
      </div>
    );
  }
  const low = balance && balance.available < job.estimated_credits;
  return (
    <div className="rounded-2xl border border-primary/40 bg-primary/5 p-5" role="region" aria-label="Approve this job">
      <h3 className="font-medium">Approve {what}?</h3>
      <dl className="mt-3 grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
        <div><dt className="text-xs text-muted-foreground">Costs up to</dt><dd className="text-lg font-semibold">{credits(job.estimated_credits)}</dd></div>
        <div><dt className="text-xs text-muted-foreground">Your balance</dt><dd className="text-lg font-semibold">{balance ? credits(balance.available) : "—"}</dd></div>
        <div><dt className="text-xs text-muted-foreground">Priced for</dt><dd className="text-lg font-semibold">{job.count} min</dd></div>
      </dl>
      <p className="mt-3 text-xs text-muted-foreground">You're charged only if a usable script comes back. If the service fails or refuses, you aren't charged. Locked lines are always kept exactly as approved.</p>
      {low && <p className="mt-2 text-sm text-amber-400">Your balance is too low for this job.</p>}
      <div className="mt-4 flex flex-wrap gap-2">
        <Button disabled={low} onClick={() => writing.approve.mutate()}><Sparkles className="mr-1 h-4 w-4" aria-hidden="true" />Approve and write</Button>
        <Button variant="ghost" disabled={writing.decline.isPending} onClick={() => writing.decline.mutate()}>Cancel</Button>
      </div>
    </div>
  );
}

function NewScript({ tenantId, projectId, overview: o, onCancel, onDone }) {
  const [req, setReq] = useState(EMPTY_REQUEST);
  const set = (k) => (v) => setReq((r) => ({ ...r, [k]: v }));
  const writing = usePaidWriting({ tenantId, projectId, onWritten: (job) => job.script_id && onDone(job.script_id) });
  const canPrice = o.canRun && o.billing === "connected" && o.price != null && (req.notes.trim().length >= 10 || req.use_brief) && !writing.pending && !writing.busy;
  const units = scriptUnits(req.target_seconds);
  const words = Math.round((LANGUAGES[req.language].perMinute * req.target_seconds) / 60);

  return (
    <div className="grid gap-6 lg:grid-cols-5">
      <section className="space-y-5 lg:col-span-3">
        <Button variant="ghost" size="sm" onClick={onCancel}><ArrowLeft className="mr-1 h-4 w-4" aria-hidden="true" />Scripts</Button>
        <PriceNotices overview={o} />
        <div className="rounded-2xl border border-border bg-card p-5">
          <div className="mb-4 flex items-start justify-between gap-3">
            <div><h2 className="font-medium">Write a script</h2><p className="text-xs text-muted-foreground">{SCRIPT_FORMATS[req.format].hint}</p></div>
            {o.price != null && <Badge variant="secondary" className="shrink-0">{credits(o.price)} per {o.model.unitLabel}</Badge>}
          </div>
          <fieldset disabled={!o.canRun || Boolean(writing.pending) || writing.busy} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="s-format">Kind of script</Label>
                <Select value={req.format} onValueChange={set("format")}>
                  <SelectTrigger id="s-format"><SelectValue /></SelectTrigger>
                  <SelectContent>{Object.entries(SCRIPT_FORMATS).map(([k, f]) => <SelectItem key={k} value={k}>{f.label}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="s-language">Language</Label>
                <Select value={req.language} onValueChange={set("language")}>
                  <SelectTrigger id="s-language"><SelectValue /></SelectTrigger>
                  <SelectContent>{Object.entries(LANGUAGES).map(([k, l]) => <SelectItem key={k} value={k}>{l.label}</SelectItem>)}</SelectContent>
                </Select>
              </div>
            </div>
            <div className="space-y-2">
              <Label id="s-length-label">Length</Label>
              <div className="flex flex-wrap gap-2" role="radiogroup" aria-labelledby="s-length-label">
                {TARGET_SECONDS.map((n) => <Button key={n} type="button" role="radio" aria-checked={req.target_seconds === n} size="sm" variant={req.target_seconds === n ? "default" : "outline"} onClick={() => set("target_seconds")(n)}>{length(n)}</Button>)}
              </div>
              <p className="text-xs text-muted-foreground">About {words} spoken {LANGUAGES[req.language].unit}.</p>
            </div>
            <div className="space-y-2">
              <Label htmlFor="s-title">Title <span className="font-normal text-muted-foreground">(optional)</span></Label>
              <Input id="s-title" maxLength={SCRIPT_LIMITS.title} value={req.title} onChange={(e) => set("title")(e.target.value)} placeholder="e.g. Keep The Black Dollar Home — bottle launch" />
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="s-audience">Audience <span className="font-normal text-muted-foreground">(optional)</span></Label>
                <Input id="s-audience" maxLength={SCRIPT_LIMITS.audience} value={req.audience} onChange={(e) => set("audience")(e.target.value)} placeholder="e.g. Young professionals in Toronto" />
              </div>
              <div className="space-y-2">
                <Label htmlFor="s-tone">Tone <span className="font-normal text-muted-foreground">(optional)</span></Label>
                <Input id="s-tone" maxLength={SCRIPT_LIMITS.tone} value={req.tone} onChange={(e) => set("tone")(e.target.value)} placeholder="e.g. Warm, proud, upbeat" />
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="s-notes">What it's about</Label>
              <Textarea id="s-notes" rows={5} maxLength={SCRIPT_LIMITS.notes} value={req.notes} onChange={(e) => set("notes")(e.target.value)}
                placeholder="The product, the message, the facts to include (prices, offers, claims), and the call to action." />
              <p className="text-xs text-muted-foreground">The AI won't invent prices, offers or claims; include any you want used.</p>
            </div>
            {o.hasBrief && (
              <div className="flex items-center justify-between gap-3 rounded-lg border border-border p-3">
                <Label htmlFor="s-brief" className="font-normal">Use the project brief (goal, audience, style)</Label>
                <Switch id="s-brief" checked={req.use_brief} onCheckedChange={set("use_brief")} />
              </div>
            )}
            {o.brand && <p className="text-xs text-muted-foreground">The {o.brand.name} brand kit's {[o.brand.voice && "voice rules", o.brand.banned && "banned words", "disclaimers"].filter(Boolean).join(", ")} are followed.</p>}
          </fieldset>
          {!writing.pending && !writing.approve.isPending && (
            <Button className="mt-5 w-full" disabled={!canPrice} onClick={() => writing.estimate.mutate({ mode: "draft", request: req })}>
              {writing.estimate.isPending ? <Loader2 className="mr-1 h-4 w-4 animate-spin" aria-hidden="true" /> : <Coins className="mr-1 h-4 w-4" aria-hidden="true" />}
              {o.price != null ? `Get price (up to ${credits(o.price * units)})` : "Get price"}
            </Button>
          )}
        </div>
        {(writing.pending || writing.approve.isPending) && <ApproveCard job={writing.pending} balance={o.balance} writing={writing} what="this draft" />}
      </section>
    </div>
  );
}

function ScriptView({ tenantId, projectId, overview: o, scriptId, onBack }) {
  const queryClient = useQueryClient();
  const [number, setNumber] = useState(null); // null = latest
  const [mode, setMode] = useState("read"); // read | edit | revise | compare
  const q = useQuery(scriptQuery(tenantId, scriptId, number));
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["ws", tenantId, "scripts"] });
  const writing = usePaidWriting({ tenantId, projectId, onWritten: async () => { setNumber(null); setMode("read"); await refresh(); } });
  const [instructions, setInstructions] = useState("");

  const lock = useMutation({
    mutationFn: ({ lineId, locked }) => setLineLock({ data: { tenantId, scriptId, lineId, locked } }),
    onSuccess: refresh,
    onError: (e) => toast.error(friendlyError(e)),
  });
  const restore = useMutation({
    mutationFn: (n) => restoreScriptVersion({ data: { tenantId, scriptId, number: n, baseVersion: q.data.script.current_version } }),
    onSuccess: async (r) => { toast.success(`Restored as version ${r.number}.${r.refused ? ` ${r.refused} locked line${r.refused === 1 ? " was" : "s were"} kept as approved.` : ""}`); setNumber(null); await refresh(); },
    onError: (e) => toast.error(friendlyError(e)),
  });
  const remove = useMutation({
    mutationFn: () => deleteScript({ data: { tenantId, scriptId } }),
    onSuccess: async () => { toast.success("Script deleted."); await refresh(); onBack(); },
    onError: (e) => toast.error(friendlyError(e)),
  });

  if (q.isPending) return <Loading />;
  if (q.error) return <ErrorState error={q.error} onRetry={q.refetch} />;
  const { script, versions, version, flags, brandName } = q.data;
  const latest = version.number === script.current_version;
  const locked = new Set(script.locked_lines.map((l) => l.line_id));
  const flagged = new Map(flags.map((f) => [f.lineId, f.terms]));
  const spoken = estimateSeconds(version.scenes, script.language);
  const reviseUnits = scriptUnits(Math.max(script.target_seconds, script.estimated_seconds ?? 0));
  const canWrite = o.canRun && o.billing === "connected" && o.price != null;

  const copyVoice = async () => {
    try {
      await navigator.clipboard.writeText(spokenText(version.scenes));
      toast.success("Copied the spoken lines. Paste them into Create › Voice for a voice-over.");
    } catch {
      toast.error("Your browser didn't allow copying.");
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button variant="ghost" size="sm" onClick={onBack}><ArrowLeft className="mr-1 h-4 w-4" aria-hidden="true" />Scripts</Button>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={copyVoice}><Copy className="mr-1 h-4 w-4" aria-hidden="true" />Copy voice-over text</Button>
          {o.canRun && latest && mode === "read" && <Button size="sm" variant="outline" onClick={() => setMode("edit")}><Pencil className="mr-1 h-4 w-4" aria-hidden="true" />Edit</Button>}
          {o.canRun && latest && mode === "read" && <Button size="sm" variant="outline" onClick={() => setMode("revise")}><Wand2 className="mr-1 h-4 w-4" aria-hidden="true" />Revise with AI</Button>}
          {versions.length > 1 && mode !== "compare" && <Button size="sm" variant="outline" onClick={() => setMode("compare")}><History className="mr-1 h-4 w-4" aria-hidden="true" />Compare versions</Button>}
          {o.canRun && mode === "read" && (
            <Button size="sm" variant="ghost" className="text-destructive" disabled={remove.isPending}
              onClick={() => { if (window.confirm(`Delete "${script.title}" and all ${versions.length} versions? This can't be undone.`)) remove.mutate(); }}>
              <Trash2 className="mr-1 h-4 w-4" aria-hidden="true" />Delete
            </Button>
          )}
        </div>
      </div>

      <div className="rounded-2xl border border-border bg-card p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-medium">{script.title}</h2>
            <p className="text-xs text-muted-foreground">{SCRIPT_FORMATS[script.format]?.label} · {LANGUAGES[script.language]?.label}{script.audience ? ` · for ${script.audience}` : ""}{script.tone ? ` · ${script.tone}` : ""}</p>
          </div>
          <div className="flex items-center gap-2">
            <Select value={String(version.number)} onValueChange={(v) => { setNumber(Number(v) === script.current_version ? null : Number(v)); setMode("read"); }}>
              <SelectTrigger className="w-64" aria-label="Version"><SelectValue /></SelectTrigger>
              <SelectContent>{versions.map((v) => <SelectItem key={v.number} value={String(v.number)}>Version {v.number} · {SOURCES[v.source]}{v.number === script.current_version ? " (latest)" : ""}</SelectItem>)}</SelectContent>
            </Select>
          </div>
        </div>
        <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted-foreground">
          <span className={cn("flex items-center gap-1", spoken > script.target_seconds * 1.15 && "text-amber-400")}><Clock className="h-3.5 w-3.5" aria-hidden="true" />About {length(spoken)} spoken, aiming for {length(script.target_seconds)}</span>
          <span>{version.word_count} {LANGUAGES[script.language]?.unit}</span>
          <span>{script.locked_lines.length} locked line{script.locked_lines.length === 1 ? "" : "s"}</span>
          <span>{SOURCES[version.source]} {formatDate(version.created_date)}{version.created_by ? ` by ${version.created_by}` : ""}</span>
        </div>
        {version.instructions && <p className="mt-2 text-xs text-muted-foreground">{version.source === "ai_revision" ? "Asked to change: " : ""}{version.instructions}</p>}
        {version.refused_line_ids.length > 0 && <Notice tone="warn" className="mt-3">The AI tried to change {version.refused_line_ids.length === 1 ? "a locked line" : `${version.refused_line_ids.length} locked lines`}. {version.refused_line_ids.length === 1 ? "It was" : "They were"} kept exactly as approved.</Notice>}
        {flags.length > 0 && <Notice tone="warn" className="mt-3">{flags.length === 1 ? "A line uses" : `${flags.length} lines use`} words the {brandName} brand kit bans. They're marked below.</Notice>}
        {!latest && o.canRun && (
          <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
            <span className="text-muted-foreground">You're looking at an earlier version.</span>
            <Button size="sm" variant="outline" disabled={restore.isPending} onClick={() => restore.mutate(version.number)}><RotateCcw className="mr-1 h-4 w-4" aria-hidden="true" />Make this the latest</Button>
          </div>
        )}
      </div>

      {mode === "revise" && (
        <div className="space-y-4">
          <PriceNotices overview={o} />
          <div className="rounded-2xl border border-border bg-card p-5">
            <h3 className="font-medium">Revise with AI</h3>
            <p className="text-xs text-muted-foreground">Say what to change. Locked lines are sent as approved and kept exactly as they are.</p>
            <Textarea className="mt-3" rows={3} maxLength={SCRIPT_LIMITS.instructions} value={instructions} onChange={(e) => setInstructions(e.target.value)}
              disabled={Boolean(writing.pending) || writing.busy} placeholder="e.g. Make the opening punchier and end on the call to action: shop at afroconnect.ca." />
            {!writing.pending && !writing.approve.isPending && (
              <div className="mt-3 flex flex-wrap gap-2">
                <Button disabled={!canWrite || instructions.trim().length < 3 || writing.busy} onClick={() => writing.estimate.mutate({ mode: "revise", scriptId, instructions })}>
                  {writing.estimate.isPending ? <Loader2 className="mr-1 h-4 w-4 animate-spin" aria-hidden="true" /> : <Coins className="mr-1 h-4 w-4" aria-hidden="true" />}
                  {o.price != null ? `Get price (up to ${credits(o.price * reviseUnits)})` : "Get price"}
                </Button>
                <Button variant="ghost" onClick={() => setMode("read")}>Close</Button>
              </div>
            )}
          </div>
          {(writing.pending || writing.approve.isPending) && <ApproveCard job={writing.pending} balance={o.balance} writing={writing} what="this revision" />}
        </div>
      )}

      {mode === "edit" ? (
        <ScriptEditor tenantId={tenantId} script={script} version={version} onClose={() => setMode("read")} onSaved={async () => { setMode("read"); setNumber(null); await refresh(); }} />
      ) : mode === "compare" ? (
        <CompareVersions tenantId={tenantId} scriptId={scriptId} versions={versions} initial={version.number} onClose={() => setMode("read")} />
      ) : (
        <ScriptText scenes={version.scenes} locked={locked} flagged={flagged} canLock={o.canLock && latest} busy={lock.isPending} onLock={(lineId, on) => lock.mutate({ lineId, locked: on })} />
      )}
    </div>
  );
}

function LineKind({ kind }) {
  return <span className="w-24 shrink-0 pt-0.5 text-[11px] uppercase tracking-wide text-muted-foreground">{LINE_KINDS[kind]?.label ?? kind}</span>;
}

function ScriptText({ scenes, locked, flagged, canLock, busy, onLock }) {
  return (
    <ol className="space-y-4">
      {scenes.map((s, i) => (
        <li key={s.id} className="rounded-2xl border border-border bg-card p-5">
          <h3 className="text-sm font-medium">Scene {i + 1}{s.heading ? `: ${s.heading}` : ""}</h3>
          {s.description && <p className="mt-1 text-xs text-muted-foreground">{s.description}</p>}
          <ul className="mt-3 space-y-2">
            {s.lines.map((l) => {
              const isLocked = locked.has(l.id);
              const terms = flagged.get(l.id);
              return (
                <li key={l.id} className={cn("flex gap-3 rounded-lg p-2 text-sm", isLocked && "bg-primary/5 ring-1 ring-primary/30", terms && "ring-1 ring-amber-500/50")}>
                  <LineKind kind={l.kind} />
                  <div className="flex-1">
                    {l.speaker && <p className="text-xs font-medium">{l.speaker}</p>}
                    <p className={cn(l.kind === "action" || l.kind === "shot" ? "italic text-muted-foreground" : "")}>{l.text}</p>
                    {terms && <p className="mt-1 flex items-center gap-1 text-xs text-amber-400"><AlertTriangle className="h-3 w-3" aria-hidden="true" />Banned by the brand kit: {terms.join(", ")}</p>}
                  </div>
                  {canLock ? (
                    <Button type="button" size="icon" variant="ghost" className="h-7 w-7 shrink-0" disabled={busy} onClick={() => onLock(l.id, !isLocked)}
                      aria-label={isLocked ? "Unlock this line" : "Lock this line as approved"} title={isLocked ? "Locked: unlock to allow changes" : "Lock as approved"}>
                      {isLocked ? <Lock className="h-4 w-4 text-primary" /> : <Unlock className="h-4 w-4 text-muted-foreground" />}
                    </Button>
                  ) : isLocked && <Lock className="mt-1 h-4 w-4 shrink-0 text-primary" aria-label="Locked" />}
                </li>
              );
            })}
          </ul>
        </li>
      ))}
    </ol>
  );
}

/** Edit scenes and lines. Locked lines can't be edited, moved to another kind or deleted. */
function ScriptEditor({ tenantId, script, version, onClose, onSaved }) {
  const [scenes, setScenes] = useState(() => structuredClone(version.scenes));
  const locked = new Set(script.locked_lines.map((l) => l.line_id));
  const save = useMutation({
    mutationFn: () => saveScriptEdit({ data: { tenantId, scriptId: script.id, baseVersion: script.current_version, scenes } }),
    onSuccess: (r) => { toast.success(`Saved as version ${r.number}.`); onSaved(); },
    onError: (e) => toast.error(friendlyError(e)),
  });
  const upd = (si, fn) => setScenes((all) => all.map((s, i) => (i === si ? fn(structuredClone(s)) : s)));
  const lockProblems = lockedChanges(scenes, script.locked_lines);
  const spoken = estimateSeconds(scenes, script.language);

  return (
    <div className="space-y-4">
      <ol className="space-y-4">
        {scenes.map((s, si) => (
          <li key={s.id ?? `new-${si}`} className="space-y-3 rounded-2xl border border-border bg-card p-5">
            <div className="flex items-center gap-2">
              <span className="text-sm font-medium">Scene {si + 1}</span>
              <Input aria-label={`Scene ${si + 1} heading`} maxLength={SCRIPT_LIMITS.heading} value={s.heading} onChange={(e) => upd(si, (x) => ({ ...x, heading: e.target.value }))} placeholder="Heading" />
              <Button type="button" size="icon" variant="ghost" aria-label={`Delete scene ${si + 1}`} disabled={s.lines.some((l) => locked.has(l.id))}
                title={s.lines.some((l) => locked.has(l.id)) ? "This scene has locked lines" : "Delete scene"} onClick={() => setScenes((all) => all.filter((_, i) => i !== si))}>
                <Trash2 className="h-4 w-4" />
              </Button>
            </div>
            <Input aria-label={`Scene ${si + 1} setting`} maxLength={SCRIPT_LIMITS.description} value={s.description} onChange={(e) => upd(si, (x) => ({ ...x, description: e.target.value }))} placeholder="Setting (optional)" />
            {s.lines.map((l, li) => {
              const isLocked = locked.has(l.id);
              return (
                <div key={l.id ?? `new-${li}`} className={cn("grid gap-2 rounded-lg border border-border p-2 sm:grid-cols-[9rem_8rem_1fr_auto]", isLocked && "bg-primary/5")}>
                  <Select value={l.kind} disabled={isLocked} onValueChange={(v) => upd(si, (x) => { x.lines[li].kind = v; return x; })}>
                    <SelectTrigger aria-label="Line kind"><SelectValue /></SelectTrigger>
                    <SelectContent>{Object.entries(LINE_KINDS).map(([k, v]) => <SelectItem key={k} value={k}>{v.label}</SelectItem>)}</SelectContent>
                  </Select>
                  <Input aria-label="Speaker" disabled={isLocked || l.kind !== "dialogue"} maxLength={SCRIPT_LIMITS.speaker} value={l.speaker ?? ""} placeholder={l.kind === "dialogue" ? "Speaker" : "—"}
                    onChange={(e) => upd(si, (x) => { x.lines[li].speaker = e.target.value; return x; })} />
                  <Textarea aria-label="Line" rows={2} disabled={isLocked} maxLength={SCRIPT_LIMITS.line} value={l.text} onChange={(e) => upd(si, (x) => { x.lines[li].text = e.target.value; return x; })} />
                  {isLocked ? <Lock className="m-2 h-4 w-4 text-primary" aria-label="Locked: unlock it in the script view to change it" /> : (
                    <Button type="button" size="icon" variant="ghost" aria-label="Delete line" onClick={() => upd(si, (x) => { x.lines.splice(li, 1); return x; })}><Trash2 className="h-4 w-4" /></Button>
                  )}
                </div>
              );
            })}
            <Button type="button" size="sm" variant="outline" disabled={s.lines.length >= SCRIPT_LIMITS.linesPerScene}
              onClick={() => upd(si, (x) => { x.lines.push({ kind: x.lines.at(-1)?.kind ?? "narration", speaker: "", text: "" }); return x; })}>
              <Plus className="mr-1 h-4 w-4" aria-hidden="true" />Add line
            </Button>
          </li>
        ))}
      </ol>
      <div className="sticky bottom-0 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-border bg-background/95 p-3 backdrop-blur">
        <div className="flex items-center gap-2">
          <Button type="button" size="sm" variant="outline" disabled={scenes.length >= SCRIPT_LIMITS.scenes} onClick={() => setScenes((all) => [...all, { heading: "", description: "", lines: [{ kind: "narration", speaker: "", text: "" }] }])}>
            <Plus className="mr-1 h-4 w-4" aria-hidden="true" />Add scene
          </Button>
          <span className="text-xs text-muted-foreground">About {length(spoken)} spoken</span>
        </div>
        <div className="flex gap-2">
          <Button variant="ghost" onClick={onClose}>Discard changes</Button>
          <Button disabled={save.isPending || lockProblems.length > 0} onClick={() => save.mutate()}>{save.isPending && <Loader2 className="mr-1 h-4 w-4 animate-spin" aria-hidden="true" />}Save as new version</Button>
        </div>
      </div>
    </div>
  );
}

const STATUS_STYLE = {
  added: "border-l-4 border-emerald-500 bg-emerald-500/5",
  removed: "border-l-4 border-destructive bg-destructive/5 line-through opacity-70",
  changed: "border-l-4 border-amber-500 bg-amber-500/5",
  same: "border-l-4 border-transparent",
};
const STATUS_LABEL = { added: "Added", removed: "Removed", changed: "Changed", same: "" };

function CompareVersions({ tenantId, scriptId, versions, initial, onClose }) {
  const numbers = versions.map((v) => v.number);
  const [newer, setNewer] = useState(initial);
  const [older, setOlder] = useState(numbers.find((n) => n < initial) ?? numbers.at(-1));
  const a = useQuery(scriptQuery(tenantId, scriptId, older));
  const b = useQuery(scriptQuery(tenantId, scriptId, newer));
  const pick = (value, onChange, label) => (
    <Select value={String(value)} onValueChange={(v) => onChange(Number(v))}>
      <SelectTrigger className="w-48" aria-label={label}><SelectValue /></SelectTrigger>
      <SelectContent>{versions.map((v) => <SelectItem key={v.number} value={String(v.number)}>Version {v.number} · {SOURCES[v.source]}</SelectItem>)}</SelectContent>
    </Select>
  );
  const ready = a.data && b.data;
  const diff = ready ? diffVersions(a.data.version.scenes, b.data.version.scenes) : null;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span>Compare</span>{pick(older, setOlder, "Older version")}<span>with</span>{pick(newer, setNewer, "Newer version")}
        <Button size="sm" variant="ghost" onClick={onClose}>Close</Button>
      </div>
      {!ready ? <Loading /> : (
        <>
          <p className="text-xs text-muted-foreground">{diff.counts.changed} changed · {diff.counts.added} added · {diff.counts.removed} removed · {diff.counts.same} unchanged</p>
          <ol className="space-y-4">
            {diff.rows.map(({ scene, lines, removedScene }, i) => (
              <li key={scene.id} className="rounded-2xl border border-border bg-card p-5">
                <h3 className="text-sm font-medium">{removedScene ? "Removed scene" : `Scene ${i + 1}`}{scene.heading ? `: ${scene.heading}` : ""}</h3>
                <ul className="mt-3 space-y-1.5">
                  {lines.map(({ status, line, before }) => (
                    <li key={`${status}-${line.id}`} className={cn("flex gap-3 rounded p-2 text-sm", STATUS_STYLE[status])}>
                      <LineKind kind={line.kind} />
                      <div className="flex-1">
                        {before && <p className="text-xs text-muted-foreground line-through">{before.speaker ? `${before.speaker}: ` : ""}{before.text}</p>}
                        <p>{line.speaker ? <span className="font-medium">{line.speaker}: </span> : null}{line.text}</p>
                      </div>
                      {STATUS_LABEL[status] && <span className="shrink-0 text-[11px] text-muted-foreground">{STATUS_LABEL[status]}</span>}
                    </li>
                  ))}
                </ul>
              </li>
            ))}
          </ol>
        </>
      )}
    </div>
  );
}

function Notice({ tone, children, className }) {
  return (
    <div className={cn("flex gap-3 rounded-xl border p-3 text-sm", tone === "warn" ? "border-amber-500/40 bg-amber-500/10" : "border-border bg-card", className)}>
      <AlertTriangle className={cn("h-4 w-4 shrink-0", tone === "warn" ? "text-amber-400" : "text-muted-foreground")} aria-hidden="true" />
      <p>{children}</p>
    </div>
  );
}
