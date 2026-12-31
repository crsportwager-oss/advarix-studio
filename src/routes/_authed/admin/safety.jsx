import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, createFileRoute } from "@tanstack/react-router";
import { AlertTriangle, ArrowLeft, Pause, Play, ShieldAlert } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { AccountMenu } from "@/components/studio/AccountMenu";
import { AdvarixLogo } from "@/components/studio/Brand";
import { ErrorState, Loading, PageHeader, friendlyError } from "@/components/studio/parts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { useAuth } from "@/lib/AuthContext";
import { getBreakers, setBreaker } from "@/lib/breaker-fns";
import { SCOPE_LABEL, STATE_LABEL } from "@/lib/breakers";

export const Route = createFileRoute("/_authed/admin/safety")({
  head: () => ({ meta: [{ title: "Safety · Advarix Studio admin" }] }),
  component: SafetyAdmin,
});

const when = (iso) => new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
const STATE_STYLE = { open: "border-red-500/40 bg-red-500/10 text-red-300", half_open: "border-amber-500/40 bg-amber-500/10 text-amber-200", closed: "border-emerald-500/40 bg-emerald-500/10 text-emerald-300" };

function StateBadge({ state }) {
  return <Badge variant="outline" className={STATE_STYLE[state]}>{state === "open" && <AlertTriangle className="mr-1 h-3 w-3" aria-hidden />}{STATE_LABEL[state] ?? state}</Badge>;
}

function SafetyAdmin() {
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";
  const { data, error, isPending, refetch } = useQuery({ queryKey: ["admin", "breakers"], queryFn: () => getBreakers(), enabled: isAdmin, refetchInterval: 60_000 });
  const [editing, setEditing] = useState(null);
  const name = (b) => (b.scope === "tenant" ? data?.names?.[b.scopeId] ?? b.scopeId : b.scope === "platform" ? "All paid features" : b.scopeId);

  return (
    <div className="min-h-screen">
      <header className="flex items-center justify-between border-b border-border px-6 py-4"><AdvarixLogo /><AccountMenu /></header>
      <main id="main" tabIndex={-1} className="mx-auto max-w-5xl px-6 py-10">
        <Link to="/workspaces" className="mb-6 inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="h-4 w-4" /> Workspaces</Link>
        <PageHeader
          title="Safety"
          description="Circuit breakers pause new paid jobs for an AI model, a workspace or everything. Nobody is charged for a refused job, and jobs already running finish. The credit ledger pauses an AI model when too many jobs fail and a workspace when its spending jumps; you can also pause or resume anything here."
          actions={isAdmin && data && !data.offline && <Button variant="outline" onClick={() => setEditing({ scope: "provider_model", state: "open" })}><Pause className="mr-1 h-4 w-4" aria-hidden /> Pause something</Button>}
        />
        {!isAdmin ? (
          <p className="rounded-xl border border-border bg-card p-6 text-sm text-muted-foreground">Only Advarix Studio administrators can see safety controls.</p>
        ) : isPending ? <Loading /> : error ? <ErrorState error={error} onRetry={refetch} /> : data.offline ? (
          <p className="rounded-xl border border-border bg-card p-6 text-sm text-muted-foreground">Billing isn't connected, so there are no circuit breakers yet. They appear here once the credit ledger is running.</p>
        ) : (
          <div className="space-y-8">
            {!data.alertsOn && (
              <p role="status" className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-100">Alert emails are off. Set the <code>ADMIN_ALERT_EMAILS</code> secret to one or more addresses to be emailed when something is paused automatically; until then, check this page.</p>
            )}
            <section aria-labelledby="now-h">
              <h2 id="now-h" className="mb-3 font-medium">Breakers</h2>
              {data.breakers.length === 0 ? (
                <p className="rounded-xl border border-dashed border-border p-6 text-center text-sm text-muted-foreground">Everything is running. Nothing has been paused yet.</p>
              ) : (
                <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border">
                  {data.breakers.map((b) => (
                    <li key={`${b.scope}:${b.scopeId}`} className="flex flex-wrap items-center gap-3 p-4">
                      <div className="min-w-0 flex-1">
                        <p className="flex flex-wrap items-center gap-2"><span className="text-xs uppercase tracking-wide text-muted-foreground">{SCOPE_LABEL[b.scope]}</span><span className="truncate font-medium">{name(b)}</span><StateBadge state={b.state} /></p>
                        <p className="mt-1 text-sm text-muted-foreground">{b.reason || "No reason given"}</p>
                        <p className="mt-0.5 text-xs text-muted-foreground">{b.automatic ? "Changed automatically" : "Changed by an administrator"} · {when(b.changedAt)}</p>
                      </div>
                      {b.state === "closed"
                        ? <Button size="sm" variant="outline" onClick={() => setEditing({ scope: b.scope, scopeId: b.scopeId, state: "open", label: name(b) })}><Pause className="mr-1 h-4 w-4" aria-hidden />Pause</Button>
                        : <Button size="sm" onClick={() => setEditing({ scope: b.scope, scopeId: b.scopeId, state: "closed", label: name(b) })}><Play className="mr-1 h-4 w-4" aria-hidden />Resume</Button>}
                    </li>
                  ))}
                </ul>
              )}
            </section>
            <section aria-labelledby="auto-h">
              <h2 id="auto-h" className="mb-1 font-medium">Automatic changes</h2>
              <p className="mb-3 text-sm text-muted-foreground">The latest 50 times the ledger paused, tested or resumed something by itself.</p>
              {data.trips.length === 0 ? <p className="text-sm text-muted-foreground">None yet.</p> : (
                <ul className="space-y-2">
                  {data.trips.map((t) => (
                    <li key={t.id} className="flex flex-wrap items-start gap-x-3 gap-y-1.5 rounded-lg border border-border p-3 text-sm">
                      <StateBadge state={t.state} />
                      <div className="order-3 w-full min-w-0 sm:order-none sm:w-auto sm:flex-1"><p><span className="text-muted-foreground">{SCOPE_LABEL[t.scope]} </span><span className="font-medium">{name(t)}</span></p><p className="text-muted-foreground">{t.reason}</p></div>
                      <time className="ml-auto text-xs text-muted-foreground sm:ml-0" dateTime={t.createdAt}>{when(t.createdAt)}</time>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        )}
      </main>
      {editing && <BreakerDialog initial={editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function BreakerDialog({ initial, onClose }) {
  const queryClient = useQueryClient();
  const fixed = Boolean(initial.scopeId);
  const [scope, setScope] = useState(initial.scope);
  const [scopeId, setScopeId] = useState(initial.scopeId ?? "");
  const [reason, setReason] = useState("");
  const pausing = initial.state === "open";
  const save = useMutation({
    mutationFn: () => setBreaker({ data: { scope, scopeId: scope === "platform" ? "all" : scopeId.trim(), state: initial.state, reason: reason.trim() } }),
    onSuccess: async () => { await queryClient.invalidateQueries({ queryKey: ["admin", "breakers"] }); toast.success(pausing ? "Paused." : "Resumed."); onClose(); },
    onError: (e) => toast.error(friendlyError(e)),
  });
  const ready = reason.trim().length >= 3 && (scope === "platform" || scopeId.trim());
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">{pausing ? <ShieldAlert className="h-5 w-5 text-red-400" aria-hidden /> : <Play className="h-5 w-5" aria-hidden />}{pausing ? "Pause new paid jobs" : `Resume ${initial.label ?? ""}`}</DialogTitle>
          <DialogDescription>{pausing ? "New paid jobs are refused without charge until you resume. Jobs already running finish." : "New paid jobs are accepted again straight away. The automatic checks leave your change alone for an hour."}</DialogDescription>
        </DialogHeader>
        <form id="breaker-form" className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (ready) save.mutate(); }}>
          {!fixed && (
            <>
              <div className="space-y-1.5">
                <Label htmlFor="br-scope">What to pause</Label>
                <Select value={scope} onValueChange={setScope}>
                  <SelectTrigger id="br-scope"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="provider_model">One AI model</SelectItem>
                    <SelectItem value="tenant">One workspace</SelectItem>
                    <SelectItem value="platform">Everything (all paid features)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              {scope !== "platform" && (
                <div className="space-y-1.5">
                  <Label htmlFor="br-id">{scope === "tenant" ? "Workspace ID" : "AI model ID"}</Label>
                  <Input id="br-id" value={scopeId} maxLength={200} onChange={(e) => setScopeId(e.target.value)} placeholder={scope === "tenant" ? "From the workspace's address, after /w/" : "As set with set-price, for example base44-image"} />
                </div>
              )}
            </>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="br-reason">Reason</Label>
            <Textarea id="br-reason" value={reason} maxLength={300} rows={3} onChange={(e) => setReason(e.target.value)} placeholder={pausing ? "For example: provider outage" : "For example: checked with the customer, spending was expected"} />
            <p className="text-xs text-muted-foreground">Recorded in the audit log.</p>
          </div>
        </form>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" form="breaker-form" variant={pausing ? "destructive" : "default"} disabled={!ready || save.isPending}>{pausing ? "Pause" : "Resume"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
