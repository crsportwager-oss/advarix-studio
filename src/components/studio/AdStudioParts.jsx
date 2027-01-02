// Advertising studio parts for the Ads tab (Section 25): the kind of ad and its evidence (product, approved
// claims, real testimonials), brand approval with claim review, and the AI copywriter for variants.
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { BadgeCheck, Loader2, ShieldAlert, Sparkles } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { friendlyError, formatDate } from "@/components/studio/parts";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { AD_STYLES, AI_LABEL, adFingerprint, adText, findClaims, hasAiLabel, testimonialRequestProblem } from "@/lib/ad-claims";
import { ADCOPY_LIMITS } from "@/lib/ad-copy";
import { approveAdVariants, estimateAdVariants } from "@/lib/ad-copy-fns";
import { approveAd } from "@/lib/ad-fns";
import { AD_PLATFORMS, CTAS, checkAd } from "@/lib/ad-specs";
import { cancelGeneration } from "@/lib/job-fns";

const NO_PRODUCT = "__none";

/** The evidence the ad checks need, from the Ads tab's data. */
export function evidenceFor(ad, d, extra = {}) {
  return {
    claims: (ad.claim_ids ?? []).map((id) => d.claims.find((c) => c.id === id) ?? null),
    testimonials: (ad.testimonial_ids ?? []).map((id) => d.testimonials.find((t) => t.id === id) ?? null),
    product: d.products.find((p) => p.id === ad.product_id) ?? null,
    brandId: d.brandId,
    ...extra,
  };
}

const ProductsLink = ({ tenantId, children }) => <Link to="/w/$tenantId/products" params={{ tenantId }} className="text-primary underline-offset-2 hover:underline">{children}</Link>;

/** Kind of ad, product, approved claims and real testimonials, with buttons to use their exact words. */
export function AdEvidence({ tenantId, d, form, set, generated }) {
  const toggle = (k, id, on) => set(k)(on ? [...new Set([...(form[k] ?? []), id])] : (form[k] ?? []).filter((x) => x !== id));
  const append = (text) => set("primary_text")(`${String(form.primary_text ?? "").trim()}${form.primary_text?.trim() ? "\n" : ""}${text}`);
  const needsLabel = form.style === "ugc" && generated && !hasAiLabel(adText(form));
  return (
    <fieldset className="space-y-3 rounded-lg border border-border p-3">
      <legend className="px-1 text-sm font-medium">Kind of ad and evidence</legend>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="ad-style">Kind of ad</Label>
          <Select value={form.style ?? "social"} onValueChange={set("style")}>
            <SelectTrigger id="ad-style"><SelectValue /></SelectTrigger>
            <SelectContent>{Object.entries(AD_STYLES).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="ad-product">Product</Label>
          <Select value={form.product_id ?? NO_PRODUCT} onValueChange={(v) => set("product_id")(v === NO_PRODUCT ? null : v)}>
            <SelectTrigger id="ad-product"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value={NO_PRODUCT}>No product</SelectItem>
              {d.products.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}{p.price != null ? ` · ${p.price} ${p.currency ?? ""}` : ""}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
      </div>
      {!d.brandId ? (
        <p className="text-xs text-muted-foreground">Give this project a brand kit to use products, approved claims and testimonials.</p>
      ) : (
        <>
          <div className="space-y-1.5">
            <p className="text-xs font-medium">Approved claims <span className="font-normal text-muted-foreground">· every price, result, ranking, rating, health or money claim in the copy needs one, word for word</span></p>
            {d.claims.length === 0 ? <p className="text-xs text-muted-foreground">None yet. <ProductsLink tenantId={tenantId}>Approve claims with evidence in Products</ProductsLink>.</p> : (
              <ul className="space-y-1">
                {d.claims.map((c) => (
                  <li key={c.id} className="flex items-start justify-between gap-2 text-xs">
                    <label className="flex items-start gap-2">
                      <Checkbox disabled={!c.usable} checked={(form.claim_ids ?? []).includes(c.id)} onCheckedChange={(v) => toggle("claim_ids", c.id, Boolean(v))} aria-label={`Link claim: ${c.claim_text}`} />
                      <span className={c.usable ? "" : "text-muted-foreground line-through"}>{c.claim_text}</span>
                    </label>
                    {c.usable && <Button type="button" variant="ghost" size="sm" className="h-6 px-2 text-xs" onClick={() => { append(c.claim_text); toggle("claim_ids", c.id, true); }}>Insert</Button>}
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div className="space-y-1.5">
            <p className="text-xs font-medium">Real testimonials <span className="font-normal text-muted-foreground">· Studio never writes them; use a recorded one's exact words</span></p>
            {d.testimonials.filter((t) => t.usable).length === 0 ? <p className="text-xs text-muted-foreground">None recorded. <ProductsLink tenantId={tenantId}>Record real testimonials in Products</ProductsLink>, with evidence and the customer's permission.</p> : (
              <ul className="space-y-1">
                {d.testimonials.filter((t) => t.usable).map((t) => (
                  <li key={t.id} className="flex items-start justify-between gap-2 text-xs">
                    <label className="flex items-start gap-2">
                      <Checkbox checked={(form.testimonial_ids ?? []).includes(t.id)} onCheckedChange={(v) => toggle("testimonial_ids", t.id, Boolean(v))} aria-label={`Link testimonial from ${t.attribution}`} />
                      <span>“{t.quote}” — {t.attribution}</span>
                    </label>
                    <Button type="button" variant="ghost" size="sm" className="h-6 px-2 text-xs" onClick={() => { append(`“${t.quote}” — ${t.attribution}`); toggle("testimonial_ids", t.id, true); }}>Insert</Button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </>
      )}
      {needsLabel && (
        <p className="flex flex-wrap items-center gap-2 text-xs text-amber-400">
          UGC-style with AI-generated images or video: the copy must say so.
          <Button type="button" variant="outline" size="sm" className="h-6 px-2 text-xs" onClick={() => append(AI_LABEL)}>Add “{AI_LABEL}”</Button>
        </p>
      )}
    </fieldset>
  );
}

/** Brand approval: what's left to fix, claims to review, approve or withdraw. */
export function AdApproval({ tenantId, projectId, d, ad, form, chosen, dirty, onApproval }) {
  const qc = useQueryClient();
  const [reviewed, setReviewed] = useState([]);
  const [note, setNote] = useState("");
  const evidence = evidenceFor(form, d, { checkApproval: false });
  const pre = checkAd(form, chosen, { bannedTerms: d.bannedTerms, presets: d.presets, evidence });
  const blockers = [...new Set(Object.values(pre).flatMap((c) => c.errors.filter((e) => e.code !== "CLAIM_UNSUPPORTED").map((e) => e.message)))];
  const okClaims = evidence.claims.filter((c) => c?.usable && c.brand_id === d.brandId);
  const flagged = [...new Set(findClaims(adText(form), { claims: okClaims, product: evidence.product }).map((c) => c.phrase))];
  const current = form.approval?.at && form.approval.fingerprint === adFingerprint(form);
  const mutate = useMutation({
    mutationFn: (decision) => approveAd({ data: { tenantId, adId: ad.id, decision, reviewedClaims: reviewed, note } }),
    onSuccess: async (r, decision) => {
      onApproval?.(r.ad.approval);
      await qc.invalidateQueries({ queryKey: ["ws", tenantId, "project", projectId, "ads"] });
      toast.success(decision === "approve" ? "Approved. It can be exported or sent now." : "Approval withdrawn.");
    },
    onError: (e) => toast.error(friendlyError(e)),
  });
  return (
    <section aria-labelledby="approval-h" className="space-y-2 rounded-xl border border-border p-3">
      <h3 id="approval-h" className="flex items-center gap-2 text-sm font-medium">
        {current ? <BadgeCheck className="h-4 w-4 text-emerald-400" aria-hidden="true" /> : <ShieldAlert className="h-4 w-4 text-amber-400" aria-hidden="true" />}
        Brand approval: {current ? `approved ${formatDate(form.approval.at)}` : form.approval?.at ? "the ad changed since it was approved" : "not approved yet"}
      </h3>
      {flagged.length > 0 && (
        <div className="space-y-1 text-xs">
          <p className="font-medium text-amber-400">Claims without evidence ({flagged.length}), flagged for review:</p>
          <ul className="space-y-1">
            {flagged.map((p) => (
              <li key={p}>
                {d.canApprove && ad && !dirty && !current ? (
                  <label className="flex items-start gap-2">
                    <Checkbox checked={reviewed.includes(p)} onCheckedChange={(v) => setReviewed((r) => (v ? [...r, p] : r.filter((x) => x !== p)))} aria-label={`I've reviewed the claim "${p}"`} />
                    <span>“{p}”: I've checked this is true and can be shown</span>
                  </label>
                ) : <span>“{p}”</span>}
              </li>
            ))}
          </ul>
          <p className="text-muted-foreground">Better: link an approved claim with these exact words, so the evidence travels with the ad.</p>
        </div>
      )}
      {blockers.length > 0 && !current && <p className="text-xs text-muted-foreground">Fix the other checks below before it can be approved.</p>}
      {d.canApprove && ad && !dirty && (current ? (
        <Button size="sm" variant="ghost" disabled={mutate.isPending} onClick={() => mutate.mutate("withdraw")}>Withdraw approval</Button>
      ) : (
        <div className="space-y-2">
          <Input aria-label="Approval note" placeholder="Note (optional)" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
          <Button size="sm" className="w-full" disabled={mutate.isPending || blockers.length > 0 || flagged.some((p) => !reviewed.includes(p)) || !form.platforms.length} onClick={() => mutate.mutate("approve")}>
            <BadgeCheck className="h-4 w-4" />Approve this version
          </Button>
        </div>
      ))}
      {!d.canApprove && !current && <p className="text-xs text-muted-foreground">An owner, admin or reviewer approves ads for the brand.</p>}
      {d.canApprove && (dirty || !ad) && <p className="text-xs text-muted-foreground">Save the ad to approve it.</p>}
    </section>
  );
}

/** The AI copywriter: campaign variants from the product, with refusal of made-up testimonials. */
export function WriteVariants({ tenantId, projectId, d }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ product_id: "", style: "social", count: 3, platforms: ["meta"], cta: "shop_now", claim_ids: [], testimonial_ids: [], instructions: "" });
  const [key, setKey] = useState(() => crypto.randomUUID());
  const [job, setJob] = useState(null);
  const [error, setError] = useState(null);
  const set = (k) => (v) => { setForm((f) => ({ ...f, [k]: v })); setJob(null); setError(null); };
  const toggle = (k, id) => set(k)(form[k].includes(id) ? form[k].filter((x) => x !== id) : [...form[k], id]);
  const local = testimonialRequestProblem(form.instructions, form.testimonial_ids.length);
  const reset = () => { setJob(null); setError(null); setKey(crypto.randomUUID()); };
  const estimate = useMutation({
    mutationFn: () => estimateAdVariants({ data: { tenantId, projectId, idempotencyKey: key, request: { ...form, count: Number(form.count) } } }),
    onSuccess: (r) => setJob(r.job),
    onError: (e) => { setError(friendlyError(e)); setKey(crypto.randomUUID()); },
  });
  const approve = useMutation({
    mutationFn: () => approveAdVariants({ data: { tenantId, generationId: job.id } }),
    onSuccess: async (r) => {
      await qc.invalidateQueries({ queryKey: ["ws", tenantId, "project", projectId, "ads"] });
      if (r.job.ad_ids.length) { toast.success(`${r.job.ad_ids.length} draft ad${r.job.ad_ids.length === 1 ? "" : "s"} written. Each needs its checks and brand approval.`); setOpen(false); reset(); }
      else setError(r.job.error_message ?? "Nothing was written. You weren't charged.");
    },
    onError: (e) => setError(friendlyError(e)),
  });
  const cancel = useMutation({ mutationFn: () => cancelGeneration({ data: { tenantId, generationId: job.id } }), onSettled: reset });
  return (
    <Dialog open={open} onOpenChange={(o) => { setOpen(o); if (!o && job?.state === "estimated") cancel.mutate(); }}>
      <DialogTrigger asChild><Button variant="outline"><Sparkles className="h-4 w-4" />Write variants</Button></DialogTrigger>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Write ad variants</DialogTitle>
          <DialogDescription>The AI copywriter uses only your product data, approved claims and real testimonials. Each variant is saved as a draft that needs its checks and brand approval.</DialogDescription>
        </DialogHeader>
        {!d.brandId ? <p className="text-sm text-muted-foreground">Give this project a brand kit first.</p> : (
          <div className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="wv-product">Product</Label>
                <Select value={form.product_id} onValueChange={set("product_id")}>
                  <SelectTrigger id="wv-product"><SelectValue placeholder={d.products.length ? "Choose a product" : "No products yet"} /></SelectTrigger>
                  <SelectContent>{d.products.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5"><Label htmlFor="wv-count">Variants</Label><Input id="wv-count" type="number" min={1} max={ADCOPY_LIMITS.variants} value={form.count} onChange={(e) => set("count")(e.target.value)} /></div>
              <div className="space-y-1.5">
                <Label htmlFor="wv-style">Kind of ad</Label>
                <Select value={form.style} onValueChange={set("style")}>
                  <SelectTrigger id="wv-style"><SelectValue /></SelectTrigger>
                  <SelectContent>{Object.entries(AD_STYLES).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5 sm:col-span-2">
                <Label htmlFor="wv-cta">Call to action</Label>
                <Select value={form.cta} onValueChange={set("cta")}>
                  <SelectTrigger id="wv-cta"><SelectValue /></SelectTrigger>
                  <SelectContent>{Object.entries(CTAS).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}</SelectContent>
                </Select>
              </div>
            </div>
            <fieldset className="flex flex-wrap gap-4 text-sm">
              <legend className="mb-1 text-sm font-medium">Platforms</legend>
              {Object.entries(AD_PLATFORMS).map(([p, s]) => <label key={p} className="flex items-center gap-2"><Checkbox checked={form.platforms.includes(p)} onCheckedChange={() => toggle("platforms", p)} />{s.short}</label>)}
            </fieldset>
            {d.claims.some((c) => c.usable) && (
              <fieldset className="space-y-1 text-xs">
                <legend className="mb-1 text-sm font-medium">Approved claims it may use, word for word</legend>
                {d.claims.filter((c) => c.usable).map((c) => <label key={c.id} className="flex items-start gap-2"><Checkbox checked={form.claim_ids.includes(c.id)} onCheckedChange={() => toggle("claim_ids", c.id)} aria-label={c.claim_text} />{c.claim_text}</label>)}
              </fieldset>
            )}
            {d.testimonials.some((t) => t.usable) && (
              <fieldset className="space-y-1 text-xs">
                <legend className="mb-1 text-sm font-medium">Real testimonials it may use, word for word</legend>
                {d.testimonials.filter((t) => t.usable).map((t) => <label key={t.id} className="flex items-start gap-2"><Checkbox checked={form.testimonial_ids.includes(t.id)} onCheckedChange={() => toggle("testimonial_ids", t.id)} aria-label={`Testimonial from ${t.attribution}`} />“{t.quote}” — {t.attribution}</label>)}
              </fieldset>
            )}
            <div className="space-y-1.5">
              <Label htmlFor="wv-notes">Notes for the copywriter</Label>
              <Textarea id="wv-notes" rows={3} maxLength={ADCOPY_LIMITS.instructions} value={form.instructions} onChange={(e) => set("instructions")(e.target.value)} placeholder="Angle, audience, season. For example: warm, for Black History Month." />
            </div>
            {(local || error) && (
              <div role="alert" className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm">
                <p>{local?.message ?? error}</p>
                {(local || /testimonial/i.test(error ?? "")) && <p className="mt-1"><ProductsLink tenantId={tenantId}>Record real testimonials in Products</ProductsLink></p>}
              </div>
            )}
            {job?.state === "estimated" && <p className="text-sm" role="status">Writing {job.count} variant{job.count === 1 ? "" : "s"} costs up to {job.estimated_credits} credits. You're charged only for variants written.</p>}
          </div>
        )}
        <DialogFooter>
          {job?.state === "estimated" ? (
            <>
              <Button variant="ghost" onClick={() => cancel.mutate()}>Cancel</Button>
              <Button disabled={approve.isPending} onClick={() => approve.mutate()}>{approve.isPending && <Loader2 className="h-4 w-4 animate-spin" />}Approve and write</Button>
            </>
          ) : (
            <Button disabled={!d.brandId || !form.product_id || Boolean(local) || estimate.isPending || !(Number(form.count) >= 1 && Number(form.count) <= ADCOPY_LIMITS.variants)} onClick={() => estimate.mutate()}>
              {estimate.isPending && <Loader2 className="h-4 w-4 animate-spin" />}Get price
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
