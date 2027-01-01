// Refund requests on the Credits page (legal framework, Phase 1): ask for a refund, attach files, get a
// reference, and follow the status. Owners, admins and billing members only (checked again on the server).
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { friendlyError } from "@/components/studio/parts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { listMyRefundRequests, listRefundOptions, submitRefundRequest, withdrawRefundRequest } from "@/lib/refund-fns";
import { KIND_LABEL, MAX_REFUND_FILES, REASONS_FOR, REASON_LABEL, money } from "@/lib/refunds";

const STYLE = {
  refunded: "border-emerald-500/40 bg-emerald-500/10 text-emerald-300",
  credits_restored: "border-emerald-500/40 bg-emerald-500/10 text-emerald-300",
  rejected: "border-border text-muted-foreground",
  withdrawn: "border-border text-muted-foreground",
  failed: "border-amber-500/40 bg-amber-500/10 text-amber-200",
};
const date = (iso) => (iso ? new Date(iso).toLocaleDateString(undefined, { dateStyle: "medium" }) : "");

export function RefundRequests({ tenantId }) {
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const { data } = useQuery({ queryKey: ["ws", tenantId, "refunds"], queryFn: () => listMyRefundRequests({ data: { tenantId } }) });
  const withdraw = useMutation({
    mutationFn: (requestId) => withdrawRefundRequest({ data: { tenantId, requestId } }),
    onSuccess: () => { toast.success("Request withdrawn."); qc.invalidateQueries({ queryKey: ["ws", tenantId, "refunds"] }); },
    onError: (e) => toast.error(friendlyError(e)),
  });
  const requests = data?.requests ?? [];
  return (
    <section className="mt-10" aria-labelledby="refunds-h">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 id="refunds-h" className="font-medium">Refunds</h2>
          <p className="text-sm text-muted-foreground">
            A new plan may qualify for a refund within 14 days; see the <a href="/refund-policy" className="text-primary underline underline-offset-2">Refund and Cancellation Policy</a>. Failed jobs are never charged.
          </p>
        </div>
        <Button variant="outline" onClick={() => setOpen(true)}>Request a refund</Button>
      </div>
      {requests.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border py-6 text-center text-sm text-muted-foreground">No refund requests.</p>
      ) : (
        <ul className="space-y-2">
          {requests.map((r) => (
            <li key={r.id} className="rounded-xl border border-border p-4 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="font-medium">{r.purchase_label || r.kind_label} <span className="font-normal text-muted-foreground">· {r.reference} · {date(r.created_date)}</span></div>
                <Badge variant="outline" className={STYLE[r.status] ?? "border-sky-500/40 bg-sky-500/10 text-sky-200"}>{r.status_label}</Badge>
              </div>
              <p className="mt-1 text-muted-foreground">{r.reason_label}</p>
              {r.decision_reason && <p className="mt-2">{r.decision_reason}</p>}
              {r.refund_amount_minor != null && ["refunded", "refund_pending", "approved"].includes(r.status) && <p className="mt-1 text-muted-foreground">Refund: {money(r.refund_amount_minor, r.currency)}{r.status === "refunded" && r.confirmed_at ? `, confirmed by the payment processor on ${date(r.confirmed_at)}` : ". Usually arrives within 5–10 business days after approval."}</p>}
              {r.credits_restore != null && r.status === "credits_restored" && <p className="mt-1 text-muted-foreground">{r.credits_restore.toLocaleString("en-US")} credits restored.</p>}
              {["submitted", "under_review"].includes(r.status) && <Button variant="link" size="sm" className="mt-1 h-auto p-0" onClick={() => withdraw.mutate(r.id)} disabled={withdraw.isPending}>Withdraw</Button>}
            </li>
          ))}
        </ul>
      )}
      {open && <RequestDialog tenantId={tenantId} onClose={() => setOpen(false)} />}
    </section>
  );
}

function RequestDialog({ tenantId, onClose }) {
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ["ws", tenantId, "refund-options"], queryFn: () => listRefundOptions({ data: { tenantId } }) });
  const [choice, setChoice] = useState("");
  const [reason, setReason] = useState("");
  const [details, setDetails] = useState("");
  const [files, setFiles] = useState([]);
  const [done, setDone] = useState(null);
  const purchases = data?.purchases ?? [];
  const selected = purchases.find((p) => `${p.kind}:${p.ref}` === choice);
  const kind = selected?.kind ?? (choice.startsWith("kind:") ? choice.slice(5) : "");
  const reasons = REASONS_FOR[kind] ?? [];
  const submit = useMutation({
    mutationFn: () => {
      const fd = new FormData();
      fd.set("tenantId", tenantId);
      fd.set("kind", kind);
      fd.set("purchaseRef", selected?.ref ?? "");
      fd.set("reason", reason);
      fd.set("details", details);
      for (const f of files) fd.append("files", f);
      return submitRefundRequest({ data: fd });
    },
    onSuccess: (r) => { setDone(r.request); qc.invalidateQueries({ queryKey: ["ws", tenantId, "refunds"] }); },
    onError: (e) => toast.error(friendlyError(e)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg">
        {done ? (
          <>
            <DialogHeader><DialogTitle>Request received</DialogTitle><DialogDescription>Reference {done.reference}. We've emailed you a confirmation.</DialogDescription></DialogHeader>
            <p className="text-sm text-muted-foreground">You can follow it here on the Credits page. If it's approved, the refund goes to your original payment method, usually within 5–10 business days after approval. It shows as refunded once the payment processor confirms it.</p>
            <DialogFooter><Button onClick={onClose}>Done</Button></DialogFooter>
          </>
        ) : (
          <>
            <DialogHeader><DialogTitle>Request a refund</DialogTitle><DialogDescription>Tell us what happened. We'll review it and let you know.</DialogDescription></DialogHeader>
            <div className="space-y-4">
              <div>
                <Label htmlFor="rf-what">What is it about?</Label>
                <Select value={choice} onValueChange={(v) => { setChoice(v); setReason(""); }}>
                  <SelectTrigger id="rf-what"><SelectValue placeholder="Choose a purchase" /></SelectTrigger>
                  <SelectContent>
                    {purchases.map((p) => (
                      <SelectItem key={`${p.kind}:${p.ref}`} value={`${p.kind}:${p.ref}`} disabled={p.refunded}>
                        {p.label} · {money(p.amount_minor, p.currency)} · {date(p.purchased_at)}{p.refunded ? " (refunded)" : p.kind === "subscription" && p.within_window ? " (within 14 days)" : ""}
                      </SelectItem>
                    ))}
                    {["credits_issue", "custom_development", "other"].map((k) => <SelectItem key={k} value={`kind:${k}`}>{KIND_LABEL[k]}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
              {kind && (
                <div>
                  <Label htmlFor="rf-why">Reason</Label>
                  <Select value={reason} onValueChange={setReason}>
                    <SelectTrigger id="rf-why"><SelectValue placeholder="Choose a reason" /></SelectTrigger>
                    <SelectContent>{reasons.map((r) => <SelectItem key={r} value={r}>{REASON_LABEL[r]}</SelectItem>)}</SelectContent>
                  </Select>
                  {reason === "new_subscription" && selected && !selected.within_window && <p className="mt-1 text-xs text-amber-200">This plan started more than 14 days ago. You can still ask; we'll explain what applies.</p>}
                </div>
              )}
              <div>
                <Label htmlFor="rf-details">Details</Label>
                <Textarea id="rf-details" rows={4} value={details} onChange={(e) => setDetails(e.target.value)} placeholder="What happened, and when? For a job, name the project and roughly when it ran." maxLength={4000} />
              </div>
              <div>
                <Label htmlFor="rf-files">Supporting files (optional, up to {MAX_REFUND_FILES}: PDF or image, 10 MB each)</Label>
                <Input id="rf-files" type="file" multiple accept="application/pdf,image/png,image/jpeg,image/webp" onChange={(e) => setFiles([...e.target.files].slice(0, MAX_REFUND_FILES))} />
              </div>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={onClose}>Cancel</Button>
              <Button onClick={() => submit.mutate()} disabled={!kind || !reason || details.trim().length < 10 || submit.isPending}>{submit.isPending ? "Sending…" : "Send request"}</Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
