import { useMutation, useQuery } from "@tanstack/react-query";
import { Link, createFileRoute } from "@tanstack/react-router";
import { AlertTriangle, ArrowLeft, Download, History, Inbox, Mail, Moon, Smartphone } from "lucide-react";
import { useMemo, useState } from "react";
import { EmptyState, ErrorState, Loading, PageHeader } from "@/components/studio/parts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { getEscalationHistory, logEscalationHistoryExport } from "@/lib/escalation-history-fns";
import { HISTORY_MAX, HISTORY_RANGES, STATUS_LABEL, historyCsv } from "@/lib/escalation-history";
import { durationLabel } from "@/lib/notification-analytics";
import { workspaceQuery } from "@/lib/studio-queries";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_authed/w/$tenantId/escalation-history")({ component: EscalationHistoryPage });

const PAGE = 50;
const SHOW = { all: "Everything", open: "Still open", resolved: "Done or assigned since", nobody: "Reached nobody", failed: "With failed deliveries" };
const shows = (filter, r) => filter === "all" || (filter === "open" && r.status === "open") || (filter === "resolved" && (r.status === "done" || r.status === "assigned")) || (filter === "nobody" && r.nobody) || (filter === "failed" && r.failed > 0);
const when = (iso) => new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const pct = (n, of) => (of ? `${Math.round((n / of) * 100)}%` : "—");

function EscalationHistoryPage() {
  const { tenantId } = Route.useParams();
  const { data: ws } = useQuery(workspaceQuery(tenantId));
  const [days, setDays] = useState("30");
  const canManage = ws && (ws.role === "owner" || ws.role === "admin");
  const { data, error, isPending, refetch } = useQuery({ queryKey: ["ws", tenantId, "escalation-history", days], queryFn: () => getEscalationHistory({ data: { tenantId, days: Number(days) } }), enabled: Boolean(canManage) });
  if (!ws) return <Loading />;
  if (!canManage) return <EmptyState icon={History} title="For owners and admins" description="Only this workspace's owners and admins can see the escalation history." />;
  return (
    <div>
      <Button asChild variant="ghost" size="sm" className="mb-4 -ml-2"><Link to="/w/$tenantId/escalations" params={{ tenantId }}><ArrowLeft className="mr-1 h-4 w-4" aria-hidden />Escalation rules</Link></Button>
      <PageHeader title="Escalation history" description="Every time a rule escalated a task, how it reached people, and where the task stands now. Counts only: it never shows who was told." />
      <div className="mb-6 flex flex-wrap items-center gap-3">
        <ToggleGroup type="single" variant="outline" value={days} onValueChange={(v) => v && setDays(v)} aria-label="Time range">
          {Object.entries(HISTORY_RANGES).map(([k, label]) => <ToggleGroupItem key={k} value={k} className="px-3 text-sm">{label}</ToggleGroupItem>)}
        </ToggleGroup>
        <Button asChild variant="ghost" size="sm" className="ml-auto"><Link to="/w/$tenantId/escalation-analytics" params={{ tenantId }}>Analytics</Link></Button>
      </div>
      {isPending ? <Loading /> : error ? <ErrorState error={error} onRetry={refetch} /> : <HistoryView tenantId={tenantId} days={Number(days)} data={data} workspaceName={ws.name} />}
    </div>
  );
}

function Tile({ label, value, sub }) {
  return (
    <Card className="p-5">
      <p className="text-sm text-muted-foreground">{label}</p>
      <p className="mt-1 text-3xl font-semibold tabular-nums">{value}</p>
      {sub && <div className="mt-1 text-xs text-muted-foreground">{sub}</div>}
    </Card>
  );
}

function HistoryView({ tenantId, days, data, workspaceName }) {
  const [rule, setRule] = useState("all");
  const [show, setShow] = useState("all");
  const [limit, setLimit] = useState(PAGE);
  const rows = useMemo(() => data.rows.filter((r) => (rule === "all" || r.ruleId === rule) && shows(show, r)), [data.rows, rule, show]);
  const log = useMutation({ mutationFn: (n) => logEscalationHistoryExport({ data: { tenantId, days, rows: n } }) });
  const s = data.summary;

  if (!data.rows.length) {
    return <EmptyState icon={History} title="No escalations in this range" description="When an escalation rule flags a task, it's recorded here with how it was delivered and what happened next." action={<Button asChild variant="outline"><Link to="/w/$tenantId/escalations" params={{ tenantId }}>Escalation rules</Link></Button>} />;
  }
  const download = () => {
    const blob = new Blob([historyCsv(rows)], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `${String(workspaceName || "workspace").replace(/[^\w-]+/g, "-").slice(0, 40)}-escalations-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    log.mutate(rows.length);
  };

  return (
    <div className="space-y-6">
      {data.partial && <p role="status" className="rounded-lg border border-border px-4 py-2 text-sm text-muted-foreground">This range has more than {HISTORY_MAX.toLocaleString()} escalations, so this covers the newest ones. Choose a shorter range for exact figures.</p>}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Tile label="Escalations" value={s.escalations.toLocaleString()} sub={<>
          {`${s.tasks.toLocaleString()} ${s.tasks === 1 ? "task" : "tasks"} · ${s.notified.toLocaleString()} people named`}
          {s.failed > 0 && <span className="mt-0.5 flex items-center gap-1"><AlertTriangle className="h-3 w-3" style={{ color: "#dc3c3d" }} aria-hidden />{s.failed.toLocaleString()} failed {s.failed === 1 ? "delivery" : "deliveries"}</span>}
        </>} />
        <Tile label="Done or assigned since" value={pct(s.resolved, s.escalations)} sub={`${s.resolved.toLocaleString()} of ${s.escalations.toLocaleString()} · ${s.open.toLocaleString()} still open`} />
        <Tile label="Typical time to done" value={s.medianDone} sub="Median, from escalation to the task being marked done" />
        <Tile label="Reached nobody" value={s.nobody.toLocaleString()}
          sub={s.nobody ? "The rule named only the assignee, or nobody still active" : "Every escalation reached someone"} />
      </div>

      <Card className="p-5">
        <h2 className="font-medium">By rule</h2>
        <p className="mb-3 text-sm text-muted-foreground">Which rules fire most, and how often the task gets done or assigned afterwards.</p>
        <ul className="divide-y divide-border sm:hidden">
          {data.byRule.map((b) => (
            <li key={b.ruleId} className="py-3 text-sm">
              <p className="font-medium">{b.name}{b.deleted && <Badge variant="secondary" className="ml-2 text-[10px]">Deleted</Badge>}</p>
              <dl className="mt-1 grid grid-cols-2 gap-x-4 gap-y-0.5 text-muted-foreground">
                <dt>Fired</dt><dd className="text-right tabular-nums text-foreground">{b.fired}</dd>
                <dt>Done or assigned since</dt><dd className="text-right tabular-nums text-foreground">{pct(b.resolved, b.fired)} ({b.resolved})</dd>
                <dt>Typical time to done</dt><dd className="text-right tabular-nums text-foreground">{b.medianDone}</dd>
                <dt>Reached nobody</dt><dd className="text-right tabular-nums text-foreground">{b.nobody}</dd>
              </dl>
            </li>
          ))}
        </ul>
        <div className="hidden overflow-x-auto sm:block">
          <table className="w-full text-sm">
            <thead className="text-left text-muted-foreground"><tr><th className="py-2 pr-4 font-normal">Rule</th><th className="py-2 pr-4 text-right font-normal">Fired</th><th className="py-2 pr-4 text-right font-normal">Done or assigned since</th><th className="py-2 pr-4 text-right font-normal">Typical time to done</th><th className="py-2 text-right font-normal">Reached nobody</th></tr></thead>
            <tbody>
              {data.byRule.map((b) => (
                <tr key={b.ruleId} className="border-t border-border">
                  <td className="py-2 pr-4">{b.name}{b.deleted && <Badge variant="secondary" className="ml-2 text-[10px]">Deleted</Badge>}</td>
                  <td className="py-2 pr-4 text-right tabular-nums">{b.fired}</td>
                  <td className="py-2 pr-4 text-right tabular-nums">{pct(b.resolved, b.fired)} <span className="text-muted-foreground">({b.resolved})</span></td>
                  <td className="py-2 pr-4 text-right tabular-nums">{b.medianDone}</td>
                  <td className="py-2 text-right tabular-nums">{b.nobody}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      <Card className="p-5">
        <div className="mb-4 flex flex-wrap items-end gap-3">
          <div className="mr-auto">
            <h2 className="font-medium">Escalations</h2>
            <p className="text-sm text-muted-foreground">{rows.length.toLocaleString()} shown · times in your time zone</p>
          </div>
          <Select value={rule} onValueChange={(v) => { setRule(v); setLimit(PAGE); }}>
            <SelectTrigger className="w-48" aria-label="Rule"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value="all">All rules</SelectItem>{data.byRule.map((b) => <SelectItem key={b.ruleId} value={b.ruleId}>{b.name}</SelectItem>)}</SelectContent>
          </Select>
          <Select value={show} onValueChange={(v) => { setShow(v); setLimit(PAGE); }}>
            <SelectTrigger className="w-52" aria-label="Show"><SelectValue /></SelectTrigger>
            <SelectContent>{Object.entries(SHOW).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}</SelectContent>
          </Select>
          <Button variant="outline" disabled={!rows.length} onClick={download}><Download className="mr-1 h-4 w-4" aria-hidden />Download CSV</Button>
        </div>
        {!rows.length ? <p className="py-8 text-center text-sm text-muted-foreground">Nothing matches these filters.</p> : (
          <ul className="divide-y divide-border">
            {rows.slice(0, limit).map((r) => <Row key={r.id} tenantId={tenantId} r={r} />)}
          </ul>
        )}
        {rows.length > limit && <div className="mt-4 text-center"><Button variant="ghost" onClick={() => setLimit((n) => n + PAGE)}>Show {Math.min(PAGE, rows.length - limit)} more</Button></div>}
      </Card>
    </div>
  );
}

function Count({ icon: Icon, n, label, tone }) {
  if (!n) return null;
  return <span className={cn("inline-flex items-center gap-1", tone)} title={label}><Icon className="h-3.5 w-3.5" aria-hidden /><span className="tabular-nums">{n}</span><span className="sr-only">{label}</span></span>;
}

function Row({ tenantId, r }) {
  const status = r.status === "done" && r.doneAfterMinutes != null ? `Done ${durationLabel(r.doneAfterMinutes)} later` : STATUS_LABEL[r.status];
  return (
    <li className="grid gap-2 py-3 sm:grid-cols-[8.5rem_1fr_auto] sm:items-center sm:gap-4">
      <time dateTime={r.at} className="text-xs text-muted-foreground tabular-nums">{when(r.at)}</time>
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-x-2">
          {r.status === "gone" ? <span className="font-medium">{r.taskTitle}</span> : (
            <Link to="/w/$tenantId/projects/$projectId" params={{ tenantId, projectId: r.projectId }} search={{ tab: "tasks" }} className="truncate font-medium hover:underline">{r.taskTitle}</Link>
          )}
          <span className="text-sm text-muted-foreground">· {r.projectName}</span>
        </div>
        <p className="text-sm text-muted-foreground">{r.late}{r.assigned ? "" : " · no one assigned"} · {r.ruleName}</p>
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm sm:justify-end">
        {r.nobody ? <span className="text-muted-foreground">Reached nobody</span> : (
          <span className="flex items-center gap-3 text-muted-foreground" aria-label={`${r.notified} named: ${r.inboxed} inbox, ${r.emailed} email, ${r.pushed} push, ${r.waiting} waiting, ${r.failed} failed`}>
            <span className="tabular-nums">{r.notified} named</span>
            <Count icon={Inbox} n={r.inboxed} label="in their inbox" />
            <Count icon={Mail} n={r.emailed} label="by email" />
            <Count icon={Smartphone} n={r.pushed} label="by push" />
            <Count icon={Moon} n={r.waiting} label="waiting for quiet hours or limits" />
            {r.failed > 0 && <span className="inline-flex items-center gap-1" style={{ color: "#dc3c3d" }}><AlertTriangle className="h-3.5 w-3.5" aria-hidden />{r.failed} failed</span>}
          </span>
        )}
        <Badge variant={r.status === "open" ? "outline" : "secondary"} className={cn("whitespace-nowrap", (r.status === "done" || r.status === "assigned") && "border-emerald-500/40 text-emerald-300")}>{status}</Badge>
      </div>
    </li>
  );
}
