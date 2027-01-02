// Shot graph and production schedule views of a storyboard (Section 20). The graph shows scenes with
// their continuity records and the shots in each, with timing, links and audio; the schedule shows what
// is left to render, in dependency order, and the edit decision list for assembling the film.
import { useMutation } from "@tanstack/react-query";
import { ArrowDown, ArrowUp, Download, Film, Link2, Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { friendlyError } from "@/components/studio/parts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { SCENE_LIMITS, editDecisionList, timecode } from "@/lib/shot-graph";
import { deleteScene, moveSceneFn, saveScene } from "@/lib/storyboard-fns";
import { TRANSITIONS } from "@/lib/storyboard-rules";

const credits = (n) => (n == null ? "—" : `${Number(n).toLocaleString()} credit${n === 1 ? "" : "s"}`);
const clock = (s) => timecode(s).slice(3, 8); // MM:SS

const CONTINUITY = [
  ["location", "Location"], ["time_of_day", "Time of day"], ["lighting", "Lighting"],
  ["wardrobe", "Wardrobe"], ["props", "Props"], ["character_state", "Character state"],
];

export function ShotGraphView({ tenantId, storyboardId, storyboard, graph, canEdit, onChanged, onEditShot, onAddShot }) {
  const [editing, setEditing] = useState(null); // scene, or {} for a new one
  const onError = (e) => toast.error(friendlyError(e));
  const move = useMutation({ mutationFn: ({ sceneId, step }) => moveSceneFn({ data: { tenantId, storyboardId, sceneId, step } }), onSuccess: onChanged, onError });
  const remove = useMutation({ mutationFn: (sceneId) => deleteScene({ data: { tenantId, storyboardId, sceneId } }), onSuccess: onChanged, onError });
  const shotById = Object.fromEntries(graph.shots.map((s) => [s.id, s]));
  const sceneById = Object.fromEntries(storyboard.scenes.map((s) => [s.id, s]));

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        {graph.scenes.length} scene{graph.scenes.length === 1 ? "" : "s"} · {graph.shots.length} shot{graph.shots.length === 1 ? "" : "s"} · {clock(graph.duration)} in all.
        Each scene's continuity record is added to every shot in it, so time of day, wardrobe and props stay the same from shot to shot.
      </p>
      <ol className="space-y-4">
        {graph.scenes.map((sv, i) => {
          const scene = sceneById[sv.id] ?? sv;
          const record = CONTINUITY.filter(([k]) => scene[k]);
          return (
            <li key={sv.id} className="rounded-2xl border border-border bg-card p-4" aria-label={`Scene ${i + 1}: ${scene.heading || "Untitled"}`}>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h3 className="font-medium">Scene {i + 1}: {scene.heading || "Untitled"}</h3>
                  <p className="text-xs text-muted-foreground">{sv.shot_ids.length ? `${clock(sv.start)}–${clock(sv.start + sv.duration)} · ${sv.duration} s · ${sv.shot_ids.length} shot${sv.shot_ids.length === 1 ? "" : "s"}` : "No shots yet"}</p>
                </div>
                {canEdit && (
                  <div className="flex items-center gap-1">
                    <Button size="sm" variant="ghost" onClick={() => setEditing(scene)}><Pencil className="mr-1 h-4 w-4" aria-hidden="true" />Continuity</Button>
                    <Button size="icon" variant="ghost" className="h-8 w-8" aria-label={`Move scene ${i + 1} earlier`} disabled={i === 0 || move.isPending || !sv.shot_ids.length} onClick={() => move.mutate({ sceneId: sv.id, step: -1 })}><ArrowUp className="h-4 w-4" /></Button>
                    <Button size="icon" variant="ghost" className="h-8 w-8" aria-label={`Move scene ${i + 1} later`} disabled={i === graph.scenes.length - 1 || move.isPending || !sv.shot_ids.length || !graph.scenes[i + 1]?.shot_ids.length} onClick={() => move.mutate({ sceneId: sv.id, step: 1 })}><ArrowDown className="h-4 w-4" /></Button>
                    {!sv.shot_ids.length && graph.scenes.length > 1 && <Button size="icon" variant="ghost" className="h-8 w-8 text-destructive" aria-label={`Delete scene ${i + 1}`} disabled={remove.isPending} onClick={() => remove.mutate(sv.id)}><Trash2 className="h-4 w-4" /></Button>}
                  </div>
                )}
              </div>
              {record.length > 0 ? (
                <dl className="mt-2 grid gap-x-4 gap-y-0.5 text-xs sm:grid-cols-2">
                  {record.map(([k, l]) => <div key={k}><dt className="inline font-medium">{l}: </dt><dd className="inline text-muted-foreground">{scene[k]}</dd></div>)}
                </dl>
              ) : <p className="mt-2 text-xs text-muted-foreground">No continuity record yet.</p>}
              {scene.notes && <p className="mt-1 text-xs text-muted-foreground">Notes: {scene.notes}</p>}
              {sv.shot_ids.length > 0 && (
                <ol className="mt-3 divide-y divide-border rounded-xl border border-border">
                  {sv.shot_ids.map((sid) => {
                    const s = shotById[sid];
                    return (
                      <li key={sid} className="flex flex-wrap items-start gap-3 p-3 text-sm">
                        <span className="w-24 shrink-0 font-mono text-xs text-muted-foreground">{clock(s.start)}–{clock(s.end)}</span>
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <p className="font-medium">Shot {s.number}{s.heading ? `: ${s.heading}` : ""} <span className="font-normal text-muted-foreground">· {s.duration} s{s.number > 1 ? ` · ${TRANSITIONS[s.transition]} in` : ""}</span></p>
                          {s.location && <p className="text-xs text-muted-foreground">Location: {s.location}</p>}
                          {s.characters && <p className="text-xs text-muted-foreground">Characters: {s.characters}</p>}
                          {s.dialogue && <p className="line-clamp-2 whitespace-pre-line text-xs text-muted-foreground">Dialogue: {s.dialogue}</p>}
                          {s.audio && <p className="text-xs text-muted-foreground">Audio: {s.audio}</p>}
                          {s.depends_on.length > 0 && <p className="flex items-center gap-1 text-xs text-muted-foreground"><Link2 className="h-3 w-3" aria-hidden="true" />Continues from shot {s.depends_on.map((d) => shotById[d]?.number).filter(Boolean).join(" and ")}</p>}
                        </div>
                        {canEdit && <Button size="icon" variant="ghost" className="h-8 w-8" aria-label={`Edit shot ${s.number}`} onClick={() => onEditShot(sid)}><Pencil className="h-4 w-4" /></Button>}
                      </li>
                    );
                  })}
                </ol>
              )}
              {canEdit && <Button size="sm" variant="ghost" className="mt-2" onClick={() => onAddShot(sv.id)}><Plus className="mr-1 h-4 w-4" aria-hidden="true" />Add a shot to this scene</Button>}
            </li>
          );
        })}
      </ol>
      {canEdit && <Button variant="outline" onClick={() => setEditing({})}><Plus className="mr-1 h-4 w-4" aria-hidden="true" />Add scene</Button>}
      {editing && <SceneEditor tenantId={tenantId} storyboardId={storyboardId} scene={editing.id ? editing : null} shots={editing.id ? graph.scenes.find((x) => x.id === editing.id)?.shot_ids.length ?? 0 : 0} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); onChanged(); }} />}
    </div>
  );
}

function SceneEditor({ tenantId, storyboardId, scene, shots, onClose, onSaved }) {
  const [form, setForm] = useState(() => ({ heading: "", location: "", time_of_day: "", lighting: "", wardrobe: "", props: "", character_state: "", notes: "", ...(scene ?? {}) }));
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const save = useMutation({
    mutationFn: () => saveScene({ data: { tenantId, storyboardId, scene: { ...(scene ? { id: scene.id } : {}), heading: form.heading, location: form.location, time_of_day: form.time_of_day, lighting: form.lighting, wardrobe: form.wardrobe, props: form.props, character_state: form.character_state, notes: form.notes } } }),
    onSuccess: (r) => { toast.success(r.changedShots ? `Saved. ${r.changedShots} shot${r.changedShots === 1 ? "" : "s"} changed, so ${r.changedShots === 1 ? "it needs" : "they need"} approving again.` : "Saved."); onSaved(); },
    onError: (e) => toast.error(friendlyError(e)),
  });
  const field = (k, label, placeholder, rows) => (
    <div className="space-y-1.5">
      <Label htmlFor={`sc-${k}`}>{label}</Label>
      {rows ? <Textarea id={`sc-${k}`} rows={rows} maxLength={SCENE_LIMITS[k]} value={form[k]} onChange={set(k)} placeholder={placeholder} />
        : <Input id={`sc-${k}`} maxLength={SCENE_LIMITS[k]} value={form[k]} onChange={set(k)} placeholder={placeholder} />}
    </div>
  );
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{scene ? "Scene continuity" : "New scene"}</DialogTitle>
          <DialogDescription>{shots ? `Added to the description of all ${shots} shot${shots === 1 ? "" : "s"} in this scene. Changing what they show withdraws their approval.` : "What every shot in this scene keeps the same."}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          {field("heading", "Scene heading", "e.g. Kitchen, morning")}
          <div className="grid gap-4 sm:grid-cols-2">
            {field("location", "Location", "e.g. Loft kitchen, Toronto")}
            {field("time_of_day", "Time of day", "e.g. Early morning")}
            {field("lighting", "Lighting", "e.g. Low warm sun from the window")}
            {field("props", "Props", "e.g. Copper bottle, marble counter, fruit bowl")}
          </div>
          {field("wardrobe", "Wardrobe", "e.g. Ama: white hoodie, gold hoops", 2)}
          {field("character_state", "Character state", "e.g. Ama just back from a run, slightly out of breath", 2)}
          {field("notes", "Notes (not sent to the model)", "", 2)}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button disabled={!form.heading.trim() || save.isPending} onClick={() => save.mutate()}>Save scene</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const STATE_LABEL = {
  done: ["Rendered", "default"], rendering: ["Rendering", "secondary"], redo: ["Changed since render", "outline"],
  ready: ["Ready to render", "secondary"], waiting: ["Waiting", "outline"], approve: ["Needs approval", "outline"], describe: ["Needs a description", "outline"],
};

export function ScheduleView({ storyboard, schedule, videoOn, canRun, onRender }) {
  // Each shot's current video, as the edit decision list needs it.
  const outputs = Object.fromEntries(storyboard.panels.map((p) => [p.id, { final: p.final && !p.final.stale ? { asset_id: p.final.asset_id, revision: p.revision } : null }]));
  const names = Object.fromEntries(storyboard.panels.filter((p) => p.final).map((p) => [p.final.asset_id, p.final.name]));
  const download = (kind) => {
    const edl = editDecisionList(storyboard, outputs, { title: storyboard.title, assetNames: names });
    const body = kind === "edl" ? edl.text : JSON.stringify(edl.json, null, 2);
    const url = URL.createObjectURL(new Blob([body], { type: kind === "edl" ? "text/plain" : "application/json" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `${storyboard.title.replace(/[^\w -]+/g, "").trim().replace(/\s+/g, "-").slice(0, 60) || "storyboard"}.${kind}`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-border bg-card p-4">
        <dl className="grid grid-cols-3 gap-3 text-sm">
          <div><dt className="text-xs text-muted-foreground">Videos rendered</dt><dd className="font-semibold">{schedule.done} of {schedule.total}</dd></div>
          <div><dt className="text-xs text-muted-foreground">Still to spend, expected</dt><dd className="font-semibold">{videoOn ? credits(schedule.remainingCredits) : "Video not set up"}</dd></div>
          <div><dt className="text-xs text-muted-foreground">Next to render</dt><dd className="font-semibold">{schedule.next ? `Shot ${schedule.next.number}` : "—"}</dd></div>
        </dl>
        <p className="mt-3 text-xs text-muted-foreground">Shots are listed in the order to render them: a shot that continues from another comes after it. Each video is its own job, so changing one scene means re-rendering only that scene's shots.</p>
        {canRun && schedule.next && (
          <Button size="sm" className="mt-3" onClick={() => onRender(schedule.next.id)}><Film className="mr-1 h-4 w-4" aria-hidden="true" />Render shot {schedule.next.number} · {credits(schedule.next.credits)}</Button>
        )}
      </div>

      <div className="overflow-x-auto rounded-2xl border border-border">
        <table className="w-full text-sm">
          <caption className="sr-only">Production schedule</caption>
          <thead className="bg-secondary/50 text-left text-xs text-muted-foreground">
            <tr><th scope="col" className="p-3">Order</th><th scope="col" className="p-3">Shot</th><th scope="col" className="p-3">Length</th><th scope="col" className="p-3">State</th><th scope="col" className="p-3 text-right">Video cost</th></tr>
          </thead>
          <tbody className="divide-y divide-border">
            {schedule.rows.map((r, i) => {
              const [label, variant] = STATE_LABEL[r.state];
              return (
                <tr key={r.id}>
                  <td className="p-3 text-muted-foreground">{i + 1}</td>
                  <td className="p-3">Shot {r.number}{r.heading ? `: ${r.heading}` : ""}</td>
                  <td className="p-3">{r.duration} s</td>
                  <td className="p-3">
                    <Badge variant={variant}>{label}</Badge>
                    {r.waiting_for.length > 0 && <span className="ml-2 text-xs text-muted-foreground">{r.state === "waiting" ? "for" : "and waits for"} shot {r.waiting_for.join(" and ")}</span>}
                  </td>
                  <td className="p-3 text-right">{r.state === "done" || r.state === "rendering" ? "—" : videoOn ? credits(r.credits) : "—"}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="rounded-2xl border border-border bg-card p-4 text-sm">
        <h3 className="font-medium">Assembly</h3>
        <p className="mt-1 text-xs text-muted-foreground">
          {schedule.readyToAssemble ? "Every shot has a current video." : `${schedule.total - schedule.done} shot${schedule.total - schedule.done === 1 ? " still needs" : "s still need"} a current video; the edit decision list marks ${schedule.total - schedule.done === 1 ? "it" : "them"} as missing.`}
          {" "}Joining the clips into one film runs on a render worker, which isn't set up yet. Until then, the edit decision list gives an editor the cut: every clip, its timecodes and transitions, with dialogue and audio notes.
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button size="sm" variant="outline" onClick={() => download("edl")}><Download className="mr-1 h-4 w-4" aria-hidden="true" />Edit decision list (.edl)</Button>
          <Button size="sm" variant="outline" onClick={() => download("json")}><Download className="mr-1 h-4 w-4" aria-hidden="true" />Edit decision list (.json)</Button>
        </div>
      </div>
    </div>
  );
}
