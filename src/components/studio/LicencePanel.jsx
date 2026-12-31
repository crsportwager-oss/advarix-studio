import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { AlertTriangle, FileBadge, Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { EmptyState, ErrorState, Loading, formatDate, friendlyError } from "@/components/studio/parts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { daysUntil } from "@/lib/rights";
import { deleteLicence, saveLicence } from "@/lib/rights-fns";
import { licencesQuery } from "@/lib/studio-queries";

export const LICENCE_TYPES = ["Royalty-free", "Rights-managed", "Editorial only", "Creative Commons", "Work for hire / owned", "AI provider terms", "Custom"];
const SOURCE_LABELS = { upload: "We obtained it", marketplace: "Marketplace", provider: "AI provider" };
export const LICENCE_STATUS = {
  active: { label: "Active", className: "bg-primary/15 text-primary hover:bg-primary/15" },
  expiring: { label: "Expiring soon", className: "bg-amber-500/15 text-amber-400 hover:bg-amber-500/15" },
  expired: { label: "Expired", className: "bg-destructive/15 text-destructive hover:bg-destructive/15" },
};

export function LicencePanel({ tenantId }) {
  const { data, error, isPending, refetch } = useQuery(licencesQuery(tenantId));
  const [editing, setEditing] = useState(null);
  const queryClient = useQueryClient();
  const remove = useMutation({
    mutationFn: (licenceId) => deleteLicence({ data: { tenantId, licenceId } }),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["ws", tenantId] }); toast.success("Licence deleted"); },
    onError: (e) => toast.error(friendlyError(e)),
  });

  if (isPending) return <Loading />;
  if (error) return <ErrorState error={error} onRetry={refetch} />;
  const { licences, unlicensedCount, canEdit } = data;
  const add = canEdit && <Button onClick={() => setEditing({})}><Plus className="mr-1 h-4 w-4" /> Add licence</Button>;

  return (
    <>
      <div className="mb-5 flex flex-col gap-4 rounded-xl border border-border bg-card p-4 text-sm sm:flex-row sm:items-center">
        {unlicensedCount > 0 ? <AlertTriangle className="h-5 w-5 shrink-0 text-amber-400" aria-hidden="true" /> : <FileBadge className="h-5 w-5 shrink-0 text-primary" aria-hidden="true" />}
        <p className="flex-1 text-muted-foreground">
          {unlicensedCount > 0
            ? <>{unlicensedCount} asset{unlicensedCount === 1 ? " has" : "s have"} no licence recorded. Assets need a licence that allows commercial use before they can go into paid work. Set it from each asset in the <Link to="/w/$tenantId/assets" params={{ tenantId }} className="text-primary underline underline-offset-2 hover:decoration-2">asset library</Link>.</>
            : "Record the usage rights for stock, purchased and commissioned assets, then link each asset to its licence."}
        </p>
        {add}
      </div>

      {licences.length === 0 ? (
        <EmptyState icon={FileBadge} title="No licences yet" description="Add the licences for stock photos, music, fonts and commissioned work, so you know what you may publish and where." action={add} />
      ) : (
        <ul className="grid gap-4 md:grid-cols-2">
          {licences.map((l) => {
            const days = daysUntil(l.expires_at);
            return (
              <li key={l.id} className="rounded-2xl border border-border bg-card p-5">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h2 className="truncate text-base font-medium">{l.name}</h2>
                    <p className="text-xs text-muted-foreground">{l.type}{l.licensor ? ` · ${l.licensor}` : ""}</p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <Badge className={LICENCE_STATUS[l.status]?.className}>{LICENCE_STATUS[l.status]?.label}</Badge>
                    {canEdit && <Button size="icon" variant="ghost" aria-label={`Edit ${l.name}`} onClick={() => setEditing(l)}><Pencil className="h-4 w-4" /></Button>}
                    {canEdit && (
                      <Button size="icon" variant="ghost" aria-label={`Delete ${l.name}`} disabled={remove.isPending || l.asset_count > 0}
                        title={l.asset_count > 0 ? "Assets still use this licence" : undefined}
                        onClick={() => { if (window.confirm(`Delete the licence "${l.name}"?`)) remove.mutate(l.id); }}>
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    )}
                  </div>
                </div>
                <div className="mt-4 flex flex-wrap gap-1.5 text-xs">
                  <Badge variant={l.commercial_use ? "secondary" : "outline"}>{l.commercial_use ? "Commercial use allowed" : "Not for commercial use"}</Badge>
                  {l.attribution_required && <Badge variant="outline">Credit required</Badge>}
                  {l.territory && <Badge variant="outline">{l.territory}</Badge>}
                </div>
                <dl className="mt-4 grid grid-cols-2 gap-2 text-xs">
                  <div><dt className="text-muted-foreground">Assets</dt><dd className="text-sm">{l.asset_count}</dd></div>
                  <div>
                    <dt className="text-muted-foreground">Expires</dt>
                    <dd className="text-sm">{l.expires_at ? formatDate(l.expires_at) : "Never"}{l.status === "expiring" && days !== null && <span className="text-amber-400"> · {days} day{days === 1 ? "" : "s"}</span>}</dd>
                  </div>
                </dl>
                {l.attribution_required && l.attribution_text && <p className="mt-3 rounded-md bg-secondary/50 px-2.5 py-1.5 text-xs">Credit: “{l.attribution_text}”</p>}
              </li>
            );
          })}
        </ul>
      )}
      {editing && <LicenceDialog tenantId={tenantId} licence={editing} onClose={() => setEditing(null)} />}
    </>
  );
}

function LicenceDialog({ tenantId, licence, onClose }) {
  const [form, setForm] = useState({
    name: licence.name ?? "",
    type: licence.type ?? "Royalty-free",
    licensor: licence.licensor ?? "",
    source: licence.source ?? "upload",
    commercial_use: licence.commercial_use ?? true,
    attribution_required: licence.attribution_required ?? false,
    attribution_text: licence.attribution_text ?? "",
    territory: licence.territory ?? "",
    reference: licence.reference ?? "",
    terms_text: licence.terms_text ?? "",
    expires_at: licence.expires_at ? licence.expires_at.slice(0, 10) : "",
  });
  const set = (k) => (v) => setForm((f) => ({ ...f, [k]: v }));
  const queryClient = useQueryClient();
  const save = useMutation({
    mutationFn: () => saveLicence({ data: { tenantId, licenceId: licence.id, licence: { ...form, expires_at: form.expires_at ? new Date(`${form.expires_at}T23:59:59`).toISOString() : null } } }),
    onSuccess: () => { queryClient.invalidateQueries({ queryKey: ["ws", tenantId] }); toast.success("Licence saved"); onClose(); },
    onError: (e) => toast.error(friendlyError(e)),
  });

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-xl">
        <form onSubmit={(e) => { e.preventDefault(); if (form.name.trim()) save.mutate(); }}>
          <DialogHeader>
            <DialogTitle>{licence.id ? "Edit licence" : "Add licence"}</DialogTitle>
            <DialogDescription>Copy the key terms from the licence you received. Keep the original document too.</DialogDescription>
          </DialogHeader>
          <div className="mt-6 space-y-5">
            <div className="space-y-2"><Label htmlFor="lc-name">Name *</Label><Input id="lc-name" maxLength={120} placeholder="e.g. Stock photos — spring 2026" value={form.name} onChange={(e) => set("name")(e.target.value)} /></div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label>Type</Label>
                <Select value={form.type} onValueChange={set("type")}>
                  <SelectTrigger aria-label="Type"><SelectValue /></SelectTrigger>
                  <SelectContent>{LICENCE_TYPES.map((t) => <SelectItem key={t} value={t}>{t}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label>Where it came from</Label>
                <Select value={form.source} onValueChange={set("source")}>
                  <SelectTrigger aria-label="Where it came from"><SelectValue /></SelectTrigger>
                  <SelectContent>{Object.entries(SOURCE_LABELS).map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="space-y-2"><Label htmlFor="lc-by">Licensor</Label><Input id="lc-by" maxLength={120} placeholder="e.g. the photographer or stock site" value={form.licensor} onChange={(e) => set("licensor")(e.target.value)} /></div>
              <div className="space-y-2"><Label htmlFor="lc-ref">Order or licence number</Label><Input id="lc-ref" maxLength={120} value={form.reference} onChange={(e) => set("reference")(e.target.value)} /></div>
              <div className="space-y-2"><Label htmlFor="lc-where">Territory</Label><Input id="lc-where" maxLength={120} placeholder="e.g. Worldwide" value={form.territory} onChange={(e) => set("territory")(e.target.value)} /></div>
              <div className="space-y-2"><Label htmlFor="lc-exp">Expires</Label><Input id="lc-exp" type="date" value={form.expires_at} onChange={(e) => set("expires_at")(e.target.value)} /></div>
            </div>
            <div className="space-y-3 rounded-lg border border-border p-3">
              <div className="flex items-center justify-between gap-3"><Label htmlFor="lc-com" className="font-normal">Allows commercial use (ads, products, client work)</Label><Switch id="lc-com" checked={form.commercial_use} onCheckedChange={set("commercial_use")} /></div>
              <div className="flex items-center justify-between gap-3"><Label htmlFor="lc-attr" className="font-normal">Requires a credit line</Label><Switch id="lc-attr" checked={form.attribution_required} onCheckedChange={set("attribution_required")} /></div>
              {form.attribution_required && <Input aria-label="Credit line" maxLength={300} placeholder='Exact credit, e.g. "Photo: Jane Doe / Stocksy"' value={form.attribution_text} onChange={(e) => set("attribution_text")(e.target.value)} />}
            </div>
            <div className="space-y-2"><Label htmlFor="lc-terms">Key terms</Label><Textarea id="lc-terms" rows={4} maxLength={10000} placeholder="Restrictions, number of copies, sensitive-use limits…" value={form.terms_text} onChange={(e) => set("terms_text")(e.target.value)} /></div>
          </div>
          <DialogFooter className="mt-6">
            <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={!form.name.trim() || save.isPending}>{save.isPending ? "Saving…" : "Save licence"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
