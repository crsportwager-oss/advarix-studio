// Characters page (Section 23): the workspace's reusable characters, images waiting for review, and each
// character's identity history. Consistency is helped, not promised (see CONSISTENCY_NOTE).
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { AlertTriangle, Archive, CheckCircle2, History, Pencil, Plus, RotateCcw, ShieldCheck, UserRound, XCircle } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { driftLabel } from "@/components/studio/CharacterParts";
import { EmptyState, ErrorState, Loading, PageHeader, formatDate, friendlyError } from "@/components/studio/parts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { reviewIdentityCheck, saveCharacter, setCharacterArchived } from "@/lib/character-fns";
import { CHARACTER_LIMITS, CHECK_STATES, CONSISTENCY_NOTE } from "@/lib/identity-rules";
import { characterHistoryQuery, charactersQuery } from "@/lib/studio-queries";
import { cn } from "@/lib/utils";

const credits = (n) => (n == null ? "—" : `${Number(n).toLocaleString()} credit${n === 1 ? "" : "s"}`);

export function CharactersPage({ tenantId }) {
  const q = useQuery(charactersQuery(tenantId));
  const [editing, setEditing] = useState(null); // character, or {} for a new one
  const [history, setHistory] = useState(null);
  const [showArchived, setShowArchived] = useState(false);
  if (q.isPending) return <Loading />;
  if (q.error) return <ErrorState error={q.error} onRetry={q.refetch} />;
  const d = q.data;
  const shown = d.characters.filter((c) => (showArchived ? true : c.status === "active"));
  const byId = Object.fromEntries(d.characters.map((c) => [c.id, c]));

  return (
    <>
      <PageHeader
        title="Characters"
        description="People, mascots or models you want to keep looking the same across images and storyboards."
        actions={d.canEdit && <Button onClick={() => setEditing({})}><Plus className="mr-1 h-4 w-4" aria-hidden="true" />New character</Button>}
      />
      <div className="mb-6 flex gap-3 rounded-xl border border-border bg-card p-4 text-sm">
        <ShieldCheck className="h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
        <div className="space-y-1">
          <p>{CONSISTENCY_NOTE}</p>
          <p className="text-xs text-muted-foreground">
            {d.checkPrice != null ? `Each identity check costs ${credits(d.checkPrice)}. ` : "Identity checks have no price yet, so characters can't be used until an admin sets one. "}
            The drift limit and the number of corrections are set per project, next to the character picker in the Create tab.
          </p>
        </div>
      </div>

      {d.reviews.length > 0 && (
        <section className="mb-8" aria-labelledby="review-heading">
          <h2 id="review-heading" className="mb-3 font-medium">Needs review ({d.reviews.length})</h2>
          <p className="mb-3 text-xs text-muted-foreground">These images still drift from their character after the last correction, or couldn't be scored. Approve the ones that are right; reject the others.</p>
          <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {d.reviews.map((r) => <ReviewCard key={r.id} tenantId={tenantId} check={r} character={byId[r.character_id]} canReview={d.canReview} />)}
          </ul>
        </section>
      )}

      <div className="mb-3 flex items-center justify-between gap-3">
        <h2 className="font-medium">Characters</h2>
        {d.characters.some((c) => c.status === "archived") && (
          <label className="flex items-center gap-2 text-sm text-muted-foreground"><Switch checked={showArchived} onCheckedChange={setShowArchived} aria-label="Show archived characters" />Show archived</label>
        )}
      </div>
      {shown.length === 0 ? (
        <EmptyState icon={UserRound} title="No characters yet" description="Add reference images you have the rights to, describe the character, and use them in the Create tab or a storyboard." />
      ) : (
        <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {shown.map((c) => <CharacterCard key={c.id} tenantId={tenantId} character={c} canEdit={d.canEdit} onEdit={() => setEditing(c)} onHistory={() => setHistory(c)} />)}
        </ul>
      )}

      {editing && <CharacterEditor tenantId={tenantId} character={editing.id ? editing : null} images={d.images} consents={d.consents} voices={d.voices} onClose={() => setEditing(null)} />}
      {history && <HistoryDialog tenantId={tenantId} character={history} onClose={() => setHistory(null)} />}
    </>
  );
}

function CharacterCard({ tenantId, character: c, canEdit, onEdit, onHistory }) {
  const queryClient = useQueryClient();
  const archive = useMutation({
    mutationFn: () => setCharacterArchived({ data: { tenantId, characterId: c.id, archived: c.status !== "archived" } }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["ws", tenantId] }),
    onError: (e) => toast.error(friendlyError(e)),
  });
  return (
    <li className={cn("flex flex-col rounded-2xl border border-border bg-card p-4", c.status === "archived" && "opacity-70")} aria-label={c.name}>
      <div className="flex gap-1.5">
        {c.references.map((r) => r.url
          ? <img key={r.asset_id} src={r.url} alt={`${c.name} reference: ${r.name}`} className="h-16 w-16 rounded-lg object-cover" />
          : <span key={r.asset_id} className="flex h-16 w-16 items-center justify-center rounded-lg bg-secondary text-xs text-muted-foreground">Missing</span>)}
      </div>
      <div className="mt-3 flex items-start justify-between gap-2">
        <h3 className="font-medium">{c.name}</h3>
        {c.status === "archived" ? <Badge variant="secondary">Archived</Badge> : c.problems.length ? <Badge variant="outline" className="border-amber-500/60 text-amber-400">Needs attention</Badge> : <Badge className="bg-primary/15 text-primary hover:bg-primary/15">Ready</Badge>}
      </div>
      {c.appearance && <p className="mt-1 line-clamp-2 text-sm text-muted-foreground">{c.appearance}</p>}
      <dl className="mt-2 space-y-0.5 text-xs text-muted-foreground">
        {c.wardrobe && <div><dt className="inline font-medium text-foreground">Wardrobe: </dt><dd className="inline">{c.wardrobe}</dd></div>}
        {c.voice_name && <div><dt className="inline font-medium text-foreground">Voice: </dt><dd className="inline">{c.voice_name}</dd></div>}
        {c.real_person && <div><dt className="inline font-medium text-foreground">Real person: </dt><dd className="inline">{c.consent_name ? `consent from ${c.consent_name}` : "consent missing"}</dd></div>}
        <div><dt className="inline font-medium text-foreground">Rights: </dt><dd className="inline">{c.references.filter((r) => r.confirmed).length} of {c.references.length} references confirmed</dd></div>
      </dl>
      {c.problems.length > 0 && <ul className="mt-2 space-y-0.5 text-xs text-amber-400">{c.problems.map((p) => <li key={p} className="flex gap-1"><AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />{p}</li>)}</ul>}
      <div className="mt-auto flex flex-wrap gap-1 pt-3">
        <Button size="sm" variant="ghost" onClick={onHistory}><History className="mr-1 h-4 w-4" aria-hidden="true" />Identity history</Button>
        {canEdit && c.status === "active" && <Button size="sm" variant="ghost" onClick={onEdit}><Pencil className="mr-1 h-4 w-4" aria-hidden="true" />Edit</Button>}
        {canEdit && (
          <Button size="sm" variant="ghost" disabled={archive.isPending} onClick={() => archive.mutate()}>
            {c.status === "archived" ? <><RotateCcw className="mr-1 h-4 w-4" aria-hidden="true" />Restore</> : <><Archive className="mr-1 h-4 w-4" aria-hidden="true" />Archive</>}
          </Button>
        )}
      </div>
    </li>
  );
}

function ReviewCard({ tenantId, check: r, character, canReview }) {
  const queryClient = useQueryClient();
  const review = useMutation({
    mutationFn: (decision) => reviewIdentityCheck({ data: { tenantId, checkId: r.id, decision } }),
    onSuccess: (res) => { toast.success(res.check.state === "approved" ? "Approved." : "Rejected."); return queryClient.invalidateQueries({ queryKey: ["ws", tenantId, "characters"] }); },
    onError: (e) => toast.error(friendlyError(e)),
  });
  return (
    <li className="overflow-hidden rounded-2xl border border-border bg-card" aria-label={`Review: ${character?.name ?? "character"} image`}>
      <div className="flex gap-1 bg-secondary p-1">
        {r.url ? <img src={r.url} alt={`Image of ${character?.name ?? "the character"} to review`} className="aspect-square w-2/3 rounded-lg object-cover" /> : <div className="aspect-square w-2/3" />}
        <div className="flex w-1/3 flex-col gap-1">
          {(character?.references ?? []).slice(0, 2).map((ref) => ref.url && <img key={ref.asset_id} src={ref.url} alt={`Reference: ${ref.name}`} className="aspect-square w-full rounded-lg object-cover" />)}
        </div>
      </div>
      <div className="space-y-1.5 p-3 text-sm">
        <div className="flex items-center justify-between gap-2">
          <p className="font-medium">{character?.name ?? "Character"}</p>
          <Badge variant="outline" className="border-amber-500/60 text-amber-400">{driftLabel(r.drift, r.threshold)}</Badge>
        </div>
        <p className="text-xs text-muted-foreground">{CHECK_STATES[r.state]}{r.attempt ? ` · after ${r.attempt} correction${r.attempt === 1 ? "" : "s"}` : ""} · {formatDate(r.created_date)}</p>
        {r.differences.length > 0 && <ul className="list-disc pl-4 text-xs text-muted-foreground">{r.differences.map((x) => <li key={x}>{x}</li>)}</ul>}
        {canReview && (
          <div className="flex gap-2 pt-1">
            <Button size="sm" disabled={review.isPending} onClick={() => review.mutate("approved")}><CheckCircle2 className="mr-1 h-4 w-4" aria-hidden="true" />Approve</Button>
            <Button size="sm" variant="outline" disabled={review.isPending} onClick={() => review.mutate("rejected")}><XCircle className="mr-1 h-4 w-4" aria-hidden="true" />Reject</Button>
          </div>
        )}
      </div>
    </li>
  );
}

const EMPTY = { name: "", appearance: "", wardrobe: "", expressions: "", poses: "", personality: "", real_person: false, consent_record_id: null, voice_id: null, references: [] };

const NO_VOICE = "__none__";

function CharacterEditor({ tenantId, character, images, consents, voices, onClose }) {
  const queryClient = useQueryClient();
  const [form, setForm] = useState(() => ({ ...EMPTY, ...(character ?? {}) }));
  // Chosen references: asset id → { confirmed (already on record), confirmRights (ticked now) }.
  const [refs, setRefs] = useState(() => (character?.references ?? []).map((r) => ({ asset_id: r.asset_id, confirmed: r.confirmed, confirmRights: false })));
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e?.target ? e.target.value : e }));
  const imageById = Object.fromEntries(images.map((i) => [i.id, i]));
  const toggle = (iid) => setRefs((rs) => rs.some((r) => r.asset_id === iid) ? rs.filter((r) => r.asset_id !== iid) : rs.length >= CHARACTER_LIMITS.references ? rs : [...rs, { asset_id: iid, confirmed: false, confirmRights: false }]);
  const allConfirmed = refs.every((r) => r.confirmed || r.confirmRights);
  const save = useMutation({
    mutationFn: () => saveCharacter({
      data: {
        tenantId,
        character: { ...(character ? { id: character.id } : {}), name: form.name, appearance: form.appearance, wardrobe: form.wardrobe, expressions: form.expressions, poses: form.poses, personality: form.personality, real_person: form.real_person, consent_record_id: form.real_person ? form.consent_record_id : null, voice_id: form.voice_id ?? null },
        references: refs.map((r) => ({ asset_id: r.asset_id, confirmRights: r.confirmRights })),
      },
    }),
    onSuccess: async () => { toast.success("Saved."); await queryClient.invalidateQueries({ queryKey: ["ws", tenantId] }); onClose(); },
    onError: (e) => toast.error(friendlyError(e)),
  });
  const field = (k, label, placeholder, rows) => (
    <div className="space-y-1.5">
      <Label htmlFor={`ch-${k}`}>{label}</Label>
      {rows ? <Textarea id={`ch-${k}`} rows={rows} maxLength={CHARACTER_LIMITS[k]} value={form[k]} onChange={set(k)} placeholder={placeholder} />
        : <Input id={`ch-${k}`} maxLength={CHARACTER_LIMITS[k]} value={form[k]} onChange={set(k)} placeholder={placeholder} />}
    </div>
  );
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{character ? `Edit ${character.name}` : "New character"}</DialogTitle>
          <DialogDescription>Reference images and a description keep the character recognisable. Images still vary; each one is checked and scored.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          {field("name", "Name", "e.g. Ama")}
          {field("appearance", "Appearance", "e.g. Woman in her late 20s, dark brown skin, shoulder-length box braids, warm smile", 3)}
          <div className="grid gap-4 sm:grid-cols-2">
            {field("wardrobe", "Wardrobe", "e.g. White hoodie, gold hoop earrings", 2)}
            {field("expressions", "Expressions", "e.g. Confident, laughing", 2)}
            {field("poses", "Poses", "e.g. Holding the bottle at chest height", 2)}
            {field("personality", "Personality (for scripts, not drawn)", "e.g. Upbeat, community-minded", 2)}
          </div>

          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">Reference images <span className="font-normal text-muted-foreground">({CHARACTER_LIMITS.minReferences}–{CHARACTER_LIMITS.references}; each needs a licence allowing commercial use)</span></legend>
            {images.length === 0 ? <p className="text-xs text-muted-foreground">Upload images in <Link to="/w/$tenantId/assets" params={{ tenantId }} className="text-primary underline underline-offset-2 hover:decoration-2">Assets</Link> first.</p> : (
              <div className="grid grid-cols-5 gap-2 sm:grid-cols-8">
                {images.map((img) => {
                  const on = refs.some((r) => r.asset_id === img.id);
                  return (
                    <button key={img.id} type="button" onClick={() => toggle(img.id)} aria-pressed={on} title={img.licensed ? img.name : `${img.name}: no licence allowing commercial use`}
                      className={cn("relative aspect-square overflow-hidden rounded-lg border-2 bg-secondary", on ? "border-primary" : "border-transparent", !img.licensed && "opacity-50")}>
                      {img.url && <img src={img.url} alt={img.name} className="h-full w-full object-cover" />}
                      {on && <CheckCircle2 className="absolute right-1 top-1 h-4 w-4 rounded-full bg-background text-primary" />}
                    </button>
                  );
                })}
              </div>
            )}
            {refs.length > 0 && (
              <ul className="space-y-1.5 rounded-lg border border-border p-3">
                {refs.map((r) => {
                  const img = imageById[r.asset_id];
                  const name = img?.name ?? character?.references.find((x) => x.asset_id === r.asset_id)?.name ?? "Image";
                  return (
                    <li key={r.asset_id} className="text-xs">
                      {r.confirmed ? (
                        <span className="flex items-center gap-2 text-muted-foreground"><ShieldCheck className="h-4 w-4 text-primary" aria-hidden="true" />Rights confirmed for {name}</span>
                      ) : (
                        <label className="flex items-start gap-2">
                          <Checkbox className="mt-0.5" checked={r.confirmRights} onCheckedChange={(v) => setRefs((rs) => rs.map((x) => (x.asset_id === r.asset_id ? { ...x, confirmRights: Boolean(v) } : x)))} />
                          <span>I confirm we have the rights to use <span className="font-medium">{name}</span> as a reference for this character, including anyone shown in it.</span>
                        </label>
                      )}
                      {img && !img.licensed && <span className="ml-6 block text-amber-400">No licence allowing commercial use is recorded for it, so the character can't be used until one is.</span>}
                    </li>
                  );
                })}
              </ul>
            )}
          </fieldset>

          <div className="space-y-1.5">
            <Label htmlFor="ch-voice">Voice for voice-overs</Label>
            {voices == null ? <p className="text-xs text-muted-foreground">The voice service didn't answer, so voices can't be listed now.</p> : voices.length === 0 ? <p className="text-xs text-muted-foreground">Voice-overs aren't set up.</p> : (
              <Select value={form.voice_id ?? NO_VOICE} onValueChange={(v) => setForm((f) => ({ ...f, voice_id: v === NO_VOICE ? null : v }))}>
                <SelectTrigger id="ch-voice"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={NO_VOICE}>No voice</SelectItem>
                  {voices.map((v) => <SelectItem key={v.id} value={v.id}>{v.name}</SelectItem>)}
                </SelectContent>
              </Select>
            )}
            <p className="text-xs text-muted-foreground">Stock voices only. Cloning a real person's voice isn't offered.</p>
          </div>

          <div className="space-y-2 rounded-lg border border-border p-3">
            <div className="flex items-center justify-between gap-3">
              <Label htmlFor="ch-real" className="font-normal">Based on a real, identifiable person</Label>
              <Switch id="ch-real" checked={form.real_person} onCheckedChange={set("real_person")} />
            </div>
            {form.real_person && (consents.length ? (
              <Select value={form.consent_record_id ?? ""} onValueChange={set("consent_record_id")}>
                <SelectTrigger aria-label="Whose consent covers this character"><SelectValue placeholder="Choose their consent record" /></SelectTrigger>
                <SelectContent>{consents.map((c) => <SelectItem key={c.id} value={c.id}>{c.subject_name}</SelectItem>)}</SelectContent>
              </Select>
            ) : (
              <p className="text-xs text-amber-400">No one has active consent to AI images of their likeness. <Link to="/w/$tenantId/rights" params={{ tenantId }} className="text-primary underline underline-offset-2 hover:decoration-2">Record consent</Link> first.</p>
            ))}
          </div>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button disabled={!form.name.trim() || refs.length < CHARACTER_LIMITS.minReferences || !allConfirmed || (form.real_person && !form.consent_record_id) || save.isPending} onClick={() => save.mutate()}>Save character</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function HistoryDialog({ tenantId, character, onClose }) {
  const q = useQuery(characterHistoryQuery(tenantId, character.id));
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{character.name}: identity history</DialogTitle>
          <DialogDescription>Every image made with {character.name}, with its drift score. Corrections replace an image that drifted.</DialogDescription>
        </DialogHeader>
        {q.isPending ? <Loading /> : q.error ? <ErrorState error={q.error} onRetry={q.refetch} /> : q.data.checks.length === 0 ? (
          <p className="text-sm text-muted-foreground">No images made with {character.name} yet.</p>
        ) : (
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {q.data.checks.map((c) => (
              <li key={c.id} className="space-y-1 text-xs">
                {c.url ? <img src={c.url} alt={`${character.name}, ${formatDate(c.created_date)}`} className="aspect-square w-full rounded-lg object-cover" /> : <div className="aspect-square w-full rounded-lg bg-secondary" />}
                <p className="font-medium">{driftLabel(c.drift, c.threshold)}{c.attempt ? ` · correction ${c.attempt}` : ""}</p>
                <p className="text-muted-foreground">{CHECK_STATES[c.state]}</p>
              </li>
            ))}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  );
}
