// Storyboard tab (Section 22): panels in shot order, each with a cheap preview image and, once approved,
// a final video render. Editing, reordering and approving are free; previews and renders are paid jobs
// priced and approved like the Create tab's, one panel at a time.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, ArrowLeft, ArrowRight, CheckCircle2, Clapperboard, Film, Image as ImageIcon, LayoutGrid, Loader2, Pencil, Plus, ShieldCheck, Sparkles, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { EmptyState, ErrorState, Loading, formatDate, friendlyError } from "@/components/studio/parts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { ScheduleView, ShotGraphView } from "@/components/studio/ShotGraphViews";
import { IdentityPriceNote, NO_CHARACTER } from "@/components/studio/CharacterParts";
import { approveGeneration, cancelGeneration, estimateGeneration } from "@/lib/job-fns";
import { createStoryboard, deletePanel, deleteStoryboard, movePanelFn, savePanel, setPanelApproval } from "@/lib/storyboard-fns";
import { PANEL_DURATIONS, PANEL_LIMITS, STORYBOARD_RATIOS, TRANSITIONS, finalCredits, storyboardTotals } from "@/lib/storyboard-rules";
import { storyboardQuery, storyboardsQuery } from "@/lib/studio-queries";
import { cn } from "@/lib/utils";

const credits = (n) => (n == null ? "—" : `${Number(n).toLocaleString()} credit${n === 1 ? "" : "s"}`);
const length = (s) => (s < 60 ? `${s} s` : s % 60 ? `${Math.floor(s / 60)} min ${s % 60} s` : `${s / 60} min`);

export function StoryboardPanel({ tenantId, projectId }) {
  const list = useQuery(storyboardsQuery(tenantId, projectId));
  const [openId, setOpenId] = useState(null);
  const [creating, setCreating] = useState(false);
  if (list.isPending) return <Loading />;
  if (list.error) return <ErrorState error={list.error} onRetry={list.refetch} />;
  const d = list.data;
  if (openId) return <Board tenantId={tenantId} projectId={projectId} storyboardId={openId} onBack={() => setOpenId(null)} />;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="font-medium">Storyboards</h2>
          <p className="text-xs text-muted-foreground">Plan each shot as a panel, check it with a cheap preview image, approve it, then render its video.</p>
        </div>
        {d.canRun && !creating && <Button size="sm" onClick={() => setCreating(true)}><Plus className="mr-1 h-4 w-4" aria-hidden="true" />New storyboard</Button>}
      </div>
      {creating && <NewStoryboard tenantId={tenantId} projectId={projectId} scripts={d.scripts} onCancel={() => setCreating(false)} onDone={(sid) => { setCreating(false); setOpenId(sid); }} />}
      {d.storyboards.length === 0 && !creating ? (
        <EmptyState icon={LayoutGrid} title="No storyboards yet" description="Make one from a script (one panel per scene) or start with a blank panel." />
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2">
          {d.storyboards.map((s) => (
            <li key={s.id}>
              <button type="button" onClick={() => setOpenId(s.id)} className="w-full rounded-xl border border-border bg-card p-4 text-left hover:border-primary/60">
                <p className="font-medium">{s.title}</p>
                <p className="mt-1 text-xs text-muted-foreground">{s.panels} panel{s.panels === 1 ? "" : "s"} · {length(s.seconds)} · {s.approved} approved · {STORYBOARD_RATIOS[s.ratio]}</p>
                <p className="mt-1 text-xs text-muted-foreground">Updated {formatDate(s.updated_date)}</p>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function NewStoryboard({ tenantId, projectId, scripts, onCancel, onDone }) {
  const queryClient = useQueryClient();
  const [form, setForm] = useState({ title: "", ratio: "landscape", scriptId: "none" });
  const create = useMutation({
    mutationFn: () => createStoryboard({ data: { tenantId, projectId, title: form.title, ratio: form.ratio, scriptId: form.scriptId === "none" ? null : form.scriptId } }),
    onSuccess: async (r) => { await queryClient.invalidateQueries({ queryKey: ["ws", tenantId, "storyboards"] }); onDone(r.storyboard.id); },
    onError: (e) => toast.error(friendlyError(e)),
  });
  return (
    <div className="space-y-4 rounded-2xl border border-border bg-card p-5">
      <h3 className="font-medium">New storyboard</h3>
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="space-y-2 sm:col-span-3">
          <Label htmlFor="sb-title">Title</Label>
          <Input id="sb-title" maxLength={120} value={form.title} onChange={(e) => setForm((f) => ({ ...f, title: e.target.value }))} placeholder="e.g. Copper bottle launch, 30 seconds" />
        </div>
        <div className="space-y-2 sm:col-span-2">
          <Label htmlFor="sb-script">Start from</Label>
          <Select value={form.scriptId} onValueChange={(v) => setForm((f) => ({ ...f, scriptId: v, title: f.title || (scripts.find((s) => s.id === v)?.title ?? "") }))}>
            <SelectTrigger id="sb-script"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="none">A blank panel</SelectItem>
              {scripts.map((s) => <SelectItem key={s.id} value={s.id}>Script: {s.title} (version {s.current_version})</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-2">
          <Label htmlFor="sb-ratio">Video shape</Label>
          <Select value={form.ratio} onValueChange={(v) => setForm((f) => ({ ...f, ratio: v }))}>
            <SelectTrigger id="sb-ratio"><SelectValue /></SelectTrigger>
            <SelectContent>{Object.entries(STORYBOARD_RATIOS).map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}</SelectContent>
          </Select>
        </div>
      </div>
      {form.scriptId !== "none" && <p className="text-xs text-muted-foreground">One panel per scene: its action becomes the description, shot lines the camera, and narration and dialogue the panel's dialogue. Each panel remembers the script lines it came from.</p>}
      <div className="flex gap-2">
        <Button disabled={!form.title.trim() || create.isPending} onClick={() => create.mutate()}>{create.isPending && <Loader2 className="mr-1 h-4 w-4 animate-spin" aria-hidden="true" />}Make storyboard</Button>
        <Button variant="ghost" onClick={onCancel}>Cancel</Button>
      </div>
    </div>
  );
}

function Board({ tenantId, projectId, storyboardId, onBack }) {
  const queryClient = useQueryClient();
  const q = useQuery(storyboardQuery(tenantId, storyboardId));
  const [editing, setEditing] = useState(null); // panel being edited, or { afterPanelId } for a new one
  const [paying, setPaying] = useState(null); // { panel, stage, skipApproval }
  const [view, setView] = useState("panels");
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["ws", tenantId] });
  const onError = (e) => toast.error(friendlyError(e));
  const move = useMutation({ mutationFn: ({ panelId, step }) => movePanelFn({ data: { tenantId, storyboardId, panelId, step } }), onSuccess: refresh, onError });
  const approval = useMutation({ mutationFn: ({ panel, approved }) => setPanelApproval({ data: { tenantId, storyboardId, panelId: panel.id, approved, revision: panel.revision } }), onSuccess: refresh, onError });
  const remove = useMutation({ mutationFn: (panelId) => deletePanel({ data: { tenantId, storyboardId, panelId } }), onSuccess: refresh, onError });
  const removeBoard = useMutation({ mutationFn: () => deleteStoryboard({ data: { tenantId, storyboardId } }), onSuccess: async () => { await refresh(); onBack(); }, onError });

  if (q.isPending) return <Loading />;
  if (q.error) return <ErrorState error={q.error} onRetry={q.refetch} />;
  const { storyboard: sb, graph, schedule, prices, videoOn, balance, billing, references, characters = [], canRun, canApprove, script } = q.data;
  const sceneOf = Object.fromEntries(sb.scenes.map((x) => [x.id, x]));
  const totals = storyboardTotals(sb.panels, prices.finalPerSecond);
  const changedLines = script ? Object.values(script.missing).filter((m) => m.length).length : 0;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button variant="ghost" size="sm" onClick={onBack}><ArrowLeft className="mr-1 h-4 w-4" aria-hidden="true" />Storyboards</Button>
        {canRun && (
          <Button size="sm" variant="ghost" className="text-destructive" disabled={removeBoard.isPending}
            onClick={() => { if (window.confirm(`Delete "${sb.title}"? Its previews and videos stay in the project's assets.`)) removeBoard.mutate(); }}>
            <Trash2 className="mr-1 h-4 w-4" aria-hidden="true" />Delete storyboard
          </Button>
        )}
      </div>

      <div className="rounded-2xl border border-border bg-card p-5">
        <h2 className="text-lg font-medium">{sb.title}</h2>
        <dl className="mt-3 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
          <div><dt className="text-xs text-muted-foreground">Panels</dt><dd className="font-semibold">{totals.panels}</dd></div>
          <div><dt className="text-xs text-muted-foreground">Length</dt><dd className="font-semibold">{length(totals.seconds)}</dd></div>
          <div><dt className="text-xs text-muted-foreground">Approved</dt><dd className="font-semibold">{totals.approved} of {totals.panels}</dd></div>
          <div><dt className="text-xs text-muted-foreground">All videos, expected</dt><dd className="font-semibold">{videoOn ? credits(totals.finalCredits) : "Video not set up"}</dd></div>
        </dl>
        <p className="mt-3 text-xs text-muted-foreground">
          {STORYBOARD_RATIOS[sb.ratio]} · preview {credits(prices.preview)} each{prices.finalPerSecond != null ? ` · video ${credits(prices.finalPerSecond)} per second` : ""} · each panel is priced and charged on its own.
          {script && ` Made from the script "${script.title}" (version ${script.used_version ?? "?"}${script.current_version !== script.used_version ? `, now at version ${script.current_version}` : ""}).`}
        </p>
        {billing === "offline" && <Notice className="mt-3">Billing isn't connected yet, so previews and renders are switched off.</Notice>}
        {changedLines > 0 && <Notice className="mt-3">{changedLines === 1 ? "A panel uses" : `${changedLines} panels use`} script lines that have since been changed or removed. Check them against the script.</Notice>}
      </div>

      {graph.problems.length > 0 && (
        <Notice>
          <span className="font-medium">Check the shot order:</span>
          <span className="mt-1 block space-y-0.5">{graph.problems.map((x, i) => <span key={i} className="block">{x.message}</span>)}</span>
        </Notice>
      )}

      <Tabs value={view} onValueChange={setView}>
        <TabsList>
          <TabsTrigger value="panels">Panels</TabsTrigger>
          <TabsTrigger value="graph">Shot graph</TabsTrigger>
          <TabsTrigger value="schedule">Schedule</TabsTrigger>
        </TabsList>
        <TabsContent value="panels" className="space-y-4">
      <ol className={cn("grid gap-4", sb.ratio === "portrait" ? "sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4" : "md:grid-cols-2 xl:grid-cols-3")}>
        {sb.panels.map((p, i) => (
          <PanelCard key={p.id} index={i} count={sb.panels.length} panel={p} ratio={sb.ratio} prices={prices} videoOn={videoOn} canRun={canRun && billing === "connected"} canEdit={canRun} canApprove={canApprove}
            scene={sceneOf[p.scene_id]} missing={script?.missing?.[p.id] ?? []} busy={move.isPending || approval.isPending || remove.isPending}
            onEdit={() => setEditing(p)} onMove={(step) => move.mutate({ panelId: p.id, step })}
            onApprove={(approved) => approval.mutate({ panel: p, approved })}
            onDelete={() => { if (window.confirm(`Delete shot ${i + 1}?`)) remove.mutate(p.id); }}
            onAddAfter={() => setEditing({ afterPanelId: p.id })}
            onPay={(stage, skipApproval = false) => setPaying({ panel: p, stage, skipApproval })} />
        ))}
      </ol>
      {canRun && sb.panels.length < PANEL_LIMITS.panels && (
        <Button variant="outline" onClick={() => setEditing({ afterPanelId: null })}><Plus className="mr-1 h-4 w-4" aria-hidden="true" />Add panel</Button>
      )}
        </TabsContent>
        <TabsContent value="graph">
          <ShotGraphView tenantId={tenantId} storyboardId={storyboardId} storyboard={sb} graph={graph} canEdit={canRun} onChanged={refresh}
            onEditShot={(id) => setEditing(sb.panels.find((p) => p.id === id))} onAddShot={(sceneId) => setEditing({ afterPanelId: null, scene_id: sceneId })} />
        </TabsContent>
        <TabsContent value="schedule">
          <ScheduleView storyboard={sb} schedule={schedule} graph={graph} videoOn={videoOn} canRun={canRun && billing === "connected"}
            onRender={(id) => { const p = sb.panels.find((x) => x.id === id); setPaying({ panel: p, stage: "final", skipApproval: false }); }} />
        </TabsContent>
      </Tabs>

      {editing && <PanelEditor tenantId={tenantId} storyboardId={storyboardId} panel={editing.id ? editing : null} afterPanelId={editing.afterPanelId ?? null} defaultSceneId={editing.scene_id ?? null} scenes={sb.scenes} panels={sb.panels} references={references} characterList={characters} onClose={() => setEditing(null)} onSaved={async () => { setEditing(null); await refresh(); }} />}
      {paying && <PayDialog tenantId={tenantId} projectId={projectId} storyboardId={storyboardId} {...paying} balance={balance} onClose={() => setPaying(null)} onDone={async () => { setPaying(null); await refresh(); }} />}
    </div>
  );
}

function PanelCard({ index, count, panel: p, scene, ratio, prices, videoOn, canRun, canEdit, canApprove, missing, busy, onEdit, onMove, onApprove, onDelete, onAddAfter, onPay }) {
  const [skip, setSkip] = useState(false);
  const previewJob = p.jobs.find((j) => j.stage === "preview" && j.state !== "estimated");
  const finalJob = p.jobs.find((j) => j.stage === "final" && j.state !== "estimated");
  const finalCost = finalCredits(p, prices.finalPerSecond);
  const frame = ratio === "portrait" ? "aspect-[9/16]" : "aspect-video";
  const ready = p.description.trim().length >= 3 || p.environment.trim().length >= 3;
  const canRender = canRun && videoOn && prices.finalPerSecond != null && ready && !finalJob && (p.approved || skip);

  return (
    <li className="flex flex-col rounded-2xl border border-border bg-card" aria-label={`Shot ${index + 1}`}>
      <div className={cn("relative overflow-hidden rounded-t-2xl bg-secondary", frame)}>
        {p.final?.url && p.final.type === "video" ? (
          <video src={p.final.url} controls playsInline preload="metadata" className="h-full w-full object-cover" aria-label={`Video for shot ${index + 1}`} />
        ) : p.preview?.url ? (
          <img src={p.preview.url} alt={`Preview of shot ${index + 1}`} className="h-full w-full object-cover" />
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-2 p-4 text-center text-xs text-muted-foreground">
            {previewJob ? <><Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />Making the preview…</> : <><ImageIcon className="h-6 w-6" aria-hidden="true" />No preview yet</>}
          </div>
        )}
        <span className="absolute left-2 top-2 rounded-md bg-background/85 px-2 py-0.5 text-xs font-medium">Shot {index + 1} · {p.duration_seconds} s</span>
      </div>
      <div className="flex flex-1 flex-col gap-2 p-4 text-sm">
        <div className="flex items-start justify-between gap-2">
          <h3 className="font-medium">{p.heading || `Shot ${index + 1}`}</h3>
          {p.approved ? <Badge className="shrink-0 bg-primary/15 text-primary hover:bg-primary/15"><CheckCircle2 className="mr-1 h-3 w-3" aria-hidden="true" />Approved</Badge> : <Badge variant="secondary" className="shrink-0">Not approved</Badge>}
        </div>
        {scene && <p className="text-xs text-muted-foreground">Scene: {scene.heading || "Untitled"}{scene.time_of_day ? ` · ${scene.time_of_day}` : ""}{index > 0 && p.transition !== "cut" ? ` · ${TRANSITIONS[p.transition]} in` : ""}</p>}
        {p.description ? <p className="line-clamp-3 text-muted-foreground">{p.description}</p> : <p className="text-xs text-amber-400">Add a description before making a preview.</p>}
        <dl className="space-y-0.5 text-xs text-muted-foreground">
          {p.camera && <div><dt className="inline font-medium text-foreground">Camera: </dt><dd className="inline">{p.camera}</dd></div>}
          {p.lighting && <div><dt className="inline font-medium text-foreground">Lighting: </dt><dd className="inline">{p.lighting}</dd></div>}
          {p.characters && <div><dt className="inline font-medium text-foreground">Characters: </dt><dd className="inline">{p.characters}{p.character_asset_ids.length ? ` (${p.character_asset_ids.length} reference image${p.character_asset_ids.length === 1 ? "" : "s"})` : ""}</dd></div>}
          {p.audio && <div><dt className="inline font-medium text-foreground">Audio: </dt><dd className="inline">{p.audio}</dd></div>}
          {p.dialogue && <div><dt className="inline font-medium text-foreground">Dialogue: </dt><dd className="inline whitespace-pre-line">{p.dialogue.length > 140 ? `${p.dialogue.slice(0, 140)}…` : p.dialogue}</dd></div>}
        </dl>
        {p.preview?.stale && <p className="text-xs text-amber-400">The preview is from before the panel was last changed.</p>}
        {p.final && <p className="text-xs text-muted-foreground">{p.final.stale ? "The video is from before the panel was last changed." : "Video rendered."}{p.final.skipped_approval ? " Rendered without approval." : ""}</p>}
        {finalJob && <p className="flex items-center gap-1.5 text-xs text-muted-foreground"><Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />Making the video. This page checks every few seconds.</p>}
        {missing.length > 0 && <p className="text-xs text-amber-400">{missing.length} of its script lines {missing.length === 1 ? "is" : "are"} no longer in the script.</p>}

        <div className="mt-auto space-y-2 pt-2">
          {canRun && (
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" disabled={!ready || Boolean(previewJob) || prices.preview == null} onClick={() => onPay("preview")}>
                <Sparkles className="mr-1 h-4 w-4" aria-hidden="true" />{p.preview ? "Redo preview" : "Make preview"} · {p.character_id ? "from " : ""}{credits(prices.preview)}
              </Button>
              <Button size="sm" disabled={!canRender} onClick={() => onPay("final", !p.approved && skip)}
                title={!videoOn ? "Video isn't set up" : !p.approved && !skip ? "Approve the panel first" : undefined}>
                <Film className="mr-1 h-4 w-4" aria-hidden="true" />{p.final ? "Render again" : "Render video"} · {videoOn ? credits(finalCost) : "not set up"}
              </Button>
            </div>
          )}
          {canRun && videoOn && !p.approved && (
            <label className="flex items-center gap-2 text-xs text-muted-foreground">
              <Checkbox checked={skip} onCheckedChange={(v) => setSkip(Boolean(v))} aria-label={`Render shot ${index + 1} without approval`} />
              Render without approval
            </label>
          )}
          <div className="flex flex-wrap items-center gap-1">
            {canApprove && (p.approved
              ? <Button size="sm" variant="ghost" disabled={busy} onClick={() => onApprove(false)}>Withdraw approval</Button>
              : <Button size="sm" variant="ghost" disabled={busy || !ready} onClick={() => onApprove(true)}><ShieldCheck className="mr-1 h-4 w-4" aria-hidden="true" />Approve</Button>)}
            {canEdit && <>
              <Button size="icon" variant="ghost" className="h-8 w-8" aria-label={`Edit shot ${index + 1}`} onClick={onEdit}><Pencil className="h-4 w-4" /></Button>
              <Button size="icon" variant="ghost" className="h-8 w-8" aria-label={`Move shot ${index + 1} earlier`} disabled={busy || index === 0} onClick={() => onMove(-1)}><ArrowLeft className="h-4 w-4" /></Button>
              <Button size="icon" variant="ghost" className="h-8 w-8" aria-label={`Move shot ${index + 1} later`} disabled={busy || index === count - 1} onClick={() => onMove(1)}><ArrowRight className="h-4 w-4" /></Button>
              <Button size="icon" variant="ghost" className="h-8 w-8" aria-label={`Add a panel after shot ${index + 1}`} onClick={onAddAfter}><Plus className="h-4 w-4" /></Button>
              <Button size="icon" variant="ghost" className="h-8 w-8 text-destructive" aria-label={`Delete shot ${index + 1}`} disabled={busy} onClick={onDelete}><Trash2 className="h-4 w-4" /></Button>
            </>}
          </div>
        </div>
      </div>
    </li>
  );
}

const EMPTY_PANEL = { heading: "", description: "", characters: "", character_asset_ids: [], camera: "", lighting: "", environment: "", dialogue: "", duration_seconds: 5, audio: "", depends_on: [], transition: "cut", character_id: null };

function PanelEditor({ tenantId, storyboardId, panel, afterPanelId, defaultSceneId, scenes, panels, references, characterList = [], onClose, onSaved }) {
  const [form, setForm] = useState(() => ({ ...EMPTY_PANEL, scene_id: defaultSceneId ?? (afterPanelId ? panels.find((p) => p.id === afterPanelId)?.scene_id : panels[panels.length - 1]?.scene_id) ?? scenes[0]?.id, ...(panel ?? {}) }));
  const others = panels.map((p, i) => ({ id: p.id, n: i + 1, heading: p.heading })).filter((p) => p.id !== panel?.id);
  const toggleDep = (did) => setForm((f) => ({ ...f, depends_on: f.depends_on.includes(did) ? f.depends_on.filter((x) => x !== did) : f.depends_on.length >= PANEL_LIMITS.dependsOn ? f.depends_on : [...f.depends_on, did] }));
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e?.target ? e.target.value : e }));
  const save = useMutation({
    mutationFn: () => savePanel({
      data: {
        tenantId, storyboardId, afterPanelId,
        panel: { ...(panel ? { id: panel.id } : {}), heading: form.heading, description: form.description, characters: form.characters, character_asset_ids: form.character_asset_ids, camera: form.camera, lighting: form.lighting, environment: form.environment, dialogue: form.dialogue, duration_seconds: form.duration_seconds,
          ...(form.scene_id ? { scene_id: form.scene_id } : {}), audio: form.audio, depends_on: form.depends_on, transition: form.transition, character_id: form.character_id ?? null },
      },
    }),
    onSuccess: (r) => { toast.success(panel && panel.approved && r.panel.approved_revision == null ? "Saved. The panel changed, so it needs approving again." : "Saved."); onSaved(); },
    onError: (e) => toast.error(friendlyError(e)),
  });
  const toggleRef = (rid) => setForm((f) => ({ ...f, character_asset_ids: f.character_asset_ids.includes(rid) ? f.character_asset_ids.filter((x) => x !== rid) : f.character_asset_ids.length >= PANEL_LIMITS.characterRefs ? f.character_asset_ids : [...f.character_asset_ids, rid] }));
  const field = (k, label, props = {}) => (
    <div className="space-y-1.5">
      <Label htmlFor={`pe-${k}`}>{label}</Label>
      {props.rows ? <Textarea id={`pe-${k}`} rows={props.rows} maxLength={PANEL_LIMITS[k]} value={form[k]} onChange={set(k)} placeholder={props.placeholder} />
        : <Input id={`pe-${k}`} maxLength={PANEL_LIMITS[k]} value={form[k]} onChange={set(k)} placeholder={props.placeholder} />}
    </div>
  );
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{panel ? "Edit panel" : "New panel"}</DialogTitle>
          <DialogDescription>{panel?.approved ? "This panel is approved. Changing what it shows withdraws the approval." : "What the shot shows. The preview and the video are made from these details."}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          {field("heading", "Heading", { placeholder: "e.g. Kitchen, morning" })}
          {field("description", "What happens", { rows: 3, placeholder: "e.g. A copper bottle sits on a marble counter as sunlight moves across it." })}
          <div className="grid gap-4 sm:grid-cols-2">
            {field("environment", "Environment", { placeholder: "e.g. Bright Toronto loft kitchen" })}
            {field("characters", "Characters", { placeholder: "e.g. Ama, late 20s, in a white hoodie" })}
            {field("camera", "Camera", { placeholder: "e.g. Slow push-in, eye level" })}
            {field("lighting", "Lighting", { placeholder: "e.g. Warm morning sun, soft shadows" })}
          </div>
          {field("dialogue", "Dialogue and narration", { rows: 3, placeholder: "Not drawn in the image; kept with the shot." })}
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="pe-scene">Scene</Label>
              <Select value={form.scene_id ?? ""} onValueChange={set("scene_id")}>
                <SelectTrigger id="pe-scene"><SelectValue placeholder="Choose a scene" /></SelectTrigger>
                <SelectContent>{scenes.map((x) => <SelectItem key={x.id} value={x.id}>{x.heading || "Untitled scene"}</SelectItem>)}</SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">The shot keeps the scene's continuity: time of day, wardrobe, props.</p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="pe-transition">Into this shot</Label>
              <Select value={form.transition} onValueChange={set("transition")}>
                <SelectTrigger id="pe-transition"><SelectValue /></SelectTrigger>
                <SelectContent>{Object.entries(TRANSITIONS).map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}</SelectContent>
              </Select>
            </div>
          </div>
          {characterList.length > 0 && (
            <div className="space-y-1.5">
              <Label htmlFor="pe-character">Character</Label>
              <Select value={form.character_id ?? NO_CHARACTER} onValueChange={(v) => setForm((f) => ({ ...f, character_id: v === NO_CHARACTER ? null : v }))}>
                <SelectTrigger id="pe-character"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={NO_CHARACTER}>No saved character</SelectItem>
                  {characterList.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">The preview uses the character's references and is checked for identity drift, with corrections within the price you approve.</p>
            </div>
          )}
          {field("audio", "Music and sound", { placeholder: "e.g. Afrobeat bed continues, kettle click at 3 s" })}
          {others.length > 0 && (
            <fieldset className="space-y-1.5">
              <legend className="text-sm font-medium">Continues from <span className="font-normal text-muted-foreground">(optional, up to {PANEL_LIMITS.dependsOn}; their videos are made first)</span></legend>
              <div className="grid max-h-32 gap-1 overflow-y-auto sm:grid-cols-2">
                {others.map((o) => (
                  <label key={o.id} className="flex items-center gap-2 text-sm">
                    <Checkbox checked={form.depends_on.includes(o.id)} onCheckedChange={() => toggleDep(o.id)} disabled={!form.depends_on.includes(o.id) && form.depends_on.length >= PANEL_LIMITS.dependsOn} />
                    Shot {o.n}{o.heading ? `: ${o.heading}` : ""}
                  </label>
                ))}
              </div>
            </fieldset>
          )}
          <div className="space-y-1.5">
            <Label id="pe-duration-label">Length of the video</Label>
            <div className="flex gap-2" role="radiogroup" aria-labelledby="pe-duration-label">
              {PANEL_DURATIONS.map((n) => <Button key={n} type="button" role="radio" aria-checked={form.duration_seconds === n} size="sm" variant={form.duration_seconds === n ? "default" : "outline"} onClick={() => set("duration_seconds")(n)}>{n} seconds</Button>)}
            </div>
          </div>
          <div className="space-y-1.5">
            <Label>Character reference images <span className="font-normal text-muted-foreground">(optional, up to {PANEL_LIMITS.characterRefs})</span></Label>
            {references.length === 0 ? <p className="text-xs text-muted-foreground">Upload images to this project's assets to use them as references.</p> : (
              <div className="grid grid-cols-5 gap-2 sm:grid-cols-8">
                {references.map((r) => {
                  const on = form.character_asset_ids.includes(r.id);
                  return (
                    <button key={r.id} type="button" disabled={!r.usable && !on} onClick={() => toggleRef(r.id)} aria-pressed={on} title={r.usable ? r.name : `${r.name}: needs a licence that allows commercial use`}
                      className={cn("relative aspect-square overflow-hidden rounded-lg border-2 bg-secondary", on ? "border-primary" : "border-transparent", !r.usable && "cursor-not-allowed opacity-40")}>
                      {r.url && <img src={r.url} alt={r.name} className="h-full w-full object-cover" />}
                      {on && <CheckCircle2 className="absolute right-1 top-1 h-4 w-4 rounded-full bg-background text-primary" />}
                    </button>
                  );
                })}
              </div>
            )}
            {references.some((r) => !r.usable) && <p className="text-xs text-muted-foreground">Faded images have no licence allowing commercial use, so they can't be sent to a model.</p>}
          </div>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button disabled={save.isPending} onClick={() => save.mutate()}>{save.isPending && <Loader2 className="mr-1 h-4 w-4 animate-spin" aria-hidden="true" />}Save panel</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Price → approve → make, for one panel's preview or video. */
function PayDialog({ tenantId, projectId, storyboardId, panel, stage, skipApproval, balance, onClose, onDone }) {
  const [key] = useState(() => crypto.randomUUID());
  const estimate = useQuery({
    queryKey: ["panel-estimate", key],
    queryFn: () => estimateGeneration({ data: { tenantId, projectId, modelId: "storyboard-panel", prompt: "", count: 1, panel: { storyboardId, panelId: panel.id, stage, skipApproval }, idempotencyKey: key } }),
    // The same key makes a repeated request return the same estimate, so this can't price twice.
    retry: false, staleTime: Infinity, gcTime: 0,
  });
  const job = estimate.data?.generation ?? null;
  const approve = useMutation({
    mutationFn: () => approveGeneration({ data: { tenantId, generationId: job.id } }),
    onSuccess: async (r) => {
      const g = r.generation;
      if (g.state === "running") toast.success("The video is being made. It appears on the panel when it's ready.");
      else if (g.state === "succeeded") toast.success(`Done. ${credits(g.charged_credits)} used.`);
      else if (g.error_message) toast.warning(g.error_message);
      await onDone();
    },
    onError: async (e) => { toast.error(friendlyError(e)); await onDone(); },
  });
  const decline = useMutation({
    mutationFn: () => cancelGeneration({ data: { tenantId, generationId: job.id } }),
    onSettled: onClose,
  });
  const close = () => (job && !approve.isPending && !approve.isSuccess ? decline.mutate() : onClose());
  const low = job && balance && balance.available < job.estimated_credits;
  const what = stage === "preview" ? "a preview image" : `a ${panel.duration_seconds}-second video`;

  return (
    <Dialog open onOpenChange={(o) => !o && close()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{stage === "preview" ? <><ImageIcon className="mr-1 inline h-4 w-4" aria-hidden="true" />Make a preview</> : <><Clapperboard className="mr-1 inline h-4 w-4" aria-hidden="true" />Render the video</>}</DialogTitle>
          <DialogDescription>Only this panel is priced and charged: {what}.</DialogDescription>
        </DialogHeader>
        {estimate.isPending ? <Loading label="Getting the price…" /> : estimate.error ? (
          <Notice>{friendlyError(estimate.error)}</Notice>
        ) : approve.isPending ? (
          <div className="flex items-center gap-3 text-sm" role="status"><Loader2 className="h-5 w-5 animate-spin text-primary" aria-hidden="true" />{stage === "preview" ? "Making the preview. This usually takes under a minute." : "Sending the video job."}</div>
        ) : job && (
          <div className="space-y-3">
            <dl className="grid grid-cols-2 gap-3 text-sm">
              <div><dt className="text-xs text-muted-foreground">Costs up to</dt><dd className="text-lg font-semibold">{credits(job.estimated_credits)}</dd></div>
              <div><dt className="text-xs text-muted-foreground">Your balance</dt><dd className="text-lg font-semibold">{balance ? credits(balance.available) : "—"}</dd></div>
            </dl>
            {job.brand_style && <p className="text-xs text-muted-foreground">Includes the brand style: {job.brand_style}</p>}
            {job.identity && <IdentityPriceNote identity={job.identity} />}
            {stage === "final" && <p className="text-xs text-muted-foreground">{(job.reference_asset_ids ?? []).length ? "Starts from the panel's preview image." : "Made from the panel's description. (The preview isn't used as the first frame unless it has a licence allowing commercial use.)"}</p>}
            {skipApproval && <Notice>This panel isn't approved. You chose to render it anyway; that's recorded.</Notice>}
            <p className="text-xs text-muted-foreground">You're charged only if it's delivered. If the service fails or refuses, you aren't charged.</p>
            {low && <p className="text-sm text-amber-400">Your balance is too low for this.</p>}
          </div>
        )}
        <DialogFooter>
          <Button variant="ghost" disabled={approve.isPending || decline.isPending} onClick={close}>Cancel</Button>
          <Button disabled={!job || low || approve.isPending} onClick={() => approve.mutate()}><Sparkles className="mr-1 h-4 w-4" aria-hidden="true" />Approve and make</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Notice({ children, className }) {
  return (
    <div className={cn("flex gap-3 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3 text-sm", className)}>
      <AlertTriangle className="h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" />
      <p>{children}</p>
    </div>
  );
}
