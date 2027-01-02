import { useQuery } from "@tanstack/react-query";
import { Link, createFileRoute } from "@tanstack/react-router";
import { AlertTriangle, BadgeCheck, ChevronRight, Coins, Inbox, Info, ListChecks, Megaphone, Music, RefreshCw, Volume2, Scale, ShieldAlert, Tags, TrendingUp, Gavel, Undo2, Receipt } from "lucide-react";
import { StaffSection } from "@/components/studio/StaffSection";
import { AccountMenu } from "@/components/studio/AccountMenu";
import { AdvarixLogo } from "@/components/studio/Brand";
import { ErrorState, Loading, PageHeader } from "@/components/studio/parts";
import { Button } from "@/components/ui/button";
import { getAdminOverview } from "@/lib/admin-overview-fns";
import { useAuth } from "@/lib/AuthContext";
import { formatMoney } from "@/lib/billing";

export const Route = createFileRoute("/_authed/admin/")({
  head: () => ({ meta: [{ title: "Admin overview · Advarix Studio" }] }),
  component: AdminOverview,
});

const n = (v, capped) => `${Number(v ?? 0).toLocaleString()}${capped ? "+" : ""}`;
const LEVEL = {
  problem: { icon: AlertTriangle, cls: "border-destructive/40 bg-destructive/10", label: "Problem" },
  warning: { icon: AlertTriangle, cls: "border-amber-500/30 bg-amber-500/10", label: "Warning" },
  info: { icon: Info, cls: "border-border bg-secondary/30", label: "Note" },
};
const PAGES = [
  { to: "/admin/setup", icon: ListChecks, label: "Setup status", hint: "Connections and secrets" },
  { to: "/admin/safety", icon: ShieldAlert, label: "Safety", hint: "Circuit breakers and pauses" },
  { to: "/admin/support", icon: Inbox, label: "Support inbox", hint: "Answer customers" },
  { to: "/admin/credit-packs", icon: Coins, label: "Credit packs", hint: "What workspaces can buy" },
  { to: "/admin/plans", icon: BadgeCheck, label: "Plans", hint: "Monthly subscriptions" },
  { to: "/admin/pricing", icon: Tags, label: "Model prices", hint: "Credits per image, second or voice-over" },
  { to: "/admin/ad-presets", icon: Megaphone, label: "Ad presets", hint: "Platform text limits and file sizes" },
  { to: "/admin/loudness", icon: Volume2, label: "Loudness targets", hint: "LUFS and true peak for each channel" },
  { to: "/admin/music-terms", icon: Music, label: "Music terms", hint: "Confirm the music provider's commercial terms" },
  { to: "/admin/profit", icon: TrendingUp, label: "Profit report", hint: "Revenue, costs, margins and alerts" },
  { to: "/admin/competitors", icon: Scale, label: "Competitors", hint: "Their public prices, and suggestions to review" },
  { to: "/admin/refunds", icon: Undo2, label: "Refunds", hint: "Customers' refund requests and decisions" },
  { to: "/admin/tax", icon: Receipt, label: "Tax", hint: "Sales and refunds for your accountant, registrations" },
  { to: "/admin/legal", icon: Gavel, label: "Legal review", hint: "Policies, lawyer review and publication" },
];

function AdminOverview() {
  const { user } = useAuth();
  const isAdmin = user?.role === "admin";
  const { data, error, isPending, refetch, isFetching } = useQuery({ queryKey: ["admin", "overview"], queryFn: () => getAdminOverview(), enabled: isAdmin });
  return (
    <div className="min-h-screen">
      <header className="flex items-center justify-between border-b border-border px-6 py-4">
        <AdvarixLogo />
        <AccountMenu />
      </header>
      <main id="main" tabIndex={-1} className="mx-auto max-w-6xl space-y-8 px-6 py-10">
        <PageHeader
          title="Admin overview"
          description="How the platform is doing, and what needs you."
          actions={isAdmin && <Button variant="outline" size="sm" disabled={isFetching} onClick={() => refetch()}><RefreshCw className={`mr-1 h-4 w-4 ${isFetching ? "animate-spin" : ""}`} aria-hidden /> Refresh</Button>}
        />
        {!isAdmin ? (
          <p className="rounded-xl border border-border bg-card p-6 text-sm text-muted-foreground">Only Advarix Studio administrators can see this page.</p>
        ) : isPending ? <Loading /> : error ? <ErrorState error={error} onRetry={refetch} /> : (
          <>
            <section aria-labelledby="attention-h">
              <h2 id="attention-h" className="mb-3 font-medium">Needs attention</h2>
              {data.attention.length === 0 ? (
                <p className="rounded-xl border border-border bg-card p-4 text-sm text-muted-foreground">Nothing needs you right now.</p>
              ) : (
                <ul className="space-y-2">
                  {data.attention.map((a) => {
                    const L = LEVEL[a.level];
                    const body = <><L.icon className="h-4 w-4 shrink-0" aria-hidden /><span className="sr-only">{L.label}: </span><span className="flex-1">{a.text}</span>{a.to && <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />}</>;
                    return (
                      <li key={a.text}>
                        {a.to ? <Link to={a.to} className={`flex items-center gap-3 rounded-xl border p-3 text-sm hover:brightness-110 ${L.cls}`}>{body}</Link> : <div className={`flex items-center gap-3 rounded-xl border p-3 text-sm ${L.cls}`}>{body}</div>}
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>

            <section aria-labelledby="numbers-h">
              <h2 id="numbers-h" className="mb-3 font-medium">At a glance</h2>
              <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <Tile label="Live workspaces" value={n(data.workspaces.live, data.workspaces.capped)} note={`${data.workspaces.newThisWeek} new this week`} />
                <Tile label="Image jobs, last 7 days" value={n(data.generations.jobs, data.generations.capped)} note={`${n(data.generations.images)} images · ${n(data.generations.credits)} credits charged`} />
                <Tile label="Failed jobs, last 7 days" value={n(data.generations.failed)} note={data.generations.failureRate == null ? "No finished jobs yet" : `${Math.round(data.generations.failureRate * 100)}% of finished jobs, not charged`} />
                <Tile label="Credit sales, last 30 days" value={n(data.sales.purchases, data.sales.capped)} note={Object.keys(data.sales.revenue).length ? Object.entries(data.sales.revenue).map(([c, m]) => formatMoney(m, c)).join(" · ") : "No paid purchases"} />
                <Tile label="Support waiting" value={n(data.support.waiting)} note={data.support.oldestWaitHours == null ? "No one is waiting" : `Oldest waiting ${data.support.oldestWaitHours} h`} />
                <Tile label="Background run" value={data.background.status === "ok" ? "Running" : data.background.status === "missing" ? "Not yet" : "Problem"} note={data.background.detail} />
                <Tile label="Paused breakers" value={data.breakers == null ? "—" : n(data.breakers)} note={data.breakers == null ? "Ledger not answering" : data.breakers ? "See Safety" : "Everything running"} />
                <Tile label="Setup" value={`${data.setup.done} of ${data.setup.total}`} note={data.setup.problems ? `${data.setup.problems} with a problem` : "No problems"} />
              </dl>
              <p className="mt-2 text-xs text-muted-foreground">Checked {new Date(data.checkedAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}. Counts read up to the latest 1,000 records of each kind; a + means there are more.</p>
            </section>

            <nav aria-labelledby="pages-h">
              <h2 id="pages-h" className="mb-3 font-medium">Admin pages</h2>
              <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {PAGES.map((p) => (
                  <li key={p.to}>
                    <Link to={p.to} className="group flex items-center gap-3 rounded-xl border border-border bg-card p-4 hover:border-primary/50">
                      <p.icon className="h-5 w-5 text-primary" aria-hidden />
                      <span className="flex-1"><span className="block font-medium">{p.label}</span><span className="text-xs text-muted-foreground">{p.hint}</span></span>
                      <ChevronRight className="h-4 w-4 text-muted-foreground group-hover:text-foreground" aria-hidden />
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>
            <StaffSection />
          </>
        )}
      </main>
    </div>
  );
}

function Tile({ label, value, note }) {
  return (
    <div className="rounded-xl border border-border bg-card p-4">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-1 text-2xl font-semibold tabular-nums">{value}</dd>
      <dd className="mt-1 text-xs text-muted-foreground">{note}</dd>
    </div>
  );
}
