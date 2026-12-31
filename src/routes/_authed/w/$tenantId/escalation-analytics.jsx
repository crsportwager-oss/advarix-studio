import { useQuery } from "@tanstack/react-query";
import { Link, createFileRoute } from "@tanstack/react-router";
import { AlertTriangle, ArrowDownRight, ArrowLeft, ArrowUpRight, LineChart } from "lucide-react";
import { useState } from "react";
import { DailyBars, DataTable, HBars, Legend, SERIES, Section, Tile, formatCount, shortDate } from "@/components/studio/NotificationCharts";
import { EscalationExport } from "@/components/studio/EscalationExport";
import { EmptyState, ErrorState, Loading, PageHeader } from "@/components/studio/parts";
import { Button } from "@/components/ui/button";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { ESCALATION_TRIGGERS } from "@/lib/escalation";
import { ESCALATION_ANALYTICS_MAX, ESCALATION_ANALYTICS_RANGES } from "@/lib/escalation-analytics";
import { getEscalationAnalytics } from "@/lib/escalation-history-fns";
import { durationLabel } from "@/lib/notification-analytics";
import { workspaceQuery } from "@/lib/studio-queries";

export const Route = createFileRoute("/_authed/w/$tenantId/escalation-analytics")({ component: EscalationAnalyticsPage });

const pct = (v) => (v == null ? "—" : `${v}%`);
// Each trigger keeps its own colour, whatever the range shows.
const TRIGGER_SERIES = [
  { key: "task_overdue", label: ESCALATION_TRIGGERS.task_overdue.label, color: SERIES.email },
  { key: "task_unassigned", label: ESCALATION_TRIGGERS.task_unassigned.label, color: SERIES.push },
];

function EscalationAnalyticsPage() {
  const { tenantId } = Route.useParams();
  const { data: ws } = useQuery(workspaceQuery(tenantId));
  const [days, setDays] = useState("30");
  const canManage = ws && (ws.role === "owner" || ws.role === "admin");
  const { data, error, isPending, refetch } = useQuery({ queryKey: ["ws", tenantId, "escalation-analytics", days], queryFn: () => getEscalationAnalytics({ data: { tenantId, days: Number(days) } }), enabled: Boolean(canManage) });
  if (!ws) return <Loading />;
  if (!canManage) return <EmptyState icon={LineChart} title="For owners and admins" description="Escalation analytics are only shown to this workspace's owners and admins." />;
  return (
    <div>
      <Button asChild variant="ghost" size="sm" className="mb-4 -ml-2"><Link to="/w/$tenantId/escalations" params={{ tenantId }}><ArrowLeft className="mr-1 h-4 w-4" aria-hidden />Escalation rules</Link></Button>
      <PageHeader title="Escalation analytics" description="Whether escalations are getting tasks moving: how many there are, how fast escalated tasks get done, and where they come from. Counts and rates only: never who was told or who did the work." />
      <div className="mb-6 flex flex-wrap items-center gap-3">
        <ToggleGroup type="single" variant="outline" value={days} onValueChange={(v) => v && setDays(v)} aria-label="Time range">
          {Object.entries(ESCALATION_ANALYTICS_RANGES).map(([k, label]) => <ToggleGroupItem key={k} value={k} className="px-3 text-sm">{label}</ToggleGroupItem>)}
        </ToggleGroup>
        <span className="text-xs text-muted-foreground">Days are in UTC. Compared with the {days} days before.</span>
        <div className="ml-auto flex items-center gap-2">
          <Button asChild variant="ghost" size="sm"><Link to="/w/$tenantId/escalation-history" params={{ tenantId }}>History</Link></Button>
          <EscalationExport tenantId={tenantId} days={Number(days)} kind="daily" />
        </div>
      </div>
      {isPending ? <Loading /> : error ? <ErrorState error={error} onRetry={refetch} /> : <Dashboard tenantId={tenantId} data={data} />}
    </div>
  );
}

/** "↑ 25% vs the 30 days before", with the arrow and words carrying the meaning (no red/green). */
function Versus({ value, days, unit = "%", fewerIsBetter = false, raw }) {
  if (value == null) return <span>Nothing to compare with yet</span>;
  if (value === 0) return <span>Same as the {days} days before</span>;
  const Icon = value > 0 ? ArrowUpRight : ArrowDownRight;
  const better = fewerIsBetter ? value < 0 : value > 0;
  return (
    <span className="inline-flex items-center gap-1">
      <Icon className="h-3 w-3" aria-hidden />
      {raw ?? `${Math.abs(value)}${unit} ${value > 0 ? "more" : "fewer"}`} than the {days} days before<span className="sr-only">{better ? " (better)" : " (worse)"}</span>
    </span>
  );
}

function Dashboard({ tenantId, data }) {
  const t = data.totals;
  if (!t.escalations && !t.previous) {
    return <EmptyState icon={LineChart} title="No escalations in this range" description="Once escalation rules flag tasks, you'll see trends, how fast escalated tasks get done, and where escalations come from." action={<Button asChild variant="outline"><Link to="/w/$tenantId/escalations" params={{ tenantId }}>Escalation rules</Link></Button>} />;
  }
  const rateDiff = t.resolvedRate != null && t.previousResolvedRate != null ? t.resolvedRate - t.previousResolvedRate : null;
  const doneTotal = data.timeToDone.reduce((n, b) => n + b.count, 0);
  return (
    <div className="space-y-6">
      {data.partial && <p role="status" className="rounded-lg border border-border px-4 py-2 text-sm text-muted-foreground">There are more than {ESCALATION_ANALYTICS_MAX.toLocaleString()} escalations across this range and the one before, so these numbers cover the newest ones. Choose a shorter range for exact figures.</p>}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Tile label="Escalations" value={formatCount(t.escalations)} sub={<>
          <Versus value={t.change} days={data.days} fewerIsBetter />
          {t.failed > 0 && <span className="mt-0.5 flex items-center gap-1"><AlertTriangle className="h-3 w-3" style={{ color: "#dc3c3d" }} aria-hidden />{formatCount(t.failed)} failed {t.failed === 1 ? "delivery" : "deliveries"}</span>}
        </>} />
        <Tile label="Done or assigned since" value={pct(t.resolvedRate)} sub={<Versus value={rateDiff} days={data.days} raw={rateDiff == null ? null : `${Math.abs(rateDiff)} points ${rateDiff > 0 ? "higher" : "lower"}`} />} />
        <Tile label="Typical time to done" value={durationLabel(t.medianDoneMinutes)} sub={t.previousMedianDoneMinutes == null ? "Median, from escalation to done" : `Was ${durationLabel(t.previousMedianDoneMinutes)} in the ${data.days} days before`} />
        <Tile label="Escalated more than once" value={formatCount(t.repeatTasks)} sub={`of ${formatCount(t.tasks)} ${t.tasks === 1 ? "task" : "tasks"}: several rules, or the due date moved`} />
      </div>

      <Section
        title="Escalations per day"
        description={`What the rules flagged each day.${t.averageDaysLate != null ? ` Overdue tasks were ${t.averageDaysLate} days late on average when escalated.` : ""}`}
        legend={<Legend items={TRIGGER_SERIES.map(({ label, color }) => ({ label, color }))} />}
        chart={<DailyBars daily={data.daily} series={TRIGGER_SERIES} label="Escalations per day, by kind of rule" />}
        table={<DataTable caption="Escalations per day" rows={[...data.daily].reverse()} columns={[
          { key: "date", label: "Date", format: shortDate },
          ...TRIGGER_SERIES.map((s) => ({ key: s.key, label: s.label, numeric: true, format: formatCount })),
        ]} />}
      />

      <div className="grid gap-6 lg:grid-cols-2">
        <Section
          title="Time to done"
          description={`How long escalated tasks took to be marked done. ${formatCount(t.notDoneYet)} of ${formatCount(t.escalations)} aren't done yet.`}
          chart={doneTotal ? <HBars label="Escalated tasks by time to done" rows={data.timeToDone.map((b) => ({ key: b.key, label: b.label, value: b.count }))} /> : <p className="text-sm text-muted-foreground">No escalated task in this range has been marked done yet.</p>}
          table={<DataTable caption="Time to done" rows={data.timeToDone} columns={[{ key: "label", label: "Time to done" }, { key: "count", label: "Tasks", numeric: true, format: formatCount }]} />}
        />
        <Section
          title="By kind of rule"
          description="How often the task was done or assigned after each kind of escalation."
          chart={<HBars label="Done or assigned since, by kind of rule" max={100} format={pct} rows={data.byTrigger.map((r) => ({ key: r.key, label: r.short, value: r.resolvedRate ?? 0, n: r.escalations }))} extra={(r) => <span className="w-20 text-xs text-muted-foreground">of {formatCount(r.n)}</span>} />}
          table={<DataTable caption="By kind of rule" rows={data.byTrigger.map((r) => ({ ...r, median: durationLabel(r.medianDoneMinutes) }))} columns={[
            { key: "label", label: "Kind of rule" }, { key: "escalations", label: "Escalations", numeric: true, format: formatCount },
            { key: "resolvedRate", label: "Done or assigned since", numeric: true, format: pct }, { key: "median", label: "Typical time to done", numeric: true },
          ]} />}
        />
        <Section
          title="Projects with the most escalations"
          description="The eight projects whose tasks were escalated most."
          chart={data.byProject.length ? <HBars label="Escalations by project" rows={data.byProject.map((p) => ({ key: p.key, label: p.label, value: p.escalations, rate: p.resolvedRate }))} extra={(r) => <span className="w-24 text-xs text-muted-foreground">{pct(r.rate)} resolved</span>} /> : <p className="text-sm text-muted-foreground">No escalations in this range.</p>}
          table={<DataTable caption="Escalations by project" rows={data.byProject} columns={[{ key: "label", label: "Project" }, { key: "escalations", label: "Escalations", numeric: true, format: formatCount }, { key: "resolvedRate", label: "Done or assigned since", numeric: true, format: pct }]} />}
        />
        <Section
          title="How escalations reach people"
          description={`Share of the ${formatCount(t.named)} times someone was named. One person can be reached several ways; "held for later" means quiet hours or the daily email limit.${t.nobody ? ` ${formatCount(t.nobody)} ${t.nobody === 1 ? "escalation" : "escalations"} reached nobody.` : ""}`}
          chart={t.named ? <HBars label="How escalations reach people" max={100} format={pct} rows={data.reach.map((r) => ({ key: r.key, label: r.label, value: r.rate ?? 0 }))} /> : <p className="text-sm text-muted-foreground">Nobody was named in this range.</p>}
          table={<DataTable caption="How escalations reach people" rows={data.reach} columns={[{ key: "label", label: "Reached" }, { key: "count", label: "Times", numeric: true, format: formatCount }, { key: "rate", label: "Share", numeric: true, format: pct }]} />}
        />
      </div>
      <p className="text-xs text-muted-foreground">"Done or assigned since" compares each escalated task with how it is now. Escalation history is kept for a year.</p>
    </div>
  );
}
