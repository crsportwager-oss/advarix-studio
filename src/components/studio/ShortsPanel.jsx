// Shorts tab (Section 26): vertical-video tests for Reels, Shorts and TikTok. Each test is one idea made as
// variants; each variant has a hook, beats, captions and a stated hypothesis. Results come from the
// member's own analytics and update the verdicts and "What's worked for you" at once. Studio never posts
// and never promises reach.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { FlaskConical, Download, Loader2, Plus, Sparkles, Trash2, Upload, Lightbulb, Clapperboard } from "lucide-react";
import { useMemo, useState } from "react";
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
import { cancelGeneration } from "@/lib/job-fns";
import { shortsQuery } from "@/lib/studio-queries";
import { VIRAL_COPY_LIMITS } from "@/lib/viral-copy";
import { approveViralVariants, estimateViralVariants } from "@/lib/viral-copy-fns";
import { deleteVariant, deleteViralTest, exportVariant, importResults, makeVariantStoryboard, recordResult, removeResults, saveVariant, saveViralTest } from "@/lib/viral-fns";
import {
  EVIDENCE, HONEST_NOTE, HOOK_TYPES, METRICS, PACING, SAFE_ZONE_NOTE, SHORT_PLATFORMS, TARGET_SECONDS, VERDICTS, VERTICAL, VIRAL_LIMITS,
  cutsPer10, evaluateTest, guaranteePhrases, hookHint, hypothesisText, pacingBand, recommendationText, testProblems, variantCode, variantProblems, variantSeconds,
} from "@/lib/viral-rules";

const pctText = (x) => (x == null ? "—" : `${Math.round(x * 1000) / 10}%`);
const liftText = (x) => `${x > 0 ? "+" : ""}${Math.round(x * 100)}%`;
const valueText = (metric, v) => (v == null ? "—" : METRICS[metric].kind === "count" ? `${Math.round(v * 10000) / 100} per 100 views` : pctText(v));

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

export function ShortsPanel({ tenantId, projectId }) {
  const q = useQuery(shortsQuery(tenantId, projectId));
  const [openId, setOpenId] = useState(null);
  const [newTest, setNewTest] = useState(false);
  if (q.isPending) return <Loading label="Loading short-video tests…" />;
  if (q.isError) return <ErrorState error={q.error} onRetry={q.refetch} />;
  const d = q.data;
  const test = d.tests.find((t) => t.id === openId);
  if (test) return <TestView tenantId={tenantId} projectId={projectId} d={d} test={test} onBack={() => setOpenId(null)} />;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-medium">Shorts</h2>
          <p className="text-sm text-muted-foreground">Plan vertical videos for Reels, Shorts and TikTok as tests: variants of one idea, each with a hook, pacing, captions and a hypothesis. Import your results to see what worked. Studio doesn't post for you.</p>
        </div>
        {d.canEdit && <Button onClick={() => setNewTest(true)}><Plus className="h-4 w-4" />New test</Button>}
      </div>
      <Learnings recs={d.recommendations} />
      {d.tests.length === 0 ? (
        <EmptyState icon={FlaskConical} title="No tests yet" description={d.canEdit ? "Start with one idea and two ways to open it." : "Editors can plan tests here."} />
      ) : (
        <ul className="space-y-2">
          {d.tests.map((t) => {
            const rs = d.results.filter((r) => r.test_id === t.id);
            return (
              <li key={t.id}>
                <button type="button" onClick={() => setOpenId(t.id)} className="w-full rounded-lg border border-border p-3 text-left hover:bg-secondary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium">{t.title}</span>
                    <span className="flex flex-wrap gap-1.5">{t.platforms.map((p) => <Badge key={p} variant="secondary">{SHORT_PLATFORMS[p].short}</Badge>)}</span>
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {t.variants.length} variant{t.variants.length === 1 ? "" : "s"} · {rs.length ? `${rs.reduce((n, r) => n + r.views, 0).toLocaleString()} views imported` : "no results yet"} · code {t.code} · saved {formatDate(t.updated_date)}
                  </p>
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {newTest && <TestDialog tenantId={tenantId} projectId={projectId} onClose={() => setNewTest(false)} onSaved={(tid) => { setNewTest(false); setOpenId(tid); }} />}
    </div>
  );
}

function Learnings({ recs }) {
  return (
    <section aria-labelledby="learn-h" className="rounded-xl border border-border bg-card p-4">
      <h3 id="learn-h" className="flex items-center gap-2 text-sm font-medium"><Lightbulb className="h-4 w-4 text-primary" aria-hidden="true" />What's worked for you</h3>
      {recs.length === 0 ? (
        <p className="mt-1 text-sm text-muted-foreground">Nothing yet. Once {EVIDENCE.minTests} or more of your tests have results ({EVIDENCE.minViews}+ views per variant), the patterns show here and guide new variants.</p>
      ) : (
        <>
          <ul className="mt-2 space-y-1 text-sm">{recs.slice(0, 5).map((r) => <li key={`${r.metric}-${r.attr}-${r.value}`} className={r.lift < 0 ? "text-muted-foreground" : ""}>{recommendationText(r)}</li>)}</ul>
          <p className="mt-2 text-xs text-muted-foreground">{HONEST_NOTE}</p>
        </>
      )}
    </section>
  );
}

function TestDialog({ tenantId, projectId, test = null, onClose, onSaved }) {
  const qc = useQueryClient();
  const [form, setForm] = useState({ title: test?.title ?? "", idea: test?.idea ?? "", platforms: test?.platforms ?? ["tiktok", "reels", "shorts"], target_seconds: test?.target_seconds ?? 30, primary_metric: test?.primary_metric ?? "retention_3s" });
  const set = (k) => (v) => setForm((f) => ({ ...f, [k]: v }));
  const promise = guaranteePhrases([form.title, form.idea])[0];
  const save = useMutation({
    mutationFn: () => saveViralTest({ data: { tenantId, projectId, testId: test?.id ?? null, test: form } }),
    onSuccess: async (r) => { await qc.invalidateQueries({ queryKey: ["ws", tenantId, "project", projectId, "shorts"] }); toast.success("Test saved"); onSaved(r.test.id); },
    onError: (e) => toast.error(friendlyError(e)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader><DialogTitle>{test ? "Edit test" : "New short-video test"}</DialogTitle><DialogDescription>One idea, made as two or more variants, so you can see which works better.</DialogDescription></DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5"><Label htmlFor="vt-title">Name</Label><Input id="vt-title" maxLength={VIRAL_LIMITS.title} value={form.title} onChange={(e) => set("title")(e.target.value)} placeholder="Shea bar, winter hands" /></div>
          <div className="space-y-1.5"><Label htmlFor="vt-idea">The idea</Label><Textarea id="vt-idea" rows={3} maxLength={VIRAL_LIMITS.idea} value={form.idea} onChange={(e) => set("idea")(e.target.value)} placeholder="Show how our whipped shea fixes cracked winter hands, filmed in the shop." /></div>
          <fieldset className="flex flex-wrap gap-4 text-sm">
            <legend className="mb-1 text-sm font-medium">Platforms</legend>
            {Object.entries(SHORT_PLATFORMS).map(([p, s]) => (
              <label key={p} className="flex items-center gap-2"><Checkbox checked={form.platforms.includes(p)} onCheckedChange={(v) => set("platforms")(v ? [...form.platforms, p] : form.platforms.filter((x) => x !== p))} />{s.label}</label>
            ))}
          </fieldset>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="vt-len">Length to aim for</Label>
              <Select value={String(form.target_seconds)} onValueChange={(v) => set("target_seconds")(Number(v))}>
                <SelectTrigger id="vt-len"><SelectValue /></SelectTrigger>
                <SelectContent>{TARGET_SECONDS.map((s) => <SelectItem key={s} value={String(s)}>{s} seconds</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="vt-metric">Main number to move</Label>
              <Select value={form.primary_metric} onValueChange={set("primary_metric")}>
                <SelectTrigger id="vt-metric"><SelectValue /></SelectTrigger>
                <SelectContent>{Object.entries(METRICS).map(([k, m]) => <SelectItem key={k} value={k}>{m.label[0].toUpperCase() + m.label.slice(1)}</SelectItem>)}</SelectContent>
              </Select>
            </div>
          </div>
          {promise && <p role="alert" className="text-sm text-destructive">"{promise}" promises reach. No one can promise that; describe what the video offers instead.</p>}
        </div>
        <DialogFooter><Button variant="ghost" onClick={onClose}>Cancel</Button><Button disabled={!form.title.trim() || !form.platforms.length || Boolean(promise) || save.isPending} onClick={() => save.mutate()}>Save test</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function TestView({ tenantId, projectId, d, test, onBack }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [editing, setEditing] = useState(null); // variant, or {} for new
  const [editTest, setEditTest] = useState(false);
  const [importing, setImporting] = useState(false);
  const [entering, setEntering] = useState(false);
  const results = d.results.filter((r) => r.test_id === test.id);
  const evals = useMemo(() => evaluateTest(test, results), [test, results]);
  const refresh = () => qc.invalidateQueries({ queryKey: ["ws", tenantId, "project", projectId, "shorts"] });
  const advice = testProblems(test);
  const exp = useMutation({
    mutationFn: (variantId) => exportVariant({ data: { tenantId, testId: test.id, variantId } }),
    onSuccess: async (r) => { saveFile(`${r.filename}-captions.srt`, r.srt, "application/x-subrip"); saveFile(`${r.filename}-plan.txt`, r.plan, "text/plain;charset=utf-8"); await refresh(); toast.success(`Captions and plan downloaded for ${r.code}`); },
    onError: (e) => toast.error(friendlyError(e)),
  });
  const board = useMutation({
    mutationFn: (variantId) => makeVariantStoryboard({ data: { tenantId, testId: test.id, variantId } }),
    onSuccess: async (r) => { await refresh(); await qc.invalidateQueries({ queryKey: ["ws", tenantId, "storyboards", projectId] }); toast.success(`Vertical storyboard made with ${r.panels} panel${r.panels === 1 ? "" : "s"}`, { action: { label: "Open", onClick: () => navigate({ search: { tab: "storyboard" }, replace: true }) } }); },
    onError: (e) => toast.error(friendlyError(e)),
  });
  const delVariant = useMutation({ mutationFn: (variantId) => deleteVariant({ data: { tenantId, testId: test.id, variantId } }), onSuccess: () => { refresh(); toast.success("Variant deleted"); }, onError: (e) => toast.error(friendlyError(e)) });
  const delTest = useMutation({ mutationFn: () => deleteViralTest({ data: { tenantId, testId: test.id } }), onSuccess: async () => { await refresh(); toast.success("Test deleted"); onBack(); }, onError: (e) => toast.error(friendlyError(e)) });
  const imports = [...new Map(results.map((r) => [r.import_id, r])).values()];

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button variant="ghost" onClick={onBack}>← All tests</Button>
        {d.canEdit && (
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => setEditTest(true)}>Edit test</Button>
            <Button variant="ghost" className="text-destructive" disabled={delTest.isPending} onClick={() => delTest.mutate()}><Trash2 className="h-4 w-4" />Delete test</Button>
          </div>
        )}
      </div>
      <section className="rounded-xl border border-border bg-card p-4">
        <h2 className="text-lg font-medium">{test.title}</h2>
        {test.idea && <p className="mt-1 text-sm">{test.idea}</p>}
        <p className="mt-2 text-xs text-muted-foreground">{test.platforms.map((p) => SHORT_PLATFORMS[p].short).join(", ")} · {VERTICAL.label} · about {test.target_seconds} s · main number: {METRICS[test.primary_metric].label} · code {test.code}</p>
        {advice.length > 0 && <ul className="mt-2 space-y-0.5 text-xs text-amber-400">{advice.map((a) => <li key={a}>{a}</li>)}</ul>}
      </section>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-medium">Variants</h3>
        {d.canEdit && (
          <div className="flex flex-wrap gap-2">
            <WriteVariants tenantId={tenantId} projectId={projectId} test={test} />
            <Button variant="outline" disabled={test.variants.length >= VIRAL_LIMITS.variants} onClick={() => setEditing({})}><Plus className="h-4 w-4" />Add variant</Button>
          </div>
        )}
      </div>
      {test.variants.length === 0 ? <p className="text-sm text-muted-foreground">No variants yet. Add two that differ in one way, such as the hook.</p> : (
        <ul className="grid gap-3 md:grid-cols-2">
          {test.variants.map((v, i) => {
            const e = evals.find((x) => x.variant_id === v.id);
            const checks = variantProblems(v, test, { bannedTerms: d.bannedTerms });
            return (
              <li key={v.id} aria-label={`${v.name} (${variantCode(test, i)})`} className="space-y-2 rounded-xl border border-border p-3 text-sm">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium">{v.name} <span className="font-normal text-muted-foreground">· {variantCode(test, i)}</span></span>
                  <span className="flex gap-1.5">
                    {v.is_control && <Badge variant="outline">Control</Badge>}
                    {v.source === "ai" && <Badge variant="outline"><Sparkles className="mr-1 h-3 w-3" aria-hidden="true" />AI draft</Badge>}
                  </span>
                </div>
                <p className="text-xs text-muted-foreground">{HOOK_TYPES[v.hook_type].label} hook · {variantSeconds(v)} s · {PACING[pacingBand(v)].split(" (")[0]} pacing ({cutsPer10(v)} cuts per 10 s) · {v.captions.length} caption{v.captions.length === 1 ? "" : "s"}</p>
                <p>“{v.hook_text || "No hook yet"}”</p>
                <p className="text-xs"><span className="font-medium">Hypothesis:</span> {hypothesisText(v) || <span className="text-destructive">not stated yet</span>}</p>
                {e && (
                  <p className="text-xs" role="status">
                    <span className="font-medium">{VERDICTS[e.verdict]}</span>
                    {e.value != null && ` · ${METRICS[e.metric].short} ${valueText(e.metric, e.value)}`}
                    {e.lift != null && ` (${liftText(e.lift)} against ${e.against === "control" ? "the control" : "the others"})`}
                    {` · ${e.total_views.toLocaleString()} views`}
                  </p>
                )}
                {checks.errors.length > 0 && <ul className="space-y-0.5 text-xs text-destructive">{checks.errors.map((x, k) => <li key={k}>{x.message}</li>)}</ul>}
                {checks.warnings.length > 0 && <ul className="space-y-0.5 text-xs text-amber-400">{checks.warnings.slice(0, 3).map((x, k) => <li key={k}>{x.message}</li>)}</ul>}
                {d.canEdit && (
                  <div className="flex flex-wrap gap-1.5">
                    <Button size="sm" variant="secondary" onClick={() => setEditing(v)}>Edit</Button>
                    <Button size="sm" variant="secondary" disabled={!checks.ready || exp.isPending} onClick={() => exp.mutate(v.id)}><Download className="h-4 w-4" />Captions and plan</Button>
                    <Button size="sm" variant="secondary" disabled={!checks.ready || board.isPending} onClick={() => board.mutate(v.id)}><Clapperboard className="h-4 w-4" />{v.storyboard_id ? "New storyboard" : "Make storyboard"}</Button>
                    <Button size="sm" variant="ghost" aria-label={`Delete ${v.name}`} disabled={delVariant.isPending} onClick={() => delVariant.mutate(v.id)}><Trash2 className="h-4 w-4" /></Button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <p className="text-xs text-muted-foreground">{SAFE_ZONE_NOTE} Studio doesn't post: export a variant, make it, and post it from your own account. A hypothesis is a bet to test, not a promise.</p>

      <section aria-labelledby="results-h" className="space-y-2 rounded-xl border border-border p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 id="results-h" className="font-medium">Results</h3>
          {d.canEdit && test.variants.length > 0 && (
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" onClick={() => setImporting(true)}><Upload className="h-4 w-4" />Import analytics file</Button>
              <Button size="sm" variant="outline" onClick={() => setEntering(true)}>Enter numbers</Button>
            </div>
          )}
        </div>
        <p className="text-xs text-muted-foreground">Only from your own accounts: a file exported from the platform's analytics, or numbers copied from it. Each row is linked to a variant. {HONEST_NOTE}</p>
        {imports.length === 0 ? <p className="text-sm text-muted-foreground">No results yet.</p> : (
          <ul className="space-y-1 text-sm">
            {imports.map((r) => {
              const rows = results.filter((x) => x.import_id === r.import_id);
              return (
                <li key={r.import_id} className="flex flex-wrap items-center justify-between gap-2 rounded border border-border px-2 py-1.5">
                  <span>{r.source === "upload" ? r.file_name || "Analytics file" : "Entered by hand"} · {SHORT_PLATFORMS[r.platform]?.short ?? "—"} · {rows.length} row{rows.length === 1 ? "" : "s"}, {rows.reduce((n, x) => n + x.views, 0).toLocaleString()} views · {formatDate(r.created_date)}</span>
                  {d.canEdit && <RemoveImport tenantId={tenantId} projectId={projectId} testId={test.id} importId={r.import_id} />}
                </li>
              );
            })}
          </ul>
        )}
      </section>

      {editing && <VariantDialog tenantId={tenantId} projectId={projectId} test={test} variant={editing} recs={d.recommendations} bannedTerms={d.bannedTerms} onClose={() => setEditing(null)} />}
      {editTest && <TestDialog tenantId={tenantId} projectId={projectId} test={test} onClose={() => setEditTest(false)} onSaved={() => setEditTest(false)} />}
      {importing && <ImportDialog tenantId={tenantId} projectId={projectId} test={test} onClose={() => setImporting(false)} />}
      {entering && <EnterDialog tenantId={tenantId} projectId={projectId} test={test} onClose={() => setEntering(false)} />}
    </div>
  );
}

function RemoveImport({ tenantId, projectId, testId, importId }) {
  const qc = useQueryClient();
  const m = useMutation({
    mutationFn: () => removeResults({ data: { tenantId, testId, importId } }),
    onSuccess: async () => { await qc.invalidateQueries({ queryKey: ["ws", tenantId, "project", projectId, "shorts"] }); toast.success("Results removed"); },
    onError: (e) => toast.error(friendlyError(e)),
  });
  return <Button size="sm" variant="ghost" className="h-7" disabled={m.isPending} onClick={() => m.mutate()}>Remove</Button>;
}

const blankVariant = (test) => ({ name: "", is_control: false, hook_type: "question", hook_text: "", beats: [{ seconds: 3, shows: "", says: "" }], captions: [], cta: "", hypothesis: { change: "", direction: "raise", metric: test.primary_metric, because: "" } });

function VariantDialog({ tenantId, projectId, test, variant, recs, bannedTerms, onClose }) {
  const qc = useQueryClient();
  const [v, setV] = useState(() => (variant.id ? structuredClone(variant) : blankVariant(test)));
  const set = (k) => (x) => setV((f) => ({ ...f, [k]: x }));
  const setH = (k) => (x) => setV((f) => ({ ...f, hypothesis: { ...f.hypothesis, [k]: x } }));
  const setRow = (list, i, k) => (x) => setV((f) => ({ ...f, [list]: f[list].map((r, j) => (j === i ? { ...r, [k]: x } : r)) }));
  const checks = variantProblems(v, test, { bannedTerms });
  const save = useMutation({
    mutationFn: () => saveVariant({ data: { tenantId, testId: test.id, variant: { ...v, beats: v.beats.map((b) => ({ ...b, seconds: Number(b.seconds) || 0 })), captions: v.captions.map((c) => ({ ...c, at: Number(c.at) || 0 })) } } }),
    onSuccess: async () => { await qc.invalidateQueries({ queryKey: ["ws", tenantId, "project", projectId, "shorts"] }); toast.success("Variant saved"); onClose(); },
    onError: (e) => toast.error(friendlyError(e)),
  });
  const sentence = hypothesisText(v);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader><DialogTitle>{variant.id ? `Edit ${variant.name}` : "New variant"}</DialogTitle><DialogDescription>Change one thing from the other variants, and say what you expect it to move.</DialogDescription></DialogHeader>
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
            <div className="space-y-1.5"><Label htmlFor="v-name">Name</Label><Input id="v-name" maxLength={VIRAL_LIMITS.name} value={v.name} onChange={(e) => set("name")(e.target.value)} placeholder="Question hook" /></div>
            <label className="flex items-end gap-2 pb-2 text-sm"><Checkbox checked={v.is_control} onCheckedChange={(x) => set("is_control")(x === true)} />Control (what the others are compared with)</label>
          </div>
          <fieldset className="space-y-2 rounded-lg border border-border p-3">
            <legend className="px-1 text-sm font-medium">Hook</legend>
            <div className="space-y-1.5">
              <Label htmlFor="v-hooktype">Kind of hook</Label>
              <Select value={v.hook_type} onValueChange={set("hook_type")}>
                <SelectTrigger id="v-hooktype"><SelectValue /></SelectTrigger>
                <SelectContent>{Object.entries(HOOK_TYPES).map(([k, h]) => { const hint = hookHint(recs, k); return <SelectItem key={k} value={k}>{h.label}{hint ? ` · ${hint}` : ""}</SelectItem>; })}</SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">{HOOK_TYPES[v.hook_type].hint}</p>
            </div>
            <div className="space-y-1.5"><Label htmlFor="v-hook">What viewers see or hear first</Label><Input id="v-hook" maxLength={VIRAL_LIMITS.hook} value={v.hook_text} onChange={(e) => set("hook_text")(e.target.value)} placeholder="Why does your skin crack every January?" /></div>
          </fieldset>
          <fieldset className="space-y-2 rounded-lg border border-border p-3">
            <legend className="px-1 text-sm font-medium">Hypothesis</legend>
            <div className="grid gap-2 sm:grid-cols-[1fr_7rem_1fr]">
              <div className="space-y-1.5"><Label htmlFor="v-change">What's different</Label><Input id="v-change" maxLength={VIRAL_LIMITS.change} value={v.hypothesis.change} onChange={(e) => setH("change")(e.target.value)} placeholder="A question hook" /></div>
              <div className="space-y-1.5">
                <Label htmlFor="v-dir">Will</Label>
                <Select value={v.hypothesis.direction} onValueChange={setH("direction")}><SelectTrigger id="v-dir"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="raise">raise</SelectItem><SelectItem value="lower">lower</SelectItem></SelectContent></Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="v-metric">This number</Label>
                <Select value={v.hypothesis.metric ?? ""} onValueChange={setH("metric")}><SelectTrigger id="v-metric"><SelectValue placeholder="Choose" /></SelectTrigger><SelectContent>{Object.entries(METRICS).map(([k, m]) => <SelectItem key={k} value={k}>{m.label}</SelectItem>)}</SelectContent></Select>
              </div>
            </div>
            <div className="space-y-1.5"><Label htmlFor="v-because">Why you think so (optional)</Label><Input id="v-because" maxLength={VIRAL_LIMITS.because} value={v.hypothesis.because} onChange={(e) => setH("because")(e.target.value)} /></div>
            <p className="text-xs" aria-live="polite">{sentence ? <>Reads: <span className="font-medium">{sentence}</span></> : "State what's different and which number it should move."}</p>
          </fieldset>
          <fieldset className="space-y-2 rounded-lg border border-border p-3">
            <legend className="px-1 text-sm font-medium">Beats <span className="font-normal text-muted-foreground">· {variantSeconds(v)} s, {cutsPer10(v)} cuts per 10 s</span></legend>
            {v.beats.map((b, i) => (
              <div key={i} className="grid gap-2 sm:grid-cols-[5rem_1fr_1fr_auto]">
                <Input aria-label={`Beat ${i + 1} seconds`} type="number" min={VIRAL_LIMITS.beatMin} max={VIRAL_LIMITS.beatMax} step="0.5" value={b.seconds} onChange={(e) => setRow("beats", i, "seconds")(e.target.value)} />
                <Input aria-label={`Beat ${i + 1} shows`} maxLength={VIRAL_LIMITS.beatText} value={b.shows} onChange={(e) => setRow("beats", i, "shows")(e.target.value)} placeholder="What's shown" />
                <Input aria-label={`Beat ${i + 1} says`} maxLength={VIRAL_LIMITS.beatText} value={b.says} onChange={(e) => setRow("beats", i, "says")(e.target.value)} placeholder="What's said (optional)" />
                <Button type="button" variant="ghost" size="sm" aria-label={`Remove beat ${i + 1}`} onClick={() => set("beats")(v.beats.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" /></Button>
              </div>
            ))}
            <Button type="button" variant="outline" size="sm" disabled={v.beats.length >= VIRAL_LIMITS.beats} onClick={() => set("beats")([...v.beats, { seconds: 2, shows: "", says: "" }])}><Plus className="h-4 w-4" />Add beat</Button>
          </fieldset>
          <fieldset className="space-y-2 rounded-lg border border-border p-3">
            <legend className="px-1 text-sm font-medium">On-screen captions</legend>
            {v.captions.map((c, i) => (
              <div key={i} className="grid gap-2 sm:grid-cols-[5rem_1fr_auto]">
                <Input aria-label={`Caption ${i + 1} starts at (seconds)`} type="number" min={0} step="0.5" value={c.at} onChange={(e) => setRow("captions", i, "at")(e.target.value)} />
                <Input aria-label={`Caption ${i + 1} text`} maxLength={VIRAL_LIMITS.caption} value={c.text} onChange={(e) => setRow("captions", i, "text")(e.target.value)} />
                <Button type="button" variant="ghost" size="sm" aria-label={`Remove caption ${i + 1}`} onClick={() => set("captions")(v.captions.filter((_, j) => j !== i))}><Trash2 className="h-4 w-4" /></Button>
              </div>
            ))}
            <Button type="button" variant="outline" size="sm" disabled={v.captions.length >= VIRAL_LIMITS.captions} onClick={() => set("captions")([...v.captions, { at: v.captions.length ? Number(v.captions.at(-1).at) + 2 : 0, text: "" }])}><Plus className="h-4 w-4" />Add caption</Button>
          </fieldset>
          <div className="space-y-1.5"><Label htmlFor="v-cta">Call to action</Label><Input id="v-cta" maxLength={VIRAL_LIMITS.cta} value={v.cta} onChange={(e) => set("cta")(e.target.value)} placeholder="Find it at the link in our bio" /></div>
          {(checks.errors.length > 0 || checks.warnings.length > 0) && (
            <div className="space-y-1 text-xs">
              {checks.errors.map((x, k) => <p key={`e${k}`} className="text-destructive">{x.message}</p>)}
              {checks.warnings.map((x, k) => <p key={`w${k}`} className="text-amber-400">{x.message}</p>)}
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button disabled={save.isPending || checks.errors.some((x) => x.code === "GUARANTEE_LANGUAGE")} onClick={() => save.mutate()}>Save variant</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const ALL_ROWS = "__column";

function ImportDialog({ tenantId, projectId, test, onClose }) {
  const qc = useQueryClient();
  const [variantId, setVariantId] = useState(test.variants[0]?.id ?? ALL_ROWS);
  const [platform, setPlatform] = useState(test.platforms[0] ?? "tiktok");
  const [file, setFile] = useState(null);
  const [authorized, setAuthorized] = useState(false);
  const [outcome, setOutcome] = useState(null);
  const run = useMutation({
    mutationFn: async () => importResults({ data: { tenantId, testId: test.id, variantId: variantId === ALL_ROWS ? null : variantId, platform, fileName: file.name, csv: await file.text(), confirmAuthorized: true } }),
    onSuccess: async (r) => { await qc.invalidateQueries({ queryKey: ["ws", tenantId, "project", projectId, "shorts"] }); setOutcome(r); toast.success(`${r.imported} row${r.imported === 1 ? "" : "s"} imported`); },
    onError: (e) => toast.error(friendlyError(e)),
  });
  const tooBig = file && file.size > VIRAL_LIMITS.importBytes;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader><DialogTitle>Import an analytics file</DialogTitle><DialogDescription>A CSV exported from TikTok, Instagram, Facebook or YouTube analytics for your own account. It needs a Views column; other columns are read when present.</DialogDescription></DialogHeader>
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="imp-variant">These results are for</Label>
              <Select value={variantId} onValueChange={setVariantId}>
                <SelectTrigger id="imp-variant"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {test.variants.map((v, i) => <SelectItem key={v.id} value={v.id}>{v.name} ({variantCode(test, i)})</SelectItem>)}
                  <SelectItem value={ALL_ROWS}>Several: use the file's Variant column</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="imp-platform">Platform</Label>
              <Select value={platform} onValueChange={setPlatform}><SelectTrigger id="imp-platform"><SelectValue /></SelectTrigger><SelectContent>{Object.entries(SHORT_PLATFORMS).map(([k, s]) => <SelectItem key={k} value={k}>{s.label}</SelectItem>)}</SelectContent></Select>
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="imp-file">CSV file</Label>
            <Input id="imp-file" type="file" accept=".csv,text/csv" onChange={(e) => { setFile(e.target.files?.[0] ?? null); setOutcome(null); }} />
            {tooBig && <p className="text-xs text-destructive">That file is over 1 MB. Export fewer dates or posts.</p>}
          </div>
          <label className="flex items-start gap-2 text-xs">
            <Checkbox checked={authorized} onCheckedChange={(x) => setAuthorized(x === true)} aria-label="These results are from an account we own or manage, exported from the platform's own analytics" />
            <span>These results are from an account we own or manage, exported from the platform's own analytics.</span>
          </label>
          {outcome && (
            <div role="status" className="rounded-lg border border-border p-2 text-xs">
              <p>{outcome.imported} row{outcome.imported === 1 ? "" : "s"} linked to variants.</p>
              {outcome.skipped.length > 0 && <ul className="mt-1 text-amber-400">{outcome.skipped.map((s) => <li key={s}>{s}</li>)}</ul>}
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>{outcome ? "Done" : "Cancel"}</Button>
          {!outcome && <Button disabled={!file || tooBig || !authorized || run.isPending} onClick={() => run.mutate()}>{run.isPending && <Loader2 className="h-4 w-4 animate-spin" />}Import</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const ENTRY_FIELDS = [
  ["views", "Views", true], ["retention_3s", "3-second retention (%)"], ["avg_watch_seconds", "Average watch time (seconds)"], ["completion_rate", "Completion rate (%)"],
  ["shares", "Shares"], ["saves", "Saves"], ["comments", "Comments"], ["likes", "Likes"], ["follows", "Follows"], ["clicks", "Link clicks"],
];

function EnterDialog({ tenantId, projectId, test, onClose }) {
  const qc = useQueryClient();
  const [variantId, setVariantId] = useState(test.variants[0]?.id);
  const [platform, setPlatform] = useState(test.platforms[0] ?? "tiktok");
  const [nums, setNums] = useState({});
  const [postRef, setPostRef] = useState("");
  const [authorized, setAuthorized] = useState(false);
  const toNum = (x) => (x === "" || x == null ? null : Number(x));
  const run = useMutation({
    mutationFn: () => recordResult({ data: { tenantId, testId: test.id, variantId, platform, postRef, confirmAuthorized: true, result: Object.fromEntries(ENTRY_FIELDS.map(([k]) => [k, k === "views" ? Math.round(Number(nums.views)) : toNum(nums[k])])) } }),
    onSuccess: async () => { await qc.invalidateQueries({ queryKey: ["ws", tenantId, "project", projectId, "shorts"] }); toast.success("Results saved"); onClose(); },
    onError: (e) => toast.error(friendlyError(e)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader><DialogTitle>Enter results</DialogTitle><DialogDescription>Copy the numbers from the platform's analytics for one posted variant. Leave out what it doesn't show.</DialogDescription></DialogHeader>
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="ent-variant">Variant</Label>
              <Select value={variantId} onValueChange={setVariantId}><SelectTrigger id="ent-variant"><SelectValue /></SelectTrigger><SelectContent>{test.variants.map((v, i) => <SelectItem key={v.id} value={v.id}>{v.name} ({variantCode(test, i)})</SelectItem>)}</SelectContent></Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="ent-platform">Platform</Label>
              <Select value={platform} onValueChange={setPlatform}><SelectTrigger id="ent-platform"><SelectValue /></SelectTrigger><SelectContent>{Object.entries(SHORT_PLATFORMS).map(([k, s]) => <SelectItem key={k} value={k}>{s.label}</SelectItem>)}</SelectContent></Select>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            {ENTRY_FIELDS.map(([k, label]) => (
              <div key={k} className="space-y-1.5"><Label htmlFor={`ent-${k}`}>{label}</Label><Input id={`ent-${k}`} type="number" min={0} step="any" value={nums[k] ?? ""} onChange={(e) => setNums((n) => ({ ...n, [k]: e.target.value }))} /></div>
            ))}
          </div>
          <div className="space-y-1.5"><Label htmlFor="ent-link">Post link (optional)</Label><Input id="ent-link" maxLength={300} value={postRef} onChange={(e) => setPostRef(e.target.value)} /></div>
          <label className="flex items-start gap-2 text-xs">
            <Checkbox checked={authorized} onCheckedChange={(x) => setAuthorized(x === true)} aria-label="These numbers are from an account we own or manage, copied from the platform's own analytics" />
            <span>These numbers are from an account we own or manage, copied from the platform's own analytics.</span>
          </label>
        </div>
        <DialogFooter><Button variant="ghost" onClick={onClose}>Cancel</Button><Button disabled={!variantId || !(Number(nums.views) >= 1) || !authorized || run.isPending} onClick={() => run.mutate()}>Save results</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function WriteVariants({ tenantId, projectId, test }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [count, setCount] = useState(2);
  const [notes, setNotes] = useState("");
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [job, setJob] = useState(null);
  const [error, setError] = useState(null);
  const room = VIRAL_LIMITS.variants - test.variants.length;
  const promise = guaranteePhrases([notes])[0];
  const reset = () => { setJob(null); setError(null); setKey(crypto.randomUUID()); };
  const estimate = useMutation({
    mutationFn: () => estimateViralVariants({ data: { tenantId, testId: test.id, count: Number(count), instructions: notes, idempotencyKey: key } }),
    onSuccess: (r) => setJob(r.job),
    onError: (e) => { setError(friendlyError(e)); setKey(crypto.randomUUID()); },
  });
  const approve = useMutation({
    mutationFn: () => approveViralVariants({ data: { tenantId, generationId: job.id } }),
    onSuccess: async (r) => {
      await qc.invalidateQueries({ queryKey: ["ws", tenantId, "project", projectId, "shorts"] });
      if (r.job.variant_ids.length) { toast.success(`${r.job.variant_ids.length} variant${r.job.variant_ids.length === 1 ? "" : "s"} added, each with its hypothesis. Check them before exporting.`); setOpen(false); reset(); }
      else setError(r.job.error_message ?? "Nothing was written. You weren't charged.");
    },
    onError: (e) => setError(friendlyError(e)),
  });
  const cancel = useMutation({ mutationFn: () => cancelGeneration({ data: { tenantId, generationId: job.id } }), onSettled: reset });
  return (
    <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (!o && job?.state === "estimated") cancel.mutate(); }}>
      <Button variant="outline" disabled={room < 1} onClick={() => setOpen(true)}><Sparkles className="h-4 w-4" />Write variants</Button>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader><DialogTitle>Write variants</DialogTitle><DialogDescription>The AI drafts variants of this idea, each with a hook, beats, captions and a hypothesis, guided by what's worked in your own results.</DialogDescription></DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5"><Label htmlFor="wv2-count">How many</Label><Input id="wv2-count" type="number" min={1} max={Math.min(VIRAL_COPY_LIMITS.variants, room)} value={count} onChange={(e) => { setCount(e.target.value); setJob(null); }} /></div>
          <div className="space-y-1.5"><Label htmlFor="wv2-notes">Notes (optional)</Label><Textarea id="wv2-notes" rows={3} maxLength={VIRAL_COPY_LIMITS.instructions} value={notes} onChange={(e) => { setNotes(e.target.value); setJob(null); setError(null); }} placeholder="Try a story hook and a result-first hook. Warm, Toronto winter." /></div>
          {(promise || error) && <p role="alert" className="text-sm text-destructive">{promise ? `"${promise}" asks for a promise about reach. No one can promise that; describe what the video should do instead.` : error}</p>}
          {job?.state === "estimated" && <p role="status" className="text-sm">Writing {job.count} variant{job.count === 1 ? "" : "s"} costs up to {job.estimated_credits} credits. You're charged only for variants added.</p>}
        </div>
        <DialogFooter>
          {job?.state === "estimated" ? (
            <>
              <Button variant="ghost" onClick={() => cancel.mutate()}>Cancel</Button>
              <Button disabled={approve.isPending} onClick={() => approve.mutate()}>{approve.isPending && <Loader2 className="h-4 w-4 animate-spin" />}Approve and write</Button>
            </>
          ) : (
            <Button disabled={Boolean(promise) || estimate.isPending || !(Number(count) >= 1 && Number(count) <= Math.min(VIRAL_COPY_LIMITS.variants, room))} onClick={() => estimate.mutate()}>{estimate.isPending && <Loader2 className="h-4 w-4 animate-spin" />}Get price</Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
