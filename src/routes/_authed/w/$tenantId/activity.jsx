import { useInfiniteQuery } from "@tanstack/react-query";
import { createFileRoute } from "@tanstack/react-router";
import { Building2, Coins, MessagesSquare, Download, FileImage, FolderKanban, Gauge, Link2, Loader2, PlugZap, ShieldCheck, Sparkles, Users } from "lucide-react";
import { useMemo, useState } from "react";
import { ErrorState, Loading, PageHeader, formatCredits } from "@/components/studio/parts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { CATEGORIES, describe, toCsv } from "@/lib/activity";
import { formatMoney } from "@/lib/billing";
import { activityQuery, spendingAuditQuery } from "@/lib/studio-queries";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_authed/w/$tenantId/activity")({
  head: () => ({ meta: [{ title: "Activity · Advarix Studio" }] }),
  component: ActivityPage,
});

const ICONS = { workspace: Building2, members: Users, projects: FolderKanban, assets: FileImage, rights: ShieldCheck, creation: Sparkles, billing: Coins, budgets: Gauge, reviews: Link2, collaboration: MessagesSquare };
const ALL = "__all";
const time = (iso) => new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit" }).format(new Date(iso));
const dayLabel = (iso) => new Intl.DateTimeFormat("en-US", { weekday: "long", month: "long", day: "numeric", year: "numeric" }).format(new Date(iso));
const stamp = (iso) => new Date(iso).toISOString().replace("T", " ").slice(0, 19) + " UTC";
const human = (k) => k.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());

const size = (b) => (b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
const FACT = {
  size_bytes: (v) => `Size: ${size(v)}`,
  password: () => "Password protected",
  downloads: () => "Downloads allowed",
  expires_in_days: (v) => `Expires in ${v} day${v === 1 ? "" : "s"}`,
  worst_case_credits: (v) => `Up to ${formatCredits(v)} credits`,
  limit_credits: (v) => `Limit: ${formatCredits(v)} credits`,
  assets: (v) => `${v} asset${v === 1 ? "" : "s"}`,
  created: () => "New",
};

/** A few readable facts from an event's details. */
function facts(detail) {
  return Object.entries(detail ?? {}).filter(([, v]) => v !== null && v !== "" && v !== false).slice(0, 5).map(([k, v]) => {
    if (FACT[k]) return FACT[k](v);
    if (k === "amount_minor") return `Amount: ${formatMoney(v, detail.currency ?? "usd")}`;
    if (k === "currency" || k === "asset_id") return null;
    if (/credits/.test(k) && typeof v === "number") return `${human(k)}: ${formatCredits(v)}`;
    if (v === true) return human(k);
    return `${human(k)}: ${v}`;
  }).filter(Boolean);
}

function ActivityPage() {
  const { tenantId } = Route.useParams();
  const [filters, setFilters] = useState({});
  const activity = useInfiniteQuery(activityQuery(tenantId, filters));
  const first = activity.data?.pages[0];
  const [tab, setTab] = useState("activity");
  const showActivity = first?.allowed !== false;
  const audit = useInfiniteQuery(spendingAuditQuery(tenantId, Boolean(first?.canSeeAudit)));

  if (activity.isPending) return <><PageHeader title="Activity" /><Loading /></>;
  if (activity.error && !first) return <><PageHeader title="Activity" /><ErrorState error={activity.error} onRetry={activity.refetch} /></>;
  if (!first.allowed && !first.canSeeAudit) {
    return (
      <>
        <PageHeader title="Activity" />
        <p className="rounded-xl border border-border bg-card p-6 text-sm text-muted-foreground">Only owners and admins can see the workspace's activity, and owners, admins and billing members can see the spending audit.</p>
      </>
    );
  }
  const current = showActivity ? tab : "audit";
  return (
    <>
      <PageHeader title="Activity" description="A record of what happened in this workspace and who did it. Entries can't be edited or deleted." />
      <Tabs value={current} onValueChange={setTab}>
        <TabsList className="mb-6">
          {showActivity && <TabsTrigger value="activity">Workspace activity</TabsTrigger>}
          {first.canSeeAudit && <TabsTrigger value="audit">Spending audit</TabsTrigger>}
        </TabsList>
        {showActivity && <TabsContent value="activity"><ActivityList query={activity} filters={filters} setFilters={setFilters} members={first.members} /></TabsContent>}
        {first.canSeeAudit && <TabsContent value="audit"><AuditList query={audit} /></TabsContent>}
      </Tabs>
    </>
  );
}

function ActivityList({ query, filters, setFilters, members }) {
  const events = useMemo(() => (query.data?.pages ?? []).flatMap((p) => p.events), [query.data]);
  const set = (k) => (v) => setFilters((f) => { const n = { ...f }; if (v && v !== ALL) n[k] = v; else delete n[k]; return n; });
  const byDay = useMemo(() => {
    const groups = [];
    for (const e of events) {
      const key = dayLabel(e.created_date);
      if (groups.at(-1)?.key !== key) groups.push({ key, items: [] });
      groups.at(-1).items.push(e);
    }
    return groups;
  }, [events]);

  const download = () => {
    const rows = [["Time (UTC)", "Who", "Email", "Action", "Category", "Target", "Details"], ...events.map((e) => {
      const d = describe(e);
      return [stamp(e.created_date), d.who, e.actor_email ?? (e.actor_type === "reviewer" ? "outside reviewer" : ""), e.action, CATEGORIES[e.category] ?? e.category, e.target_name ?? "", facts(e.detail).join("; ")];
    })];
    const url = URL.createObjectURL(new Blob([toCsv(rows)], { type: "text/csv;charset=utf-8" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: `activity-${new Date().toISOString().slice(0, 10)}.csv` });
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div>
      <div className="mb-5 flex flex-wrap items-end gap-3">
        <div className="space-y-1.5">
          <Label className="text-xs text-muted-foreground">Type</Label>
          <Select value={filters.category ?? ALL} onValueChange={set("category")}>
            <SelectTrigger className="w-40" aria-label="Filter by type"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value={ALL}>All types</SelectItem>{Object.entries(CATEGORIES).map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5">
          <Label className="text-xs text-muted-foreground">Member</Label>
          <Select value={filters.actor ?? ALL} onValueChange={set("actor")}>
            <SelectTrigger className="w-56" aria-label="Filter by member"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value={ALL}>Everyone</SelectItem>{members.map((m) => <SelectItem key={m} value={m}>{m}</SelectItem>)}</SelectContent>
          </Select>
        </div>
        <div className="space-y-1.5"><Label htmlFor="act-from" className="text-xs text-muted-foreground">From</Label><Input id="act-from" type="date" className="w-40" value={filters.from ?? ""} max={filters.to} onChange={(e) => set("from")(e.target.value)} /></div>
        <div className="space-y-1.5"><Label htmlFor="act-to" className="text-xs text-muted-foreground">To</Label><Input id="act-to" type="date" className="w-40" value={filters.to ?? ""} min={filters.from} onChange={(e) => set("to")(e.target.value)} /></div>
        {Object.keys(filters).length > 0 && <Button variant="ghost" onClick={() => setFilters({})}>Clear</Button>}
        <Button variant="outline" className="ml-auto" disabled={!events.length} onClick={download}><Download className="mr-1 h-4 w-4" /> Download CSV</Button>
      </div>

      {query.isFetching && !query.isFetchingNextPage && !events.length ? <Loading /> : query.error && !events.length ? <ErrorState error={query.error} onRetry={query.refetch} /> : events.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border py-10 text-center text-sm text-muted-foreground">{Object.keys(filters).length ? "Nothing matches these filters." : "No activity recorded yet."}</p>
      ) : (
        <div className="space-y-6">
          {byDay.map((g) => (
            <section key={g.key} aria-label={g.key}>
              <h2 className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">{g.key}</h2>
              <ul className="divide-y divide-border rounded-xl border border-border">
                {g.items.map((e) => {
                  const Icon = ICONS[e.category] ?? Building2;
                  const d = describe(e);
                  const f = facts(e.detail);
                  return (
                    <li key={e.id} className="flex gap-3 px-4 py-3 text-sm">
                      <span className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-full bg-secondary"><Icon className="h-4 w-4 text-primary" aria-hidden /></span>
                      <div className="min-w-0 flex-1">
                        <p className="break-words">
                          <span className="font-medium" title={e.actor_email ?? undefined}>{d.who}</span>
                          {e.actor_type === "reviewer" && <Badge variant="secondary" className="mx-1.5 align-middle text-[10px]">Outside reviewer</Badge>}
                          {" "}{d.phrase}{d.target && <> <span className="font-medium">{d.target}</span></>}
                        </p>
                        {f.length > 0 && <p className="mt-0.5 text-xs text-muted-foreground">{f.join(" · ")}</p>}
                      </div>
                      <time dateTime={e.created_date} title={stamp(e.created_date)} className="shrink-0 text-xs text-muted-foreground tabular-nums">{time(e.created_date)}</time>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>
      )}
      {query.hasNextPage && (
        <div className="mt-6 text-center">
          <Button variant="outline" disabled={query.isFetchingNextPage} onClick={() => query.fetchNextPage()}>{query.isFetchingNextPage ? <><Loader2 className="mr-1 h-4 w-4 animate-spin" /> Loading…</> : "Load older activity"}</Button>
        </div>
      )}
      <p className="mt-6 text-xs text-muted-foreground">Times are shown in your time zone; hover for the exact UTC time. The CSV contains the entries loaded on this page.</p>
    </div>
  );
}

const AUDIT_ACTIONS = {
  "job.estimate": "Price request",
  "job.reserve": "Spending approval",
  "job.cancel": "Job cancellation",
  "overrun.approve": "Extra spending approval",
  "credits.restore": "Credit restoration",
  "credits.view": "Credits view",
  "budget.set": "Spending limit set",
  "budget.remove": "Spending limit removed",
};
const OUTCOME = {
  allowed: { label: "Allowed", className: "bg-primary/15 text-primary hover:bg-primary/15" },
  done: { label: "Done", className: "bg-primary/15 text-primary hover:bg-primary/15" },
  denied: { label: "Refused", className: "bg-destructive/15 text-destructive hover:bg-destructive/15" },
};
function auditFacts(e) {
  const d = e.detail ?? {};
  const out = [];
  if (d.credits != null) out.push(`${formatCredits(d.credits)} credits`);
  if (d.amount != null) out.push(`${formatCredits(d.amount)} credits`);
  if ("limit_credits" in d) out.push(d.limit_credits == null ? "No limit" : `Limit ${formatCredits(d.limit_credits)}`);
  if (d.reason) out.push(String(d.reason));
  if (d.message) out.push(String(d.message));
  return out.join(" · ");
}
const targetLabel = (e) => (e.target_type === "budget" ? e.target_id.split(":").filter((_, i) => i !== 1).join(" · ").replace("tenant", "workspace") : `${e.target_type} …${String(e.target_id).slice(-6)}`);

function AuditList({ query }) {
  const pages = query.data?.pages ?? [];
  const events = pages.flatMap((p) => p.events);
  if (query.isPending) return <Loading />;
  if (query.error) return <ErrorState error={query.error} onRetry={query.refetch} />;
  if (pages[0] && !pages[0].connected) {
    return (
      <div className="flex items-start gap-3 rounded-xl border border-border bg-card p-4 text-sm">
        <PlugZap className="h-5 w-5 shrink-0 text-primary" />
        <p>Billing isn't connected yet, so there's no spending audit to show.</p>
      </div>
    );
  }
  return (
    <div>
      <p className="mb-4 max-w-3xl text-sm text-muted-foreground">Kept by the credit ledger: every price request, spending approval, refused attempt, credit restoration and spending limit change, with who did it. Refused attempts are listed because they matter most in an audit.</p>
      {events.length === 0 ? <p className="rounded-xl border border-dashed border-border py-10 text-center text-sm text-muted-foreground">No spending activity yet.</p> : (
        <div className="overflow-x-auto rounded-xl border border-border">
          <table className="w-full min-w-[760px] text-sm">
            <thead className="bg-secondary/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
              <tr>
                <th scope="col" className="px-4 py-3 font-medium">When (UTC)</th>
                <th scope="col" className="px-4 py-3 font-medium">Who</th>
                <th scope="col" className="px-4 py-3 font-medium">Action</th>
                <th scope="col" className="px-4 py-3 font-medium">On</th>
                <th scope="col" className="px-4 py-3 font-medium">Result</th>
                <th scope="col" className="px-4 py-3 font-medium">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {events.map((e) => (
                <tr key={e.id} className={cn(e.outcome === "denied" && "bg-destructive/5")}>
                  <td className="whitespace-nowrap px-4 py-3 tabular-nums text-muted-foreground">{stamp(e.created_at).replace(" UTC", "")}</td>
                  <td className="px-4 py-3">{e.actor_type === "user" ? e.actor_id : `${e.actor_id} (${e.actor_type})`}</td>
                  <td className="px-4 py-3">{AUDIT_ACTIONS[e.action] ?? e.action}</td>
                  <td className="px-4 py-3 text-muted-foreground">{targetLabel(e)}</td>
                  <td className="px-4 py-3"><Badge className={OUTCOME[e.outcome]?.className}>{OUTCOME[e.outcome]?.label ?? e.outcome}</Badge></td>
                  <td className="max-w-xs px-4 py-3 text-xs text-muted-foreground">{auditFacts(e)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {query.hasNextPage && (
        <div className="mt-6 text-center">
          <Button variant="outline" disabled={query.isFetchingNextPage} onClick={() => query.fetchNextPage()}>{query.isFetchingNextPage ? "Loading…" : "Load older entries"}</Button>
        </div>
      )}
    </div>
  );
}
