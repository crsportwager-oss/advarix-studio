import { useQuery } from "@tanstack/react-query";
import { Link, createFileRoute } from "@tanstack/react-router";
import { AlertTriangle, ArrowLeft, CheckCircle2, Circle, Clock, RefreshCw } from "lucide-react";
import { AccountMenu } from "@/components/studio/AccountMenu";
import { AdvarixLogo } from "@/components/studio/Brand";
import { ErrorState, Loading, PageHeader } from "@/components/studio/parts";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/lib/AuthContext";
import { getSetupStatus } from "@/lib/setup-fns";
import { STATUS_ORDER, setupSummary } from "@/lib/setup-status";

export const Route = createFileRoute("/_authed/admin/setup")({
  head: () => ({ meta: [{ title: "Setup status · Advarix Studio admin" }] }),
  component: SetupAdmin,
});

const STATUS = {
  ok: { label: "Done", Icon: CheckCircle2, className: "text-emerald-400" },
  problem: { label: "Needs fixing", Icon: AlertTriangle, className: "text-destructive" },
  missing: { label: "Not set up", Icon: Circle, className: "text-muted-foreground" },
  waiting: { label: "Waiting on another step", Icon: Clock, className: "text-muted-foreground" },
  off: { label: "Optional, not set up", Icon: Circle, className: "text-muted-foreground" },
};

function SetupAdmin() {
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";
  const { data, error, isPending, isFetching, refetch } = useQuery({ queryKey: ["admin", "setup"], queryFn: () => getSetupStatus(), enabled: isAdmin });
  const items = data ? [...data.items].sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status]) : [];
  const summary = data ? setupSummary(data.items) : null;

  return (
    <div className="min-h-screen">
      <header className="flex items-center justify-between border-b border-border px-6 py-4"><AdvarixLogo /><AccountMenu /></header>
      <main id="main" tabIndex={-1} className="mx-auto max-w-4xl px-6 py-10">
        <Link to="/workspaces" className="mb-6 inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"><ArrowLeft className="h-4 w-4" /> Workspaces</Link>
        <PageHeader
          title="Setup status"
          description="What's connected and what's still missing. Checked live each time; secret values are never shown, only whether they're set and work."
          actions={isAdmin && data && <Button variant="outline" disabled={isFetching} onClick={() => refetch()}><RefreshCw className={`mr-1 h-4 w-4 ${isFetching ? "animate-spin" : ""}`} aria-hidden /> Check again</Button>}
        />
        {!isAdmin ? (
          <p className="rounded-xl border border-border bg-card p-6 text-sm text-muted-foreground">Only Advarix Studio administrators can see setup status.</p>
        ) : isPending ? <Loading /> : error ? <ErrorState error={error} onRetry={refetch} /> : (
          <>
            <p role="status" className="mb-4 text-sm text-muted-foreground">
              {summary.done} of {summary.total} done{summary.off ? ` · ${summary.off} optional not set up` : ""}{summary.problems ? ` · ${summary.problems} ${summary.problems === 1 ? "needs" : "need"} fixing` : ""} · checked {new Date(data.checkedAt).toLocaleTimeString(undefined, { timeStyle: "short" })}
            </p>
            <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
              {items.map((i) => {
                const s = STATUS[i.status];
                return (
                  <li key={i.id} className="flex gap-3 p-4">
                    <s.Icon className={`mt-0.5 h-5 w-5 shrink-0 ${s.className}`} aria-hidden />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                        <h2 className="font-medium">{i.label}</h2>
                        <span className={`text-xs ${s.className}`}>{s.label}</span>
                      </div>
                      <p className="mt-0.5 text-sm text-muted-foreground">{i.detail}</p>
                      {i.fix && <p className="mt-2 text-sm"><span className="font-medium">{i.status === "off" ? "To set up: " : "To fix: "}</span>{i.fix}</p>}
                      <p className="mt-1 text-xs text-muted-foreground">Switches on: {i.unlocks}</p>
                    </div>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </main>
    </div>
  );
}
