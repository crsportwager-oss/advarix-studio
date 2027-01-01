import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, createFileRoute } from "@tanstack/react-router";
import { ArrowLeft, Inbox } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { AccountMenu } from "@/components/studio/AccountMenu";
import { AdvarixLogo } from "@/components/studio/Brand";
import { EmptyState, ErrorState, Loading, PageHeader, friendlyError } from "@/components/studio/parts";
import { SupportThread } from "@/components/studio/SupportThread";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useStaff } from "@/lib/useStaff";
import { SUPPORT_CATEGORIES, SUPPORT_LIMITS } from "@/lib/support";
import { answerSupportRequest, listSupportRequests } from "@/lib/support-fns";

export const Route = createFileRoute("/_authed/admin/support")({
  head: () => ({ meta: [{ title: "Support inbox · Advarix Studio admin" }] }),
  component: SupportInbox,
});

const TABS = { open: "Waiting for us", answered: "Answered", closed: "Closed" };

function SupportInbox() {
  const { can, pending: staffPending } = useStaff();
  const isAdmin = can("support.view");
  const [status, setStatus] = useState("open");
  const [selected, setSelected] = useState(null);
  const { data, error, isPending, refetch } = useQuery({ queryKey: ["admin", "support", status], queryFn: () => listSupportRequests({ data: { status } }), enabled: isAdmin });
  const current = data?.requests.find((r) => r.id === selected) ?? null;
  return (
    <div className="min-h-screen">
      <header className="flex items-center justify-between border-b border-border px-6 py-4">
        <AdvarixLogo />
        <AccountMenu />
      </header>
      <main id="main" tabIndex={-1} className="mx-auto max-w-6xl px-6 py-10">
        <Link to="/workspaces" className="mb-6 inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="h-4 w-4" /> Workspaces</Link>
        <PageHeader title="Support inbox" description="Questions and problems from signed-in customers. Your reply is emailed to them and shown on their Help page." />
        {staffPending ? <Loading /> : !isAdmin ? (
          <p className="rounded-xl border border-border bg-card p-6 text-sm text-muted-foreground">Only Advarix Studio administrators and support staff can read support requests.</p>
        ) : (
          <>
            {data && data.notifyTo === 0 && (
              <p role="status" className="mb-4 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-100">Nobody is emailed about new requests. Set SUPPORT_EMAILS (or ADMIN_ALERT_EMAILS) in Base44 secrets to registered users' addresses.</p>
            )}
            <ToggleGroup type="single" value={status} onValueChange={(v) => { if (v) { setStatus(v); setSelected(null); } }} aria-label="Show requests" className="mb-4 justify-start">
              {Object.entries(TABS).map(([k, v]) => (
                <ToggleGroupItem key={k} value={k} variant="outline" size="sm">{v}{data?.counts?.[k] ? ` (${data.counts[k]})` : ""}</ToggleGroupItem>
              ))}
            </ToggleGroup>
            {isPending ? <Loading /> : error ? <ErrorState error={error} onRetry={refetch} /> : data.requests.length === 0 ? (
              <EmptyState icon={Inbox} title="Nothing here" description={status === "open" ? "No one is waiting for an answer." : "No requests in this list."} />
            ) : (
              <div className="grid gap-4 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
                <ul className="space-y-2" aria-label="Requests">
                  {data.requests.map((r) => (
                    <li key={r.id}>
                      <button type="button" aria-current={r.id === selected ? "true" : undefined} onClick={() => setSelected(r.id)} className={`w-full rounded-xl border p-4 text-left transition-colors ${r.id === selected ? "border-primary bg-primary/5" : "border-border bg-card hover:border-primary/50"}`}>
                        <span className="block truncate font-medium">{r.subject}</span>
                        <span className="block truncate text-xs text-muted-foreground">{r.requester_name || r.requester_email} · {SUPPORT_CATEGORIES[r.category]}</span>
                        <span className="text-xs text-muted-foreground">{new Date(r.last_message_at ?? r.created_date).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}</span>
                      </button>
                    </li>
                  ))}
                </ul>
                {current ? <Answer key={current.id} request={current} /> : <p className="rounded-xl border border-dashed border-border p-6 text-sm text-muted-foreground">Choose a request to read and answer it.</p>}
              </div>
            )}
          </>
        )}
      </main>
    </div>
  );
}

function Answer({ request }) {
  const queryClient = useQueryClient();
  const [reply, setReply] = useState("");
  const send = useMutation({
    mutationFn: (close) => answerSupportRequest({ data: { requestId: request.id, message: reply.trim() || undefined, close } }),
    onSuccess: async (r) => {
      setReply("");
      await queryClient.invalidateQueries({ queryKey: ["admin", "support"] });
      toast.success(r.emailed ? "Reply sent and emailed" : r.request ? "Reply saved; the email didn't go out, but they'll see it on their Help page" : "Closed");
    },
    onError: (e) => toast.error(friendlyError(e)),
  });
  const ok = reply.trim().length >= 2;
  return (
    <section className="space-y-4 rounded-xl border border-border bg-card p-5" aria-labelledby="answer-h">
      <div>
        <h2 id="answer-h" className="font-medium">{request.subject}</h2>
        <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span>{request.requester_name ? `${request.requester_name} · ` : ""}{request.requester_email}</span>
          <Badge variant="secondary">{SUPPORT_CATEGORIES[request.category]}</Badge>
          {request.workspace_name && <span>Workspace: {request.workspace_name}</span>}
        </p>
      </div>
      <SupportThread messages={request.messages} customerLabel={request.requester_name || "Customer"} />
      <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); if (ok) send.mutate(false); }}>
        <Label htmlFor="answer-text">Reply</Label>
        <Textarea id="answer-text" rows={5} maxLength={SUPPORT_LIMITS.body} value={reply} onChange={(e) => setReply(e.target.value)} />
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={!ok || send.isPending}>Send reply</Button>
          <Button type="button" variant="outline" disabled={!ok || send.isPending} onClick={() => send.mutate(true)}>Send and close</Button>
          {request.status !== "closed" && <Button type="button" variant="ghost" disabled={send.isPending || ok} onClick={() => send.mutate(true)}>Close without replying</Button>}
        </div>
      </form>
    </section>
  );
}
