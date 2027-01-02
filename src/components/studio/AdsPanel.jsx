// Ads tab: build ads from the project's images and videos, see each platform's checks live, and
// download a ready-to-upload ad sheet per platform once everything passes. No credits are used.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { AlertTriangle, BadgeCheck, CheckCircle2, Download, Film, Loader2, Megaphone, Plus, Sparkles, Trash2, XCircle } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { GoogleSend } from "@/components/studio/GoogleSend";
import { TikTokUpload } from "@/components/studio/TikTokUpload";
import { MetaSend } from "@/components/studio/MetaSend";
import { EmptyState, ErrorState, Loading, formatDate, friendlyError } from "@/components/studio/parts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { AdApproval, AdEvidence, WriteVariants, evidenceFor } from "@/components/studio/AdStudioParts";
import { AD_FIELDS, AD_LIMITS, AD_PLATFORMS, CTAS, checkAd, platformSpec, shapeLabel, shapeOf } from "@/lib/ad-specs";
import { deleteAd, downloadAdSheet, saveAd } from "@/lib/ad-fns";
import { adsQuery } from "@/lib/studio-queries";
import { cn } from "@/lib/utils";

const blank = (businessName) => ({
  name: "", platforms: ["meta"], primary_text: "", headline: "", long_headline: "", description: "",
  business_name: (businessName ?? "").slice(0, 25), cta: "learn_more", destination_url: "https://", asset_ids: [],
  style: "social", product_id: null, claim_ids: [], testimonial_ids: [], approval: null,
});
const FIELD_ROWS = { primary_text: 3, description: 2 };
const len = (s) => [...String(s ?? "").trim()].length;

/** The limits the chosen platforms set on one field, e.g. "Meta 40 · Google Ads 30 (max)". */
function fieldLimits(field, platforms, presets) {
  return platforms.map((p) => {
    const rule = platformSpec(p, presets).fields[field];
    if (!rule) return null;
    return { platform: AD_PLATFORMS[p].short, limit: rule.max ?? rule.advise, hard: Boolean(rule.max) };
  }).filter(Boolean);
}

function saveCsv(filename, csv) {
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function AdsPanel({ tenantId, projectId }) {
  const query = useQuery(adsQuery(tenantId, projectId));
  const [editing, setEditing] = useState(null); // null: list; "new" or an ad id

  if (query.isPending) return <Loading label="Loading ads…" />;
  if (query.isError) return <ErrorState error={query.error} onRetry={query.refetch} />;
  const d = query.data;
  const { ads, creatives, bannedTerms, businessName, canEdit } = d;

  if (editing) {
    const ad = editing === "new" ? null : ads.find((a) => a.id === editing);
    return (
      <AdEditor key={editing} tenantId={tenantId} projectId={projectId} ad={ad} creatives={creatives} bannedTerms={bannedTerms}
        businessName={businessName} canEdit={canEdit} d={d} onDone={() => setEditing(null)} onSaved={(id) => setEditing(id)} />
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-medium">Ads</h2>
          <p className="text-sm text-muted-foreground">Build ads from this project's images and videos. Studio checks them against each platform's rules, then gives you an ad sheet to upload to Meta, Google Ads or TikTok. No credits are used.</p>
        </div>
        {canEdit && (
          <div className="flex flex-wrap gap-2">
            <WriteVariants tenantId={tenantId} projectId={projectId} d={d} />
            <Button onClick={() => setEditing("new")}><Plus className="h-4 w-4" />New ad</Button>
          </div>
        )}
      </div>
      {ads.length === 0 ? (
        <EmptyState icon={Megaphone} title="No ads yet" description={canEdit ? "Start one from your finished images and videos." : "Editors can build ads here."} />
      ) : (
        <ul className="space-y-2">
          {ads.map((ad) => {
            const chosen = creatives.filter((c) => ad.asset_ids.includes(c.id));
            const checks = checkAd(ad, chosen, { bannedTerms, presets: d.presets, evidence: evidenceFor(ad, d) });
            return (
              <li key={ad.id}>
                <button type="button" onClick={() => setEditing(ad.id)} className="w-full rounded-lg border border-border p-3 text-left hover:bg-secondary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="flex items-center gap-2 font-medium">
                      {ad.name}
                      {ad.source === "ai" && <Badge variant="outline"><Sparkles className="mr-1 h-3 w-3" aria-hidden="true" />AI draft</Badge>}
                      {ad.approval?.current && <Badge variant="outline" className="text-emerald-400"><BadgeCheck className="mr-1 h-3 w-3" aria-hidden="true" />Approved</Badge>}
                    </span>
                    <span className="flex flex-wrap gap-1.5">
                      {ad.platforms.map((p) => (
                        <Badge key={p} variant="secondary" className={checks[p]?.ready ? "text-emerald-400" : "text-amber-400"}>
                          {AD_PLATFORMS[p].short}: {checks[p]?.ready ? "ready" : `${checks[p]?.errors.length} to fix`}
                        </Badge>
                      ))}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {chosen.length} file{chosen.length === 1 ? "" : "s"} · saved {formatDate(ad.updated_date)}{ad.last_exported_at ? ` · sheet downloaded ${formatDate(ad.last_exported_at)}` : ""}
                  </p>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function AdEditor({ tenantId, projectId, ad, creatives, bannedTerms, businessName, canEdit, d, onDone, onSaved }) {
  const qc = useQueryClient();
  const [form, setForm] = useState(() => (ad ? { ...ad } : blank(businessName)));
  const [dirty, setDirty] = useState(!ad);
  const set = (k) => (v) => { setForm((f) => ({ ...f, [k]: v })); setDirty(true); };
  const chosen = useMemo(() => form.asset_ids.map((id) => creatives.find((c) => c.id === id)).filter(Boolean), [form.asset_ids, creatives]);
  const checks = useMemo(() => checkAd(form, chosen, { bannedTerms, presets: d.presets, evidence: evidenceFor(form, d) }), [form, chosen, bannedTerms, d]);
  const fields = Object.keys(AD_FIELDS).filter((f) => form.platforms.some((p) => AD_PLATFORMS[p].fields[f]));
  const refresh = () => qc.invalidateQueries({ queryKey: ["ws", tenantId, "project", projectId, "ads"] });

  const save = useMutation({
    mutationFn: () => saveAd({ data: { tenantId, projectId, adId: ad?.id ?? null, ad: {
      name: form.name, platforms: form.platforms, primary_text: form.primary_text, headline: form.headline, long_headline: form.long_headline,
      description: form.description, business_name: form.business_name, cta: form.cta, destination_url: form.destination_url, asset_ids: form.asset_ids,
      style: form.style ?? "social", product_id: form.product_id ?? null, claim_ids: form.claim_ids ?? [], testimonial_ids: form.testimonial_ids ?? [],
    } } }),
    onSuccess: async (r) => { await refresh(); setDirty(false); toast.success("Ad saved"); if (!ad) onSaved(r.ad.id); },
    onError: (e) => toast.error(friendlyError(e)),
  });
  const remove = useMutation({
    mutationFn: () => deleteAd({ data: { tenantId, adId: ad.id } }),
    onSuccess: async () => { await refresh(); toast.success("Ad deleted"); onDone(); },
    onError: (e) => toast.error(friendlyError(e)),
  });
  const download = useMutation({
    mutationFn: (platform) => downloadAdSheet({ data: { tenantId, adId: ad.id, platform } }),
    onSuccess: async (r) => { saveCsv(r.filename, r.csv); await refresh(); toast.success("Ad sheet downloaded"); },
    onError: (e) => toast.error(friendlyError(e)),
  });

  const togglePlatform = (p, on) => set("platforms")(on ? [...form.platforms, p] : form.platforms.filter((x) => x !== p));
  const toggleAsset = (id, on) => set("asset_ids")(on ? [...form.asset_ids, id].slice(0, AD_LIMITS.MAX_CREATIVES) : form.asset_ids.filter((x) => x !== id));
  const errorFields = new Set(Object.values(checks).flatMap((c) => c.errors.map((e) => e.field)));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Button variant="ghost" onClick={onDone}>← All ads</Button>
        {canEdit && ad && (
          <Button variant="ghost" className="text-destructive" onClick={() => remove.mutate()} disabled={remove.isPending}>
            <Trash2 className="h-4 w-4" />Delete ad
          </Button>
        )}
      </div>
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
        <fieldset disabled={!canEdit} aria-label="Ad details" className="min-w-0 space-y-5 rounded-xl border border-border p-4">
          <div className="space-y-2">
            <Label htmlFor="ad-name">Ad name</Label>
            <Input id="ad-name" maxLength={AD_LIMITS.NAME} value={form.name} onChange={(e) => set("name")(e.target.value)} placeholder="e.g. Spring serum, launch week" />
          </div>
          <div className="space-y-2">
            <p className="text-sm font-medium" id="ad-platforms">Platforms</p>
            <div className="flex flex-wrap gap-4" role="group" aria-labelledby="ad-platforms">
              {Object.entries(AD_PLATFORMS).map(([p, spec]) => (
                <label key={p} className="flex items-center gap-2 text-sm">
                  <Checkbox checked={form.platforms.includes(p)} onCheckedChange={(on) => togglePlatform(p, Boolean(on))} />{spec.label}
                </label>
              ))}
            </div>
          </div>
          {fields.map((f) => {
            const limits = fieldLimits(f, form.platforms, d.presets);
            const n = len(form[f]);
            const Field = FIELD_ROWS[f] ? Textarea : Input;
            return (
              <div key={f} className="space-y-1.5">
                <Label htmlFor={`ad-${f}`}>{AD_FIELDS[f]}</Label>
                <Field id={`ad-${f}`} rows={FIELD_ROWS[f]} value={form[f]} onChange={(e) => set(f)(e.target.value)}
                  maxLength={f === "primary_text" ? AD_LIMITS.PRIMARY : AD_LIMITS.HEADLINE} aria-invalid={errorFields.has(f) || undefined} />
                <p className="flex flex-wrap gap-x-3 text-xs text-muted-foreground">
                  <span>{n} characters</span>
                  {limits.map((l) => (
                    <span key={l.platform} className={cn(n > l.limit && (l.hard ? "text-destructive" : "text-amber-400"))}>
                      {l.platform}: {l.hard ? `up to ${l.limit}` : `cut off after ${l.limit}`}
                    </span>
                  ))}
                </p>
              </div>
            );
          })}
          <div className="grid gap-4 sm:grid-cols-[12rem_minmax(0,1fr)]">
            <div className="space-y-2">
              <Label htmlFor="ad-cta">Call to action</Label>
              <Select value={form.cta ?? ""} onValueChange={set("cta")}>
                <SelectTrigger id="ad-cta"><SelectValue placeholder="Choose" /></SelectTrigger>
                <SelectContent>{Object.entries(CTAS).map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="ad-url">Destination web address</Label>
              <Input id="ad-url" type="url" inputMode="url" maxLength={AD_LIMITS.URL} value={form.destination_url} onChange={(e) => set("destination_url")(e.target.value)} aria-invalid={errorFields.has("destination_url") || undefined} />
            </div>
          </div>
          <AdEvidence tenantId={tenantId} d={d} form={form} set={set} generated={chosen.some((c) => c.generated)} />
          <div className="space-y-2">
            <p className="text-sm font-medium">Images and videos <span className="font-normal text-muted-foreground">(up to {AD_LIMITS.MAX_CREATIVES})</span></p>
            {creatives.length === 0 ? (
              <p className="text-sm text-muted-foreground">This project has no finished images or videos yet. Make some in the Create tab or upload them in Assets.</p>
            ) : (
              <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {creatives.map((c) => {
                  const on = form.asset_ids.includes(c.id);
                  const shape = shapeOf(c);
                  return (
                    <li key={c.id}>
                      <label className={cn("flex h-full cursor-pointer flex-col gap-1.5 rounded-lg border p-2 text-xs", on ? "border-primary bg-primary/10" : "border-border")}>
                        <span className="flex items-center gap-2">
                          <Checkbox checked={on} onCheckedChange={(v) => toggleAsset(c.id, Boolean(v))} aria-label={`Use ${c.name}`} />
                          <span className="truncate font-medium">{c.name}</span>
                        </span>
                        {c.preview_url && (c.type === "video"
                          ? <video src={c.preview_url} muted playsInline preload="metadata" className="aspect-square w-full rounded object-cover" aria-label={c.name} />
                          : <img src={c.preview_url} alt="" className="aspect-square w-full rounded object-cover" />)}
                        <span className="text-muted-foreground">
                          {c.type === "video" ? <Film className="mr-1 inline h-3 w-3" aria-hidden="true" /> : null}
                          {shape ? shapeLabel(shape) : c.width ? `${c.width}×${c.height}` : "Size unknown"}{c.duration_seconds ? ` · ${Math.round(c.duration_seconds)} s` : ""}
                        </span>
                        {!c.rights.ok && <span className="text-amber-400">Can't be used in ads: {c.rights.reason}</span>}
                      </label>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
          {canEdit && (
            <div className="flex flex-wrap items-center gap-3">
              <Button onClick={() => save.mutate()} disabled={save.isPending || !form.name.trim() || !dirty}>
                {save.isPending && <Loader2 className="h-4 w-4 animate-spin" />}{ad ? "Save changes" : "Save ad"}
              </Button>
              {dirty && ad && <span className="text-xs text-muted-foreground">Unsaved changes. Save before downloading.</span>}
            </div>
          )}
        </fieldset>

        <aside className="space-y-3" aria-label="Platform checks">
          <AdApproval tenantId={tenantId} projectId={projectId} d={d} ad={ad} form={form} chosen={chosen} dirty={dirty} onApproval={(a) => setForm((f) => ({ ...f, approval: a }))} />
          {form.platforms.length === 0 && <p className="text-sm text-muted-foreground">Choose at least one platform.</p>}
          {form.platforms.map((p) => {
            const c = checks[p];
            return (
              <section key={p} className="space-y-2 rounded-xl border border-border p-3" aria-labelledby={`chk-${p}`}>
                <h3 id={`chk-${p}`} className="flex items-center gap-2 text-sm font-medium">
                  {c.ready ? <CheckCircle2 className="h-4 w-4 text-emerald-400" aria-hidden="true" /> : <XCircle className="h-4 w-4 text-destructive" aria-hidden="true" />}
                  {AD_PLATFORMS[p].label}: {c.ready ? "ready" : `${c.errors.length} to fix`}
                </h3>
                {c.errors.length > 0 && <ul className="space-y-1 text-xs text-destructive">{c.errors.map((e, i) => <li key={i}>{e.message}</li>)}</ul>}
                {c.warnings.length > 0 && (
                  <ul className="space-y-1 text-xs text-amber-400">
                    {c.warnings.map((w, i) => <li key={i} className="flex gap-1"><AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" aria-hidden="true" />{w.message}</li>)}
                  </ul>
                )}
                <ul className="space-y-0.5 text-xs text-muted-foreground">
                  {c.placements.map((pl) => <li key={pl.id}>{pl.label}: {pl.assets.length ? `${pl.assets.length} file${pl.assets.length === 1 ? "" : "s"}` : "none"}</li>)}
                </ul>
                {canEdit && (
                  <Button size="sm" variant="secondary" className="w-full" disabled={!ad || dirty || !c.ready || download.isPending}
                    onClick={() => download.mutate(p)}>
                    <Download className="h-4 w-4" />Download {AD_PLATFORMS[p].short} ad sheet
                  </Button>
                )}
                {p === "meta" && <MetaSend tenantId={tenantId} ad={ad} ready={c.ready} dirty={dirty} hasFile={c.placements.some((pl) => pl.assets.length > 0)} />}
                {p === "google" && <GoogleSend tenantId={tenantId} ad={ad} ready={c.ready} dirty={dirty} hasFile={c.placements.every((pl) => pl.assets.length > 0)} />}
                {p === "tiktok" && <TikTokUpload tenantId={tenantId} ad={ad} ready={c.ready} dirty={dirty} hasFile={c.placements.some((pl) => pl.assets.length > 0)} creatives={creatives} businessName={businessName} />}
              </section>
            );
          })}
          <p className="text-xs text-muted-foreground">
            An ad sheet is a spreadsheet with the copy, call to action, web address and files for each placement, to enter in the platform's ads manager. File links in it work for 24 hours. Meta and Google Ads ads can also be sent straight to a connected account, paused. For TikTok, Studio can upload the videos and the name and picture shown to your ad account, to finish in TikTok Ads Manager.
          </p>
        </aside>
      </div>
    </div>
  );
}
