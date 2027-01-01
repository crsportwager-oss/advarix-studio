// Refund requests for staff (legal framework, Phase 1). Finance and support staff can see them; finance
// staff and administrators decide. The server checks every permission again.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, createFileRoute, useNavigate } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { z } from "zod";
import { AccountMenu } from "@/components/studio/AccountMenu";
import { AdvarixLogo } from "@/components/studio/Brand";
import { ErrorState, Loading, PageHeader, friendlyError } from "@/components/studio/parts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { decideRefundRequest, getRefundRequest, listRefundRequests, refundAttachmentLink, startRefundReview } from "@/lib/refund-fns";
import { STATUS_LABEL, isOutsideRefund, money } from "@/lib/refunds";
import { getMyStaffRole } from "@/lib/staff-fns";

export const Route = createFileRoute("/_authed/admin/refunds")({
  validateSearch: z.object({ id: z.string().max(64).optional(), show: z.enum(["open", "all"]).optional() }),
  head: () => ({ meta: [{ title: "Refunds · Advarix Studio admin" }] }),
  component: RefundsAdmin,
});

const when = (iso) => (iso ? new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "—");

function RefundsAdmin() {
  const { id, show = "open" } = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
  const { data: staff } = useQuery({ queryKey: ["me", "staff"], queryFn: () => getMyStaffRole() });
  const canView = Boolean(staff?.can?.["refunds.view"]);
  const { data, error, isPending, refetch } = useQuery({ queryKey: ["admin", "refunds", show], queryFn: () => listRefundRequests({ data: { status: show } }), enabled: canView });
  return (
    <div className="min-h-screen">
      <header className="flex items-center justify-between border-b border-border px-6 py-4"><AdvarixLogo /><AccountMenu /></header>
      <main id="main" tabIndex={-1} className="mx-auto max-w-6xl px-6 py-10">
        <Link to="/admin" className="mb-6 inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="h-4 w-4" /> Admin</Link>
        <PageHeader title="Refunds" description="Customers' refund requests. Approving a refund sends it through the payment processor; it shows as refunded only once the processor confirms it. Every decision is logged." />
        {!staff ? <Loading /> : !canView ? (
          <p className="rounded-xl border border-border bg-card p-6 text-sm text-muted-foreground">Only administrators, finance and support staff can see refund requests.</p>
        ) : (
          <div className="grid gap-6 lg:grid-cols-[22rem_1fr]">
            <div>
              <div className="mb-3 flex gap-2">
                {["open", "all"].map((s) => <Button key={s} size="sm" variant={show === s ? "default" : "outline"} onClick={() => navigate({ search: { show: s }, replace: true })}>{s === "open" ? "Open" : "All"}</Button>)}
              </div>
              {isPending ? <Loading /> : error ? <ErrorState error={error} onRetry={refetch} /> : data.requests.length === 0 ? (
                <p className="rounded-xl border border-dashed border-border py-8 text-center text-sm text-muted-foreground">No {show === "open" ? "open " : ""}requests.</p>
              ) : (
                <ul className="space-y-2">
                  {data.requests.map((r) => (
                    <li key={r.id}>
                      <button type="button" onClick={() => navigate({ search: { show, id: r.id }, replace: true })} aria-current={r.id === id ? "true" : undefined}
                        className={`w-full rounded-lg border p-3 text-left text-sm ${r.id === id ? "border-primary bg-primary/5" : "border-border hover:bg-secondary/40"}`}>
                        <div className="flex items-center justify-between gap-2"><span className="font-medium">{r.workspace}</span><Badge variant="outline">{r.status_label}</Badge></div>
                        <div className="mt-1 text-muted-foreground">{r.purchase_label || r.kind_label} · {r.reason_label}</div>
                        <div className="text-xs text-muted-foreground">{r.reference} · {when(r.created_date)}</div>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            {id ? <RequestPanel key={id} id={id} canManage={Boolean(staff?.can?.["refunds.manage"])} /> : <p className="text-sm text-muted-foreground">Choose a request.</p>}
          </div>
        )}
      </main>
    </div>
  );
}

function RequestPanel({ id, canManage }) {
  const qc = useQueryClient();
  const { data, error, isPending, refetch } = useQuery({ queryKey: ["admin", "refund", id], queryFn: () => getRefundRequest({ data: { requestId: id } }) });
  const refresh = () => qc.invalidateQueries({ queryKey: ["admin", "refund"] }) && qc.invalidateQueries({ queryKey: ["admin", "refunds"] });
  const review = useMutation({ mutationFn: () => startRefundReview({ data: { requestId: id } }), onSuccess: () => { toast.success("Marked as under review."); refresh(); }, onError: (e) => toast.error(friendlyError(e)) });
  const file = useMutation({ mutationFn: (index) => refundAttachmentLink({ data: { requestId: id, index } }), onSuccess: (r) => window.open(r.url, "_blank", "noopener,noreferrer"), onError: (e) => toast.error(friendlyError(e)) });
  if (isPending) return <Loading />;
  if (error) return <ErrorState error={error} onRetry={refetch} />;
  const { request: r, suggestion: s } = data;
  const open = ["submitted", "under_review", "failed"].includes(r.status);
  return (
    <section aria-labelledby="rq-h" className="space-y-5 rounded-xl border border-border bg-card p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="rq-h" className="text-lg font-medium">{r.reference}: {r.purchase_label || r.kind_label}</h2>
        <Badge variant="outline">{STATUS_LABEL[r.status]}</Badge>
      </div>
      <div className="grid gap-2 text-sm sm:grid-cols-2">
        <div><span className="text-muted-foreground">Workspace:</span> {r.workspace}</div>
        <div><span className="text-muted-foreground">Asked by:</span> {r.requested_by_email}</div>
        <div><span className="text-muted-foreground">Reason:</span> {r.reason_label}</div>
        <div><span className="text-muted-foreground">Paid:</span> {r.amount_minor != null ? money(r.amount_minor, r.currency) : "—"}</div>
      </div>
      <p className="whitespace-pre-wrap rounded-lg border border-border bg-background p-3 text-sm">{r.details}</p>
      {r.attachments.length > 0 && (
        <div className="flex flex-wrap gap-2">{r.attachments.map((a) => <Button key={a.index} variant="outline" size="sm" onClick={() => file.mutate(a.index)}>Open {a.name}</Button>)}</div>
      )}
      {s && (
        <div role="note" className="rounded-lg border border-sky-500/30 bg-sky-500/10 p-3 text-sm text-sky-100">
          <p>{s.note}</p>
          <p className="mt-1">Credits: {s.credits ?? "—"}{s.used != null ? `, used ${s.used}` : " (ledger not answering)"}. {s.amount_minor != null ? `Suggested refund: ${money(s.amount_minor, r.currency)}.` : ""}</p>
        </div>
      )}
      {r.decision_reason && <p className="text-sm"><span className="text-muted-foreground">Decision:</span> {r.decision_reason} ({r.decided_by_email})</p>}
      {r.provider_refund_id && <p className="text-xs text-muted-foreground">Processor refund {r.provider_refund_id}: {r.provider_refund_status}{r.credits_removed != null ? ` · ${r.credits_removed} unused plan credits removed` : ""}</p>}
      {canManage && open && (
        <>
          {r.status === "submitted" && <Button variant="outline" onClick={() => review.mutate()} disabled={review.isPending}>Mark as under review</Button>}
          <DecisionForm request={r} suggestion={s} onDone={refresh} />
        </>
      )}
      {!canManage && open && <p className="text-sm text-muted-foreground">Finance staff or an administrator decide refunds.</p>}
      <div>
        <h3 className="mb-2 text-sm font-medium">History</h3>
        <ol className="space-y-1 text-xs text-muted-foreground">{r.history.map((h, i) => <li key={i}>{when(h.at)}: {STATUS_LABEL[h.status] ?? h.status} · {h.by}{h.note ? ` · ${h.note}` : ""}</li>)}</ol>
      </div>
    </section>
  );
}

function DecisionForm({ request: r, suggestion: s, onDone }) {
  const outside = isOutsideRefund(r);
  const credits = r.kind === "credits_issue";
  const [reason, setReason] = useState("");
  const [amount, setAmount] = useState(s?.amount_minor != null ? (s.amount_minor / 100).toFixed(2) : r.amount_minor != null ? (r.amount_minor / 100).toFixed(2) : "");
  const [restore, setRestore] = useState("");
  const [reference, setReference] = useState("");
  const [confirmed, setConfirmed] = useState(false);
  const decide = useMutation({
    mutationFn: (decision) => decideRefundRequest({ data: {
      requestId: r.id, decision, reason: reason.trim(),
      ...(decision === "approve" && !credits ? { refund_amount_minor: Math.round(Number(amount) * 100) } : {}),
      ...(decision === "approve" && credits ? { credits_restore: Math.round(Number(restore)) } : {}),
      ...(decision === "approve" && outside ? { processor_reference: reference.trim(), processor_confirmed: confirmed } : {}),
    } }),
    onSuccess: (res) => { toast.success(`Done: ${STATUS_LABEL[res.status]}.`); onDone(); },
    onError: (e) => toast.error(friendlyError(e)),
  });
  return (
    <div className="space-y-3 rounded-lg border border-border p-4">
      <h3 className="text-sm font-medium">Decide</h3>
      <div><Label htmlFor="d-reason">Reason (the customer sees this)</Label><Textarea id="d-reason" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} /></div>
      {credits ? (
        <div><Label htmlFor="d-credits">Credits to restore</Label><Input id="d-credits" type="number" min="1" value={restore} onChange={(e) => setRestore(e.target.value)} /></div>
      ) : (
        <div><Label htmlFor="d-amount">Amount to refund ({String(r.currency || "usd").toUpperCase()})</Label><Input id="d-amount" type="number" min="0" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} /></div>
      )}
      {outside && (
        <>
          <p className="text-xs text-muted-foreground">Refund this in the payment processor's dashboard first (Studio can't pick the right payment for this request), then record it here.</p>
          <div><Label htmlFor="d-ref">Processor refund reference</Label><Input id="d-ref" value={reference} onChange={(e) => setReference(e.target.value)} /></div>
          <label className="flex items-start gap-2 text-sm"><Checkbox checked={confirmed} onCheckedChange={(v) => setConfirmed(Boolean(v))} className="mt-0.5" /> The payment processor shows this refund as succeeded.</label>
        </>
      )}
      {r.kind === "subscription" && !outside && <p className="text-xs text-muted-foreground">Approving ends the plan now and removes its unused plan credits.</p>}
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => decide.mutate("approve")} disabled={decide.isPending || !reason.trim()}>{credits ? "Approve and restore credits" : outside ? "Record refund" : "Approve and refund"}</Button>
        <Button variant="outline" onClick={() => decide.mutate("reject")} disabled={decide.isPending || !reason.trim()}>Reject</Button>
      </div>
    </div>
  );
}
