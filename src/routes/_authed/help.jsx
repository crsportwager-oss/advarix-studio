import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { LifeBuoy, Loader2, Send } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { AccountMenu } from "@/components/studio/AccountMenu";
import { AdvarixLogo } from "@/components/studio/Brand";
import { ErrorState, Loading, PageHeader, friendlyError } from "@/components/studio/parts";
import { HelpArticles } from "@/components/studio/HelpArticles";
import { SupportThread } from "@/components/studio/SupportThread";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { SUPPORT_CATEGORIES, SUPPORT_LIMITS, SUPPORT_STATUS } from "@/lib/support";
import { closeMySupport, getMySupport, replyToMySupport, submitSupportRequest } from "@/lib/support-fns";

export const Route = createFileRoute("/_authed/help")({
  head: () => ({ meta: [{ title: "Help and support · Advarix Studio" }] }),
  component: HelpPage,
});

const KEY = ["me", "support"];
const NONE = "none";

function HelpPage() {
  const { data, error, isPending, refetch } = useQuery({ queryKey: KEY, queryFn: () => getMySupport() });
  return (
    <div className="min-h-screen bg-background">
      <header className="border-b border-border">
        <div className="mx-auto flex max-w-3xl items-center justify-between px-6 py-4">
          <AdvarixLogo to="/workspaces" />
          <AccountMenu />
        </div>
      </header>
      <main id="main" tabIndex={-1} className="mx-auto max-w-3xl space-y-8 px-6 py-10">
        <PageHeader title="Help and support" description="Read a guide, or ask us about billing, something that isn't working, or a safety concern. We reply by email and here." />
        <HelpArticles />
        {isPending ? <Loading /> : error ? <ErrorState error={error} onRetry={refetch} /> : (
          <>
            <NewRequest workspaces={data.workspaces} blocker={data.blocker} />
            <section aria-labelledby="mine-h" className="space-y-3">
              <h2 id="mine-h" className="font-medium">Your requests</h2>
              {data.requests.length === 0 ? (
                <p className="text-sm text-muted-foreground">You haven't asked anything yet.</p>
              ) : (
                <ul className="space-y-3">{data.requests.map((r) => <li key={r.id}><MyRequest request={r} /></li>)}</ul>
              )}
            </section>
          </>
        )}
      </main>
    </div>
  );
}

function NewRequest({ workspaces, blocker }) {
  const queryClient = useQueryClient();
  const blank = { category: "", workspaceId: NONE, subject: "", message: "" };
  const [form, setForm] = useState(blank);
  const set = (k) => (v) => setForm((f) => ({ ...f, [k]: v }));
  const send = useMutation({
    mutationFn: () => submitSupportRequest({ data: { category: form.category, subject: form.subject, message: form.message, workspaceId: form.workspaceId === NONE ? null : form.workspaceId } }),
    onSuccess: async () => { setForm(blank); await queryClient.invalidateQueries({ queryKey: KEY }); toast.success("Sent. We'll reply by email and here."); },
    onError: (e) => toast.error(friendlyError(e)),
  });
  const ready = form.category && form.subject.trim().length >= 3 && form.message.trim().length >= 2;
  return (
    <section className="rounded-2xl border border-border bg-card p-6" aria-labelledby="new-h">
      <h2 id="new-h" className="flex items-center gap-2 font-medium"><LifeBuoy className="h-4 w-4 text-primary" aria-hidden /> Ask for help</h2>
      {blocker ? <p role="status" className="mt-3 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-100">{blocker}</p> : (
        <form className="mt-4 space-y-4" onSubmit={(e) => { e.preventDefault(); if (ready) send.mutate(); }}>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="s-cat">What's it about?</Label>
              <Select value={form.category} onValueChange={set("category")}>
                <SelectTrigger id="s-cat" aria-label="What's it about?"><SelectValue placeholder="Choose one" /></SelectTrigger>
                <SelectContent>{Object.entries(SUPPORT_CATEGORIES).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="s-ws">Workspace</Label>
              <Select value={form.workspaceId} onValueChange={set("workspaceId")}>
                <SelectTrigger id="s-ws" aria-label="Workspace"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>Not about a workspace</SelectItem>
                  {workspaces.map((w) => <SelectItem key={w.id} value={w.id}>{w.name}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="space-y-2">
            <Label htmlFor="s-subject">Summary</Label>
            <Input id="s-subject" maxLength={SUPPORT_LIMITS.subject} placeholder="e.g. Credits weren't added after buying a pack" value={form.subject} onChange={(e) => set("subject")(e.target.value)} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="s-message">Details</Label>
            <Textarea id="s-message" rows={5} maxLength={SUPPORT_LIMITS.body} aria-describedby="s-message-hint" value={form.message} onChange={(e) => set("message")(e.target.value)} />
            <p id="s-message-hint" className="text-xs text-muted-foreground">What happened, and when. Don't include passwords or card numbers; we'll never ask for them.</p>
          </div>
          <Button type="submit" disabled={!ready || send.isPending}>
            {send.isPending ? <Loader2 className="mr-1 h-4 w-4 animate-spin" aria-hidden /> : <Send className="mr-1 h-4 w-4" aria-hidden />} Send request
          </Button>
        </form>
      )}
    </section>
  );
}

function MyRequest({ request }) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(request.status === "answered");
  const [reply, setReply] = useState("");
  const refresh = () => queryClient.invalidateQueries({ queryKey: KEY });
  const send = useMutation({ mutationFn: () => replyToMySupport({ data: { requestId: request.id, message: reply } }), onSuccess: async () => { setReply(""); await refresh(); toast.success("Sent"); }, onError: (e) => toast.error(friendlyError(e)) });
  const close = useMutation({ mutationFn: () => closeMySupport({ data: { requestId: request.id } }), onSuccess: refresh, onError: (e) => toast.error(friendlyError(e)) });
  const panel = `req-${request.id}`;
  return (
    <div className="rounded-xl border border-border bg-card">
      <button type="button" className="flex w-full items-center justify-between gap-3 p-4 text-left" aria-expanded={open} aria-controls={panel} onClick={() => setOpen((o) => !o)}>
        <span className="min-w-0">
          <span className="block truncate font-medium">{request.subject}</span>
          <span className="text-xs text-muted-foreground">{SUPPORT_CATEGORIES[request.category]}{request.workspace_name ? ` · ${request.workspace_name}` : ""} · {new Date(request.last_message_at ?? request.created_date).toLocaleDateString(undefined, { dateStyle: "medium" })}</span>
        </span>
        <Badge variant={request.status === "answered" ? "default" : "secondary"}>{SUPPORT_STATUS[request.status]}</Badge>
      </button>
      {open && (
        <div id={panel} className="space-y-4 border-t border-border p-4">
          <SupportThread messages={request.messages} customerLabel="You" />
          <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); if (reply.trim().length >= 2) send.mutate(); }}>
            <Label htmlFor={`${panel}-reply`}>{request.status === "closed" ? "Reopen with a message" : "Add a message"}</Label>
            <Textarea id={`${panel}-reply`} rows={3} maxLength={SUPPORT_LIMITS.body} value={reply} onChange={(e) => setReply(e.target.value)} />
            <div className="flex flex-wrap gap-2">
              <Button type="submit" size="sm" disabled={reply.trim().length < 2 || send.isPending}>Send message</Button>
              {request.status !== "closed" && <Button type="button" size="sm" variant="ghost" disabled={close.isPending} onClick={() => close.mutate()}>Close request</Button>}
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
