import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Palette, Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { TagInput } from "@/components/studio/TagInput";
import { EmptyState, ErrorState, Loading, PageHeader, friendlyError } from "@/components/studio/parts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { deleteBrand, saveBrand } from "@/lib/server-fns";
import { brandsQuery } from "@/lib/studio-queries";

export const Route = createFileRoute("/_authed/w/$tenantId/brands")({
  head: () => ({ meta: [{ title: "Brand kits · Advarix Studio" }] }),
  component: BrandsPage,
});

const blank = { name: "", colours: [], fonts: [], image_style: "", voice_rules: "", banned_terms: [], required_disclaimers: [], glossary: [] };

function BrandsPage() {
  const { tenantId } = Route.useParams();
  const { data, error, isPending, refetch } = useQuery(brandsQuery(tenantId));
  const [editing, setEditing] = useState(null);
  const queryClient = useQueryClient();
  const remove = useMutation({
    mutationFn: (brandId) => deleteBrand({ data: { tenantId, brandId } }),
    onSuccess: async () => { await queryClient.invalidateQueries({ queryKey: ["ws", tenantId] }); toast.success("Brand kit deleted"); },
    onError: (e) => toast.error(friendlyError(e)),
  });
  const add = data?.canEdit && <Button onClick={() => setEditing({ ...blank })}><Plus className="mr-1 h-4 w-4" /> New brand kit</Button>;

  return (
    <>
      <PageHeader title="Brand kits" description="Colours, fonts, tone of voice and the words you must or must never use. Every project can follow one." actions={add} />
      {isPending && <Loading />}
      {error && <ErrorState error={error} onRetry={refetch} />}
      {data && (data.brands.length === 0 ? (
        <EmptyState icon={Palette} title="No brand kits yet" description="Add your brand once and keep every image, video and caption on-brand." action={add} />
      ) : (
        <ul className="grid gap-4 md:grid-cols-2">
          {data.brands.map((b) => (
            <li key={b.id} className="rounded-2xl border border-border bg-card p-6">
              <div className="flex items-start justify-between gap-3">
                <h2 className="font-medium">{b.name}</h2>
                {data.canEdit && (
                  <div className="flex gap-1">
                    <Button size="icon" variant="ghost" aria-label={`Edit ${b.name}`} onClick={() => setEditing({ ...blank, ...b })}><Pencil className="h-4 w-4" /></Button>
                    <Button size="icon" variant="ghost" aria-label={`Delete ${b.name}`} disabled={remove.isPending}
                      onClick={() => { if (window.confirm(`Delete the brand kit "${b.name}"?`)) remove.mutate(b.id); }}>
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                )}
              </div>
              {b.colours?.length > 0 && (
                <div className="mt-4 flex flex-wrap gap-2">
                  {b.colours.map((c) => (
                    <span key={c} className="flex items-center gap-1.5 rounded-md bg-secondary px-2 py-1 text-xs tabular-nums">
                      <span className="h-3.5 w-3.5 rounded-sm border border-border" style={{ backgroundColor: c }} aria-hidden="true" />{c}
                    </span>
                  ))}
                </div>
              )}
              <dl className="mt-4 space-y-2 text-sm">
                {b.fonts?.length > 0 && <Row label="Fonts">{b.fonts.join(", ")}</Row>}
                {b.image_style && <Row label="Image style"><span className="line-clamp-2">{b.image_style}</span></Row>}
                {b.voice_rules && <Row label="Voice"><span className="line-clamp-2">{b.voice_rules}</span></Row>}
                {b.banned_terms?.length > 0 && <Row label="Never say">{b.banned_terms.length} term{b.banned_terms.length === 1 ? "" : "s"}</Row>}
                {b.required_disclaimers?.length > 0 && <Row label="Disclaimers">{b.required_disclaimers.length}</Row>}
                {b.glossary?.length > 0 && <Row label="Never translate">{b.glossary.map((g) => g.term).join(", ")}</Row>}
              </dl>
            </li>
          ))}
        </ul>
      ))}
      {editing && <BrandDialog tenantId={tenantId} brand={editing} onClose={() => setEditing(null)} />}
    </>
  );
}

const Row = ({ label, children }) => (
  <div className="flex gap-3"><dt className="w-24 shrink-0 text-muted-foreground">{label}</dt><dd className="min-w-0">{children}</dd></div>
);

function BrandDialog({ tenantId, brand, onClose }) {
  const [form, setForm] = useState(brand);
  const set = (k) => (v) => setForm((f) => ({ ...f, [k]: v }));
  const queryClient = useQueryClient();
  const save = useMutation({
    mutationFn: () => {
      const { id, name, colours, fonts, image_style, voice_rules, banned_terms, required_disclaimers, glossary } = form;
      return saveBrand({ data: { tenantId, brandId: id, brand: { name: name.trim(), colours, fonts, image_style: image_style ?? "", voice_rules, banned_terms, required_disclaimers, glossary: glossary ?? [] } } });
    },
    onSuccess: async () => { await queryClient.invalidateQueries({ queryKey: ["ws", tenantId] }); toast.success("Brand kit saved"); onClose(); },
    onError: (e) => toast.error(friendlyError(e)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-xl">
        <form onSubmit={(e) => { e.preventDefault(); if (form.name.trim()) save.mutate(); }}>
          <DialogHeader>
            <DialogTitle>{form.id ? "Edit brand kit" : "New brand kit"}</DialogTitle>
            <DialogDescription>Studio checks every brief and caption against these rules.</DialogDescription>
          </DialogHeader>
          <div className="mt-6 space-y-5">
            <div className="space-y-2"><Label htmlFor="b-name">Brand name</Label><Input id="b-name" maxLength={120} value={form.name} onChange={(e) => set("name")(e.target.value)} /></div>
            <div className="space-y-2">
              <Label htmlFor="b-colours">Colours</Label>
              <TagInput id="b-colours" value={form.colours} onChange={set("colours")} placeholder="#1EE8F5 then Enter" validate={(v) => /^#[0-9a-fA-F]{6}$/.test(v)} />
            </div>
            <div className="space-y-2"><Label htmlFor="b-fonts">Fonts</Label><TagInput id="b-fonts" value={form.fonts} onChange={set("fonts")} placeholder="e.g. Montserrat" /></div>
            <div className="space-y-2">
              <Label htmlFor="b-image-style">Image style</Label>
              <Textarea id="b-image-style" rows={2} maxLength={500} aria-describedby="b-image-style-hint" placeholder="e.g. Soft natural light, warm neutral backgrounds, minimal and premium" value={form.image_style ?? ""} onChange={(e) => set("image_style")(e.target.value)} />
              <p id="b-image-style-hint" className="text-xs text-muted-foreground">Added, with the brand colours, to image descriptions in projects using this kit. Members can switch it off for a job.</p>
            </div>
            <div className="space-y-2">
              <Label htmlFor="b-voice">Tone of voice</Label>
              <Textarea id="b-voice" rows={4} maxLength={4000} placeholder="e.g. Warm, confident and simple. Speak to the customer as 'you'." value={form.voice_rules} onChange={(e) => set("voice_rules")(e.target.value)} />
            </div>
            <div className="space-y-2"><Label htmlFor="b-banned">Words and claims to never use</Label><TagInput id="b-banned" value={form.banned_terms} onChange={set("banned_terms")} placeholder="e.g. miracle cure" /></div>
            <div className="space-y-2"><Label htmlFor="b-disc">Required disclaimers</Label><TagInput id="b-disc" value={form.required_disclaimers} onChange={set("required_disclaimers")} placeholder="e.g. Results may vary." /></div>
            <div className="space-y-2">
              <Label htmlFor="b-glossary">Never translate</Label>
              <TagInput id="b-glossary" value={(form.glossary ?? []).map((g) => g.term)} onChange={(terms) => set("glossary")(terms.map((term) => (form.glossary ?? []).find((g) => g.term === term) ?? { term, note: "" }))} placeholder="e.g. Golden Touch, Whipped Shea Butter" />
              <p id="b-glossary-hint" className="text-xs text-muted-foreground">Brand and product names kept exactly as written in subtitles, translations and dubbing.</p>
            </div>
          </div>
          <DialogFooter className="mt-6">
            <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={!form.name.trim() || save.isPending}>{save.isPending ? "Saving…" : "Save brand kit"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
