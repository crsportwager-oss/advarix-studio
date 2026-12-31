import { AlertTriangle, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export function PageHeader({ title, description, actions }) {
  return (
    <div className="mb-8 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{title}</h1>
        {description && <p className="mt-1.5 max-w-2xl text-sm text-muted-foreground">{description}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

export function Loading({ label = "Loading…", className }) {
  return (
    <div role="status" className={cn("flex items-center gap-2 py-16 text-sm text-muted-foreground justify-center", className)}>
      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> {label}
    </div>
  );
}

export function ErrorState({ error, onRetry }) {
  return (
    <div role="alert" className="rounded-xl border border-destructive/40 bg-destructive/10 p-6 text-sm">
      <div className="flex items-start gap-3">
        <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-destructive" aria-hidden="true" />
        <div>
          <p className="font-medium">Something went wrong</p>
          <p className="mt-1 text-muted-foreground">{friendlyError(error)}</p>
          {onRetry && (
            <Button variant="outline" size="sm" className="mt-4" onClick={onRetry}>
              Try again
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

export function EmptyState({ icon: Icon, title, description, action }) {
  return (
    <div className="flex flex-col items-center rounded-2xl border border-dashed border-border px-6 py-14 text-center">
      {Icon && (
        <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-xl bg-accent">
          <Icon className="h-6 w-6 text-accent-foreground" aria-hidden="true" />
        </div>
      )}
      <h2 className="font-medium">{title}</h2>
      {description && <p className="mt-1 max-w-sm text-sm text-muted-foreground">{description}</p>}
      {action && <div className="mt-5">{action}</div>}
    </div>
  );
}

export function StatCard({ label, value, hint, icon: Icon }) {
  return (
    <div className="rounded-xl border border-border bg-card p-5">
      <div className="flex items-center justify-between text-sm text-muted-foreground">
        {label}
        {Icon && <Icon className="h-4 w-4" aria-hidden="true" />}
      </div>
      <div className="mt-2 text-2xl font-semibold tabular-nums">{value}</div>
      {hint && <div className="mt-1 text-xs text-muted-foreground">{hint}</div>}
    </div>
  );
}

/** Server errors arrive with their message; hide anything that looks internal. */
export function friendlyError(error) {
  const msg = error?.message ?? "";
  if (!msg || /internal|stack|ECONN|undefined|null|fetch failed/i.test(msg)) return "Please try again in a moment.";
  if (error?.status === 401 || /unauthori[sz]ed/i.test(msg)) return "Your session ended. Please sign in again.";
  return msg;
}

export const ROLE_LABELS = {
  owner: "Owner",
  admin: "Admin",
  editor: "Editor",
  reviewer: "Reviewer",
  viewer: "Viewer",
  billing: "Billing",
};

export const ROLE_HELP = {
  owner: "Full control, including billing and deleting the workspace",
  admin: "Manage the team, brands, budgets and all projects",
  editor: "Create projects and start paid jobs",
  reviewer: "Comment on and approve work; can't spend credits",
  viewer: "See projects and assets only",
  billing: "Manage credits, budgets and invoices",
};

export const TIER_LABELS = { economy: "Economy", professional: "Professional", cinematic: "Cinematic" };
export const MODE_LABELS = { autopilot: "Autopilot", professional: "Professional" };
export const STATUS_LABELS = {
  draft: "Draft",
  in_production: "In production",
  review: "In review",
  delivered: "Delivered",
  archived: "Archived",
};

export const formatDate = (value) =>
  value ? new Date(value).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }) : "—";
export const formatCredits = (n) => (n == null ? "—" : Number(n).toLocaleString());
