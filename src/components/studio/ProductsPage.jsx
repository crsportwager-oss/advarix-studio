// Products page (Section 25): the authorized facts ads are written from. Products (typed in, or read from a
// product page the workspace owns or may use), approved claims with evidence, and real testimonials with
// evidence and the customer's permission. Ads may only use these.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Globe, Loader2, MessageSquareQuote, Package, Plus, ShieldCheck, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { EvidenceUpload } from "@/components/studio/InfluencersPage";
import { EmptyState, ErrorState, Loading, PageHeader, formatDate, friendlyError } from "@/components/studio/parts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { saveApprovedClaim, withdrawApprovedClaim } from "@/lib/influencer-fns";
import { deleteProduct, importProductPage, recordTestimonial, saveProduct, withdrawTestimonial } from "@/lib/product-fns";
import { productsQuery } from "@/lib/studio-queries";

const NO_PRODUCT = "__none";

export function ProductsPage({ tenantId }) {
  const q = useQuery(productsQuery(tenantId));
  const [brandId, setBrandId] = useState(null);
  const [product, setProduct] = useState(null); // product, or {} for new
  const [claimOpen, setClaimOpen] = useState(false);
  const [testimonialOpen, setTestimonialOpen] = useState(false);
  if (q.isPending) return <Loading />;
  if (q.error) return <ErrorState error={q.error} onRetry={q.refetch} />;
  const d = q.data;
  const brand = d.brands.find((b) => b.id === brandId) ?? d.brands[0] ?? null;
  const products = brand ? d.products.filter((p) => p.brand_id === brand.id) : [];
  const claims = brand ? d.claims.filter((c) => c.brand_id === brand.id) : [];
  const testimonials = brand ? d.testimonials.filter((t) => t.brand_id === brand.id) : [];

  return (
    <>
      <PageHeader title="Products" description="The facts your ads are written from: products, claims backed by evidence, and real customers' testimonials." />
      <div className="mb-6 flex gap-3 rounded-xl border border-border bg-card p-4 text-sm">
        <ShieldCheck className="h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
        <ul className="list-disc space-y-1 pl-4">
          <li>Every price, result, ranking, rating, health or money claim in an ad must be one of these approved claims, word for word, or be flagged for a brand approver to review before the ad can be exported.</li>
          <li>Studio never writes testimonials. Ads can only quote the real ones recorded here, with evidence and the customer's permission.</li>
          <li>Product pages are read only from websites you own or are authorized to use.</li>
        </ul>
      </div>
      {d.brands.length === 0 ? (
        <EmptyState icon={Package} title="Add a brand kit first" description="Products, claims and testimonials are kept with a brand kit." />
      ) : (
        <>
          <div className="mb-4 flex flex-wrap items-end gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="brand">Brand kit</Label>
              <Select value={brand.id} onValueChange={setBrandId}>
                <SelectTrigger id="brand" className="w-64"><SelectValue /></SelectTrigger>
                <SelectContent>{d.brands.map((b) => <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>)}</SelectContent>
              </Select>
            </div>
          </div>
          <div className="grid gap-6 lg:grid-cols-3">
            <section aria-labelledby="products-h" className="rounded-xl border border-border bg-card p-4">
              <div className="mb-3 flex items-center justify-between"><h2 id="products-h" className="font-medium">Products ({products.length})</h2>{d.canEdit && <Button size="sm" variant="outline" onClick={() => setProduct({})}><Plus className="h-4 w-4" />Add</Button>}</div>
              {products.length === 0 ? <p className="text-sm text-muted-foreground">No products yet.</p> : (
                <ul className="space-y-2">
                  {products.map((p) => (
                    <li key={p.id} aria-label={p.name} className="rounded-lg border border-border p-3 text-sm">
                      <div className="flex items-start justify-between gap-2">
                        <span className="font-medium">{p.name}</span>
                        {p.price != null && <span>{p.price} {p.currency}</span>}
                      </div>
                      {p.description && <p className="mt-1 line-clamp-3 text-xs text-muted-foreground">{p.description}</p>}
                      <p className="mt-1 text-xs text-muted-foreground">{p.source === "website" ? `Read from ${p.url ? new URL(p.url).hostname : "the product page"} ${formatDate(p.imported_at)}` : "Typed in"}</p>
                      {d.canEdit && <Button variant="link" size="sm" className="h-auto p-0 text-xs" onClick={() => setProduct(p)}>Edit</Button>}
                    </li>
                  ))}
                </ul>
              )}
            </section>
            <section aria-labelledby="claims-h" className="rounded-xl border border-border bg-card p-4">
              <div className="mb-3 flex items-center justify-between"><h2 id="claims-h" className="font-medium">Approved claims ({claims.length})</h2>{d.canApproveClaims && <Button size="sm" variant="outline" onClick={() => setClaimOpen(true)}><Plus className="h-4 w-4" />Approve</Button>}</div>
              {claims.length === 0 ? <p className="text-sm text-muted-foreground">No claims yet. Owners and admins approve claims with evidence.</p> : (
                <ul className="space-y-2">{claims.map((c) => <ClaimRow key={c.id} tenantId={tenantId} claim={c} canRemove={d.canApproveClaims} />)}</ul>
              )}
            </section>
            <section aria-labelledby="testimonials-h" className="rounded-xl border border-border bg-card p-4">
              <div className="mb-3 flex items-center justify-between"><h2 id="testimonials-h" className="font-medium">Testimonials ({testimonials.filter((t) => t.status === "active").length})</h2>{d.canEdit && <Button size="sm" variant="outline" onClick={() => setTestimonialOpen(true)}><Plus className="h-4 w-4" />Record</Button>}</div>
              {testimonials.length === 0 ? <p className="text-sm text-muted-foreground">No testimonials recorded. Only real customers' words, with their permission.</p> : (
                <ul className="space-y-2">{testimonials.map((t) => <TestimonialRow key={t.id} tenantId={tenantId} t={t} canEdit={d.canEdit} />)}</ul>
              )}
            </section>
          </div>
        </>
      )}
      {product && <ProductDialog tenantId={tenantId} brand={brand} product={product} canDelete={d.canEdit} onClose={() => setProduct(null)} />}
      {claimOpen && <ClaimDialog tenantId={tenantId} brand={brand} onClose={() => setClaimOpen(false)} />}
      {testimonialOpen && <TestimonialDialog tenantId={tenantId} brand={brand} products={products} onClose={() => setTestimonialOpen(false)} />}
    </>
  );
}

function useRefresh(tenantId) {
  const qc = useQueryClient();
  return () => qc.invalidateQueries({ queryKey: ["ws", tenantId, "products"] });
}

function ClaimRow({ tenantId, claim: c, canRemove }) {
  const refresh = useRefresh(tenantId);
  const withdraw = useMutation({ mutationFn: () => withdrawApprovedClaim({ data: { tenantId, claimId: c.id } }), onSuccess: () => { toast.success("Claim withdrawn."); refresh(); }, onError: (e) => toast.error(friendlyError(e)) });
  return (
    <li className="rounded-lg border border-border p-3 text-sm">
      <p>{c.claim_text}</p>
      <p className="mt-1 text-xs text-muted-foreground">{c.evidence} evidence file{c.evidence === 1 ? "" : "s"}{c.expires_at ? ` · review by ${formatDate(c.expires_at)}` : ""}</p>
      {c.problem && <p className="mt-1 text-xs text-amber-400">{c.problem}</p>}
      {canRemove && <Button variant="link" size="sm" className="h-auto p-0 text-xs" disabled={withdraw.isPending} onClick={() => withdraw.mutate()}>Withdraw</Button>}
    </li>
  );
}

function TestimonialRow({ tenantId, t, canEdit }) {
  const refresh = useRefresh(tenantId);
  const withdraw = useMutation({ mutationFn: () => withdrawTestimonial({ data: { tenantId, testimonialId: t.id } }), onSuccess: () => { toast.success("Testimonial withdrawn. Ads using it fail their checks until it's removed."); refresh(); }, onError: (e) => toast.error(friendlyError(e)) });
  return (
    <li className="rounded-lg border border-border p-3 text-sm">
      <p className="flex gap-2"><MessageSquareQuote className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />“{t.quote}”</p>
      <p className="mt-1 text-xs text-muted-foreground">— {t.attribution}{t.source ? ` · ${t.source}` : ""} · permission confirmed {formatDate(t.permission_confirmed_at)}</p>
      {t.status === "withdrawn" ? <Badge variant="outline" className="mt-1">Withdrawn</Badge> : canEdit && <Button variant="link" size="sm" className="h-auto p-0 text-xs" disabled={withdraw.isPending} onClick={() => withdraw.mutate()}>Withdraw</Button>}
    </li>
  );
}

function ProductDialog({ tenantId, brand, product, canDelete, onClose }) {
  const refresh = useRefresh(tenantId);
  const [form, setForm] = useState({
    name: product.name ?? "", description: product.description ?? "", features: (product.features ?? []).join("\n"), price: product.price ?? "", currency: product.currency ?? "CAD",
    url: product.url ?? "", source: product.source ?? "manual",
  });
  const [importUrl, setImportUrl] = useState(product.url ?? "https://");
  const [authorized, setAuthorized] = useState(false);
  const set = (k) => (v) => setForm((f) => ({ ...f, [k]: v }));
  const read = useMutation({
    mutationFn: () => importProductPage({ data: { tenantId, url: importUrl, confirmAuthorized: true } }),
    onSuccess: ({ product: p }) => {
      setForm((f) => ({ ...f, name: p.name ?? f.name, description: p.description ?? f.description, features: p.features.length ? p.features.join("\n") : f.features, price: p.price ?? f.price, currency: p.currency ?? f.currency, url: p.url, source: "website" }));
      toast.success(p.price != null ? "Read the page. Check the details before saving." : "Read the page, but it doesn't state a price. Check the details before saving.");
    },
    onError: (e) => toast.error(friendlyError(e)),
  });
  const save = useMutation({
    mutationFn: () => saveProduct({ data: { tenantId, product: {
      ...(product.id ? { id: product.id } : {}), brand_id: brand.id, name: form.name, description: form.description,
      features: form.features.split("\n").map((s) => s.trim()).filter(Boolean).slice(0, 10), price: form.price === "" ? null : Number(form.price),
      currency: form.price === "" ? null : form.currency.toUpperCase(), url: form.url.trim() || null, source: form.source, confirmAuthorized: authorized,
    } } }),
    onSuccess: () => { toast.success("Product saved."); refresh(); onClose(); },
    onError: (e) => toast.error(friendlyError(e)),
  });
  const remove = useMutation({ mutationFn: () => deleteProduct({ data: { tenantId, productId: product.id } }), onSuccess: () => { toast.success("Product deleted."); refresh(); onClose(); }, onError: (e) => toast.error(friendlyError(e)) });
  const needsAuth = form.source === "website" && !(product.site_authorized_at && product.url === form.url);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{product.id ? `Edit ${product.name}` : `Add a product to ${brand.name}`}</DialogTitle>
          <DialogDescription>Type the facts in, or read them from the product page on your own website.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <fieldset className="space-y-2 rounded-lg border border-border p-3">
            <legend className="px-1 text-sm font-medium">Read from your product page</legend>
            <div className="flex gap-2">
              <Input aria-label="Product page address" value={importUrl} onChange={(e) => setImportUrl(e.target.value)} placeholder="https://yourshop.ca/products/…" />
              <Button type="button" variant="outline" disabled={!authorized || read.isPending || importUrl.length < 12} onClick={() => read.mutate()}>{read.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Globe className="h-4 w-4" />}Read page</Button>
            </div>
            <label className="flex items-start gap-2 text-xs">
              <Checkbox checked={authorized} onCheckedChange={(v) => setAuthorized(v === true)} aria-label="This website belongs to us, or we're authorized to use its content" />
              <span>This website belongs to us, or we're authorized to use its content.</span>
            </label>
            <p className="text-xs text-muted-foreground">Only public https pages are read; private or internal addresses are refused. Nothing is saved until you check the details and save.</p>
          </fieldset>
          <div className="space-y-1.5"><Label htmlFor="p-name">Name</Label><Input id="p-name" maxLength={120} value={form.name} onChange={(e) => set("name")(e.target.value)} /></div>
          <div className="space-y-1.5"><Label htmlFor="p-desc">Description</Label><Textarea id="p-desc" rows={3} maxLength={1000} value={form.description} onChange={(e) => set("description")(e.target.value)} /></div>
          <div className="space-y-1.5"><Label htmlFor="p-features">Facts, one per line</Label><Textarea id="p-features" rows={3} value={form.features} onChange={(e) => set("features")(e.target.value)} placeholder={"Size: 120 g\nIngredients: shea butter, coconut oil"} /></div>
          <div className="grid grid-cols-[1fr_6rem] gap-3">
            <div className="space-y-1.5"><Label htmlFor="p-price">Price (used as evidence for price claims)</Label><Input id="p-price" type="number" min={0} step="0.01" value={form.price} onChange={(e) => set("price")(e.target.value)} /></div>
            <div className="space-y-1.5"><Label htmlFor="p-cur">Currency</Label><Input id="p-cur" maxLength={3} value={form.currency} onChange={(e) => set("currency")(e.target.value.toUpperCase())} /></div>
          </div>
          {needsAuth && !authorized && <p className="text-xs text-amber-400">Confirm the website belongs to you, or that you're authorized to use it, to save what was read from it.</p>}
        </div>
        <DialogFooter className="gap-2">
          {product.id && canDelete && <Button variant="ghost" className="mr-auto text-destructive" disabled={remove.isPending} onClick={() => remove.mutate()}><Trash2 className="h-4 w-4" />Delete</Button>}
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button disabled={!form.name.trim() || save.isPending || (needsAuth && !authorized)} onClick={() => save.mutate()}>Save product</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ClaimDialog({ tenantId, brand, onClose }) {
  const refresh = useRefresh(tenantId);
  const [text, setText] = useState("");
  const [evidence, setEvidence] = useState(null);
  const [until, setUntil] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const save = useMutation({
    mutationFn: () => saveApprovedClaim({ data: { tenantId, brandId: brand.id, claimText: text, evidenceAssetIds: [evidence.id], expiresAt: until ? new Date(`${until}T23:59:59Z`).toISOString() : null } }),
    onSuccess: () => { toast.success("Claim approved."); refresh(); onClose(); },
    onError: (e) => toast.error(friendlyError(e)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader><DialogTitle>Approve a claim for {brand.name}</DialogTitle><DialogDescription>Ads can use this claim word for word. Attach the evidence that supports it.</DialogDescription></DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5"><Label htmlFor="c-text">Claim</Label><Textarea id="c-text" rows={2} maxLength={300} value={text} onChange={(e) => setText(e.target.value)} placeholder="Made with 100% cold-pressed shea butter." /></div>
          <EvidenceUpload tenantId={tenantId} value={evidence} onChange={setEvidence} label="Attach evidence" />
          <div className="space-y-1.5"><Label htmlFor="c-until">Review by (optional)</Label><Input id="c-until" type="date" value={until} onChange={(e) => setUntil(e.target.value)} /></div>
          <label className="flex items-start gap-2 text-xs"><Checkbox checked={confirmed} onCheckedChange={(v) => setConfirmed(v === true)} aria-label="I've checked that the evidence supports this claim" /><span>I've checked that the evidence supports this claim.</span></label>
        </div>
        <DialogFooter><Button variant="ghost" onClick={onClose}>Cancel</Button><Button disabled={text.trim().length < 3 || !evidence || !confirmed || save.isPending} onClick={() => save.mutate()}>Approve claim</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function TestimonialDialog({ tenantId, brand, products, onClose }) {
  const refresh = useRefresh(tenantId);
  const [form, setForm] = useState({ quote: "", attribution: "", source: "", productId: NO_PRODUCT });
  const [evidence, setEvidence] = useState(null);
  const [permission, setPermission] = useState(false);
  const set = (k) => (v) => setForm((f) => ({ ...f, [k]: v }));
  const save = useMutation({
    mutationFn: () => recordTestimonial({ data: { tenantId, brandId: brand.id, productId: form.productId === NO_PRODUCT ? null : form.productId, quote: form.quote, attribution: form.attribution, source: form.source, evidenceAssetId: evidence.id, confirmPermission: true } }),
    onSuccess: () => { toast.success("Testimonial recorded."); refresh(); onClose(); },
    onError: (e) => toast.error(friendlyError(e)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader><DialogTitle>Record a real testimonial</DialogTitle><DialogDescription>A real customer's exact words, with evidence and their permission to use them in ads.</DialogDescription></DialogHeader>
        <div className="space-y-3">
          <div className="space-y-1.5"><Label htmlFor="t-quote">Their exact words</Label><Textarea id="t-quote" rows={3} maxLength={600} value={form.quote} onChange={(e) => set("quote")(e.target.value)} /></div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5"><Label htmlFor="t-attr">How they agreed to be named</Label><Input id="t-attr" maxLength={80} value={form.attribution} onChange={(e) => set("attribution")(e.target.value)} placeholder="Sarah M., Toronto" /></div>
            <div className="space-y-1.5"><Label htmlFor="t-src">Where it came from</Label><Input id="t-src" maxLength={80} value={form.source} onChange={(e) => set("source")(e.target.value)} placeholder="Google review, email, survey" /></div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="t-product">Product (optional)</Label>
            <Select value={form.productId} onValueChange={set("productId")}>
              <SelectTrigger id="t-product"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value={NO_PRODUCT}>Not about one product</SelectItem>{products.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          <EvidenceUpload tenantId={tenantId} value={evidence} onChange={setEvidence} label="Attach the review or message" />
          <label className="flex items-start gap-2 text-xs"><Checkbox checked={permission} onCheckedChange={(v) => setPermission(v === true)} aria-label="The customer gave permission to use these words and this name in ads" /><span>The customer gave permission to use these words and this name in ads.</span></label>
        </div>
        <DialogFooter><Button variant="ghost" onClick={onClose}>Cancel</Button><Button disabled={form.quote.trim().length < 3 || !form.attribution.trim() || !evidence || !permission || save.isPending} onClick={() => save.mutate()}>Record testimonial</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
