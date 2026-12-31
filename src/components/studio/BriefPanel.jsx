import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, CheckCircle2, FileText, History, Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { TagInput } from "@/components/studio/TagInput";
import { EmptyState, ErrorState, Loading, formatDate, friendlyError } from "@/components/studio/parts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { approveBrief, saveBrief } from "@/lib/library-fns";
import { briefsQuery } from "@/lib/studio-queries";
import { cn } from "@/lib/utils";

export const FORMAT_LABELS = {
  image: "Images",
  video: "Video",
  audio: "Voice-over",
  music: "Music",
  ad: "Ads",
  social_post: "Social posts",
  short_film: "Short film",
  translation: "Translations",
};
const RATIOS = ["any", "1:1", "4:5", "9:16", "16:9"];
const CHECKPOINT_SUGGESTIONS = ["Script", "Storyboard", "First draft", "Final cut"];

const emptyBrief = () => ({ goal: "", audience: "", formats: [], duration_seconds: null, style: "", deliverables: [], checkpoints: [] });
const toForm = (b) => ({
  goal: b.goal ?? "",
  audience: b.audience ?? "",
  formats: b.formats ?? [],
  duration_seconds: b.duration_seconds ?? null,
  style: b.style ?? "",
  deliverables: (b.deliverables ?? []).map((d) => ({ format: d.format, quantity: d.quantity ?? 1, aspect_ratio: d.aspect_ratio ?? "any", notes: d.notes ?? "" })),
  checkpoints: b.checkpoints ?? [],
});

export function BriefPanel({ tenantId, projectId }) {
  const { data, error, isPending, refetch } = useQuery(briefsQuery(tenantId, projectId));
  const [editing, setEditing] = useState(false);
  const [viewing, setViewing] = useState(null);
  const queryClient = useQueryClient();
  const refresh = () => queryClient.invalidateQueries({ queryKey: ["ws", tenantId, "briefs", projectId] });

  const approve = useMutation({
    mutationFn: (briefId) => approveBrief({ data: { tenantId, briefId } }),
    onSuccess: () => { refresh(); toast.success("Brief approved"); },
    onError: (e) => toast.error(friendlyError(e)),
  });

  if (isPending) return <Loading />;
  if (error) return <ErrorState error={error} onRetry={refetch} />;
  const { briefs, brand, warnings, canEdit, canApprove } = data;
  const latest = briefs[0];

  if (editing) {
    return (
      <BriefForm
        tenantId={tenantId}
        projectId={projectId}
        initial={latest ? toForm(latest) : emptyBrief()}
        expectedVersion={latest?.version ?? 0}
        nextIsNewVersion={!!latest?.approved_at}
        brand={brand}
        onDone={() => { setEditing(false); refresh(); }}
        onCancel={() => setEditing(false)}
      />
    );
  }

  if (!latest) {
    return (
      <EmptyState
        icon={FileText}
        title="No brief yet"
        description="A brief says what you're making, for whom and in which formats. It's what every job in this project follows."
        action={canEdit && <Button onClick={() => setEditing(true)}>Write the brief</Button>}
      />
    );
  }

  const shown = viewing ?? latest;
  const isLatest = shown.id === latest.id;

  return (
    <div className="grid gap-6 lg:grid-cols-[1fr_260px]">
      <article className="rounded-2xl border border-border bg-card p-6" aria-labelledby="brief-h">
        <div className="mb-5 flex flex-wrap items-center gap-3">
          <h2 id="brief-h" className="font-medium">Brief · version {shown.version}</h2>
          {shown.approved_at ? (
            <Badge className="gap-1 bg-primary/15 text-primary hover:bg-primary/15"><CheckCircle2 className="h-3 w-3" /> Approved</Badge>
          ) : (
            <Badge variant="secondary">Draft</Badge>
          )}
          {!isLatest && <Badge variant="outline">Older version</Badge>}
          <div className="ml-auto flex gap-2">
            {isLatest && canApprove && !latest.approved_at && (
              <Button size="sm" disabled={approve.isPending} onClick={() => approve.mutate(latest.id)}>
                <CheckCircle2 className="mr-1 h-4 w-4" /> Approve
              </Button>
            )}
            {isLatest && canEdit && (
              <Button size="sm" variant="outline" onClick={() => setEditing(true)}>
                <Pencil className="mr-1 h-4 w-4" /> {latest.approved_at ? "Revise" : "Edit"}
              </Button>
            )}
            {!isLatest && <Button size="sm" variant="ghost" onClick={() => setViewing(null)}>Back to latest</Button>}
          </div>
        </div>

        {isLatest && warnings.length > 0 && <BrandWarning brand={brand} terms={warnings} />}

        <dl className="space-y-5 text-sm">
          <Field label="Goal"><p className="whitespace-pre-wrap">{shown.goal}</p></Field>
          {shown.audience && <Field label="Audience"><p className="whitespace-pre-wrap">{shown.audience}</p></Field>}
          {shown.formats?.length > 0 && (
            <Field label="Formats">
              <div className="flex flex-wrap gap-1.5">{shown.formats.map((f) => <Badge key={f} variant="secondary">{FORMAT_LABELS[f] ?? f}</Badge>)}</div>
            </Field>
          )}
          {shown.duration_seconds && <Field label="Target length">{formatDuration(shown.duration_seconds)}</Field>}
          {shown.style && <Field label="Style and tone"><p className="whitespace-pre-wrap">{shown.style}</p></Field>}
          {shown.deliverables?.length > 0 && (
            <Field label="Deliverables">
              <ul className="space-y-1.5">
                {shown.deliverables.map((d, i) => (
                  <li key={i} className="rounded-lg bg-secondary/50 px-3 py-2">
                    <span className="font-medium">{d.quantity} × {FORMAT_LABELS[d.format] ?? d.format}</span>
                    {d.aspect_ratio && d.aspect_ratio !== "any" && <span className="text-muted-foreground"> · {d.aspect_ratio}</span>}
                    {d.notes && <span className="block text-muted-foreground">{d.notes}</span>}
                  </li>
                ))}
              </ul>
            </Field>
          )}
          {shown.checkpoints?.length > 0 && (
            <Field label="Approval checkpoints">
              <ol className="flex flex-wrap items-center gap-2">
                {shown.checkpoints.map((c, i) => (
                  <li key={c} className="flex items-center gap-2">
                    <Badge variant="outline">{i + 1}. {c}</Badge>
                  </li>
                ))}
              </ol>
            </Field>
          )}
        </dl>
        {shown.approved_at && (
          <p className="mt-6 border-t border-border pt-4 text-xs text-muted-foreground">
            Approved by {shown.approved_by} on {formatDate(shown.approved_at)}. Approved versions can't be changed; revising creates a new version.
          </p>
        )}
      </article>

      <aside aria-labelledby="ver-h" className="rounded-2xl border border-border bg-card p-4">
        <h3 id="ver-h" className="mb-3 flex items-center gap-2 text-sm font-medium"><History className="h-4 w-4" /> Versions</h3>
        <ul className="space-y-1">
          {briefs.map((b) => (
            <li key={b.id}>
              <button
                type="button"
                onClick={() => setViewing(b.id === latest.id ? null : b)}
                aria-current={b.id === shown.id ? "true" : undefined}
                className={cn("flex w-full flex-wrap items-center justify-between gap-x-3 gap-y-0.5 rounded-lg px-3 py-2 text-left text-sm hover:bg-secondary", b.id === shown.id && "bg-secondary")}
              >
                <span className="shrink-0">Version {b.version}</span>
                <span className="text-xs text-muted-foreground">{b.approved_at ? "Approved" : "Draft"} · {formatDate(b.updated_date ?? b.created_date)}</span>
              </button>
            </li>
          ))}
        </ul>
      </aside>
    </div>
  );
}

const Field = ({ label, children }) => (
  <div>
    <dt className="mb-1 text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</dt>
    <dd>{children}</dd>
  </div>
);

function BrandWarning({ brand, terms }) {
  return (
    <div role="alert" className="mb-5 flex gap-3 rounded-xl border border-amber-500/40 bg-amber-500/10 p-4 text-sm">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" aria-hidden="true" />
      <div>
        <p className="font-medium">This brief uses words the {brand?.name ?? "brand"} kit bans</p>
        <p className="mt-1 text-muted-foreground">Remove or reword: {terms.map((t) => `"${t}"`).join(", ")}.</p>
      </div>
    </div>
  );
}

export function formatDuration(seconds) {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return m ? `${m} min${s ? ` ${s} s` : ""}` : `${s} seconds`;
}

function BriefForm({ tenantId, projectId, initial, expectedVersion, nextIsNewVersion, brand, onDone, onCancel }) {
  const [form, setForm] = useState(initial);
  const set = (k) => (v) => setForm((f) => ({ ...f, [k]: v }));
  const save = useMutation({
    mutationFn: () => saveBrief({ data: { tenantId, projectId, expectedVersion, brief: form } }),
    onSuccess: (res) => {
      if (res.warnings.length) toast.warning("Saved, but it uses banned words", { description: res.warnings.join(", ") });
      else toast.success(nextIsNewVersion ? `Saved as version ${res.version}` : "Brief saved");
      onDone();
    },
    onError: (e) => toast.error(friendlyError(e)),
  });
  const toggleFormat = (f) => set("formats")(form.formats.includes(f) ? form.formats.filter((x) => x !== f) : [...form.formats, f]);
  const setDeliverable = (i, patch) => set("deliverables")(form.deliverables.map((d, j) => (j === i ? { ...d, ...patch } : d)));

  return (
    <form
      className="rounded-2xl border border-border bg-card p-6"
      onSubmit={(e) => { e.preventDefault(); if (form.goal.trim()) save.mutate(); }}
    >
      <div className="mb-6">
        <h2 className="font-medium">{expectedVersion === 0 ? "Write the brief" : nextIsNewVersion ? `Revise the brief (creates version ${expectedVersion + 1})` : `Edit the brief (version ${expectedVersion})`}</h2>
        {nextIsNewVersion && <p className="mt-1 text-sm text-muted-foreground">The approved version stays as it is. The new version needs approval again.</p>}
      </div>
      <div className="space-y-6">
        <div className="space-y-2">
          <Label htmlFor="br-goal">What's the goal? *</Label>
          <Textarea id="br-goal" rows={3} maxLength={2000} placeholder="e.g. Launch our new vitamin C serum to women aged 25–40 and drive pre-orders." value={form.goal} onChange={(e) => set("goal")(e.target.value)} />
        </div>
        <div className="space-y-2">
          <Label htmlFor="br-aud">Who is it for?</Label>
          <Textarea id="br-aud" rows={2} maxLength={1000} placeholder="Age, location, interests, what they care about" value={form.audience} onChange={(e) => set("audience")(e.target.value)} />
        </div>
        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">Formats</legend>
          <div className="flex flex-wrap gap-2">
            {Object.entries(FORMAT_LABELS).map(([k, l]) => (
              <button key={k} type="button" aria-pressed={form.formats.includes(k)} onClick={() => toggleFormat(k)}
                className={cn("rounded-full border px-3 py-1.5 text-sm transition-colors", form.formats.includes(k) ? "border-primary bg-primary/15 text-primary" : "border-border hover:border-primary/50")}>
                {l}
              </button>
            ))}
          </div>
        </fieldset>
        <div className="grid gap-4 sm:grid-cols-[200px_1fr]">
          <div className="space-y-2">
            <Label htmlFor="br-dur">Target length (seconds)</Label>
            <Input id="br-dur" type="number" min={1} max={7200} inputMode="numeric" placeholder="e.g. 30" value={form.duration_seconds ?? ""}
              onChange={(e) => set("duration_seconds")(e.target.value === "" ? null : Math.min(7200, Math.max(1, Math.floor(Number(e.target.value)))))} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="br-style">Style and tone</Label>
            <Input id="br-style" maxLength={2000} placeholder="e.g. Bright, clean, morning light; confident but friendly" value={form.style} onChange={(e) => set("style")(e.target.value)} />
          </div>
        </div>

        <fieldset className="space-y-3">
          <legend className="text-sm font-medium">Deliverables</legend>
          {form.deliverables.map((d, i) => (
            <div key={i} className="grid gap-2 rounded-xl border border-border p-3 sm:grid-cols-[150px_80px_135px_1fr_auto] sm:items-center">
              <Select value={d.format} onValueChange={(v) => setDeliverable(i, { format: v })}>
                <SelectTrigger aria-label="Format"><SelectValue /></SelectTrigger>
                <SelectContent>{Object.entries(FORMAT_LABELS).map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}</SelectContent>
              </Select>
              <Input type="number" min={1} max={100} aria-label="How many" value={d.quantity}
                onChange={(e) => setDeliverable(i, { quantity: Math.min(100, Math.max(1, Math.floor(Number(e.target.value) || 1))) })} />
              <Select value={d.aspect_ratio} onValueChange={(v) => setDeliverable(i, { aspect_ratio: v })}>
                <SelectTrigger aria-label="Aspect ratio"><SelectValue /></SelectTrigger>
                <SelectContent>{RATIOS.map((r) => <SelectItem key={r} value={r}>{r === "any" ? "Any shape" : r}</SelectItem>)}</SelectContent>
              </Select>
              <Input maxLength={500} aria-label="Notes" placeholder="Notes, e.g. for Instagram Reels" value={d.notes} onChange={(e) => setDeliverable(i, { notes: e.target.value })} />
              <Button type="button" size="icon" variant="ghost" aria-label="Remove deliverable" onClick={() => set("deliverables")(form.deliverables.filter((_, j) => j !== i))}>
                <Trash2 className="h-4 w-4" />
              </Button>
            </div>
          ))}
          {form.deliverables.length < 30 && (
            <Button type="button" variant="outline" size="sm"
              onClick={() => set("deliverables")([...form.deliverables, { format: form.formats[0] ?? "image", quantity: 1, aspect_ratio: "any", notes: "" }])}>
              <Plus className="mr-1 h-4 w-4" /> Add deliverable
            </Button>
          )}
        </fieldset>

        <div className="space-y-2">
          <Label htmlFor="br-cp">Approval checkpoints</Label>
          <TagInput id="br-cp" value={form.checkpoints} onChange={set("checkpoints")} placeholder="Type a step and press Enter" max={10} />
          <div className="flex flex-wrap gap-1.5">
            {CHECKPOINT_SUGGESTIONS.filter((c) => !form.checkpoints.includes(c)).map((c) => (
              <button key={c} type="button" className="rounded-full border border-dashed border-border px-2.5 py-1 text-xs text-muted-foreground hover:border-primary/50 hover:text-foreground"
                onClick={() => form.checkpoints.length < 10 && set("checkpoints")([...form.checkpoints, c])}>
                + {c}
              </button>
            ))}
          </div>
        </div>

        {brand?.required_disclaimers?.length > 0 && (
          <p className="rounded-lg bg-secondary/50 p-3 text-xs text-muted-foreground">
            The {brand.name} kit requires these disclaimers on finished work: {brand.required_disclaimers.map((d) => `"${d}"`).join(", ")}.
          </p>
        )}
      </div>
      <div className="mt-8 flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onCancel}>Cancel</Button>
        <Button type="submit" disabled={!form.goal.trim() || save.isPending}>{save.isPending ? "Saving…" : "Save brief"}</Button>
      </div>
    </form>
  );
}
