import { useQuery } from "@tanstack/react-query";
import { Link, createFileRoute } from "@tanstack/react-router";
import { AlertTriangle, BarChart3, Table2 } from "lucide-react";
import { useState } from "react";
import { DailyBars, DataTable, FailedNote, HBars, Legend, SERIES, formatCount, shortDate } from "@/components/studio/NotificationCharts";
import { EmptyState, ErrorState, Loading, PageHeader } from "@/components/studio/parts";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { ANALYTICS_RANGES, durationLabel } from "@/lib/notification-analytics";
import { notificationAnalyticsQuery, workspaceQuery } from "@/lib/studio-queries";

export const Route = createFileRoute("/_authed/w/$tenantId/notifications")({ component: NotificationAnalyticsPage });

const pct = (v) => (v == null ? "—" : `${v}%`);

function NotificationAnalyticsPage() {
  const { tenantId } = Route.useParams();
  const { data: ws } = useQuery(workspaceQuery(tenantId));
  const [days, setDays] = useState("30");
  const canManage = ws && (ws.role === "owner" || ws.role === "admin");
  const { data, error, isPending, refetch } = useQuery({ ...notificationAnalyticsQuery(tenantId, Number(days)), enabled: Boolean(canManage) });

  if (!ws) return <Loading />;
  if (!canManage) return <EmptyState icon={BarChart3} title="For owners and admins" description="Notification analytics are only shown to this workspace's owners and admins." />;

  return (
    <div>
      <PageHeader title="Notification analytics" description="How notifications in this workspace are delivered and read. Counts and rates only: no names, addresses or message text." />
      <div className="mb-6 flex flex-wrap items-center gap-3">
        <ToggleGroup type="single" variant="outline" value={days} onValueChange={(v) => v && setDays(v)} aria-label="Time range">
          {Object.entries(ANALYTICS_RANGES).map(([k, label]) => <ToggleGroupItem key={k} value={k} className="px-3 text-sm">{label}</ToggleGroupItem>)}
        </ToggleGroup>
        <span className="text-xs text-muted-foreground">Days are in UTC.</span>
        <Button asChild variant="ghost" size="sm" className="ml-auto"><Link to="/w/$tenantId/settings" params={{ tenantId }}>Notification settings</Link></Button>
      </div>
      {isPending ? <Loading /> : error ? <ErrorState error={error} onRetry={refetch} /> : <Dashboard data={data} />}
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

function Section({ title, description, legend, chart, table }) {
  const [asTable, setAsTable] = useState(false);
  return (
    <Card className="p-5">
      <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-medium">{title}</h2>
          {description && <p className="text-sm text-muted-foreground">{description}</p>}
        </div>
        <Button size="sm" variant="ghost" className="h-8" aria-pressed={asTable} onClick={() => setAsTable((v) => !v)}>
          {asTable ? <><BarChart3 className="mr-1 h-3.5 w-3.5" aria-hidden />Show chart</> : <><Table2 className="mr-1 h-3.5 w-3.5" aria-hidden />Show table</>}
        </Button>
      </div>
      {asTable ? table : <>{legend && <div className="mb-3">{legend}</div>}{chart}</>}
    </Card>
  );
}

function Dashboard({ data }) {
  const t = data.totals;
  const empty = !t.sent && !t.failed && !data.inbox.items;
  if (empty) return <EmptyState icon={BarChart3} title="Nothing in this range yet" description="Once people in this workspace get mentions, replies, assignments, reviewer feedback or reminders, they'll be counted here." />;
  return (
    <div className="space-y-6">
      {data.partial && <p role="status" className="rounded-lg border border-border px-4 py-2 text-sm text-muted-foreground">This range has a lot of activity, so these numbers cover the newest 20,000 records. Choose a shorter range for exact figures.</p>}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Tile label="Notifications sent" value={formatCount(t.sent)} sub={`${formatCount(t.email)} by email · ${formatCount(t.push)} by push`} />
        <Tile label="Delivered" value={pct(t.successRate)} sub={t.failed ? <span className="flex items-center gap-1"><AlertTriangle className="h-3 w-3" style={{ color: "#dc3c3d" }} aria-hidden />{formatCount(t.failed)} failed</span> : "None failed"} />
        <Tile label="Inbox read rate" value={pct(data.inbox.readRate)} sub={`${formatCount(data.inbox.read)} of ${formatCount(data.inbox.items)} inbox items read`} />
        <Tile label="Typical time to read" value={durationLabel(data.inbox.medianMinutesToRead)} sub="Median, from arriving in the inbox to being read" />
      </div>

      <Section
        title="Sent per day"
        description="Emails and push notifications that reached the email or push service. Summary emails count once each."
        legend={<Legend items={[{ label: "Email", color: SERIES.email }, { label: "Push", color: SERIES.push }]} />}
        chart={<DailyBars daily={data.daily} />}
        table={<DataTable caption="Sent per day" rows={[...data.daily].reverse()} columns={[
          { key: "date", label: "Date", format: shortDate }, { key: "email", label: "Email", numeric: true, format: formatCount },
          { key: "push", label: "Push", numeric: true, format: formatCount }, { key: "failed", label: "Failed", numeric: true, format: formatCount },
        ]} />}
      />

      <div className="grid gap-6 lg:grid-cols-2">
        <Section
          title="By kind"
          description="Emails and pushes sent for each kind of notification."
          chart={data.byKind.length ? <HBars label="Sent by kind" rows={data.byKind.map((k) => ({ key: k.kind, label: k.label, value: k.sent, failed: k.failed }))} extra={(r) => <FailedNote count={r.failed} />} /> : <p className="text-sm text-muted-foreground">Nothing sent in this range.</p>}
          table={<DataTable caption="Sent by kind" rows={data.byKind} columns={[{ key: "label", label: "Kind" }, { key: "sent", label: "Sent", numeric: true, format: formatCount }, { key: "failed", label: "Failed", numeric: true, format: formatCount }]} />}
        />
        <Section
          title="Inbox read rate"
          description="Share of inbox items people have read, by kind. Replies in snoozed threads arrive already read."
          chart={data.inbox.byKind.length ? <HBars label="Inbox read rate by kind" max={100} format={pct} rows={data.inbox.byKind.map((k) => ({ key: k.kind, label: k.label, value: k.readRate ?? 0 }))} /> : <p className="text-sm text-muted-foreground">No inbox items in this range.</p>}
          table={<DataTable caption="Inbox read rate by kind" rows={data.inbox.byKind} columns={[{ key: "label", label: "Kind" }, { key: "items", label: "Items", numeric: true, format: formatCount }, { key: "read", label: "Read", numeric: true, format: formatCount }, { key: "readRate", label: "Read rate", numeric: true, format: pct }]} />}
        />
      </div>
      <p className="text-xs text-muted-foreground">Each item in someone's inbox can group several notifications, for example new replies in one thread. Read inbox items are removed after 90 days.</p>
    </div>
  );
}
