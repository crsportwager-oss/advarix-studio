import { useQuery } from "@tanstack/react-query";
import { Link, Outlet, createFileRoute } from "@tanstack/react-router";
import { Activity, BadgeCheck, BarChart3, Coins, FolderKanban, Gauge, Images, LayoutDashboard, ListChecks, Menu, Package, Palette, Settings, ShieldCheck, Sparkles, UserRound, Users } from "lucide-react";
import { useState } from "react";
import { AccountMenu } from "@/components/studio/AccountMenu";
import { AdvarixLogo } from "@/components/studio/Brand";
import { NotificationBell } from "@/components/studio/Inbox";
import { ErrorState, Loading, ROLE_LABELS } from "@/components/studio/parts";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import { workspaceQuery } from "@/lib/studio-queries";

export const Route = createFileRoute("/_authed/w/$tenantId")({ component: WorkspaceLayout });

const NAV = [
  { to: "/w/$tenantId", label: "Overview", icon: LayoutDashboard, exact: true },
  { to: "/w/$tenantId/work", label: "My work", icon: ListChecks },
  { to: "/w/$tenantId/projects", label: "Projects", icon: FolderKanban },
  { to: "/w/$tenantId/assets", label: "Assets", icon: Images },
  { to: "/w/$tenantId/brands", label: "Brand kits", icon: Palette },
  { to: "/w/$tenantId/characters", label: "Characters", icon: UserRound },
  { to: "/w/$tenantId/influencers", label: "Influencers", icon: Sparkles },
  { to: "/w/$tenantId/products", label: "Products", icon: Package },
  { to: "/w/$tenantId/rights", label: "Rights", icon: ShieldCheck },
  { to: "/w/$tenantId/team", label: "Team", icon: Users },
  { to: "/w/$tenantId/credits", label: "Credits", icon: Coins },
  { to: "/w/$tenantId/budgets", label: "Budgets", icon: Gauge },
  { to: "/w/$tenantId/plan", label: "Plan", icon: BadgeCheck },
  { to: "/w/$tenantId/activity", label: "Activity", icon: Activity },
  { to: "/w/$tenantId/notifications", label: "Notifications", icon: BarChart3, manage: true },
  { to: "/w/$tenantId/settings", label: "Settings", icon: Settings },
];

function WorkspaceLayout() {
  const { tenantId } = Route.useParams();
  const { data, error, isPending, refetch } = useQuery(workspaceQuery(tenantId));
  const [menuOpen, setMenuOpen] = useState(false);

  const nav = (
    <nav aria-label="Workspace" className="flex flex-col gap-1">
      {NAV.filter((i) => !i.manage || data?.role === "owner" || data?.role === "admin").map(({ to, label, icon: Icon, exact }) => (
        <Link
          key={to}
          to={to}
          params={{ tenantId }}
          activeOptions={{ exact: !!exact }}
          onClick={() => setMenuOpen(false)}
          className="flex items-center gap-3 rounded-lg px-3 py-2 text-sm text-sidebar-foreground transition-colors hover:bg-sidebar-accent hover:text-sidebar-accent-foreground data-[status=active]:bg-sidebar-accent data-[status=active]:font-medium data-[status=active]:text-sidebar-accent-foreground"
        >
          <Icon className="h-4 w-4" aria-hidden="true" /> {label}
        </Link>
      ))}
    </nav>
  );

  const workspaceName = data && (
    <Link to="/workspaces" className="block rounded-lg border border-sidebar-border px-3 py-2.5 hover:bg-sidebar-accent" title="Switch workspace">
      <div className="truncate text-sm font-medium">{data.workspace.name}</div>
      <div className="text-xs text-muted-foreground">{ROLE_LABELS[data.role]} · Switch</div>
    </Link>
  );

  return (
    <div className="flex min-h-screen bg-background">
      <aside aria-label="Workspace" className="hidden w-64 shrink-0 flex-col gap-6 border-r border-sidebar-border bg-sidebar-background p-4 lg:flex">
        <AdvarixLogo to="/workspaces" className="px-2 pt-1" />
        {workspaceName}
        {nav}
      </aside>
      <Sheet open={menuOpen} onOpenChange={setMenuOpen}>
        <SheetContent side="left" className="w-72 bg-sidebar-background p-4">
          <SheetTitle className="sr-only">Menu</SheetTitle>
          <div className="flex flex-col gap-6">
            <AdvarixLogo to="/workspaces" className="px-2 pt-1" />
            {workspaceName}
            {nav}
          </div>
        </SheetContent>
      </Sheet>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-center justify-between gap-3 border-b border-border px-4 py-3 sm:px-8">
          <Button variant="ghost" size="icon" className="lg:hidden" onClick={() => setMenuOpen(true)} aria-label="Open menu">
            <Menu className="h-5 w-5" />
          </Button>
          <div className="truncate text-sm text-muted-foreground lg:hidden">{data?.workspace.name}</div>
          <div className="ml-auto flex items-center gap-2">
            <NotificationBell tenantId={tenantId} />
            <AccountMenu />
          </div>
        </header>
        <main id="main" tabIndex={-1} className="mx-auto w-full max-w-6xl flex-1 px-4 py-8 sm:px-8">
          {isPending && <Loading />}
          {error && <ErrorState error={error} onRetry={refetch} />}
          {data && <Outlet />}
        </main>
      </div>
    </div>
  );
}
