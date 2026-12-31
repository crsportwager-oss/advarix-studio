import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Check, CheckCircle2, Copy, Eye, KeyRound, Link2, Loader2, MessageSquare, Plus, Undo2 } from "lucide-react";
import { useEffect, useState } from "react";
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
import { DECISION_LABEL, REVIEW } from "@/lib/review-links";
import { createReviewLink, replyToReview, resolveReviewComment, revokeReviewLink } from "@/lib/review-fns";
import { assetsQuery, reviewQuery, reviewsQuery } from "@/lib/studio-queries";
import { cn } from "@/lib/utils";

const STATUS = {
  active: { label: "Active", className: "bg-primary/15 text-primary hover:bg-primary/15" },
  expired: { label: "Expired", className: "bg-secondary text-muted-foreground hover:bg-secondary" },
  revoked: { label: "Turned off", className: "bg-secondary text-muted-foreground hover:bg-secondary" },
};
const DECISION_STYLE = { approved: "bg-primary/15 text-primary hover:bg-primary/15", changes_requested: "bg-amber-500/15 text-amber-400 hover:bg-amber-500/15" };
const reviewUrl = (token) => `${window.location.origin}/api/public-routes/review/${token}`;
const when = (iso) => new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));

export function ReviewPanel({ tenantId, projectId }) {
  const [openId, setOpenId] = useState(null);
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState(null);
  const { data, error, isPending, refetch } = useQuery(reviewsQuery(tenantId, projectId));

  if (openId) return <ReviewDetail tenantId={tenantId} projectId={projectId} linkId={openId} onBack={() => setOpenId(null)} />;
  if (isPending) return <Loading />;
  if (error) return <ErrorState error={error} onRetry={refetch} />;
  const { links, canCreate } = data;

  return (
    <div>
      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="max-w-2xl text-sm text-muted-foreground">Share chosen assets with clients or anyone outside the workspace. They can comment, approve or ask for changes, and see nothing else.</p>
        {canCreate && <Button onClick={() => setCreating(true)}><Plus className="mr-1 h-4 w-4" /> New review link</Button>}
      </div>
      {links.length === 0 ? (
        <EmptyState icon={Link2} title="No review links yet" description="Make a link for a client to review assets from this project." action={canCreate && <Button onClick={() => setCreating(true)}>New review link</Button>} />
      ) : (
        <ul className="divide-y divide-border rounded-xl border border-border">
          {links.map((l) => (
            <li key={l.id}>
              <button type="button" onClick={() => setOpenId(l.id)} className="flex w-full flex-col gap-2 px-4 py-4 text-left hover:bg-secondary/40 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-2 font-medium">
                    {l.title} <Badge className={STATUS[l.status].className}>{STATUS[l.status].label}</Badge>
                    {l.has_password && <KeyRound className="h-3.5 w-3.5 text-muted-foreground" aria-label="Password protected" />}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {l.summary.assets} asset{l.summary.assets === 1 ? "" : "s"} · {l.status === "active" ? `expires ${formatDate(l.expires_at)}` : l.status === "revoked" ? `turned off ${formatDate(l.revoked_at)}` : `expired ${formatDate(l.expires_at)}`} · …{l.token_hint}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
                  <span className="flex items-center gap-1"><Eye className="h-3.5 w-3.5" /> {l.view_count}</span>
                  <span className="flex items-center gap-1"><MessageSquare className="h-3.5 w-3.5" /> {l.summary.comments}</span>
                  {l.summary.approved > 0 && <Badge className={DECISION_STYLE.approved}>{l.summary.approved} approved</Badge>}
                  {l.summary.changes > 0 && <Badge className={DECISION_STYLE.changes_requested}>{l.summary.changes} need changes</Badge>}
                  {l.summary.open > 0 && <Badge variant="secondary">{l.summary.open} open</Badge>}
                </div>
              </button>
            </li>
          ))}
        </ul>
      )}
      {creating && <CreateDialog tenantId={tenantId} projectId={projectId} onClose={() => setCreating(false)} onCreated={(r) => { setCreating(false); setCreated(r); }} />}
      {created && <CreatedDialog result={created} onClose={() => setCreated(null)} />}
    </div>
  );
}

function CreateDialog({ tenantId, projectId, onClose, onCreated }) {
  const { data, isPending } = useQuery(assetsQuery(tenantId, { projectId }));
  const queryClient = useQueryClient();
  const [form, setForm] = useState({ title: "", message: "", expiresInDays: 7, usePassword: false, password: "", allowDownload: false });
  const [picked, setPicked] = useState(new Set());
  const set = (k) => (v) => setForm((f) => ({ ...f, [k]: v }));
  const toggle = (assetId) => setPicked((p) => { const n = new Set(p); if (n.has(assetId)) n.delete(assetId); else if (n.size < REVIEW.MAX_ASSETS) n.add(assetId); return n; });
  const create = useMutation({
    mutationFn: () => createReviewLink({ data: { tenantId, projectId, title: form.title, message: form.message, assetIds: [...picked], expiresInDays: form.expiresInDays, password: form.usePassword ? form.password : null, allowDownload: form.allowDownload } }),
    onSuccess: async (r) => { await queryClient.invalidateQueries({ queryKey: ["ws", tenantId, "reviews", projectId] }); onCreated({ ...r, title: form.title, password: form.usePassword }); },
    onError: (e) => toast.error(friendlyError(e)),
  });
  const pwOk = !form.usePassword || (form.password.length >= REVIEW.PASSWORD_MIN && form.password.length <= REVIEW.PASSWORD_MAX);
  const valid = form.title.trim() && picked.size > 0 && pwOk;
  const assets = data?.assets ?? [];

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto sm:max-w-2xl">
        <form onSubmit={(e) => { e.preventDefault(); if (valid) create.mutate(); }}>
          <DialogHeader>
            <DialogTitle>New review link</DialogTitle>
            <DialogDescription>Reviewers see only the assets you choose here, your title and message, and other reviewers' comments on this link.</DialogDescription>
          </DialogHeader>
          <div className="mt-5 space-y-4">
            <div className="space-y-2"><Label htmlFor="rv-title">Title</Label><Input id="rv-title" maxLength={REVIEW.TITLE_MAX} placeholder="Spring launch — first round" value={form.title} onChange={(e) => set("title")(e.target.value)} /></div>
            <div className="space-y-2"><Label htmlFor="rv-msg">Message for reviewers (optional)</Label><Textarea id="rv-msg" rows={2} maxLength={REVIEW.MESSAGE_MAX} value={form.message} onChange={(e) => set("message")(e.target.value)} /></div>
            <fieldset>
              <legend className="mb-2 text-sm font-medium">Assets to share <span className="font-normal text-muted-foreground">({picked.size} chosen)</span></legend>
              {isPending ? <Loading /> : assets.length === 0 ? (
                <p className="rounded-lg border border-dashed border-border p-4 text-sm text-muted-foreground">This project has no assets yet. Add some on the Assets tab first.</p>
              ) : (
                <ul className="grid max-h-72 grid-cols-3 gap-2 overflow-y-auto sm:grid-cols-4">
                  {assets.map((a) => {
                    const on = picked.has(a.id);
                    return (
                      <li key={a.id}>
                        <button type="button" aria-pressed={on} onClick={() => toggle(a.id)} className={cn("relative block w-full overflow-hidden rounded-lg border text-left", on ? "border-primary ring-2 ring-primary/40" : "border-border")}>
                          {a.preview_url && a.type === "image" ? <img src={a.preview_url} alt="" className="aspect-square w-full object-cover" /> : <div className="grid aspect-square place-items-center bg-secondary text-xs uppercase text-muted-foreground">{a.type}</div>}
                          <span className="block truncate px-2 py-1 text-xs">{a.name}</span>
                          {on && <span className="absolute right-1.5 top-1.5 grid h-5 w-5 place-items-center rounded-full bg-primary text-primary-foreground"><Check className="h-3 w-3" /></span>}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </fieldset>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-2">
                <Label>Link expires after</Label>
                <Select value={String(form.expiresInDays)} onValueChange={(v) => set("expiresInDays")(Number(v))}>
                  <SelectTrigger aria-label="Link expires after"><SelectValue /></SelectTrigger>
                  <SelectContent>{REVIEW.EXPIRY_DAYS.map((d) => <SelectItem key={d} value={String(d)}>{d} day{d === 1 ? "" : "s"}</SelectItem>)}</SelectContent>
                </Select>
              </div>
              <div className="flex items-center justify-between gap-3 rounded-lg border border-border px-3 py-2">
                <Label htmlFor="rv-dl" className="text-sm font-normal">Let reviewers download files</Label>
                <Switch id="rv-dl" checked={form.allowDownload} onCheckedChange={set("allowDownload")} />
              </div>
            </div>
            <div className="space-y-2 rounded-lg border border-border p-3">
              <div className="flex items-center justify-between gap-3">
                <Label htmlFor="rv-pw-on" className="text-sm font-normal">Require a password</Label>
                <Switch id="rv-pw-on" checked={form.usePassword} onCheckedChange={set("usePassword")} />
              </div>
              {form.usePassword && (
                <>
                  <Input id="rv-pw" type="password" autoComplete="new-password" aria-label="Password" maxLength={REVIEW.PASSWORD_MAX} placeholder={`At least ${REVIEW.PASSWORD_MIN} characters`} value={form.password} onChange={(e) => set("password")(e.target.value)} />
                  <p className="text-xs text-muted-foreground">Send the password separately from the link. It can't be shown again.</p>
                </>
              )}
            </div>
            <p className="text-xs text-muted-foreground">Previews of images and videos can still be saved from a reviewer's screen, even without downloads.</p>
          </div>
          <DialogFooter className="mt-6">
            <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
            <Button type="submit" disabled={!valid || create.isPending}>{create.isPending ? "Creating…" : "Create link"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function CreatedDialog({ result, onClose }) {
  const [url, setUrl] = useState("");
  useEffect(() => setUrl(reviewUrl(result.token)), [result.token]);
  const copy = async () => {
    try { await navigator.clipboard.writeText(url); toast.success("Link copied"); } catch { toast.error("Couldn't copy. Select the link and copy it."); }
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2"><CheckCircle2 className="h-5 w-5 text-primary" /> Review link ready</DialogTitle>
          <DialogDescription>Copy it now: for security, only a fingerprint of the link is stored, so it can't be shown again. If it's lost, make a new one.</DialogDescription>
        </DialogHeader>
        <div className="mt-4 flex gap-2">
          <Input readOnly value={url} aria-label="Review link" onFocus={(e) => e.target.select()} className="font-mono text-xs" />
          <Button type="button" onClick={copy}><Copy className="mr-1 h-4 w-4" /> Copy</Button>
        </div>
        {result.password && <p className="mt-3 text-sm text-muted-foreground">Remember to send the password separately.</p>}
        <DialogFooter className="mt-4"><Button variant="outline" onClick={onClose}>Done</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ReviewDetail({ tenantId, projectId, linkId, onBack }) {
  const { data, error, isPending, refetch } = useQuery(reviewQuery(tenantId, linkId));
  const queryClient = useQueryClient();
  const [confirmRevoke, setConfirmRevoke] = useState(false);
  const [replies, setReplies] = useState({});
  const refresh = () => Promise.all([
    queryClient.invalidateQueries({ queryKey: ["ws", tenantId, "review", linkId] }),
    queryClient.invalidateQueries({ queryKey: ["ws", tenantId, "reviews", projectId] }),
  ]);
  const revoke = useMutation({
    mutationFn: () => revokeReviewLink({ data: { tenantId, linkId } }),
    onSuccess: async () => { setConfirmRevoke(false); await refresh(); toast.success("Link turned off"); },
    onError: (e) => toast.error(friendlyError(e)),
  });
  const reply = useMutation({
    mutationFn: ({ assetId, body }) => replyToReview({ data: { tenantId, linkId, assetId, body } }),
    onSuccess: async (_r, v) => { setReplies((r) => ({ ...r, [v.assetId]: "" })); await refresh(); toast.success("Reply sent"); },
    onError: (e) => toast.error(friendlyError(e)),
  });
  const resolve = useMutation({
    mutationFn: ({ commentId, resolved }) => resolveReviewComment({ data: { tenantId, commentId, resolved } }),
    onSuccess: refresh,
    onError: (e) => toast.error(friendlyError(e)),
  });

  const back = <Button variant="ghost" size="sm" className="mb-4 -ml-2" onClick={onBack}><ArrowLeft className="mr-1 h-4 w-4" /> All review links</Button>;
  if (isPending) return <>{back}<Loading /></>;
  if (error) return <>{back}<ErrorState error={error} onRetry={refetch} /></>;
  const { link, assets, comments, canManage, canComment } = data;

  return (
    <div>
      {back}
      <div className="mb-6 flex flex-col gap-4 rounded-2xl border border-border bg-card p-5 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h3 className="flex flex-wrap items-center gap-2 text-lg font-semibold">{link.title} <Badge className={STATUS[link.status].className}>{STATUS[link.status].label}</Badge></h3>
          {link.message && <p className="mt-1 whitespace-pre-wrap text-sm text-muted-foreground">{link.message}</p>}
          <dl className="mt-3 flex flex-wrap gap-x-6 gap-y-1 text-xs text-muted-foreground">
            <div>Made by {link.created_by_email} · {formatDate(link.created_date)}</div>
            <div>{link.status === "revoked" ? `Turned off ${formatDate(link.revoked_at)}` : `${link.status === "active" ? "Expires" : "Expired"} ${when(link.expires_at)}`}</div>
            <div>{link.has_password ? "Password protected" : "No password"} · {link.allow_download ? "Downloads allowed" : "Preview only"}</div>
            <div>Opened {link.view_count} time{link.view_count === 1 ? "" : "s"}{link.last_viewed_at ? `, last ${when(link.last_viewed_at)}` : ""}</div>
          </dl>
        </div>
        {canManage && link.status === "active" && <Button variant="outline" onClick={() => setConfirmRevoke(true)}>Turn off link</Button>}
      </div>

      <ul className="space-y-4">
        {assets.map((a) => {
          const thread = comments.filter((c) => c.asset_id === a.id);
          return (
            <li key={a.id} className="grid gap-4 rounded-2xl border border-border bg-card p-4 md:grid-cols-[220px_minmax(0,1fr)]">
              <div>
                {a.preview_url && a.type === "image" ? <img src={a.preview_url} alt={a.name} className="aspect-square w-full rounded-lg object-cover" />
                  : a.preview_url && a.type === "video" ? <video src={a.preview_url} controls preload="metadata" className="aspect-square w-full rounded-lg bg-black object-contain" />
                  : <div className="grid aspect-square place-items-center rounded-lg bg-secondary text-xs uppercase text-muted-foreground">{a.type}</div>}
                <p className="mt-2 truncate text-sm font-medium" title={a.name}>{a.name}</p>
                {!a.available && <p className="text-xs text-amber-400">No longer available to reviewers</p>}
                {a.decision && <Badge className={cn("mt-1", DECISION_STYLE[a.decision.decision])}>{DECISION_LABEL[a.decision.decision]} by {a.decision.by}</Badge>}
              </div>
              <div className="min-w-0">
                {thread.length === 0 ? <p className="text-sm text-muted-foreground">No comments yet.</p> : (
                  <ul className="space-y-2">
                    {thread.map((c) => (
                      <li key={c.id} className={cn("rounded-lg bg-secondary/50 p-3 text-sm", c.author_type === "member" && "border-l-2 border-primary", c.resolved_at && "opacity-60")}>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="text-xs text-muted-foreground">
                            <span className="font-medium text-foreground">{c.author_name}</span>{c.author_type === "member" ? ` (${c.member_email})` : " · reviewer"} · {when(c.created_date)}
                            {c.decision !== "comment" && <Badge className={cn("ml-2", DECISION_STYLE[c.decision])}>{DECISION_LABEL[c.decision]}</Badge>}
                          </p>
                          {canManage && c.author_type === "reviewer" && (
                            <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" disabled={resolve.isPending} onClick={() => resolve.mutate({ commentId: c.id, resolved: !c.resolved_at })}>
                              {c.resolved_at ? <><Undo2 className="mr-1 h-3 w-3" /> Reopen</> : <><Check className="mr-1 h-3 w-3" /> Resolve</>}
                            </Button>
                          )}
                        </div>
                        {c.body && <p className="mt-1 whitespace-pre-wrap break-words">{c.body}</p>}
                      </li>
                    ))}
                  </ul>
                )}
                {canComment && (
                  <form className="mt-3 flex gap-2" onSubmit={(e) => { e.preventDefault(); const body = (replies[a.id] ?? "").trim(); if (body) reply.mutate({ assetId: a.id, body }); }}>
                    <Input aria-label={`Reply about ${a.name}`} placeholder="Reply to reviewers…" maxLength={REVIEW.BODY_MAX} value={replies[a.id] ?? ""} onChange={(e) => setReplies((r) => ({ ...r, [a.id]: e.target.value }))} />
                    <Button type="submit" variant="outline" disabled={!(replies[a.id] ?? "").trim() || reply.isPending}>
                      {reply.isPending && reply.variables?.assetId === a.id ? <Loader2 className="h-4 w-4 animate-spin" /> : "Reply"}
                    </Button>
                  </form>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      {canComment && <p className="mt-3 text-xs text-muted-foreground">Reviewers see replies with your name and the workspace name, not your email address.</p>}

      {confirmRevoke && (
        <Dialog open onOpenChange={(o) => !o && setConfirmRevoke(false)}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>Turn off this link?</DialogTitle>
              <DialogDescription>Anyone opening it will see that it was turned off. Comments already made stay here. This can't be undone; make a new link to share again.</DialogDescription>
            </DialogHeader>
            <DialogFooter className="mt-4 gap-2">
              <Button variant="ghost" onClick={() => setConfirmRevoke(false)}>Keep it on</Button>
              <Button variant="destructive" disabled={revoke.isPending} onClick={() => revoke.mutate()}>{revoke.isPending ? "Turning off…" : "Turn off link"}</Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
