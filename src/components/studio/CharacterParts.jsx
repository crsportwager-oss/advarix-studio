// Character identity pieces shared by the Create tab, the Storyboard tab and the Characters page (Section 23).
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { toast } from "sonner";
import { friendlyError } from "@/components/studio/parts";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { updateIdentitySettings } from "@/lib/character-fns";
import { IDENTITY_BOUNDS } from "@/lib/identity-rules";

const credits = (n) => (n == null ? "—" : `${Number(n).toLocaleString()} credit${n === 1 ? "" : "s"}`);
export const NO_CHARACTER = "__none__";

/** What a character job's price covers: corrections and identity checks, charged only as used. */
export function IdentityPriceNote({ identity, className = "" }) {
  return (
    <p className={`text-xs text-muted-foreground ${className}`}>
      Made with a character: each image is checked for identity drift (limit {identity.threshold}) and remade up to {identity.maxCorrections} time{identity.maxCorrections === 1 ? "" : "s"} if it drifts.
      The price covers the worst case, images up to {credits(identity.imageCredits)} and checks up to {credits(identity.checkCredits)}; you're charged only for what's used. Images still drifting after the last correction are left for you to review.
    </p>
  );
}

/** Drift badge text: "Drift 18 / 30". */
export const driftLabel = (drift, threshold) => (drift == null ? "Not scored" : `Drift ${drift}${threshold != null ? ` / ${threshold}` : ""}`);

/** The Create tab's character picker, with the project's identity settings and the model-change confirmation. */
export function CharacterPicker({ tenantId, projectId, characters, identity, modelId, value, onChange, confirmChange, onConfirmChange, canEdit }) {
  const [editing, setEditing] = useState(false);
  const chosen = characters.find((c) => c.id === value) ?? null;
  const lockedElsewhere = chosen?.locked_model_id && chosen.locked_model_id !== modelId;
  return (
    <div className="space-y-2 rounded-lg border border-border p-3">
      <Label htmlFor="g-character">Character <span className="font-normal text-muted-foreground">(optional)</span></Label>
      {characters.length === 0 ? (
        <p className="text-xs text-muted-foreground">No characters yet. <Link to="/w/$tenantId/characters" params={{ tenantId }} className="text-primary underline underline-offset-2 hover:decoration-2">Make one</Link> to keep a person or mascot looking the same across images.</p>
      ) : (
        <Select value={value ?? NO_CHARACTER} onValueChange={(v) => onChange(v === NO_CHARACTER ? null : v)}>
          <SelectTrigger id="g-character"><SelectValue /></SelectTrigger>
          <SelectContent>
            <SelectItem value={NO_CHARACTER}>No character</SelectItem>
            {characters.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}{c.problems.length ? " (needs attention)" : ""}</SelectItem>)}
          </SelectContent>
        </Select>
      )}
      {chosen && chosen.problems.length > 0 && (
        <ul className="space-y-0.5 text-xs text-amber-400">{chosen.problems.map((p) => <li key={p}>{p}</li>)}</ul>
      )}
      {chosen && identity.checkPrice == null && <p className="text-xs text-amber-400">Identity checks have no price yet, so characters can't be used. An admin sets it in Admin › Model prices.</p>}
      {chosen && (
        <p className="text-xs text-muted-foreground">
          Its reference images go with your description, and every image is checked for identity drift{identity.checkPrice != null ? ` (${credits(identity.checkPrice)} per check)` : ""}.
          This project: drift limit {identity.threshold}, up to {identity.maxCorrections} correction{identity.maxCorrections === 1 ? "" : "s"} per image.
          {canEdit && <> <button type="button" className="text-primary underline underline-offset-2 hover:decoration-2" onClick={() => setEditing(true)}>Change</button></>}
        </p>
      )}
      {lockedElsewhere && (
        <label className="flex items-start gap-2 text-xs">
          <Checkbox checked={confirmChange} onCheckedChange={(v) => onConfirmChange(Boolean(v))} className="mt-0.5" />
          <span>{chosen.name} has been made with another model so far. Use this model anyway? It may draw them differently.</span>
        </label>
      )}
      {editing && <IdentitySettingsDialog tenantId={tenantId} projectId={projectId} identity={identity} onClose={() => setEditing(false)} />}
    </div>
  );
}

function IdentitySettingsDialog({ tenantId, projectId, identity, onClose }) {
  const queryClient = useQueryClient();
  const [form, setForm] = useState({ threshold: identity.threshold, maxCorrections: identity.maxCorrections });
  const save = useMutation({
    mutationFn: () => updateIdentitySettings({ data: { tenantId, projectId, threshold: form.threshold, maxCorrections: form.maxCorrections } }),
    onSuccess: async () => { toast.success("Saved."); await queryClient.invalidateQueries({ queryKey: ["ws", tenantId, "create"] }); onClose(); },
    onError: (e) => toast.error(friendlyError(e)),
  });
  const [tlo, thi] = IDENTITY_BOUNDS.threshold;
  const [clo, chi] = IDENTITY_BOUNDS.maxCorrections;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Identity settings for this project</DialogTitle>
          <DialogDescription>Drift runs from 0 (the same person and look) to 100 (someone else). It's a model's judgement, not a guarantee.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="id-threshold">Drift limit ({tlo}–{thi})</Label>
            <Input id="id-threshold" type="number" min={tlo} max={thi} value={form.threshold} onChange={(e) => setForm((f) => ({ ...f, threshold: Math.round(Number(e.target.value)) }))} />
            <p className="text-xs text-muted-foreground">Lower is stricter, and needs more corrections.</p>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="id-corrections">Corrections per image ({clo}–{chi})</Label>
            <Input id="id-corrections" type="number" min={clo} max={chi} value={form.maxCorrections} onChange={(e) => setForm((f) => ({ ...f, maxCorrections: Math.round(Number(e.target.value)) }))} />
            <p className="text-xs text-muted-foreground">Each correction is another image and check, within the price you approve.</p>
          </div>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button disabled={save.isPending || !(form.threshold >= tlo && form.threshold <= thi && form.maxCorrections >= clo && form.maxCorrections <= chi)} onClick={() => save.mutate()}>Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
