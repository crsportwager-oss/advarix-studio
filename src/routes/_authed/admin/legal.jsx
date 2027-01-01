// Legal review dashboard (Phase 5): every legal document, its versions, counsel's decisions and what's
// published. Administrators only; the server functions check this again.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, createFileRoute, useNavigate } from "@tanstack/react-router";
import { ArrowLeft, FileText, Gavel, Globe, ShieldAlert } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { z } from "zod";
import { AccountMenu } from "@/components/studio/AccountMenu";
import { AdvarixLogo } from "@/components/studio/Brand";
import { ErrorState, Loading, PageHeader, friendlyError } from "@/components/studio/parts";
import { PROSE } from "@/components/legal/LegalDocPage";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/lib/AuthContext";
import { findAgreementAcceptances } from "@/lib/acceptance-fns";
import { LEGAL_KEYS, ORIGIN_LABEL, STATUS_LABEL, isEditable } from "@/lib/legal-docs";
import {
  createLegalVersion, getLegalDocument, legalEvidenceLink, listLegalDocuments, moveLegalVersion, publishLegalVersion,
  recordCounselDecision, updateLegalDraft,
} from "@/lib/legal-fns";
import { renderLegalText } from "@/lib/legal-pages";

export const Route = createFileRoute("/_authed/admin/legal")({
  validateSearch: z.object({ doc: z.enum(LEGAL_KEYS).optional(), v: z.string().max(64).optional() }),
  head: () => ({ meta: [{ title: "Legal review · Advarix Studio admin" }] }),
  component: LegalAdmin,
});

const STATUS_STYLE = {
  draft: "border-border text-muted-foreground",
  internal_review: "border-sky-500/40 bg-sky-500/10 text-sky-200",
  awaiting_counsel: "border-amber-500/40 bg-amber-500/10 text-amber-200",
  changes_requested: "border-orange-500/40 bg-orange-500/10 text-orange-200",
  approved: "border-emerald-500/40 bg-emerald-500/10 text-emerald-300",
  published: "border-emerald-500/40 bg-emerald-500/15 text-emerald-200",
  superseded: "border-border text-muted-foreground line-through",
};
const StatusBadge = ({ status }) => <Badge variant="outline" className={STATUS_STYLE[status]}>{STATUS_LABEL[status] ?? status}</Badge>;
const when = (iso) => (iso ? new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" }) : "—");

function LiveBadge({ live }) {
  if (live.kind === "approved") return <Badge variant="outline" className="border-emerald-500/40 bg-emerald-500/10 text-emerald-300">Live · approved by counsel · v{live.version}</Badge>;
  if (live.kind === "unreviewed") return <Badge variant="outline" className="border-amber-500/40 bg-amber-500/10 text-amber-200">Live · published before counsel review</Badge>;
  return <Badge variant="outline" className="text-muted-foreground">Not published</Badge>;
}

function LegalAdmin() {
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";
  const { doc } = Route.useSearch();
  return (
    <div className="min-h-screen">
      <header className="flex items-center justify-between border-b border-border px-6 py-4"><AdvarixLogo /><AccountMenu /></header>
      <main id="main" tabIndex={-1} className="mx-auto max-w-6xl px-6 py-10">
        <Link to={doc ? "/admin/legal" : "/admin"} search={{}} className="mb-6 inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="h-4 w-4" /> {doc ? "All documents" : "Admin"}</Link>
        {!isAdmin ? (
          <>
            <PageHeader title="Legal review" />
            <p className="rounded-xl border border-border bg-card p-6 text-sm text-muted-foreground">Only Advarix Studio administrators can manage legal documents.</p>
          </>
        ) : doc ? <DocumentView docKey={doc} /> : <><DocumentList /><AcceptanceLookup /></>}
      </main>
    </div>
  );
}

function Disclaimer() {
  return (
    <p role="note" className="mb-6 flex gap-3 rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-100">
      <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
      <span>Advarix Studio and its AI features are not lawyers, and AI drafts are not legal advice. Record an approval only when qualified counsel has approved that exact version in writing. Only approved versions can be published, and nothing is published automatically.</span>
    </p>
  );
}

function DocumentList() {
  const { data, error, isPending, refetch } = useQuery({ queryKey: ["admin", "legal"], queryFn: () => listLegalDocuments() });
  return (
    <>
      <PageHeader title="Legal review" description="Every legal document, from draft to internal review, lawyer review, approval and publication. Each version's text is fixed once it leaves Draft, so a review always refers to the exact text counsel saw." />
      <Disclaimer />
      {isPending ? <Loading /> : error ? <ErrorState error={error} onRetry={refetch} /> : (
        <div className="overflow-x-auto rounded-xl border border-border">
          <table className="w-full text-sm">
            <thead className="bg-card text-left text-muted-foreground">
              <tr><th scope="col" className="px-4 py-3 font-medium">Document</th><th scope="col" className="px-4 py-3 font-medium">Latest version</th><th scope="col" className="px-4 py-3 font-medium">Live</th><th scope="col" className="px-4 py-3"><span className="sr-only">Open</span></th></tr>
            </thead>
            <tbody>
              {data.documents.map((d) => (
                <tr key={d.key} className="border-t border-border">
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-2 font-medium text-foreground">{d.route ? <Globe className="h-4 w-4 text-muted-foreground" aria-hidden /> : <FileText className="h-4 w-4 text-muted-foreground" aria-hidden />}{d.title}</div>
                    <div className="text-xs text-muted-foreground">{d.route ?? "Contract template (not a public page)"}</div>
                  </td>
                  <td className="px-4 py-3">
                    {d.latest ? (
                      <div className="flex flex-wrap items-center gap-2"><span className="text-muted-foreground">v{d.latest.version}</span><StatusBadge status={d.latest.status} /><span className="text-xs text-muted-foreground">{ORIGIN_LABEL[d.latest.origin]}</span></div>
                    ) : <span className="text-muted-foreground">No versions yet{d.hasDraft ? " (starter draft available)" : ""}</span>}
                  </td>
                  <td className="px-4 py-3">{d.route ? <LiveBadge live={d.live} /> : <span className="text-xs text-muted-foreground">—</span>}</td>
                  <td className="px-4 py-3 text-right"><Button asChild size="sm" variant="outline"><Link to="/admin/legal" search={{ doc: d.key }}>Open</Link></Button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

function DocumentView({ docKey }) {
  const qc = useQueryClient();
  const navigate = useNavigate({ from: Route.fullPath });
  const { v: selectedId } = Route.useSearch();
  const { data, error, isPending, refetch } = useQuery({ queryKey: ["admin", "legal", docKey], queryFn: () => getLegalDocument({ data: { key: docKey } }) });
  const [dialog, setDialog] = useState(null);
  const refresh = () => { qc.invalidateQueries({ queryKey: ["admin", "legal"] }); };
  const select = (id) => navigate({ search: { doc: docKey, v: id }, replace: true });

  const create = useMutation({
    mutationFn: (input) => createLegalVersion({ data: { key: docKey, ...input } }),
    onSuccess: (r) => { toast.success(`Version ${r.version} created as a draft.`); refresh(); select(r.versionId); setDialog(null); },
    onError: (e) => toast.error(friendlyError(e)),
  });

  if (isPending) return <Loading />;
  if (error) return <ErrorState error={error} onRetry={refetch} />;
  const version = data.versions.find((v) => v.id === selectedId) ?? data.versions[0] ?? null;
  const reviews = data.reviews.filter((r) => version && r.version_id === version.id);

  return (
    <>
      <PageHeader title={data.document.title} description={data.document.route ? `Public page: ${data.document.route}` : "Contract template: sent to customers, not published as a page."} actions={data.document.route && <LiveBadge live={data.live} />} />
      <Disclaimer />
      {data.live.kind === "unreviewed" && !data.publication && (
        <p role="status" className="mb-6 rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground">The text bundled with the app is live at {data.document.route}. It hasn't been reviewed by counsel. It stays live until a version approved by counsel is published here.</p>
      )}
      {data.versions.length === 0 ? (
        <section className="rounded-xl border border-border bg-card p-6">
          <h2 className="font-medium">No versions yet</h2>
          <p className="mt-1 text-sm text-muted-foreground">Start from {data.starterDraft ? "the starter draft, or " : ""}text you paste in (for example, counsel's own draft).</p>
          <div className="mt-4 flex flex-wrap gap-2">
            {data.starterDraft && <Button onClick={() => create.mutate({ source: "starter" })} disabled={create.isPending}>Start from the starter draft</Button>}
            <Button variant="outline" onClick={() => setDialog({ kind: "paste" })}>Paste text</Button>
          </div>
        </section>
      ) : (
        <div className="grid gap-6 lg:grid-cols-[16rem_1fr]">
          <nav aria-label="Versions" className="space-y-2">
            <h2 className="mb-2 text-sm font-medium">Versions</h2>
            {data.versions.map((v) => (
              <button key={v.id} type="button" onClick={() => select(v.id)} aria-current={v.id === version?.id ? "true" : undefined}
                className={`w-full rounded-lg border p-3 text-left text-sm ${v.id === version?.id ? "border-primary bg-primary/5" : "border-border hover:bg-secondary/40"}`}>
                <div className="flex items-center justify-between gap-2"><span className="font-medium">Version {v.version}</span><StatusBadge status={v.status} /></div>
                <div className="mt-1 text-xs text-muted-foreground">{ORIGIN_LABEL[v.origin]}</div>
                <div className="text-xs text-muted-foreground">{when(v.created_date)}</div>
              </button>
            ))}
            <Button variant="outline" size="sm" className="w-full" onClick={() => setDialog({ kind: "paste" })}>Paste new version</Button>
          </nav>
          {version && <VersionPanel key={version.id} document={data.document} version={version} reviews={reviews} onDialog={setDialog} onCopy={() => create.mutate({ source: "copy", fromVersionId: version.id })} copying={create.isPending} refresh={refresh} />}
        </div>
      )}
      <PasteDialog open={dialog?.kind === "paste"} onClose={() => setDialog(null)} onSubmit={(body, origin, notes) => create.mutate({ source: "paste", body, origin, notes })} pending={create.isPending} />
      {version && <SendDialog open={dialog?.kind === "send"} version={version} onClose={() => setDialog(null)} refresh={refresh} />}
      {version && <DecisionDialog open={dialog?.kind === "decision"} version={version} onClose={() => setDialog(null)} refresh={refresh} onNewDraft={select} />}
      {version && <PublishDialog open={dialog?.kind === "publish"} version={version} document={data.document} onClose={() => setDialog(null)} refresh={refresh} />}
    </>
  );
}

function VersionPanel({ document, version, reviews, onDialog, onCopy, copying, refresh }) {
  const [body, setBody] = useState(version.body);
  const [notes, setNotes] = useState(version.notes ?? "");
  useEffect(() => { setBody(version.body); setNotes(version.notes ?? ""); }, [version.id, version.body, version.notes]);
  const editable = isEditable(version);
  const dirty = editable && (body !== version.body || notes !== (version.notes ?? ""));
  const save = useMutation({
    mutationFn: () => updateLegalDraft({ data: { versionId: version.id, body, notes } }),
    onSuccess: () => { toast.success("Draft saved."); refresh(); },
    onError: (e) => toast.error(friendlyError(e)),
  });
  const move = useMutation({
    mutationFn: (to) => moveLegalVersion({ data: { versionId: version.id, to } }),
    onSuccess: (r) => { toast.success(`Moved to ${STATUS_LABEL[r.status]}.`); refresh(); },
    onError: (e) => toast.error(friendlyError(e)),
  });
  const evidence = useMutation({
    mutationFn: (reviewId) => legalEvidenceLink({ data: { reviewId } }),
    onSuccess: (r) => window.open(r.url, "_blank", "noopener,noreferrer"),
    onError: (e) => toast.error(friendlyError(e)),
  });

  return (
    <section aria-labelledby="version-h" className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <h2 id="version-h" className="text-lg font-medium">Version {version.version}</h2>
        <StatusBadge status={version.status} />
        <span className="text-xs text-muted-foreground">{ORIGIN_LABEL[version.origin]}</span>
        <code className="text-xs text-muted-foreground" title="SHA-256 of the text: identifies the exact version counsel reviewed">{version.sha256.slice(0, 12)}…</code>
      </div>
      {version.origin === "ai_draft" && <p className="rounded-lg border border-border bg-secondary/30 p-3 text-xs text-muted-foreground">This text was generated by AI as a starting point. It isn't legal advice, and the facts and choices in it (marked [decision] or [confirm]) must be checked before it goes to counsel.</p>}

      <div className="flex flex-wrap gap-2">
        {editable && <Button onClick={() => save.mutate()} disabled={!dirty || save.isPending}>{save.isPending ? "Saving…" : "Save draft"}</Button>}
        {version.status === "draft" && <Button variant="outline" onClick={() => move.mutate("internal_review")} disabled={dirty || move.isPending}>Send to internal review</Button>}
        {version.status === "internal_review" && <Button variant="outline" onClick={() => move.mutate("draft")} disabled={move.isPending}>Back to draft</Button>}
        {version.status === "internal_review" && <Button onClick={() => onDialog({ kind: "send" })}><Gavel className="mr-1 h-4 w-4" aria-hidden />Send to counsel</Button>}
        {version.status === "awaiting_counsel" && <Button onClick={() => onDialog({ kind: "decision" })}>Record counsel's decision</Button>}
        {version.status === "awaiting_counsel" && <Button variant="outline" onClick={() => move.mutate("internal_review")} disabled={move.isPending}>Withdraw from counsel</Button>}
        {version.status === "approved" && document.route && <Button onClick={() => onDialog({ kind: "publish" })}><Globe className="mr-1 h-4 w-4" aria-hidden />Publish</Button>}
        {!editable && <Button variant="outline" onClick={onCopy} disabled={copying}>New draft from this version</Button>}
        {document.route && <Button asChild variant="ghost"><a href={document.route} target="_blank" rel="noreferrer">View public page</a></Button>}
      </div>

      {editable ? (
        <div className="space-y-3">
          <div>
            <Label htmlFor="legal-body">Text</Label>
            <p className="mb-1 text-xs text-muted-foreground">Headings start with # or ##, lists with -, tables with |. Links: [text](https://...).</p>
            <Textarea id="legal-body" value={body} onChange={(e) => setBody(e.target.value)} rows={24} className="font-mono text-xs" />
          </div>
          <div><Label htmlFor="legal-notes">Internal notes</Label><Textarea id="legal-notes" value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} /></div>
        </div>
      ) : (
        <article className={`${PROSE} max-h-[40rem] overflow-y-auto rounded-xl border border-border bg-card p-6`} dangerouslySetInnerHTML={{ __html: renderLegalText(version.body) }} />
      )}

      <div>
        <h3 className="mb-2 text-sm font-medium">Lawyer reviews of this version</h3>
        {reviews.length === 0 ? <p className="text-sm text-muted-foreground">None.</p> : (
          <ul className="space-y-2">
            {reviews.map((r) => (
              <li key={r.id} className="rounded-lg border border-border p-3 text-sm">
                <div className="flex flex-wrap items-center gap-2"><Badge variant="outline">{{ pending: "Awaiting decision", approved: "Approved", changes_requested: "Changes requested", withdrawn: "Withdrawn" }[r.outcome]}</Badge><span>{r.reviewer_name || "Reviewer not named"}{r.law_firm ? `, ${r.law_firm}` : ""}</span></div>
                <div className="mt-2 grid gap-x-4 gap-y-1 text-xs text-muted-foreground sm:grid-cols-2">
                  <div>Sent: {when(r.submitted_at)}</div><div>Decision: {r.reviewed_at || "—"}</div>
                  <div>Jurisdictions: {(r.jurisdictions ?? []).join(", ") || "—"}</div><div>Recorded by: {r.recorded_by_email || "—"}</div>
                  {r.approved_sha256 && <div className="sm:col-span-2">Approved text: <code>{r.approved_sha256.slice(0, 12)}…</code></div>}
                </div>
                {r.comments && <p className="mt-2 whitespace-pre-wrap">{r.comments}</p>}
                {r.requested_revisions && <p className="mt-2 whitespace-pre-wrap"><strong>Changes asked for:</strong> {r.requested_revisions}</p>}
                {(r.evidence_note || r.has_evidence_file) && (
                  <p className="mt-2 text-xs text-muted-foreground">Evidence: {r.evidence_note}{r.has_evidence_file && <> <Button variant="link" size="sm" className="h-auto p-0 text-xs" onClick={() => evidence.mutate(r.id)}>Open {r.evidence_file_name || "file"}</Button></>}</p>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div>
        <h3 className="mb-2 text-sm font-medium">History</h3>
        <ol className="space-y-1 text-xs text-muted-foreground">
          {(version.history ?? []).map((h, i) => <li key={i}>{when(h.at)}: {STATUS_LABEL[h.status] ?? h.status} · {h.by}{h.note ? ` · ${h.note}` : ""}</li>)}
        </ol>
      </div>
    </section>
  );
}

function PasteDialog({ open, onClose, onSubmit, pending }) {
  const [body, setBody] = useState("");
  const [origin, setOrigin] = useState("internal");
  const [notes, setNotes] = useState("");
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl">
        <DialogHeader><DialogTitle>Paste a new version</DialogTitle><DialogDescription>It's saved as a draft. Nothing is published.</DialogDescription></DialogHeader>
        <div className="space-y-3">
          <fieldset><legend className="mb-1 text-sm font-medium">Who wrote this text?</legend>
            <div className="flex flex-wrap gap-4 text-sm">
              <label className="flex items-center gap-2"><input type="radio" name="origin" checked={origin === "internal"} onChange={() => setOrigin("internal")} /> Written or edited internally</label>
              <label className="flex items-center gap-2"><input type="radio" name="origin" checked={origin === "counsel"} onChange={() => setOrigin("counsel")} /> Supplied by counsel</label>
            </div>
          </fieldset>
          <div><Label htmlFor="paste-body">Text</Label><Textarea id="paste-body" rows={14} value={body} onChange={(e) => setBody(e.target.value)} className="font-mono text-xs" /></div>
          <div><Label htmlFor="paste-notes">Notes</Label><Input id="paste-notes" value={notes} onChange={(e) => setNotes(e.target.value)} /></div>
        </div>
        <DialogFooter><Button variant="outline" onClick={onClose}>Cancel</Button><Button onClick={() => onSubmit(body, origin, notes)} disabled={pending || body.trim().length < 20}>Save as draft</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function SendDialog({ open, version, onClose, refresh }) {
  const [form, setForm] = useState({ reviewer_name: "", law_firm: "", jurisdictions: "" });
  const send = useMutation({
    mutationFn: () => moveLegalVersion({ data: { versionId: version.id, to: "awaiting_counsel", reviewer_name: form.reviewer_name.trim(), law_firm: form.law_firm.trim(), jurisdictions: form.jurisdictions.split(",").map((s) => s.trim()).filter(Boolean) } }),
    onSuccess: () => { toast.success("Marked as awaiting lawyer review."); refresh(); onClose(); },
    onError: (e) => toast.error(friendlyError(e)),
  });
  const f = (k) => ({ value: form[k], onChange: (e) => setForm({ ...form, [k]: e.target.value }) });
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>Send version {version.version} to counsel</DialogTitle><DialogDescription>Studio doesn't email anyone: send counsel the text yourself (Print or copy it from this page). Its text is now fixed.</DialogDescription></DialogHeader>
        <div className="space-y-3">
          <div><Label htmlFor="s-name">Lawyer</Label><Input id="s-name" {...f("reviewer_name")} /></div>
          <div><Label htmlFor="s-firm">Firm</Label><Input id="s-firm" {...f("law_firm")} /></div>
          <div><Label htmlFor="s-j">Jurisdictions to review for (comma-separated)</Label><Input id="s-j" placeholder="Delaware, Ontario, Quebec, EU" {...f("jurisdictions")} /></div>
        </div>
        <DialogFooter><Button variant="outline" onClick={onClose}>Cancel</Button><Button onClick={() => send.mutate()} disabled={send.isPending}>Mark as sent</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function DecisionDialog({ open, version, onClose, refresh, onNewDraft }) {
  const [outcome, setOutcome] = useState("approved");
  const [confirm, setConfirm] = useState(false);
  const decide = useMutation({
    mutationFn: (form) => recordCounselDecision({ data: form }),
    onSuccess: (r) => {
      toast.success(r.outcome === "approved" ? "Counsel's approval recorded for this exact version." : `Changes requested recorded. Version ${r.newDraft.version} is a new draft to revise.`);
      refresh(); onClose();
      if (r.newDraft) onNewDraft(r.newDraft.versionId);
    },
    onError: (e) => toast.error(friendlyError(e)),
  });
  const submit = (e) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    fd.set("versionId", version.id);
    fd.set("outcome", outcome);
    fd.set("confirm", confirm ? "yes" : "");
    decide.mutate(fd);
  };
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl">
        <DialogHeader><DialogTitle>Counsel's decision on version {version.version}</DialogTitle><DialogDescription>Record only what counsel decided in writing, about this exact text.</DialogDescription></DialogHeader>
        <form onSubmit={submit} className="space-y-3">
          <fieldset><legend className="mb-1 text-sm font-medium">Decision</legend>
            <div className="flex flex-wrap gap-4 text-sm">
              <label className="flex items-center gap-2"><input type="radio" checked={outcome === "approved"} onChange={() => setOutcome("approved")} /> Approved as written</label>
              <label className="flex items-center gap-2"><input type="radio" checked={outcome === "changes_requested"} onChange={() => setOutcome("changes_requested")} /> Changes requested</label>
            </div>
          </fieldset>
          <div className="grid gap-3 sm:grid-cols-2">
            <div><Label htmlFor="d-name">Lawyer</Label><Input id="d-name" name="reviewer_name" required /></div>
            <div><Label htmlFor="d-firm">Firm</Label><Input id="d-firm" name="law_firm" required /></div>
            <div><Label htmlFor="d-j">Jurisdictions reviewed (comma-separated)</Label><Input id="d-j" name="jurisdictions" required /></div>
            <div><Label htmlFor="d-date">Date of decision</Label><Input id="d-date" name="reviewed_at" type="date" required /></div>
          </div>
          <div><Label htmlFor="d-comments">Comments</Label><Textarea id="d-comments" name="comments" rows={3} /></div>
          {outcome === "changes_requested" && <div><Label htmlFor="d-rev">Changes asked for</Label><Textarea id="d-rev" name="requested_revisions" rows={4} required /></div>}
          <div><Label htmlFor="d-file">Counsel's written decision (PDF or image)</Label><Input id="d-file" name="evidence" type="file" accept="application/pdf,image/png,image/jpeg,image/webp" /></div>
          <div><Label htmlFor="d-note">Or where it's kept</Label><Input id="d-note" name="evidence_note" placeholder="e.g. Email from counsel, 12 Jan 2027, in the legal folder" /></div>
          <label className="flex items-start gap-2 text-sm"><Checkbox checked={confirm} onCheckedChange={(v) => setConfirm(Boolean(v))} className="mt-0.5" /> I confirm counsel made this decision about version {version.version} exactly as shown here.</label>
          <DialogFooter><Button type="button" variant="outline" onClick={onClose}>Cancel</Button><Button type="submit" disabled={!confirm || decide.isPending}>Record decision</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function PublishDialog({ open, version, document, onClose, refresh }) {
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [reaccept, setReaccept] = useState(false);
  const publish = useMutation({
    mutationFn: () => publishLegalVersion({ data: { versionId: version.id, effective_date: date, requires_reacceptance: reaccept } }),
    onSuccess: () => { toast.success(`Published at ${document.route}.`); refresh(); onClose(); },
    onError: (e) => toast.error(friendlyError(e)),
  });
  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader><DialogTitle>Publish version {version.version}</DialogTitle><DialogDescription>It replaces what's at {document.route} straight away. The previous version is kept as superseded.</DialogDescription></DialogHeader>
        <div className="space-y-3">
          <div><Label htmlFor="p-date">Effective date</Label><Input id="p-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></div>
          <label className="flex items-start gap-2 text-sm"><Checkbox checked={reaccept} onCheckedChange={(v) => setReaccept(Boolean(v))} className="mt-0.5" /> This is a material change: ask signed-in customers to accept this version.</label>
        </div>
        <DialogFooter><Button variant="outline" onClick={onClose}>Cancel</Button><Button onClick={() => publish.mutate()} disabled={publish.isPending}>Publish</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const ACCEPT_CONTEXT = { signup: "First acceptance", reacceptance: "Accepted an update", purchase: "Purchase" };

/** Finds one person's acceptance records, for a dispute. Each lookup is logged in Admin audit. */
function AcceptanceLookup() {
  const [email, setEmail] = useState("");
  const find = useMutation({ mutationFn: () => findAgreementAcceptances({ data: { email } }), onError: (e) => toast.error(friendlyError(e)) });
  return (
    <section aria-labelledby="acc-h" className="mt-10 rounded-xl border border-border bg-card p-6">
      <h2 id="acc-h" className="font-medium">Acceptance records</h2>
      <p className="mt-1 text-sm text-muted-foreground">What a person accepted and when: published documents on sign-in, and the exact purchase terms at each checkout. No IP address or browser details are kept.</p>
      <form className="mt-3 flex flex-wrap items-end gap-2" onSubmit={(e) => { e.preventDefault(); find.mutate(); }}>
        <div><Label htmlFor="acc-email">Email</Label><Input id="acc-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} className="w-72" /></div>
        <Button type="submit" variant="outline" disabled={!email || find.isPending}>Find</Button>
      </form>
      {find.data && (find.data.records.length === 0 ? <p className="mt-3 text-sm text-muted-foreground">No records for that email.</p> : (
        <ul className="mt-3 space-y-2 text-sm">
          {find.data.records.map((a) => (
            <li key={a.id} className="rounded-lg border border-border p-3">
              <div>{new Date(a.accepted_at).toLocaleString()} · {ACCEPT_CONTEXT[a.context]}{a.documents.length ? ` · ${a.documents.map((d) => `${d.key} v${d.version}`).join(", ")}` : ""}{a.checkout_id ? ` · checkout ${a.checkout_id}` : ""}</div>
              {a.terms_text && <details className="mt-1 text-muted-foreground"><summary className="cursor-pointer">Terms shown</summary><pre className="mt-1 whitespace-pre-wrap font-sans text-xs">{a.terms_text}</pre></details>}
            </li>
          ))}
        </ul>
      ))}
    </section>
  );
}
