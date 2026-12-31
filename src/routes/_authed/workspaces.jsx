import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, createFileRoute, useNavigate } from "@tanstack/react-router";
import { Building2, ChevronRight, Mail, Plus, RotateCcw } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { AccountMenu } from "@/components/studio/AccountMenu";
import { AdvarixLogo } from "@/components/studio/Brand";
import { EmptyState, ErrorState, Loading, PageHeader, ROLE_LABELS, friendlyError } from "@/components/studio/parts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { answerInvitation, createWorkspace } from "@/lib/server-fns";
import { daysLeft } from "@/lib/workspace-deletion";
import { restoreWorkspace } from "@/lib/workspace-deletion-fns";
import { myWorkspacesQuery } from "@/lib/studio-queries";

export const Route = createFileRoute("/_authed/workspaces")({
  head: () => ({ meta: [{ title: "Workspaces · Advarix Studio" }] }),
  component: WorkspacesPage,
});

const TYPES = [
  { value: "individual", label: "Just me", hint: "Creators and solo professionals" },
  { value: "team", label: "My team", hint: "A business or in-house team" },
  { value: "agency", label: "An agency", hint: "Work for several clients" },
  { value: "enterprise", label: "Enterprise", hint: "Larger organisations" },
];

function WorkspacesPage() {
  const { data, error, isPending, refetch } = useQuery(myWorkspacesQuery);
  const [creating, setCreating] = useState(false);

  return (
    <div className="min-h-screen bg-background">
      <header className="border-b border-border">
        <div className="mx-auto flex max-w-5xl items-center justify-between px-6 py-4">
          <AdvarixLogo to="/workspaces" />
          <AccountMenu />
        </div>
      </header>
      <main id="main" tabIndex={-1} className="mx-auto max-w-5xl px-6 py-10">
        <PageHeader
          title="Your workspaces"
          description="A workspace holds your projects, brands, team and credits. Agencies can keep one per client."
          actions={
            <Button onClick={() => setCreating(true)}>
              <Plus className="mr-1 h-4 w-4" /> New workspace
            </Button>
          }
        />
        {isPending && <Loading />}
        {error && <ErrorState error={error} onRetry={refetch} />}
        {data && (
          <div className="space-y-10">
            {data.invitations.length > 0 && <Invitations invitations={data.invitations} />}
            {data.workspaces.length === 0 ? (
              <EmptyState
                icon={Building2}
                title="Create your first workspace"
                description="It takes a few seconds. You can invite your team and set up your brand next."
                action={<Button onClick={() => setCreating(true)}>Create workspace</Button>}
              />
            ) : (
              <ul className="grid gap-3 sm:grid-cols-2">
                {data.workspaces.map((ws) => ws.status === "deleting" ? <li key={ws.id}><DeletingWorkspace ws={ws} /></li> : (
                  <li key={ws.id}>
                    <Link
                      to="/w/$tenantId"
                      params={{ tenantId: ws.id }}
                      className="group flex items-center gap-4 rounded-xl border border-border bg-card p-5 transition-colors hover:border-primary/50"
                    >
                      <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg advarix-gradient text-lg font-semibold text-primary-foreground">
                        {ws.name.slice(0, 1).toUpperCase()}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="truncate font-medium">{ws.name}</div>
                        <div className="mt-0.5 text-xs text-muted-foreground">
                          {ROLE_LABELS[ws.role]} · {TYPES.find((t) => t.value === ws.type)?.label ?? ws.type}
                        </div>
                      </div>
                      <ChevronRight className="h-4 w-4 text-muted-foreground transition-transform group-hover:translate-x-0.5" />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </main>
      <CreateWorkspaceDialog open={creating} onOpenChange={setCreating} />
    </div>
  );
}

/** A workspace in its undo period: locked; owners can restore it. */
function DeletingWorkspace({ ws }) {
  const queryClient = useQueryClient();
  const restore = useMutation({
    mutationFn: () => restoreWorkspace({ data: { tenantId: ws.id } }),
    onSuccess: async () => { await queryClient.invalidateQueries({ queryKey: ["me"] }); toast.success(`${ws.name} is restored.`); },
    onError: (e) => toast.error(friendlyError(e)),
  });
  const left = daysLeft(ws.deletion_due_at);
  const when = new Date(ws.deletion_due_at).toLocaleDateString(undefined, { dateStyle: "long" });
  return (
    <div className="flex items-center gap-4 rounded-xl border border-dashed border-destructive/50 bg-card p-5">
      <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-muted text-lg font-semibold text-muted-foreground">{ws.name.slice(0, 1).toUpperCase()}</div>
      <div className="min-w-0 flex-1">
        <div className="truncate font-medium text-muted-foreground">{ws.name}</div>
        <div className="mt-0.5 text-xs text-destructive">Erased on {when} · {left === 0 ? "less than a day left" : `${left} ${left === 1 ? "day" : "days"} left`}</div>
        {ws.role !== "owner" && <div className="mt-0.5 text-xs text-muted-foreground">Locked. Ask an owner to restore it.</div>}
      </div>
      {ws.role === "owner" && (
        <Button size="sm" variant="outline" disabled={restore.isPending} onClick={() => restore.mutate()} aria-label={`Restore ${ws.name}`}>
          <RotateCcw className="mr-1 h-4 w-4" aria-hidden /> Restore
        </Button>
      )}
    </div>
  );
}

function Invitations({ invitations }) {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const answer = useMutation({
    mutationFn: (vars) => answerInvitation({ data: vars }),
    onSuccess: async (res, vars) => {
      await queryClient.invalidateQueries({ queryKey: ["me"] });
      if (res.tenantId) navigate({ to: "/w/$tenantId", params: { tenantId: res.tenantId } });
      else toast(vars.accept ? "Joined" : "Invitation declined");
    },
    onError: (e) => toast.error(friendlyError(e)),
  });
  return (
    <section aria-labelledby="inv-h">
      <h2 id="inv-h" className="mb-3 text-sm font-medium text-muted-foreground">Invitations</h2>
      <ul className="space-y-2">
        {invitations.map((inv) => (
          <li key={inv.membership_id} className="flex flex-col gap-3 rounded-xl border border-primary/40 bg-primary/5 p-4 sm:flex-row sm:items-center">
            <Mail className="h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
            <div className="flex-1 text-sm">
              You're invited to <span className="font-medium">{inv.name}</span> as <Badge variant="secondary">{ROLE_LABELS[inv.role]}</Badge>
            </div>
            <div className="flex gap-2">
              <Button size="sm" variant="ghost" disabled={answer.isPending} onClick={() => answer.mutate({ membershipId: inv.membership_id, accept: false })}>
                Decline
              </Button>
              <Button size="sm" disabled={answer.isPending} onClick={() => answer.mutate({ membershipId: inv.membership_id, accept: true })}>
                Accept
              </Button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

function CreateWorkspaceDialog({ open, onOpenChange }) {
  const [name, setName] = useState("");
  const [type, setType] = useState("individual");
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const create = useMutation({
    mutationFn: () => createWorkspace({ data: { name: name.trim(), type } }),
    onSuccess: async ({ id }) => {
      await queryClient.invalidateQueries({ queryKey: ["me"] });
      onOpenChange(false);
      setName("");
      navigate({ to: "/w/$tenantId/onboarding", params: { tenantId: id } });
    },
    onError: (e) => toast.error(friendlyError(e)),
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (name.trim()) create.mutate();
          }}
        >
          <DialogHeader>
            <DialogTitle>New workspace</DialogTitle>
            <DialogDescription>You'll be its owner. You can rename it later.</DialogDescription>
          </DialogHeader>
          <div className="mt-6 space-y-5">
            <div className="space-y-2">
              <Label htmlFor="ws-name">Workspace name</Label>
              <Input id="ws-name" autoFocus maxLength={120} placeholder="e.g. Golden Touch Cosmetics" value={name} onChange={(e) => setName(e.target.value)} />
            </div>
            <div className="space-y-2">
              <Label>Who is it for?</Label>
              <RadioGroup value={type} onValueChange={setType} className="grid gap-2 sm:grid-cols-2">
                {TYPES.map((t) => (
                  <Label
                    key={t.value}
                    htmlFor={`type-${t.value}`}
                    className="flex cursor-pointer items-start gap-3 rounded-lg border border-border p-3 font-normal has-[[data-state=checked]]:border-primary"
                  >
                    <RadioGroupItem id={`type-${t.value}`} value={t.value} className="mt-0.5" />
                    <span>
                      <span className="block text-sm font-medium">{t.label}</span>
                      <span className="block text-xs text-muted-foreground">{t.hint}</span>
                    </span>
                  </Label>
                ))}
              </RadioGroup>
            </div>
          </div>
          <DialogFooter className="mt-6">
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={!name.trim() || create.isPending}>
              {create.isPending ? "Creating…" : "Create workspace"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
