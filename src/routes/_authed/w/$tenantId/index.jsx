import { useQuery } from "@tanstack/react-query";
import { Link, createFileRoute } from "@tanstack/react-router";
import { ArrowRight, Coins, FolderKanban, Palette, Sparkles, Users } from "lucide-react";
import { PageHeader, STATUS_LABELS, StatCard, TIER_LABELS, formatCredits, formatDate } from "@/components/studio/parts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { creditsQuery, workspaceQuery } from "@/lib/studio-queries";

export const Route = createFileRoute("/_authed/w/$tenantId/")({
  head: () => ({ meta: [{ title: "Overview · Advarix Studio" }] }),
  component: Overview,
});

function Overview() {
  const { tenantId } = Route.useParams();
  const { data } = useQuery(workspaceQuery(tenantId));
  const credits = useQuery(creditsQuery(tenantId));
  if (!data) return null;
  const { workspace, counts, recentProjects, role } = data;
  const needsOnboarding = !workspace.onboarding && (role === "owner" || role === "admin");
  const creditValue = credits.isPending ? "…" : credits.data?.connected ? formatCredits(credits.data.balance.available) : "Not connected";

  const steps = [
    { done: counts.brands > 0, label: "Add a brand kit", to: "/w/$tenantId/brands", icon: Palette },
    { done: counts.members > 1, label: "Invite your team", to: "/w/$tenantId/team", icon: Users },
    { done: counts.projects > 0, label: "Start your first project", to: "/w/$tenantId/projects", icon: FolderKanban },
  ];

  return (
    <>
      <PageHeader title={workspace.name} description="Your projects, brands, team and credits at a glance." />

      {needsOnboarding && (
        <div className="mb-8 flex flex-col gap-4 rounded-2xl border border-primary/40 bg-gradient-to-r from-primary/10 to-accent/40 p-6 sm:flex-row sm:items-center">
          <Sparkles className="h-6 w-6 shrink-0 text-primary" aria-hidden="true" />
          <div className="flex-1">
            <div className="font-medium">Tell us what you're making</div>
            <p className="text-sm text-muted-foreground">Five quick questions set sensible defaults for this workspace. You can skip and change them later.</p>
          </div>
          <Button asChild>
            <Link to="/w/$tenantId/onboarding" params={{ tenantId }}>
              Get started <ArrowRight className="ml-1 h-4 w-4" />
            </Link>
          </Button>
        </div>
      )}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard label="Credits available" value={creditValue} icon={Coins} hint={credits.data?.connected ? `${formatCredits(credits.data.balance.reserved)} held for running jobs` : "Billing isn't connected yet"} />
        <StatCard label="Active projects" value={counts.projects} icon={FolderKanban} />
        <StatCard label="Brand kits" value={counts.brands} icon={Palette} />
        <StatCard label="Team members" value={counts.members} icon={Users} />
      </div>

      <div className="mt-8 grid gap-6 lg:grid-cols-3">
        <section className="rounded-2xl border border-border bg-card p-6 lg:col-span-2" aria-labelledby="recent-h">
          <div className="mb-4 flex items-center justify-between">
            <h2 id="recent-h" className="font-medium">Recent projects</h2>
            <Link to="/w/$tenantId/projects" params={{ tenantId }} className="text-sm text-primary underline underline-offset-2 hover:decoration-2">
              View all
            </Link>
          </div>
          {recentProjects.length === 0 ? (
            <p className="py-6 text-sm text-muted-foreground">No projects yet.</p>
          ) : (
            <ul className="divide-y divide-border">
              {recentProjects.map((p) => (
                <li key={p.id}>
                  <Link to="/w/$tenantId/projects/$projectId" params={{ tenantId, projectId: p.id }} className="flex items-center gap-3 py-3 hover:text-primary">
                    <span className="flex-1 truncate text-sm font-medium">{p.name}</span>
                    <Badge variant="secondary">{STATUS_LABELS[p.status] ?? p.status}</Badge>
                    <span className="hidden w-24 text-right text-xs text-muted-foreground sm:block">{TIER_LABELS[p.tier]}</span>
                    <span className="hidden w-28 text-right text-xs text-muted-foreground sm:block">{formatDate(p.updated_date)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="rounded-2xl border border-border bg-card p-6" aria-labelledby="setup-h">
          <h2 id="setup-h" className="mb-4 font-medium">Set up your workspace</h2>
          <ol className="space-y-2">
            {steps.map(({ done, label, to, icon: Icon }) => (
              <li key={label}>
                <Link to={to} params={{ tenantId }} className="flex items-center gap-3 rounded-lg px-2 py-2 text-sm hover:bg-secondary">
                  <span className={`flex h-7 w-7 items-center justify-center rounded-full ${done ? "bg-primary text-primary-foreground" : "bg-secondary text-muted-foreground"}`}>
                    <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                  </span>
                  <span className={done ? "text-muted-foreground line-through" : ""}>{label}</span>
                  <span className="sr-only">{done ? "(done)" : "(to do)"}</span>
                </Link>
              </li>
            ))}
          </ol>
        </section>
      </div>
    </>
  );
}
