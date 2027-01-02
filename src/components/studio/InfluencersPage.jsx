// Virtual influencers page (Section 24): original digital ambassadors built on characters, the products they
// may feature, approved claims, and a content calendar that plans posts without ever publishing them.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { AlertTriangle, Archive, CalendarPlus, CheckCircle2, Copy, Download, ImagePlus, Loader2, Paperclip, Pencil, Plus, RotateCcw, ShieldCheck, Sparkles, Trash2, Undo2 } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { EmptyState, ErrorState, Loading, PageHeader, formatDate, friendlyError } from "@/components/studio/parts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { EVIDENCE_ACCEPT_ATTR, MAX_UPLOAD_BYTES } from "@/lib/file-types";
import { blobFromBase64, saveBlob } from "@/lib/image-export";
import {
  deletePost, exportInfluencerPost, reviewPost, saveApprovedClaim, saveInfluencer, savePost, setInfluencerArchived, uploadInfluencerEvidence, withdrawApprovedClaim,
} from "@/lib/influencer-fns";
import {
  CALENDAR_NOTE, INFLUENCER_LIMITS, PLATFORMS, POST_KINDS, POST_STATES, calendarMonths, captionWithDisclosure, defaultLabel, endorsementProblems, labelProblem,
} from "@/lib/influencer-rules";
import { influencersQuery } from "@/lib/studio-queries";

const today = () => new Date().toISOString().slice(0, 10);

function useInvalidate(tenantId) {
  const queryClient = useQueryClient();
  return () => queryClient.invalidateQueries({ queryKey: ["ws", tenantId, "influencers"] });
}

function Problems({ items, className = "" }) {
  if (!items?.length) return null;
  return (
    <ul className={`space-y-1 text-xs text-amber-300 ${className}`}>
      {items.map((p) => <li key={p} className="flex gap-1.5"><AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />{p}</li>)}
    </ul>
  );
}

export function InfluencersPage({ tenantId }) {
  const q = useQuery(influencersQuery(tenantId));
  const [editing, setEditing] = useState(null); // influencer, or {} for a new one
  const [post, setPost] = useState(null); // { influencer, post }
  const [claimFor, setClaimFor] = useState(null); // product
  const [showArchived, setShowArchived] = useState(false);
  if (q.isPending) return <Loading />;
  if (q.error) return <ErrorState error={q.error} onRetry={q.refetch} />;
  const d = q.data;
  const shown = d.influencers.filter((i) => showArchived || i.status === "active");

  return (
    <>
      <PageHeader
        title="Virtual influencers"
        description="Original digital ambassadors with a steady look, personality and voice, built on your characters."
        actions={d.canEdit && d.characters.length > 0 && <Button onClick={() => setEditing({})}><Plus className="mr-1 h-4 w-4" aria-hidden="true" />New influencer</Button>}
      />
      <div className="mb-6 flex gap-3 rounded-xl border border-border bg-card p-4 text-sm">
        <ShieldCheck className="h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
        <ul className="list-disc space-y-1 pl-4">
          <li>Every post says it's AI-generated: a label at the start of the caption, and a marker in each exported image file that platforms can read. You can reword the label, not remove it.</li>
          <li>An influencer based on a real person can't be used without that person's recorded consent.</li>
          <li>Product posts need the owner's authorization and use only the brand's approved claims. The influencer can't say it has used a product.</li>
          <li>{CALENDAR_NOTE}</li>
        </ul>
      </div>

      {d.characters.length === 0 && d.influencers.length === 0 ? (
        <EmptyState icon={Sparkles} title="Make a character first" description="An influencer's face, wardrobe and voice come from a character with confirmed reference images."
          action={<Button asChild><Link to="/w/$tenantId/characters" params={{ tenantId }}>Open Characters</Link></Button>} />
      ) : shown.length === 0 ? (
        <EmptyState icon={Sparkles} title="No influencers yet" description="Give one of your characters a persona, the products it may feature and a content calendar." />
      ) : (
        <ul className="space-y-6">
          {shown.map((i) => (
            <InfluencerCard key={i.id} tenantId={tenantId} d={d} influencer={i}
              onEdit={() => setEditing(i)} onPost={(p) => setPost({ influencer: i, post: p })} onClaim={setClaimFor} />
          ))}
        </ul>
      )}
      {d.influencers.some((i) => i.status === "archived") && (
        <Button variant="ghost" size="sm" className="mt-4" onClick={() => setShowArchived((v) => !v)}>{showArchived ? "Hide archived" : "Show archived"}</Button>
      )}

      {editing && <InfluencerEditor tenantId={tenantId} d={d} influencer={editing} onClose={() => setEditing(null)} />}
      {post && <PostEditor tenantId={tenantId} d={d} influencer={post.influencer} post={post.post} onClose={() => setPost(null)} />}
      {claimFor && <ClaimDialog tenantId={tenantId} d={d} product={claimFor} onClose={() => setClaimFor(null)} />}
    </>
  );
}

function InfluencerCard({ tenantId, d, influencer: i, onEdit, onPost, onClaim }) {
  const invalidate = useInvalidate(tenantId);
  const archive = useMutation({
    mutationFn: () => setInfluencerArchived({ data: { tenantId, influencerId: i.id, archived: i.status === "active" } }),
    onSuccess: () => { toast.success(i.status === "active" ? "Archived." : "Restored."); invalidate(); },
    onError: (e) => toast.error(friendlyError(e)),
  });
  const months = calendarMonths(i.posts);
  return (
    <li aria-label={i.name} className="rounded-xl border border-border bg-card p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex flex-wrap items-center gap-2 text-lg font-medium">
            {i.name}
            {i.status === "archived" && <Badge variant="outline">Archived</Badge>}
            {i.real_person && <Badge variant="outline">Based on a real person</Badge>}
          </h2>
          <p className="text-sm text-muted-foreground">Character: {i.character_name ?? "deleted"}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {d.canEdit && i.status === "active" && i.character_problems.length === 0 && (
            <Button variant="outline" size="sm" asChild>
              <Link to="/w/$tenantId/projects/$projectId" params={{ tenantId, projectId: i.project_id }} search={{ tab: "create", character: i.character_id }}>
                <ImagePlus className="mr-1 h-4 w-4" aria-hidden="true" />Make images
              </Link>
            </Button>
          )}
          {d.canEdit && i.status === "active" && <Button variant="outline" size="sm" onClick={() => onPost({})}><CalendarPlus className="mr-1 h-4 w-4" aria-hidden="true" />Plan a post</Button>}
          {d.canEdit && <Button variant="ghost" size="sm" onClick={onEdit}><Pencil className="mr-1 h-4 w-4" aria-hidden="true" />Edit</Button>}
          {d.canEdit && (
            <Button variant="ghost" size="sm" disabled={archive.isPending} onClick={() => archive.mutate()}>
              {i.status === "active" ? <><Archive className="mr-1 h-4 w-4" aria-hidden="true" />Archive</> : <><RotateCcw className="mr-1 h-4 w-4" aria-hidden="true" />Restore</>}
            </Button>
          )}
        </div>
      </div>
      <Problems items={i.character_problems} className="mt-3" />
      <div className="mt-4 grid gap-4 text-sm md:grid-cols-2">
        <div className="space-y-2">
          {i.bio && <p>{i.bio}</p>}
          {i.lifestyle && <p className="text-muted-foreground"><span className="font-medium text-foreground">Lifestyle:</span> {i.lifestyle}</p>}
          {i.content_pillars.length > 0 && <div className="flex flex-wrap gap-1.5">{i.content_pillars.map((p) => <Badge key={p} variant="secondary">{p}</Badge>)}</div>}
          <p className="text-xs"><span className="font-medium">Disclosure:</span> <span className="text-muted-foreground">{i.disclosure_label}</span></p>
        </div>
        <div>
          <h3 className="mb-2 text-sm font-medium">Products it may feature</h3>
          {i.products.length === 0 ? <p className="text-xs text-muted-foreground">None. Add products with the owner's authorization to plan product posts.</p> : (
            <ul className="space-y-2">
              {i.products.map((p) => {
                const claims = d.claims.filter((c) => c.brand_id === p.brand_id);
                return (
                  <li key={p.id} className="rounded-lg border border-border p-2.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium">{p.name}</span>
                      <span className="text-muted-foreground">{p.relationship === "partner" ? `Partner: ${p.owner_name}` : `Own product${p.brand_name ? ` · ${p.brand_name}` : ""}`}</span>
                    </div>
                    <p className="mt-1 text-muted-foreground">
                      {p.problems.length === 0 ? `Authorized ${formatDate(p.authorized_at)}${p.evidence_name ? ` · ${p.evidence_name}` : ""}${p.expires_at ? ` · until ${formatDate(p.expires_at)}` : ""}` : "Not authorized yet"}
                      {" · "}{claims.filter((c) => c.usable).length} approved claim{claims.filter((c) => c.usable).length === 1 ? "" : "s"}
                    </p>
                    <Problems items={p.problems} className="mt-1" />
                    {d.canApproveClaims && p.brand_id && <Button variant="link" size="sm" className="h-auto p-0 text-xs" onClick={() => onClaim(p)}>Approved claims</Button>}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>

      <section className="mt-5" aria-label={`${i.name} content calendar`}>
        <h3 className="mb-2 text-sm font-medium">Content calendar</h3>
        {months.length === 0 ? <p className="text-xs text-muted-foreground">No posts planned yet.</p> : months.map((m) => (
          <div key={m.month} className="mb-3">
            <h4 className="mb-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">{m.label}</h4>
            <ul className="space-y-2">
              {m.posts.map((p) => <PostRow key={p.id} tenantId={tenantId} d={d} influencer={i} post={p} onEdit={() => onPost(p)} />)}
            </ul>
          </div>
        ))}
      </section>
    </li>
  );
}

function PostRow({ tenantId, d, influencer, post: p, onEdit }) {
  const invalidate = useInvalidate(tenantId);
  const onError = (e) => toast.error(friendlyError(e));
  const review = useMutation({
    mutationFn: (decision) => reviewPost({ data: { tenantId, influencerId: influencer.id, postId: p.id, decision } }),
    onSuccess: (_r, decision) => { toast.success(decision === "approved" ? "Approved. It's ready to post by hand." : "Back to draft."); invalidate(); },
    onError,
  });
  const remove = useMutation({
    mutationFn: () => deletePost({ data: { tenantId, influencerId: influencer.id, postId: p.id } }),
    onSuccess: () => { toast.success("Post removed."); invalidate(); },
    onError,
  });
  const exp = useMutation({
    mutationFn: async () => {
      let caption = null;
      for (const img of p.images) {
        const r = await exportInfluencerPost({ data: { tenantId, influencerId: influencer.id, postId: p.id, assetId: img.asset_id } });
        saveBlob(blobFromBase64(r), r.name);
        caption = r.caption;
      }
      if (caption) saveBlob(new Blob([caption], { type: "text/plain;charset=utf-8" }), `${influencer.name}-${p.date ?? "post"}-caption.txt`);
    },
    onSuccess: () => toast.success("Exported, with the AI disclosure in the caption and in each image file."),
    onError,
  });
  const copy = async () => {
    await navigator.clipboard?.writeText(p.export_caption).catch(() => null);
    toast.success("Caption copied, with the disclosure first.");
  };
  const approved = p.status === "approved";
  return (
    <li aria-label={`Post ${p.date ?? "without a date"} on ${PLATFORMS[p.platform]}`} className="rounded-lg border border-border p-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">{p.date ? formatDate(`${p.date}T12:00:00Z`) : "No date"}</span>
        <Badge variant="outline">{PLATFORMS[p.platform]}</Badge>
        <Badge variant="secondary">{POST_KINDS[p.kind]}</Badge>
        <Badge variant={approved ? "default" : "outline"}>{POST_STATES[p.status]}</Badge>
      </div>
      {p.brief && <p className="mt-1.5 text-xs text-muted-foreground">{p.brief}</p>}
      <p className="mt-1.5 whitespace-pre-line text-xs"><span className="text-muted-foreground">{p.export_caption.split("\n\n")[0]}</span>{p.caption ? `\n\n${p.caption}` : ""}</p>
      {p.images.length > 0 && (
        <div className="mt-2 flex gap-2">
          {p.images.map((img) => <img key={img.asset_id ?? img.name} src={img.url ?? undefined} alt={img.name} className="h-16 w-16 rounded-md bg-muted object-cover" />)}
        </div>
      )}
      <Problems items={p.problems} className="mt-2" />
      <div className="mt-2 flex flex-wrap gap-2">
        {d.canEdit && influencer.status === "active" && <Button variant="ghost" size="sm" onClick={onEdit}><Pencil className="mr-1 h-4 w-4" aria-hidden="true" />Edit</Button>}
        {d.canReview && !approved && <Button size="sm" disabled={review.isPending || p.problems.length > 0} onClick={() => review.mutate("approved")}><CheckCircle2 className="mr-1 h-4 w-4" aria-hidden="true" />Approve</Button>}
        {d.canReview && approved && <Button variant="ghost" size="sm" disabled={review.isPending} onClick={() => review.mutate("draft")}><Undo2 className="mr-1 h-4 w-4" aria-hidden="true" />Back to draft</Button>}
        {approved && <Button variant="outline" size="sm" disabled={exp.isPending || p.problems.length > 0} onClick={() => exp.mutate()}>{exp.isPending ? <Loader2 className="mr-1 h-4 w-4 animate-spin" aria-hidden="true" /> : <Download className="mr-1 h-4 w-4" aria-hidden="true" />}Export</Button>}
        <Button variant="ghost" size="sm" onClick={copy}><Copy className="mr-1 h-4 w-4" aria-hidden="true" />Copy caption</Button>
        {d.canEdit && <Button variant="ghost" size="sm" disabled={remove.isPending} onClick={() => remove.mutate()}><Trash2 className="mr-1 h-4 w-4" aria-hidden="true" />Remove</Button>}
      </div>
    </li>
  );
}

export function EvidenceUpload({ tenantId, value, onChange, label }) {
  const input = useRef(null);
  const upload = useMutation({
    mutationFn: (file) => {
      if (file.size > MAX_UPLOAD_BYTES) throw new Error(`The file is larger than ${MAX_UPLOAD_BYTES / 1024 / 1024} MB.`);
      const fd = new FormData();
      fd.set("tenantId", tenantId);
      fd.set("file", file);
      return uploadInfluencerEvidence({ data: fd });
    },
    onSuccess: (r) => onChange({ id: r.evidenceAssetId, name: r.name }),
    onError: (e) => toast.error(friendlyError(e)),
  });
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button type="button" variant="outline" size="sm" disabled={upload.isPending} onClick={() => input.current?.click()}>
        {upload.isPending ? <Loader2 className="mr-1 h-4 w-4 animate-spin" aria-hidden="true" /> : <Paperclip className="mr-1 h-4 w-4" aria-hidden="true" />}{value ? "Replace" : label}
      </Button>
      {value && <span className="flex items-center gap-1.5 text-xs"><CheckCircle2 className="h-4 w-4 text-primary" aria-hidden="true" />{value.name}</span>}
      <input ref={input} type="file" accept={EVIDENCE_ACCEPT_ATTR} className="hidden" aria-label={label} onChange={(e) => { const f = e.target.files?.[0]; if (f) upload.mutate(f); e.target.value = ""; }} />
    </div>
  );
}

const blankProduct = () => ({ key: crypto.randomUUID(), name: "", brand_id: "", owner_name: "", relationship: "own", evidence: null, expires_at: "", confirmAuthorization: false, confirmed: false });

function InfluencerEditor({ tenantId, d, influencer, onClose }) {
  const invalidate = useInvalidate(tenantId);
  const isNew = !influencer.id;
  const [form, setForm] = useState({
    name: influencer.name ?? "", character_id: influencer.character_id ?? "", project_id: influencer.project_id ?? "",
    bio: influencer.bio ?? "", lifestyle: influencer.lifestyle ?? "", pillars: (influencer.content_pillars ?? []).join(", "),
    disclosure_label: influencer.disclosure_label ?? "",
  });
  const [products, setProducts] = useState((influencer.products ?? []).map((p) => ({
    key: p.id, id: p.id, name: p.name, brand_id: p.brand_id ?? "", owner_name: p.owner_name, relationship: p.relationship,
    evidence: p.evidence_asset_id ? { id: p.evidence_asset_id, name: p.evidence_name } : null, expires_at: p.expires_at?.slice(0, 10) ?? "",
    confirmAuthorization: false, confirmed: p.problems.length === 0 || Boolean(p.authorized_at), original: p,
  })));
  const set = (k) => (v) => setForm((f) => ({ ...f, [k]: v }));
  const setProduct = (key, patch) => setProducts((ps) => ps.map((p) => (p.key === key ? { ...p, ...patch } : p)));
  const label = form.disclosure_label.trim() || defaultLabel(form.name.trim());
  const labelIssue = labelProblem(label);
  const needsConfirm = (p) => !p.original || !p.confirmed || p.original.owner_name !== p.owner_name || p.original.relationship !== p.relationship || (p.original.evidence_asset_id ?? null) !== (p.evidence?.id ?? null);
  const productIssue = (p) => {
    if (!p.name.trim()) return "Name the product.";
    if (!p.brand_id) return "Choose the brand kit that holds its approved claims.";
    if (p.relationship === "partner" && !p.owner_name.trim()) return "Say who owns the product.";
    if (p.relationship === "partner" && !p.evidence) return "Attach the owner's written authorization.";
    if (needsConfirm(p) && !p.confirmAuthorization) return "Confirm the owner's authorization.";
    return null;
  };
  const ready = form.name.trim() && form.character_id && form.project_id && !labelIssue && products.every((p) => !productIssue(p));
  const save = useMutation({
    mutationFn: () => saveInfluencer({
      data: {
        tenantId,
        influencer: {
          ...(influencer.id ? { id: influencer.id } : {}), name: form.name, character_id: form.character_id, project_id: form.project_id,
          bio: form.bio, lifestyle: form.lifestyle, content_pillars: form.pillars.split(",").map((s) => s.trim()).filter(Boolean).slice(0, INFLUENCER_LIMITS.pillars),
          disclosure_label: form.disclosure_label,
        },
        products: products.map((p) => ({
          ...(p.id ? { id: p.id } : {}), name: p.name, brand_id: p.brand_id, owner_name: p.owner_name, relationship: p.relationship,
          evidence_asset_id: p.evidence?.id ?? null, expires_at: p.expires_at ? new Date(`${p.expires_at}T23:59:59Z`).toISOString() : null,
          confirmAuthorization: p.confirmAuthorization,
        })),
      },
    }),
    onSuccess: () => { toast.success("Saved."); invalidate(); onClose(); },
    onError: (e) => toast.error(friendlyError(e)),
  });
  const character = d.characters.find((c) => c.id === form.character_id);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{isNew ? "New virtual influencer" : `Edit ${influencer.name}`}</DialogTitle>
          <DialogDescription>Its look and voice come from the character. Everything it posts carries the disclosure.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5"><Label htmlFor="inf-name">Name or handle</Label><Input id="inf-name" maxLength={INFLUENCER_LIMITS.name} value={form.name} onChange={(e) => set("name")(e.target.value)} /></div>
            <div className="space-y-1.5">
              <Label htmlFor="inf-character">Character</Label>
              <Select value={form.character_id} onValueChange={set("character_id")}>
                <SelectTrigger id="inf-character" aria-label="Character"><SelectValue placeholder="Choose a character" /></SelectTrigger>
                <SelectContent>{d.characters.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}{c.real_person ? " (real person)" : ""}</SelectItem>)}</SelectContent>
              </Select>
              {character?.real_person && <p className="text-xs text-muted-foreground">Based on a real person: nothing can be made or approved without their active consent to AI likeness, recorded on the character.</p>}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="inf-project">Project for its images</Label>
              <Select value={form.project_id} onValueChange={set("project_id")}>
                <SelectTrigger id="inf-project" aria-label="Project for its images"><SelectValue placeholder="Choose a project" /></SelectTrigger>
                <SelectContent>{d.projects.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5"><Label htmlFor="inf-pillars">Content pillars (comma-separated)</Label><Input id="inf-pillars" value={form.pillars} onChange={(e) => set("pillars")(e.target.value)} placeholder="Markets, skincare, Toronto weekends" /></div>
          </div>
          <div className="space-y-1.5"><Label htmlFor="inf-bio">Persona and personality</Label><Textarea id="inf-bio" rows={3} maxLength={INFLUENCER_LIMITS.bio} value={form.bio} onChange={(e) => set("bio")(e.target.value)} /></div>
          <div className="space-y-1.5"><Label htmlFor="inf-life">Lifestyle</Label><Textarea id="inf-life" rows={2} maxLength={INFLUENCER_LIMITS.lifestyle} value={form.lifestyle} onChange={(e) => set("lifestyle")(e.target.value)} /></div>
          <div className="space-y-1.5">
            <Label htmlFor="inf-label">Disclosure label</Label>
            <Input id="inf-label" maxLength={INFLUENCER_LIMITS.label} value={form.disclosure_label} placeholder={defaultLabel(form.name.trim())} onChange={(e) => set("disclosure_label")(e.target.value)} />
            <p className={`text-xs ${labelIssue ? "text-amber-300" : "text-muted-foreground"}`}>{labelIssue ?? "Shown at the start of every caption and written into every exported image. It can't be switched off."}</p>
          </div>

          <fieldset className="space-y-3">
            <legend className="text-sm font-medium">Products it may feature</legend>
            {products.map((p, n) => (
              <div key={p.key} className="space-y-2 rounded-lg border border-border p-3" role="group" aria-label={`Product ${n + 1}`}>
                <div className="grid gap-2 sm:grid-cols-3">
                  <div className="space-y-1"><Label htmlFor={`pn-${p.key}`}>Product</Label><Input id={`pn-${p.key}`} maxLength={INFLUENCER_LIMITS.productName} value={p.name} onChange={(e) => setProduct(p.key, { name: e.target.value })} /></div>
                  <div className="space-y-1">
                    <Label htmlFor={`pb-${p.key}`}>Brand kit</Label>
                    <Select value={p.brand_id} onValueChange={(v) => setProduct(p.key, { brand_id: v })}>
                      <SelectTrigger id={`pb-${p.key}`} aria-label={`Brand kit for product ${n + 1}`}><SelectValue placeholder="Choose" /></SelectTrigger>
                      <SelectContent>{d.brands.map((b) => <SelectItem key={b.id} value={b.id}>{b.name}</SelectItem>)}</SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-1">
                    <Label htmlFor={`pr-${p.key}`}>Whose product</Label>
                    <Select value={p.relationship} onValueChange={(v) => setProduct(p.key, { relationship: v, confirmAuthorization: false })}>
                      <SelectTrigger id={`pr-${p.key}`} aria-label={`Whose product ${n + 1}`}><SelectValue /></SelectTrigger>
                      <SelectContent><SelectItem value="own">Ours</SelectItem><SelectItem value="partner">A partner's</SelectItem></SelectContent>
                    </Select>
                  </div>
                </div>
                <div className="grid gap-2 sm:grid-cols-2">
                  <div className="space-y-1"><Label htmlFor={`po-${p.key}`}>Owner{p.relationship === "own" ? " (optional)" : ""}</Label><Input id={`po-${p.key}`} maxLength={INFLUENCER_LIMITS.ownerName} value={p.owner_name} onChange={(e) => setProduct(p.key, { owner_name: e.target.value, confirmAuthorization: false })} /></div>
                  <div className="space-y-1"><Label htmlFor={`pe-${p.key}`}>Authorized until (optional)</Label><Input id={`pe-${p.key}`} type="date" min={today()} value={p.expires_at} onChange={(e) => setProduct(p.key, { expires_at: e.target.value })} /></div>
                </div>
                <EvidenceUpload tenantId={tenantId} value={p.evidence} onChange={(ev) => setProduct(p.key, { evidence: ev, confirmAuthorization: false })}
                  label={p.relationship === "partner" ? "Attach written authorization" : "Attach authorization (optional)"} />
                {needsConfirm(p) && (
                  <label className="flex items-start gap-2 text-xs">
                    <Checkbox checked={p.confirmAuthorization} onCheckedChange={(v) => setProduct(p.key, { confirmAuthorization: v === true })} aria-label={`I confirm ${p.owner_name || "the product's owner"} has authorized this influencer to feature ${p.name || "this product"}`} />
                    <span>I confirm {p.owner_name || "the product's owner"} has authorized this influencer to feature {p.name || "this product"}.</span>
                  </label>
                )}
                <div className="flex items-center justify-between">
                  <span className="text-xs text-amber-300">{productIssue(p) ?? ""}</span>
                  <Button type="button" variant="ghost" size="sm" onClick={() => setProducts((ps) => ps.filter((x) => x.key !== p.key))}>Remove product</Button>
                </div>
              </div>
            ))}
            {products.length < INFLUENCER_LIMITS.products && d.brands.length > 0 && <Button type="button" variant="outline" size="sm" onClick={() => setProducts((ps) => [...ps, blankProduct()])}><Plus className="mr-1 h-4 w-4" aria-hidden="true" />Add product</Button>}
            {d.brands.length === 0 && <p className="text-xs text-muted-foreground">Add a brand kit first; a product's approved claims are kept with its brand.</p>}
          </fieldset>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button disabled={!ready || save.isPending} onClick={() => save.mutate()}>{save.isPending && <Loader2 className="mr-1 h-4 w-4 animate-spin" aria-hidden="true" />}Save influencer</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function PostEditor({ tenantId, d, influencer, post, onClose }) {
  const invalidate = useInvalidate(tenantId);
  const [form, setForm] = useState({
    date: post.date ?? today(), platform: post.platform ?? "instagram", kind: post.kind ?? "lifestyle", brief: post.brief ?? "", caption: post.caption ?? "",
    product_id: post.product_id ?? "", claim_ids: post.claim_ids ?? [], asset_ids: post.asset_ids ?? [],
  });
  const set = (k) => (v) => setForm((f) => ({ ...f, [k]: v }));
  const products = influencer.products.filter((p) => p.problems.length === 0);
  const product = influencer.products.find((p) => p.id === form.product_id) ?? null;
  const claims = product ? d.claims.filter((c) => c.brand_id === product.brand_id && c.usable) : [];
  const chosenClaims = claims.filter((c) => form.claim_ids.includes(c.id));
  const images = d.images.filter((img) => img.character_id === influencer.character_id);
  const warnings = form.kind === "product" ? endorsementProblems(form.caption, chosenClaims).map((p) => p.message) : [];
  const toggle = (k, v, max) => setForm((f) => ({ ...f, [k]: f[k].includes(v) ? f[k].filter((x) => x !== v) : f[k].length < max ? [...f[k], v] : f[k] }));
  const preview = captionWithDisclosure(influencer, { caption: form.caption }, form.kind === "product" ? product : null, product ? { name: product.brand_name } : null);
  const save = useMutation({
    mutationFn: () => savePost({
      data: {
        tenantId, influencerId: influencer.id,
        post: { ...(post.id ? { id: post.id } : {}), date: form.date || null, platform: form.platform, kind: form.kind, brief: form.brief, caption: form.caption, product_id: form.kind === "product" ? form.product_id || null : null, claim_ids: form.kind === "product" ? form.claim_ids : [], asset_ids: form.asset_ids },
      },
    }),
    onSuccess: () => { toast.success(post.status === "approved" ? "Saved. The change sends it back to draft." : "Saved."); invalidate(); onClose(); },
    onError: (e) => toast.error(friendlyError(e)),
  });
  const ready = form.kind !== "product" || Boolean(form.product_id);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{post.id ? "Edit post" : `Plan a post for ${influencer.name}`}</DialogTitle>
          <DialogDescription>{CALENDAR_NOTE}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="space-y-1.5"><Label htmlFor="post-date">Date</Label><Input id="post-date" type="date" value={form.date} onChange={(e) => set("date")(e.target.value)} /></div>
            <div className="space-y-1.5">
              <Label htmlFor="post-platform">Platform</Label>
              <Select value={form.platform} onValueChange={set("platform")}>
                <SelectTrigger id="post-platform" aria-label="Platform"><SelectValue /></SelectTrigger>
                <SelectContent>{Object.entries(PLATFORMS).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="post-kind">Kind</Label>
              <Select value={form.kind} onValueChange={set("kind")}>
                <SelectTrigger id="post-kind" aria-label="Kind"><SelectValue /></SelectTrigger>
                <SelectContent>{Object.entries(POST_KINDS).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}</SelectContent>
              </Select>
            </div>
          </div>
          {form.kind === "product" && (
            <div className="space-y-2">
              <Label htmlFor="post-product">Product</Label>
              <Select value={form.product_id} onValueChange={(v) => setForm((f) => ({ ...f, product_id: v, claim_ids: [] }))}>
                <SelectTrigger id="post-product" aria-label="Product"><SelectValue placeholder={products.length ? "Choose an authorized product" : "No authorized products"} /></SelectTrigger>
                <SelectContent>{products.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}</SelectContent>
              </Select>
              {product && (
                <fieldset className="space-y-1.5">
                  <legend className="text-xs font-medium">Approved claims to include, word for word (up to {INFLUENCER_LIMITS.claimsPerPost})</legend>
                  {claims.length === 0 ? <p className="text-xs text-muted-foreground">This brand has no approved claims yet, so the caption can describe the product but not claim what it does.</p> : claims.map((c) => (
                    <label key={c.id} className="flex items-start gap-2 text-xs">
                      <Checkbox checked={form.claim_ids.includes(c.id)} onCheckedChange={() => toggle("claim_ids", c.id, INFLUENCER_LIMITS.claimsPerPost)} aria-label={c.claim_text} />
                      <span>{c.claim_text}</span>
                    </label>
                  ))}
                </fieldset>
              )}
            </div>
          )}
          <div className="space-y-1.5"><Label htmlFor="post-brief">What happens in it</Label><Textarea id="post-brief" rows={2} maxLength={INFLUENCER_LIMITS.brief} value={form.brief} onChange={(e) => set("brief")(e.target.value)} /></div>
          <div className="space-y-1.5">
            <Label htmlFor="post-caption">Caption</Label>
            <Textarea id="post-caption" rows={4} maxLength={INFLUENCER_LIMITS.caption} value={form.caption} onChange={(e) => set("caption")(e.target.value)} />
            <Problems items={warnings} />
          </div>
          <fieldset>
            <legend className="mb-1.5 text-sm font-medium">Images made with {influencer.character_name ?? "its character"} (up to {INFLUENCER_LIMITS.imagesPerPost})</legend>
            {images.length === 0 ? <p className="text-xs text-muted-foreground">None yet. Use "Make images" to make some in the Create tab; each is checked for identity drift.</p> : (
              <div className="flex flex-wrap gap-2">
                {images.map((img) => {
                  const on = form.asset_ids.includes(img.id);
                  return (
                    <button key={img.id} type="button" aria-pressed={on} aria-label={img.name} onClick={() => toggle("asset_ids", img.id, INFLUENCER_LIMITS.imagesPerPost)}
                      className={`overflow-hidden rounded-md border-2 ${on ? "border-primary" : "border-transparent"}`}>
                      <img src={img.url ?? undefined} alt="" className="h-16 w-16 bg-muted object-cover" />
                    </button>
                  );
                })}
              </div>
            )}
          </fieldset>
          <div className="rounded-lg border border-border bg-muted/30 p-3 text-xs">
            <p className="mb-1 font-medium">As exported</p>
            <p className="whitespace-pre-line text-muted-foreground">{preview}</p>
          </div>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button disabled={!ready || save.isPending} onClick={() => save.mutate()}>{save.isPending && <Loader2 className="mr-1 h-4 w-4 animate-spin" aria-hidden="true" />}Save post</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ClaimDialog({ tenantId, d, product, onClose }) {
  const invalidate = useInvalidate(tenantId);
  const onError = (e) => toast.error(friendlyError(e));
  const claims = d.claims.filter((c) => c.brand_id === product.brand_id);
  const [text, setText] = useState("");
  const [evidence, setEvidence] = useState(null);
  const [until, setUntil] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const add = useMutation({
    mutationFn: () => saveApprovedClaim({ data: { tenantId, brandId: product.brand_id, claimText: text, evidenceAssetIds: [evidence.id], expiresAt: until ? new Date(`${until}T23:59:59Z`).toISOString() : null } }),
    onSuccess: () => { toast.success("Claim approved."); setText(""); setEvidence(null); setUntil(""); setConfirmed(false); invalidate(); },
    onError,
  });
  const withdraw = useMutation({
    mutationFn: (claimId) => withdrawApprovedClaim({ data: { tenantId, claimId } }),
    onSuccess: () => { toast.success("Claim withdrawn."); invalidate(); },
    onError,
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Approved claims · {product.brand_name ?? product.name}</DialogTitle>
          <DialogDescription>Product posts can only say what a product does in these exact words. Each claim needs evidence.</DialogDescription>
        </DialogHeader>
        <ul className="space-y-2 text-sm">
          {claims.length === 0 && <li className="text-xs text-muted-foreground">No claims yet.</li>}
          {claims.map((c) => (
            <li key={c.id} className="flex items-start justify-between gap-2 rounded-lg border border-border p-2">
              <div><p>{c.claim_text}</p><p className="text-xs text-muted-foreground">{c.evidence} evidence file{c.evidence === 1 ? "" : "s"}{c.expires_at ? ` · review by ${formatDate(c.expires_at)}` : ""}{c.usable ? "" : " · not usable"}</p></div>
              <Button variant="ghost" size="sm" disabled={withdraw.isPending} onClick={() => withdraw.mutate(c.id)}>Withdraw</Button>
            </li>
          ))}
        </ul>
        <div className="space-y-2 border-t border-border pt-3">
          <Label htmlFor="claim-text">New claim</Label>
          <Textarea id="claim-text" rows={2} maxLength={INFLUENCER_LIMITS.claimText} value={text} onChange={(e) => setText(e.target.value)} placeholder="Made with 100% cold-pressed shea butter." />
          <EvidenceUpload tenantId={tenantId} value={evidence} onChange={setEvidence} label="Attach evidence" />
          <div className="space-y-1"><Label htmlFor="claim-until">Review by (optional)</Label><Input id="claim-until" type="date" min={today()} value={until} onChange={(e) => setUntil(e.target.value)} /></div>
          <label className="flex items-start gap-2 text-xs">
            <Checkbox checked={confirmed} onCheckedChange={(v) => setConfirmed(v === true)} aria-label="I've checked that the evidence supports this claim" />
            <span>I've checked that the evidence supports this claim.</span>
          </label>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>Close</Button>
          <Button disabled={text.trim().length < 3 || !evidence || !confirmed || add.isPending} onClick={() => add.mutate()}>Approve claim</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
