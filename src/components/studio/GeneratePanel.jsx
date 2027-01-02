import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { AlertTriangle, CheckCircle2, Clapperboard, Coins, Columns2, Image as ImageIcon, Loader2, Mic, Sparkles, UserRound } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { CharacterPicker, IdentityPriceNote } from "@/components/studio/CharacterParts";
import { CompareDialog, ExportMenu, PresetPicker } from "@/components/studio/ImageStudioParts";
import { EmptyState, ErrorState, Loading, formatDate, friendlyError } from "@/components/studio/parts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { approveGeneration, cancelGeneration, estimateGeneration } from "@/lib/job-fns";
import { PROMPT_MAX, PROMPT_MIN } from "@/lib/job-rules";
import { JOB_STATES, getModel, supports, voiceUnits } from "@/lib/models";
import { createOptionsQuery, generationsQuery } from "@/lib/studio-queries";
import { cn } from "@/lib/utils";

const STATE_STYLE = {
  succeeded: "bg-primary/15 text-primary hover:bg-primary/15",
  partially_succeeded: "bg-amber-500/15 text-amber-400 hover:bg-amber-500/15",
  failed_technical: "bg-destructive/15 text-destructive hover:bg-destructive/15",
  failed_policy: "bg-destructive/15 text-destructive hover:bg-destructive/15",
  reconciled: "bg-destructive/15 text-destructive hover:bg-destructive/15",
};
const credits = (n) => `${Number(n ?? 0).toLocaleString()} credit${n === 1 ? "" : "s"}`;
const COMPARE_MAX = 4;

export function GeneratePanel({ tenantId, projectId, initialCharacterId = null }) {
  const options = useQuery(createOptionsQuery(tenantId, projectId));
  // While a video is being made, check every 10 seconds; each check also moves the job forward.
  const history = useQuery({
    ...generationsQuery(tenantId, projectId),
    refetchInterval: (q) => (q.state.data?.generations ?? []).some((g) => g.kind === "video" && g.state === "running") ? 10_000 : false,
  });
  const queryClient = useQueryClient();
  const [form, setForm] = useState({ modelId: null, prompt: "", count: 1, ratio: "landscape", voiceId: "", references: [], person: false, consentId: "", brandStyle: true, presetId: null, characterId: initialCharacterId, confirmModelChange: false });
  const [compareIds, setCompareIds] = useState([]);
  const [comparing, setComparing] = useState(false);
  const [pending, setPending] = useState(null); // the estimate waiting for approval
  const [result, setResult] = useState(null);
  const set = (k) => (v) => setForm((f) => ({ ...f, [k]: v }));
  const onError = (e) => toast.error(friendlyError(e));
  const refresh = () => Promise.all(["generations", "assets", "credits", "create"].map((k) => queryClient.invalidateQueries({ queryKey: ["ws", tenantId, k] })));

  const estimate = useMutation({
    mutationFn: () => estimateGeneration({
      data: {
        tenantId, projectId, modelId: model.id, prompt: form.prompt, count: isVoice ? voiceUnits(form.prompt) : form.count, ratio: isVideo ? form.ratio : null, voiceId: isVoice ? form.voiceId : null,
        referenceAssetIds: isVoice ? [] : form.references, consentId: form.person && !isVoice ? form.consentId || null : null,
        useBrandStyle: Boolean(brand?.style) && form.brandStyle && !isVoice,
        presetId: hasPresets ? form.presetId : null,
        characterId: isImage ? form.characterId : null, confirmModelChange: isImage && form.confirmModelChange,
        idempotencyKey: crypto.randomUUID(),
      },
    }),
    onSuccess: (r) => { setResult(null); setPending(r.generation); },
    onError,
  });
  const approve = useMutation({
    mutationFn: () => approveGeneration({ data: { tenantId, generationId: pending.id } }),
    onSuccess: async (r) => {
      setPending(null);
      setResult(r.generation);
      await refresh();
      const g = r.generation;
      if (g.kind === "video" && g.state === "running") toast.success("Your video is being made. It's saved to this project's assets when it's ready.");
      else if (g.state === "succeeded") toast.success(`Done. ${credits(g.charged_credits)} used.`);
      else if (g.error_message) toast.warning(g.error_message);
    },
    onError: async (e) => { setPending(null); await refresh(); onError(e); },
  });
  const decline = useMutation({
    mutationFn: () => cancelGeneration({ data: { tenantId, generationId: pending.id } }),
    onSuccess: async () => { setPending(null); await refresh(); },
    onError,
  });

  if (options.isPending) return <Loading />;
  if (options.error) return <ErrorState error={options.error} onRetry={options.refetch} />;
  const { models, balance, billing, references, consents, canRun, brand, voices, characters = [], identity = null } = options.data;
  const model = models.find((m) => m.id === form.modelId) ?? models[0];
  const isVideo = model.kind === "video";
  const isVoice = model.kind === "voice";
  const isImage = model.kind === "image";
  const character = isImage ? characters.find((c) => c.id === form.characterId) ?? null : null;
  const characterOk = !character || (character.problems.length === 0 && identity?.checkPrice != null && (!character.locked_model_id || character.locked_model_id === model.id || form.confirmModelChange));
  const hasPresets = supports(model, "presets");
  const units = isVoice ? voiceUnits(form.prompt) : form.count;
  const chosenVoice = isVoice ? (voices ?? []).find((v) => v.id === form.voiceId) : null;
  const chooseModel = (m) => setForm((f) => ({ ...f, modelId: m.id, count: m.durations ? m.durations[0] : 1, references: [], presetId: null, confirmModelChange: false }));
  const priced = model.credits_per_unit != null;
  // With a character, every image may be remade and each attempt is checked, all within the approved price.
  const attempts = character && identity ? units * (1 + identity.maxCorrections) : units;
  const worstCase = priced ? model.credits_per_unit * attempts + (character && identity?.checkPrice != null ? identity.checkPrice * attempts : 0) : null;
  const promptOk = form.prompt.trim().length >= PROMPT_MIN;
  const personOk = isVoice || !form.person || form.consentId;
  const voiceOk = !isVoice || Boolean(chosenVoice);
  const canEstimate = canRun && billing === "connected" && priced && promptOk && personOk && voiceOk && characterOk && !pending && !approve.isPending;
  const toggleRef = (rid) => set("references")(form.references.includes(rid) ? form.references.filter((x) => x !== rid) : form.references.length >= model.maxReferences ? form.references : [...form.references, rid]);
  const outputsById = new Map((history.data?.outputs ?? []).map((o) => [o.id, o]));
  const comparable = (g) => g.kind === "image" && g.output_asset_ids.length > 0;
  const toggleCompare = (gid) => setCompareIds((ids) => ids.includes(gid) ? ids.filter((x) => x !== gid) : ids.length >= COMPARE_MAX ? ids : [...ids, gid]);
  const compared = compareIds.map((cid) => history.data?.generations.find((g) => g.id === cid)).filter(Boolean);

  return (
    <div className="grid gap-6 lg:grid-cols-5">
      <section className="space-y-5 lg:col-span-3">
        {billing === "offline" && <Notice tone="warn">Billing isn't connected yet, so paid jobs are switched off. Nothing will be charged.</Notice>}
        {billing === "connected" && !priced && <Notice tone="warn">{model.label} generation has no confirmed price yet, so it can't be used. An administrator sets prices once the provider's costs are confirmed.</Notice>}
        {!canRun && <Notice>Your role can view generated work here but can't start paid jobs.</Notice>}

        <div className="rounded-2xl border border-border bg-card p-5">
          <div className="mb-4 flex items-start justify-between gap-3">
            <div>
              <h2 className="font-medium">{isVoice ? "Make a voice-over" : isVideo ? "Make a video" : "Make images"}</h2>
              <p className="text-xs text-muted-foreground">{model.description}</p>
            </div>
            {priced && <Badge variant="secondary" className="shrink-0">{credits(model.credits_per_unit)} per {model.unitLabel ?? model.unit}</Badge>}
          </div>

          {models.length > 1 && (
            <div className="mb-5 flex gap-2" role="radiogroup" aria-label="What to make">
              {models.map((m) => {
                const Icon = m.kind === "video" ? Clapperboard : m.kind === "voice" ? Mic : ImageIcon;
                return (
                  <Button key={m.id} type="button" role="radio" aria-checked={model.id === m.id} variant={model.id === m.id ? "default" : "outline"} size="sm"
                    disabled={Boolean(pending) || approve.isPending} onClick={() => chooseModel(m)}>
                    <Icon className="mr-1 h-4 w-4" aria-hidden="true" />{m.label}
                  </Button>
                );
              })}
            </div>
          )}

          <fieldset disabled={!canRun || Boolean(pending) || approve.isPending} className="space-y-5">
            <div className="space-y-2">
              <Label htmlFor="g-prompt">{isVoice ? "Script (the words to be spoken)" : "Describe what you want"}</Label>
              <Textarea id="g-prompt" rows={isVoice ? 6 : 4} maxLength={PROMPT_MAX}
                placeholder={isVoice ? "e.g. Meet the Golden Touch serum: light, fast-absorbing, and made for every skin tone." : "e.g. A gold serum bottle on white marble, soft morning light, minimal, premium skincare ad"}
                value={form.prompt} onChange={(e) => set("prompt")(e.target.value)} />
              <p className="text-right text-xs text-muted-foreground">{isVoice && priced ? `${units} × 100 characters · ` : ""}{form.prompt.length}/{PROMPT_MAX}</p>
            </div>

            {hasPresets && <PresetPicker value={form.presetId} onChange={set("presetId")} />}

            {brand?.style && !isVoice && (
              <div className="rounded-xl border border-border bg-secondary/30 p-4">
                <div className="flex items-center justify-between gap-3">
                  <Label htmlFor="g-brand-style">Use the {brand.name} brand style</Label>
                  <Switch id="g-brand-style" checked={form.brandStyle} onCheckedChange={set("brandStyle")} aria-describedby="g-brand-style-text" />
                </div>
                <p id="g-brand-style-text" className={`mt-2 text-xs ${form.brandStyle ? "text-muted-foreground" : "text-muted-foreground/60 line-through"}`}>
                  Added to your description: {brand.style}
                </p>
              </div>
            )}

            {isVoice ? (
              <div className="space-y-2">
                <Label htmlFor="g-voice">Voice</Label>
                {voices == null ? (
                  <p className="text-xs text-amber-400">The voice service didn't answer, so voices can't be listed. Try again in a moment.</p>
                ) : voices.length === 0 ? (
                  <p className="text-xs text-amber-400">No stock voices are available on the voice account.</p>
                ) : (
                  <>
                    <Select value={form.voiceId} onValueChange={set("voiceId")}>
                      <SelectTrigger id="g-voice"><SelectValue placeholder="Choose a voice" /></SelectTrigger>
                      <SelectContent>{voices.map((v) => <SelectItem key={v.id} value={v.id}>{v.name}{v.description ? ` · ${v.description}` : ""}</SelectItem>)}</SelectContent>
                    </Select>
                    {chosenVoice?.preview_url && <audio key={chosenVoice.id} src={chosenVoice.preview_url} controls preload="none" className="h-9 w-full" aria-label={`Sample of ${chosenVoice.name}`} />}
                  </>
                )}
              </div>
            ) : isVideo ? (
              <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label>Length</Label>
                  <div className="flex gap-2" role="radiogroup" aria-label="Video length">
                    {model.durations.map((n) => (
                      <Button key={n} type="button" role="radio" aria-checked={form.count === n} variant={form.count === n ? "default" : "outline"} size="sm" onClick={() => set("count")(n)}>{n} seconds</Button>
                    ))}
                  </div>
                </div>
                <div className="space-y-2">
                  <Label htmlFor="g-ratio">Shape</Label>
                  <Select value={form.ratio} onValueChange={set("ratio")}>
                    <SelectTrigger id="g-ratio"><SelectValue /></SelectTrigger>
                    <SelectContent>{Object.entries(model.ratios).map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}</SelectContent>
                  </Select>
                </div>
              </div>
            ) : (
            <div className="space-y-2">
              <Label>How many</Label>
              <div className="flex gap-2" role="radiogroup" aria-label="How many images">
                {Array.from({ length: model.maxCount }, (_, i) => i + 1).map((n) => (
                  <Button key={n} type="button" role="radio" aria-checked={form.count === n} variant={form.count === n ? "default" : "outline"} size="sm" className="w-11" onClick={() => set("count")(n)}>{n}</Button>
                ))}
              </div>
            </div>
            )}

            {isImage && identity && (
              <CharacterPicker tenantId={tenantId} projectId={projectId} characters={characters} identity={identity} modelId={model.id} canEdit={canRun}
                value={form.characterId} onChange={(v) => setForm((f) => ({ ...f, characterId: v, confirmModelChange: false }))}
                confirmChange={form.confirmModelChange} onConfirmChange={set("confirmModelChange")} />
            )}

            {!isVoice && (<>
            <div className="space-y-2">
              <Label>{isVideo ? <>Start from an image <span className="font-normal text-muted-foreground">(optional)</span></> : <>Reference images <span className="font-normal text-muted-foreground">(optional, up to {model.maxReferences})</span></>}</Label>
              {references.length === 0 ? (
                <p className="text-xs text-muted-foreground">Upload images to this project's assets to use them as references.</p>
              ) : (
                <div className="grid grid-cols-4 gap-2 sm:grid-cols-6">
                  {references.map((r) => {
                    const on = form.references.includes(r.id);
                    return (
                      <button key={r.id} type="button" disabled={!r.usable} onClick={() => toggleRef(r.id)} aria-pressed={on}
                        title={r.usable ? r.name : `${r.name}: needs a licence that allows commercial use`}
                        className={cn("relative aspect-square overflow-hidden rounded-lg border-2 bg-secondary", on ? "border-primary" : "border-transparent", !r.usable && "cursor-not-allowed opacity-40")}>
                        {r.preview_url && <img src={r.preview_url} alt={r.name} className="h-full w-full object-cover" />}
                        {on && <CheckCircle2 className="absolute right-1 top-1 h-4 w-4 rounded-full bg-background text-primary" />}
                      </button>
                    );
                  })}
                </div>
              )}
              {references.some((r) => !r.usable) && <p className="text-xs text-muted-foreground">Faded images have no licence allowing commercial use. Set one in the <Link to="/w/$tenantId/assets" params={{ tenantId }} className="text-primary underline underline-offset-2 hover:decoration-2">asset library</Link>.</p>}
            </div>

            <div className="space-y-3 rounded-lg border border-border p-3">
              <div className="flex items-center justify-between gap-3">
                <Label htmlFor="g-person" className="flex items-center gap-2 font-normal"><UserRound className="h-4 w-4" /> Shows a real, identifiable person</Label>
                <Switch id="g-person" checked={form.person} onCheckedChange={set("person")} />
              </div>
              {form.person && (consents.length ? (
                <Select value={form.consentId} onValueChange={set("consentId")}>
                  <SelectTrigger aria-label="Whose consent covers this"><SelectValue placeholder="Choose whose consent covers this" /></SelectTrigger>
                  <SelectContent>{consents.map((c) => <SelectItem key={c.id} value={c.id}>{c.subject_name}{c.expires_at ? ` (until ${formatDate(c.expires_at)})` : ""}</SelectItem>)}</SelectContent>
                </Select>
              ) : (
                <p className="text-xs text-amber-400">No one has active consent for AI-generated images of them. <Link to="/w/$tenantId/rights" params={{ tenantId }} className="text-primary underline underline-offset-2 hover:decoration-2">Record consent</Link> first.</p>
              ))}
            </div>
            </>)}
          </fieldset>

          {!pending && !approve.isPending && (
            <Button className="mt-5 w-full" disabled={!canEstimate || estimate.isPending} onClick={() => estimate.mutate()}>
              {estimate.isPending ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Coins className="mr-1 h-4 w-4" />}
              {worstCase != null ? `Get price (up to ${credits(worstCase)})` : "Get price"}
            </Button>
          )}
        </div>

        {pending && !approve.isPending && (
          <div className="rounded-2xl border border-primary/40 bg-primary/5 p-5" role="region" aria-label="Approve this job">
            <h3 className="font-medium">Approve this job?</h3>
            <dl className="mt-3 grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
              <div><dt className="text-xs text-muted-foreground">Costs up to</dt><dd className="text-lg font-semibold">{credits(pending.estimated_credits)}</dd></div>
              <div><dt className="text-xs text-muted-foreground">Your balance</dt><dd className="text-lg font-semibold">{balance ? credits(balance.available) : "—"}</dd></div>
              {balance && <div><dt className="text-xs text-muted-foreground">After, at most</dt><dd className="text-lg font-semibold">{credits(Math.max(0, balance.available - pending.estimated_credits))}</dd></div>}
            </dl>
            {pending.preset_text && <p className="mt-3 text-xs text-muted-foreground">Includes the {pending.preset_label} preset: {pending.preset_text}</p>}
            {pending.brand_style && <p className="mt-3 text-xs text-muted-foreground">Includes the brand style: {pending.brand_style}</p>}
            {pending.identity && <IdentityPriceNote identity={pending.identity} className="mt-3" />}
            <p className="mt-3 text-xs text-muted-foreground">{isVoice ? `You're charged only if the voice-over is delivered. It's priced by script length: ${units} × 100 characters.` : isVideo ? "You're charged only if the video is delivered. Videos take a few minutes; you can leave this page while it's made." : "You're charged only for images that are delivered."} If the service fails or refuses the request, you aren't charged.</p>
            {balance && balance.available < pending.estimated_credits && (
              <p className="mt-2 text-sm text-amber-400">Your balance is too low for this job. <Link to="/w/$tenantId/credits" params={{ tenantId }} className="text-primary underline underline-offset-2 hover:decoration-2">Add credits</Link> or {isVoice ? "shorten the script" : isVideo ? "make a shorter video" : "make fewer images"}.</p>
            )}
            <div className="mt-4 flex flex-wrap gap-2">
              <Button disabled={approve.isPending || (balance && balance.available < pending.estimated_credits)} onClick={() => approve.mutate()}><Sparkles className="mr-1 h-4 w-4" /> Approve and generate</Button>
              <Button variant="ghost" disabled={decline.isPending} onClick={() => decline.mutate()}>Cancel</Button>
            </div>
          </div>
        )}

        {approve.isPending && (
          <div className="flex items-center gap-3 rounded-2xl border border-border bg-card p-5 text-sm" role="status">
            <Loader2 className="h-5 w-5 animate-spin text-primary" />
            <div><p className="font-medium">{isVoice ? "Recording your voice-over…" : isVideo ? "Sending your video job…" : "Generating…"}</p><p className="text-muted-foreground">{isVideo ? "This takes a few seconds." : isVoice ? "This usually takes a few seconds. Keep this page open." : "This usually takes under a minute. Keep this page open."} If it doesn't finish, the held credits are released and you aren't charged.</p></div>
          </div>
        )}

        {result && <ResultCard tenantId={tenantId} generation={history.data?.generations.find((g) => g.id === result.id) ?? result} outputsById={outputsById} />}
      </section>

      <section className="lg:col-span-2">
        <div className="mb-3 flex items-center justify-between gap-2">
          <h2 className="text-sm font-medium text-muted-foreground">History</h2>
          {compared.length > 0 && (
            <div className="flex items-center gap-2">
              <Button type="button" size="sm" variant="ghost" onClick={() => setCompareIds([])}>Clear</Button>
              <Button type="button" size="sm" disabled={compared.length < 2} onClick={() => setComparing(true)}>
                <Columns2 className="mr-1 h-4 w-4" aria-hidden="true" />Compare {compared.length}
              </Button>
            </div>
          )}
        </div>
        {(history.data?.generations ?? []).filter(comparable).length > 1 && compared.length < 2 && <p className="mb-3 text-xs text-muted-foreground">Tick 2 to {COMPARE_MAX} image jobs to compare them side by side.</p>}
        {history.isPending ? <Loading /> : history.error ? <ErrorState error={history.error} onRetry={history.refetch} /> : history.data.generations.length === 0 ? (
          <EmptyState icon={Sparkles} title="Nothing generated yet" description="Generated images are saved to this project's assets, with the prompt and model recorded." />
        ) : (
          <ul className="space-y-3">
            {history.data.generations.map((g) => (
              <li key={g.id} className="rounded-xl border border-border bg-card p-3 text-sm">
                <div className="flex items-start justify-between gap-2">
                  {comparable(g) && (
                    <Checkbox className="mt-0.5" checked={compareIds.includes(g.id)} onCheckedChange={() => toggleCompare(g.id)}
                      disabled={!compareIds.includes(g.id) && compareIds.length >= COMPARE_MAX} aria-label={`Compare: ${g.prompt.slice(0, 60)}`} />
                  )}
                  <p className="line-clamp-2 flex-1">{g.prompt}</p>
                  <Badge className={cn("shrink-0", STATE_STYLE[g.state] ?? "bg-secondary text-muted-foreground hover:bg-secondary")}>{JOB_STATES[g.state] ?? g.state}</Badge>
                </div>
                <p className="mt-1 text-xs text-muted-foreground">
                  {formatDate(g.created_date)} · {g.charged_credits != null ? `${credits(g.charged_credits)} charged` : `quoted ${credits(g.estimated_credits)}`} · {g.requested_by}{g.voice_name ? ` · voice: ${g.voice_name}` : ""}{g.preset_label ? ` · ${g.preset_label}` : ""}
                </p>
                {g.output_asset_ids.length > 0 && (
                  <div className="mt-2 flex gap-1.5">
                    {g.output_asset_ids.map((oid) => outputsById.get(oid)?.preview_url && <Thumb key={oid} output={outputsById.get(oid)} className="h-12 w-12 rounded-md object-cover" />)}
                  </div>
                )}
                {g.kind === "video" && g.state === "running" && <p className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground"><Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" /> Making your video. This page checks every few seconds.</p>}
                {g.identity_summary && <IdentityLine tenantId={tenantId} summary={g.identity_summary} />}
                {g.error_message && <p className="mt-1 text-xs text-amber-400">{g.error_message}</p>}
              </li>
            ))}
          </ul>
        )}
      </section>
      <CompareDialog tenantId={tenantId} generations={compared} outputsById={outputsById} open={comparing && compared.length >= 2} onOpenChange={setComparing} />
    </div>
  );
}

function Thumb({ output, className }) {
  if (output.type === "audio") return <span className={cn(className, "flex items-center justify-center bg-secondary")} title={output.name}><Mic className="h-5 w-5 text-primary" aria-label={output.name} /></span>;
  return output.type === "video"
    ? <video src={output.preview_url} className={className} muted playsInline preload="metadata" aria-label={output.name} />
    : <img src={output.preview_url} alt={output.name} className={className} />;
}

function ResultCard({ tenantId, generation: g, outputsById }) {
  const model = getModel(g.model_id);
  const imgs = g.output_asset_ids.map((oid) => outputsById.get(oid)).filter(Boolean);
  if (g.kind === "video" && g.state === "running") {
    return (
      <div className="flex items-center gap-3 rounded-2xl border border-border bg-card p-5 text-sm" role="status">
        <Loader2 className="h-5 w-5 animate-spin text-primary" aria-hidden="true" />
        <div><p className="font-medium">Making your video</p><p className="text-muted-foreground">This usually takes a few minutes. You can leave this page: the video is saved to this project's assets when it's ready, and you're charged only if it's delivered.</p></div>
      </div>
    );
  }
  return (
    <div className="rounded-2xl border border-border bg-card p-5">
      <div className="flex items-center justify-between gap-2">
        <h3 className="font-medium">{JOB_STATES[g.state]}</h3>
        <span className="text-sm text-muted-foreground">{credits(g.charged_credits)} charged</span>
      </div>
      {g.error_message && <p className="mt-1 text-sm text-amber-400">{g.error_message}</p>}
      {g.identity_summary && <IdentityLine tenantId={tenantId} summary={g.identity_summary} />}
      {imgs.length > 0 && (
        <div className="mt-4 grid grid-cols-2 gap-3">
          {imgs.map((o) => o.preview_url && (o.type === "audio"
            ? <audio key={o.id} src={o.preview_url} controls className="col-span-2 w-full" aria-label={o.name} />
            : o.type === "video"
            ? <video key={o.id} src={o.preview_url} controls playsInline className="col-span-2 w-full rounded-lg" aria-label={o.name} />
            : (
              <figure key={o.id} className="space-y-2">
                <img src={o.preview_url} alt={o.name} className="aspect-square w-full rounded-lg object-cover" />
                <ExportMenu tenantId={tenantId} output={o} model={model} className="w-full" />
              </figure>
            )))}
        </div>
      )}
      {g.output_asset_ids.length > 0 && <p className="mt-3 text-xs text-muted-foreground">Saved to this project's assets. The model's commercial-use terms aren't confirmed yet, so these have no licence recorded.</p>}
    </div>
  );
}

function IdentityLine({ tenantId, summary: s }) {
  return (
    <p className="mt-1 text-xs text-muted-foreground">
      Identity: {s.passed} within the drift limit{s.review ? ` · ${s.review} need${s.review === 1 ? "s" : ""} review` : ""}{s.corrections ? ` · ${s.corrections} correction${s.corrections === 1 ? "" : "s"} made` : ""}.
      {s.review > 0 && <> <Link to="/w/$tenantId/characters" params={{ tenantId }} className="text-primary underline underline-offset-2 hover:decoration-2">Review</Link></>}
    </p>
  );
}

function Notice({ tone, children }) {
  return (
    <div className={cn("flex gap-3 rounded-xl border p-3 text-sm", tone === "warn" ? "border-amber-500/40 bg-amber-500/10" : "border-border bg-card")}>
      <AlertTriangle className={cn("h-4 w-4 shrink-0", tone === "warn" ? "text-amber-400" : "text-muted-foreground")} />
      <p>{children}</p>
    </div>
  );
}
