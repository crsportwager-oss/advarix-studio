import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, FileCheck2, Loader2, Lock, Paperclip, ShieldAlert, ShieldCheck, UserPlus } from "lucide-react";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { EmptyState, ErrorState, Loading, formatDate, friendlyError } from "@/components/studio/parts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Textarea } from "@/components/ui/textarea";
import { EVIDENCE_ACCEPT_ATTR, MAX_UPLOAD_BYTES } from "@/lib/file-types";
import { CONSENT_USES, daysUntil } from "@/lib/rights";
import { getConsentEvidence, recordConsent, uploadConsentEvidence, withdrawConsent } from "@/lib/rights-fns";
import { consentsQuery } from "@/lib/studio-queries";
import { cn } from "@/lib/utils";

const SCOPE_LABELS = { likeness: "Likeness (face and body)", voice: "Voice", both: "Likeness and voice" };
const STATUS = {
  active: { label: "Active", className: "bg-primary/15 text-primary hover:bg-primary/15" },
  expired: { label: "Expired", className: "bg-amber-500/15 text-amber-400 hover:bg-amber-500/15" },
  withdrawn: { label: "Withdrawn", className: "bg-destructive/15 text-destructive hover:bg-destructive/15" },
  not_started: { label: "Starts later", className: "bg-secondary text-muted-foreground hover:bg-secondary" },
};

export function ConsentPanel({ tenantId }) {
  const { data, error, isPending, refetch } = useQuery(consentsQuery(tenantId));
  const [recording, setRecording] = useState(false);
  const [openId, setOpenId] = useState(null);

  if (isPending) return <Loading />;
  if (error) return <ErrorState error={error} onRetry={refetch} />;
  const { consents, canRecord, canWithdraw, seesPrivate } = data;
  const open = consents.find((c) => c.id === openId);
  const add = canRecord && <Button onClick={() => setRecording(true)}><UserPlus className="mr-1 h-4 w-4" /> Record consent</Button>;

  return (
    <>
      <div className="mb-5 flex flex-col gap-4 rounded-xl border border-border bg-card p-4 text-sm sm:flex-row sm:items-center">
        <ShieldCheck className="h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
        <p className="flex-1 text-muted-foreground">
          Studio won't generate a real person's face or voice without active, signed consent covering that use. Records can't be edited once saved; if someone withdraws, record it here and their consent stops immediately.
        </p>
        {add}
      </div>

      {consents.length === 0 ? (
        <EmptyState icon={FileCheck2} title="No consent recorded yet" description="Record consent before using a real person's likeness or voice: models, spokespeople, voice actors or yourself." action={add} />
      ) : (
        <div className="overflow-hidden rounded-xl border border-border">
          <table className="w-full text-sm">
            <thead className="bg-secondary/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
              <tr>
                <th scope="col" className="px-4 py-3 font-medium">Person</th>
                <th scope="col" className="px-4 py-3 font-medium">Covers</th>
                <th scope="col" className="hidden px-4 py-3 font-medium md:table-cell">Uses</th>
                <th scope="col" className="px-4 py-3 font-medium">Status</th>
                <th scope="col" className="hidden px-4 py-3 font-medium sm:table-cell">Valid</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {consents.map((c) => {
                const days = daysUntil(c.expires_at);
                return (
                  <tr key={c.id} className="cursor-pointer hover:bg-secondary/30" onClick={() => setOpenId(c.id)}>
                    <td className="px-4 py-3">
                      <button type="button" className="text-left font-medium hover:text-primary" onClick={() => setOpenId(c.id)}>{c.subject_name}</button>
                      {c.subject_type === "minor_with_guardian" && <Badge variant="outline" className="ml-2 text-[10px]">Minor · guardian signed</Badge>}
                    </td>
                    <td className="px-4 py-3 text-muted-foreground">{SCOPE_LABELS[c.scope]}</td>
                    <td className="hidden px-4 py-3 text-muted-foreground md:table-cell">{c.permitted_uses.length} use{c.permitted_uses.length === 1 ? "" : "s"}</td>
                    <td className="px-4 py-3">
                      <Badge className={STATUS[c.status]?.className}>{STATUS[c.status]?.label ?? c.status}</Badge>
                      {c.status === "active" && days !== null && days <= 30 && <span className="ml-2 text-xs text-amber-400">ends in {days} day{days === 1 ? "" : "s"}</span>}
                    </td>
                    <td className="hidden px-4 py-3 text-muted-foreground sm:table-cell">{formatDate(c.granted_at)} – {c.expires_at ? formatDate(c.expires_at) : "no end date"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {!seesPrivate && consents.length > 0 && (
        <p className="mt-3 flex items-center gap-1.5 text-xs text-muted-foreground"><Lock className="h-3 w-3" /> Contact details and signed documents are visible to owners and admins only.</p>
      )}

      {recording && <RecordConsentDialog tenantId={tenantId} onClose={() => setRecording(false)} />}
      {open && <ConsentDialog key={open.id} tenantId={tenantId} consent={open} canWithdraw={canWithdraw} seesPrivate={seesPrivate} onClose={() => setOpenId(null)} />}
    </>
  );
}

function ConsentDialog({ tenantId, consent: c, canWithdraw, seesPrivate, onClose }) {
  const [withdrawing, setWithdrawing] = useState(false);
  const [reason, setReason] = useState("");
  const queryClient = useQueryClient();
  const onError = (e) => toast.error(friendlyError(e));
  const evidence = useMutation({
    mutationFn: () => getConsentEvidence({ data: { tenantId, consentId: c.id } }),
    onSuccess: (r) => {
      if (!r.unchanged) toast.warning("This document doesn't match the one originally recorded.");
      window.open(r.url, "_blank", "noopener,noreferrer");
    },
    onError,
  });
  const withdraw = useMutation({
    mutationFn: () => withdrawConsent({ data: { tenantId, consentId: c.id, reason: reason.trim() } }),
    onSuccess: async () => { await queryClient.invalidateQueries({ queryKey: ["ws", tenantId, "consents"] }); toast.success("Consent withdrawn. It can no longer be used."); onClose(); },
    onError,
  });

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex flex-wrap items-center gap-2">{c.subject_name} <Badge className={STATUS[c.status]?.className}>{STATUS[c.status]?.label}</Badge></DialogTitle>
          <DialogDescription>{SCOPE_LABELS[c.scope]}{c.jurisdiction ? ` · ${c.jurisdiction}` : ""}</DialogDescription>
        </DialogHeader>
        <dl className="mt-2 space-y-4 text-sm">
          <Row label="Allowed uses">
            <ul className="list-inside list-disc space-y-0.5">{c.permitted_uses.map((u) => <li key={u}>{CONSENT_USES[u] ?? u}</li>)}</ul>
          </Row>
          <Row label="Valid">{formatDate(c.granted_at)} – {c.expires_at ? formatDate(c.expires_at) : "no end date"}</Row>
          {seesPrivate && (
            <>
              <Row label="Contact">{c.subject_contact}</Row>
              {c.guardian_name && <Row label="Signed by guardian">{c.guardian_name}</Row>}
              <Row label="Recorded">{c.recorded_by} on {formatDate(c.created_date)}</Row>
              {c.notes && <Row label="Notes"><span className="whitespace-pre-wrap">{c.notes}</span></Row>}
            </>
          )}
          {c.withdrawn_at && (
            <div className="rounded-lg border border-destructive/40 bg-destructive/10 p-3">
              <p className="font-medium">Withdrawn on {formatDate(c.withdrawn_at)}</p>
              {seesPrivate && <p className="mt-1 text-muted-foreground">{c.withdrawal_reason} — recorded by {c.withdrawn_by}</p>}
            </div>
          )}
        </dl>

        {withdrawing && (
          <div className="mt-4 space-y-2 rounded-lg border border-destructive/40 p-3">
            <Label htmlFor="wd-reason">How and why did {c.subject_name} withdraw?</Label>
            <Textarea id="wd-reason" rows={3} maxLength={1000} placeholder="e.g. Emailed on 3 January asking us to stop using her likeness." value={reason} onChange={(e) => setReason(e.target.value)} />
            <p className="text-xs text-muted-foreground">This takes effect immediately and can't be undone. Work already published isn't removed automatically.</p>
          </div>
        )}

        <DialogFooter className="mt-4 gap-2">
          {seesPrivate && (
            <Button variant="outline" disabled={evidence.isPending} onClick={() => evidence.mutate()}>
              <Paperclip className="mr-1 h-4 w-4" /> Signed document
            </Button>
          )}
          {canWithdraw && !c.withdrawn_at && (withdrawing ? (
            <Button variant="destructive" disabled={!reason.trim() || withdraw.isPending} onClick={() => withdraw.mutate()}>Confirm withdrawal</Button>
          ) : (
            <Button variant="ghost" className="text-destructive hover:text-destructive" onClick={() => setWithdrawing(true)}><ShieldAlert className="mr-1 h-4 w-4" /> Record withdrawal</Button>
          ))}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const Row = ({ label, children }) => (
  <div className="grid grid-cols-[130px_1fr] gap-3">
    <dt className="text-muted-foreground">{label}</dt>
    <dd>{children}</dd>
  </div>
);

const today = () => new Date().toISOString().slice(0, 10);
const toIso = (d) => (d ? new Date(`${d}T00:00:00`).toISOString() : null);

function RecordConsentDialog({ tenantId, onClose }) {
  const [form, setForm] = useState({
    subject_name: "", subject_contact: "", subject_type: "adult", guardian_name: "", scope: "likeness",
    permitted_uses: [], granted_at: today(), expires_at: "", jurisdiction: "", notes: "", confirmed: false,
  });
  const [evidence, setEvidence] = useState(null);
  const fileInput = useRef(null);
  const queryClient = useQueryClient();
  const set = (k) => (v) => setForm((f) => ({ ...f, [k]: v }));
  const onError = (e) => toast.error(friendlyError(e));

  const upload = useMutation({
    mutationFn: (file) => {
      if (file.size > MAX_UPLOAD_BYTES) throw new Error(`The file is larger than ${MAX_UPLOAD_BYTES / 1024 / 1024} MB.`);
      const fd = new FormData();
      fd.set("tenantId", tenantId);
      fd.set("file", file);
      return uploadConsentEvidence({ data: fd });
    },
    onSuccess: (r) => setEvidence(r),
    onError,
  });
  const save = useMutation({
    mutationFn: () => recordConsent({
      data: {
        tenantId,
        consent: { ...form, granted_at: toIso(form.granted_at), expires_at: toIso(form.expires_at), evidence_asset_id: evidence.evidenceAssetId },
      },
    }),
    onSuccess: async () => { await queryClient.invalidateQueries({ queryKey: ["ws", tenantId, "consents"] }); toast.success("Consent recorded"); onClose(); },
    onError,
  });

  const toggleUse = (u) => set("permitted_uses")(form.permitted_uses.includes(u) ? form.permitted_uses.filter((x) => x !== u) : [...form.permitted_uses, u]);
  const minor = form.subject_type === "minor_with_guardian";
  const ready = form.subject_name.trim() && form.subject_contact.trim().length >= 3 && form.permitted_uses.length && form.granted_at && evidence && form.confirmed && (!minor || form.guardian_name.trim());

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-2xl">
        <form onSubmit={(e) => { e.preventDefault(); if (ready) save.mutate(); }}>
          <DialogHeader>
            <DialogTitle>Record consent</DialogTitle>
            <DialogDescription>Attach the signed form. Once saved, this record can't be edited, only withdrawn.</DialogDescription>
          </DialogHeader>
          <div className="mt-6 space-y-6">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2"><Label htmlFor="cs-name">Person's full name *</Label><Input id="cs-name" maxLength={120} value={form.subject_name} onChange={(e) => set("subject_name")(e.target.value)} /></div>
              <div className="space-y-2"><Label htmlFor="cs-contact">Email or phone *</Label><Input id="cs-contact" maxLength={200} placeholder="So they can be reached, e.g. to withdraw" value={form.subject_contact} onChange={(e) => set("subject_contact")(e.target.value)} /></div>
            </div>

            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">Age</legend>
              <RadioGroup value={form.subject_type} onValueChange={set("subject_type")} className="flex flex-wrap gap-4">
                <div className="flex items-center gap-2"><RadioGroupItem id="st-adult" value="adult" /><Label htmlFor="st-adult" className="font-normal">Adult</Label></div>
                <div className="flex items-center gap-2"><RadioGroupItem id="st-minor" value="minor_with_guardian" /><Label htmlFor="st-minor" className="font-normal">Under 18, signed by a parent or guardian</Label></div>
              </RadioGroup>
              {minor && <Input aria-label="Parent or guardian name" maxLength={120} placeholder="Parent or guardian's full name *" value={form.guardian_name} onChange={(e) => set("guardian_name")(e.target.value)} />}
            </fieldset>

            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">What may be used</legend>
              <RadioGroup value={form.scope} onValueChange={set("scope")} className="flex flex-wrap gap-4">
                {Object.entries(SCOPE_LABELS).map(([k, l]) => (
                  <div key={k} className="flex items-center gap-2"><RadioGroupItem id={`sc-${k}`} value={k} /><Label htmlFor={`sc-${k}`} className="font-normal">{l}</Label></div>
                ))}
              </RadioGroup>
            </fieldset>

            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">Allowed uses *</legend>
              <div className="grid gap-2 sm:grid-cols-2">
                {Object.entries(CONSENT_USES).map(([k, l]) => (
                  <label key={k} htmlFor={`use-${k}`} className={cn("flex cursor-pointer items-start gap-2 rounded-lg border p-2.5 text-sm", form.permitted_uses.includes(k) ? "border-primary bg-primary/5" : "border-border")}>
                    <Checkbox id={`use-${k}`} className="mt-0.5" checked={form.permitted_uses.includes(k)} onCheckedChange={() => toggleUse(k)} />
                    {l}
                  </label>
                ))}
              </div>
            </fieldset>

            <div className="grid gap-4 sm:grid-cols-3">
              <div className="space-y-2"><Label htmlFor="cs-from">Valid from *</Label><Input id="cs-from" type="date" value={form.granted_at} onChange={(e) => set("granted_at")(e.target.value)} /></div>
              <div className="space-y-2"><Label htmlFor="cs-to">Valid until</Label><Input id="cs-to" type="date" min={form.granted_at} value={form.expires_at} onChange={(e) => set("expires_at")(e.target.value)} /></div>
              <div className="space-y-2"><Label htmlFor="cs-where">Country or region</Label><Input id="cs-where" maxLength={80} placeholder="e.g. Ontario, Canada" value={form.jurisdiction} onChange={(e) => set("jurisdiction")(e.target.value)} /></div>
            </div>

            <div className="space-y-2">
              <Label>Signed consent form *</Label>
              <div className="flex flex-wrap items-center gap-3 rounded-lg border border-dashed border-border p-3">
                <Button type="button" variant="outline" size="sm" disabled={upload.isPending} onClick={() => fileInput.current?.click()}>
                  {upload.isPending ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Paperclip className="mr-1 h-4 w-4" />} {evidence ? "Replace" : "Attach PDF or photo"}
                </Button>
                {evidence ? <span className="flex items-center gap-1.5 text-sm"><CheckCircle2 className="h-4 w-4 text-primary" /> {evidence.name}</span>
                  : <span className="text-xs text-muted-foreground">Kept private; only owners and admins can open it.</span>}
                <input ref={fileInput} type="file" accept={EVIDENCE_ACCEPT_ATTR} className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) upload.mutate(f); e.target.value = ""; }} />
              </div>
            </div>

            <div className="space-y-2"><Label htmlFor="cs-notes">Notes</Label><Textarea id="cs-notes" rows={2} maxLength={2000} value={form.notes} onChange={(e) => set("notes")(e.target.value)} /></div>

            <label htmlFor="cs-confirm" className="flex cursor-pointer items-start gap-2 rounded-lg bg-secondary/50 p-3 text-sm">
              <Checkbox id="cs-confirm" className="mt-0.5" checked={form.confirmed} onCheckedChange={(v) => set("confirmed")(v === true)} />
              I confirm {form.subject_name.trim() || "this person"}{minor ? " (through their parent or guardian)" : ""} signed the attached form agreeing to these uses, and was told how to withdraw consent.
            </label>
          </div>
          <DialogFooter className="mt-6">
            <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={!ready || save.isPending}>{save.isPending ? "Saving…" : "Save consent record"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
