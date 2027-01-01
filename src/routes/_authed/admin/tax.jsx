// Tax records and settings (legal framework, Phase 2). Finance staff and administrators see records and
// export them; administrators record registrations and exemptions. The server checks every permission.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, createFileRoute, useNavigate } from "@tanstack/react-router";
import { ArrowLeft, Download, RefreshCw } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { z } from "zod";
import { AccountMenu } from "@/components/studio/AccountMenu";
import { AdvarixLogo } from "@/components/studio/Brand";
import { ErrorState, Loading, PageHeader, StatCard, friendlyError } from "@/components/studio/parts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { getMyStaffRole } from "@/lib/staff-fns";
import { REGISTRATION_LABEL } from "@/lib/tax";
import { exportTaxRecords, getTaxOverview, saveTaxExemption, saveTaxRegistration, syncTaxRecords } from "@/lib/tax-fns";

const today = () => new Date().toISOString().slice(0, 10);
const yearStart = () => `${new Date().getUTCFullYear()}-01-01`;
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const Route = createFileRoute("/_authed/admin/tax")({
  validateSearch: z.object({ from: day.optional(), to: day.optional() }),
  head: () => ({ meta: [{ title: "Tax · Advarix Studio admin" }] }),
  component: TaxAdmin,
});

const money = (minor, currency = "usd") => (minor == null ? "—" : new Intl.NumberFormat("en-US", { style: "currency", currency: currency.toUpperCase() }).format(minor / 100));
const date = (iso) => (iso ? new Date(iso).toLocaleDateString(undefined, { dateStyle: "medium" }) : "—");

function TaxAdmin() {
  const search = Route.useSearch();
  const from = search.from ?? yearStart();
  const to = search.to ?? today();
  const navigate = useNavigate({ from: Route.fullPath });
  const qc = useQueryClient();
  const { data: staff } = useQuery({ queryKey: ["me", "staff"], queryFn: () => getMyStaffRole() });
  const canView = Boolean(staff?.can?.["tax.view"]);
  const isAdmin = Boolean(staff?.can?.["admin.only"]);
  const { data, error, isPending, refetch } = useQuery({ queryKey: ["admin", "tax", from, to], queryFn: () => getTaxOverview({ data: { from, to } }), enabled: canView });
  const [dialog, setDialog] = useState(null);
  const sync = useMutation({
    mutationFn: () => syncTaxRecords(),
    onSuccess: (r) => { toast.success(r.created ? `Recorded ${r.created} new transaction${r.created === 1 ? "" : "s"}.` : "Records are up to date."); qc.invalidateQueries({ queryKey: ["admin", "tax"] }); },
    onError: (e) => toast.error(friendlyError(e)),
  });
  const download = useMutation({
    mutationFn: () => exportTaxRecords({ data: { from, to } }),
    onSuccess: (r) => {
      const url = URL.createObjectURL(new Blob([r.csv], { type: "text/csv;charset=utf-8" }));
      const a = Object.assign(document.createElement("a"), { href: url, download: r.filename });
      a.click();
      URL.revokeObjectURL(url);
      toast.success(`Exported ${r.rows} records.`);
    },
    onError: (e) => toast.error(friendlyError(e)),
  });
  const setRange = (k, v) => day.safeParse(v).success && navigate({ search: { from, to, [k]: v }, replace: true });
  const usd = data?.totals?.usd ?? { sales_minor: 0, refunds_minor: 0, net_minor: 0, tax_minor: 0, sales: 0, refunds: 0, unknown_refunds: 0 };
  return (
    <div className="min-h-screen">
      <header className="flex items-center justify-between border-b border-border px-6 py-4"><AdvarixLogo /><AccountMenu /></header>
      <main id="main" tabIndex={-1} className="mx-auto max-w-6xl space-y-8 px-6 py-10">
        <Link to="/admin" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="h-4 w-4" /> Admin</Link>
        <PageHeader title="Tax" description="A record of every sale and refund, for your accountant. Studio doesn't give tax advice, and records registrations only from the tax authority's documents." />
        {!staff ? <Loading /> : !canView ? (
          <p className="rounded-xl border border-border bg-card p-6 text-sm text-muted-foreground">Only administrators and finance staff can see tax records.</p>
        ) : isPending ? <Loading /> : error ? <ErrorState error={error} onRetry={refetch} /> : (
          <>
            <div role="note" className={`rounded-xl border p-4 text-sm ${data.status.registered ? "border-amber-500/40 bg-amber-500/10 text-amber-100" : "border-border bg-card"}`}>
              <p className="font-medium">Tax collection: off</p>
              <p className="mt-1 text-muted-foreground">
                {data.status.registered
                  ? "A registration is in force, but Base44's checkout can't add tax. Talk to your accountant, then move checkout to Stripe Tax before collecting."
                  : "No registration is recorded, and Base44's checkout can't add tax. Customers see: "}
                {!data.status.registered && <q>{data.disclosure}</q>}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">Seller: {data.seller.name}, {data.seller.address}.</p>
            </div>

            <section aria-labelledby="rec-h" className="space-y-4">
              <div className="flex flex-wrap items-end justify-between gap-3">
                <h2 id="rec-h" className="font-medium">Transactions</h2>
                <div className="flex flex-wrap items-end gap-2">
                  <div><Label htmlFor="t-from" className="text-xs">From</Label><Input id="t-from" type="date" value={from} onChange={(e) => setRange("from", e.target.value)} className="h-9" /></div>
                  <div><Label htmlFor="t-to" className="text-xs">To</Label><Input id="t-to" type="date" value={to} onChange={(e) => setRange("to", e.target.value)} className="h-9" /></div>
                  <Button variant="outline" size="sm" onClick={() => sync.mutate()} disabled={sync.isPending}><RefreshCw className={`mr-1 h-4 w-4 ${sync.isPending ? "animate-spin" : ""}`} aria-hidden /> Update records</Button>
                  <Button size="sm" onClick={() => download.mutate()} disabled={download.isPending}><Download className="mr-1 h-4 w-4" aria-hidden /> Export CSV</Button>
                </div>
              </div>
              <div className="grid gap-4 sm:grid-cols-4">
                <StatCard label="Sales" value={money(usd.sales_minor)} hint={`${usd.sales} payment${usd.sales === 1 ? "" : "s"}`} />
                <StatCard label="Refunds" value={money(usd.refunds_minor)} hint={usd.unknown_refunds ? `${usd.unknown_refunds} to confirm in Stripe` : `${usd.refunds} refund${usd.refunds === 1 ? "" : "s"}`} />
                <StatCard label="Net" value={money(usd.net_minor)} />
                <StatCard label="Tax collected" value={money(usd.tax_minor)} hint="Collection is off" />
              </div>
              {data.records.length === 0 ? (
                <p className="rounded-xl border border-dashed border-border py-8 text-center text-sm text-muted-foreground">No transactions in these dates.</p>
              ) : (
                <div className="overflow-x-auto rounded-xl border border-border">
                  <table className="w-full text-sm">
                    <caption className="sr-only">Sales and refunds</caption>
                    <thead className="bg-secondary/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                      <tr>
                        <th scope="col" className="px-4 py-3 font-medium">Date</th>
                        <th scope="col" className="px-4 py-3 font-medium">What</th>
                        <th scope="col" className="hidden px-4 py-3 font-medium md:table-cell">Reference</th>
                        <th scope="col" className="px-4 py-3 text-right font-medium">Amount</th>
                        <th scope="col" className="px-4 py-3 text-right font-medium">Tax</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border tabular-nums">
                      {data.records.map((r) => (
                        <tr key={r.key}>
                          <td className="px-4 py-3 text-muted-foreground">{date(r.occurred_at)}</td>
                          <td className="px-4 py-3">{r.type === "refund" && <Badge variant="outline" className="mr-2">Refund</Badge>}{r.description}</td>
                          <td className="hidden max-w-[14rem] truncate px-4 py-3 text-xs text-muted-foreground md:table-cell">{r.processor_reference || "—"}</td>
                          <td className="px-4 py-3 text-right">{money(r.net_minor, r.currency)}</td>
                          <td className="px-4 py-3 text-right text-muted-foreground">{money(r.tax_minor, r.currency)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {data.shown > data.records.length && <p className="text-xs text-muted-foreground">Showing {data.records.length} of {data.shown}; the CSV has them all.</p>}
            </section>

            <section aria-labelledby="reg-h" className="space-y-3">
              <div className="flex items-center justify-between gap-3">
                <h2 id="reg-h" className="font-medium">Registrations</h2>
                {isAdmin && <Button variant="outline" size="sm" onClick={() => setDialog({ type: "registration" })}>Add registration</Button>}
              </div>
              {data.registrations.length === 0 ? (
                <p className="rounded-xl border border-dashed border-border p-6 text-sm text-muted-foreground">None recorded. Record one only when a tax authority has issued it (or you've applied), with your accountant's advice on where you need to register.</p>
              ) : (
                <ul className="space-y-2">{data.registrations.map((g) => (
                  <li key={g.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border p-3 text-sm">
                    <span><span className="font-medium">{g.country}{g.region ? `-${g.region}` : ""} {g.tax_type}</span> <span className="text-muted-foreground">{g.registration_number || "number pending"} · from {g.effective_from || "—"}{g.ended_on ? ` to ${g.ended_on}` : ""}</span></span>
                    <span className="flex items-center gap-2"><Badge variant="outline">{REGISTRATION_LABEL[g.status]}</Badge>{isAdmin && <Button variant="link" size="sm" className="h-auto p-0" onClick={() => setDialog({ type: "registration", row: g })}>Edit</Button>}</span>
                  </li>
                ))}</ul>
              )}
            </section>

            <section aria-labelledby="class-h" className="grid gap-6 md:grid-cols-2">
              <div>
                <h2 id="class-h" className="mb-3 font-medium">What Studio sells</h2>
                <ul className="space-y-1 text-sm text-muted-foreground">{Object.entries(data.classes).map(([k, v]) => <li key={k}>{v}</li>)}</ul>
                <p className="mt-2 text-xs text-muted-foreground">Descriptions for your accountant, who decides how each is taxed where you register.</p>
              </div>
              <div>
                <div className="mb-3 flex items-center justify-between gap-3">
                  <h2 className="font-medium">Exemption certificates</h2>
                  {isAdmin && <Button variant="outline" size="sm" onClick={() => setDialog({ type: "exemption" })}>Add exemption</Button>}
                </div>
                {data.exemptions.length === 0 ? <p className="text-sm text-muted-foreground">None recorded.</p> : (
                  <ul className="space-y-1 text-sm">{data.exemptions.map((x) => <li key={x.id}>{x.tenant_id} · {x.country}{x.region ? `-${x.region}` : ""} · {x.certificate_id || "no number"} · {x.status}</li>)}</ul>
                )}
              </div>
            </section>
          </>
        )}
      </main>
      {dialog?.type === "registration" && <RegistrationDialog row={dialog.row} onClose={() => setDialog(null)} />}
      {dialog?.type === "exemption" && <ExemptionDialog onClose={() => setDialog(null)} />}
    </div>
  );
}

function Field({ id, label, children }) {
  return <div><Label htmlFor={id}>{label}</Label>{children}</div>;
}

function RegistrationDialog({ row, onClose }) {
  const qc = useQueryClient();
  const [f, setF] = useState({ country: row?.country ?? "US", region: row?.region ?? "", tax_type: row?.tax_type ?? "", registration_number: row?.registration_number ?? "", status: row?.status ?? "pending", effective_from: row?.effective_from ?? "", ended_on: row?.ended_on ?? "", filing_frequency: row?.filing_frequency ?? "", source_note: row?.source_note ?? "" });
  const [confirm, setConfirm] = useState(false);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const save = useMutation({
    mutationFn: () => saveTaxRegistration({ data: { ...(row ? { id: row.id } : {}), ...f, confirm } }),
    onSuccess: () => { toast.success("Registration saved."); qc.invalidateQueries({ queryKey: ["admin", "tax"] }); onClose(); },
    onError: (e) => toast.error(friendlyError(e)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader><DialogTitle>{row ? "Edit registration" : "Add registration"}</DialogTitle><DialogDescription>Only from the tax authority's documents. Recording it doesn't start collecting tax.</DialogDescription></DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field id="g-country" label="Country (2 letters)"><Input id="g-country" maxLength={2} value={f.country} onChange={set("country")} /></Field>
          <Field id="g-region" label="State or province"><Input id="g-region" value={f.region} onChange={set("region")} /></Field>
          <Field id="g-type" label="Kind of tax"><Input id="g-type" placeholder="Sales tax, GST/HST, VAT" value={f.tax_type} onChange={set("tax_type")} /></Field>
          <Field id="g-status" label="Status">
            <Select value={f.status} onValueChange={(v) => setF({ ...f, status: v })}>
              <SelectTrigger id="g-status"><SelectValue /></SelectTrigger>
              <SelectContent>{Object.entries(REGISTRATION_LABEL).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}</SelectContent>
            </Select>
          </Field>
          <Field id="g-number" label="Registration number"><Input id="g-number" value={f.registration_number} onChange={set("registration_number")} /></Field>
          <Field id="g-freq" label="Filing frequency"><Input id="g-freq" placeholder="Monthly, quarterly…" value={f.filing_frequency} onChange={set("filing_frequency")} /></Field>
          <Field id="g-from" label="Effective from"><Input id="g-from" type="date" value={f.effective_from} onChange={set("effective_from")} /></Field>
          <Field id="g-ended" label="Ended on"><Input id="g-ended" type="date" value={f.ended_on} onChange={set("ended_on")} /></Field>
        </div>
        <Field id="g-source" label="Where this comes from"><Textarea id="g-source" rows={2} value={f.source_note} onChange={set("source_note")} placeholder="e.g. Registration letter dated …, filed by our accountant" /></Field>
        <label className="flex items-start gap-2 text-sm"><Checkbox checked={confirm} onCheckedChange={(v) => setConfirm(Boolean(v))} className="mt-0.5" /> These details come from the tax authority or our accountant.</label>
        <DialogFooter><Button variant="outline" onClick={onClose}>Cancel</Button><Button onClick={() => save.mutate()} disabled={!confirm || save.isPending}>Save</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ExemptionDialog({ onClose }) {
  const qc = useQueryClient();
  const [f, setF] = useState({ tenant_id: "", country: "US", region: "", certificate_id: "", expires_on: "", note: "", status: "active" });
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const save = useMutation({
    mutationFn: () => saveTaxExemption({ data: f }),
    onSuccess: () => { toast.success("Exemption saved."); qc.invalidateQueries({ queryKey: ["admin", "tax"] }); onClose(); },
    onError: (e) => toast.error(friendlyError(e)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader><DialogTitle>Add exemption certificate</DialogTitle><DialogDescription>Kept ready for when tax is collected.</DialogDescription></DialogHeader>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field id="x-ws" label="Workspace ID"><Input id="x-ws" value={f.tenant_id} onChange={set("tenant_id")} /></Field>
          <Field id="x-cert" label="Certificate number"><Input id="x-cert" value={f.certificate_id} onChange={set("certificate_id")} /></Field>
          <Field id="x-country" label="Country (2 letters)"><Input id="x-country" maxLength={2} value={f.country} onChange={set("country")} /></Field>
          <Field id="x-region" label="State or province"><Input id="x-region" value={f.region} onChange={set("region")} /></Field>
          <Field id="x-exp" label="Expires on"><Input id="x-exp" type="date" value={f.expires_on} onChange={set("expires_on")} /></Field>
        </div>
        <Field id="x-note" label="What it covers, and where the certificate is kept"><Textarea id="x-note" rows={2} value={f.note} onChange={set("note")} /></Field>
        <DialogFooter><Button variant="outline" onClick={onClose}>Cancel</Button><Button onClick={() => save.mutate()} disabled={!f.tenant_id || save.isPending}>Save</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
