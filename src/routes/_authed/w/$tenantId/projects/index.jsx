import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, createFileRoute, useNavigate } from "@tanstack/react-router";
import { FolderKanban, Plus } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ProjectFields, emptyProject } from "@/components/studio/ProjectForm";
import { EmptyState, ErrorState, Loading, MODE_LABELS, PageHeader, STATUS_LABELS, TIER_LABELS, formatDate, friendlyError } from "@/components/studio/parts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
import { createProject } from "@/lib/server-fns";
import { projectsQuery, workspaceQuery } from "@/lib/studio-queries";

export const Route = createFileRoute("/_authed/w/$tenantId/projects/")({
  head: () => ({ meta: [{ title: "Projects · Advarix Studio" }] }),
  component: ProjectsPage,
});

const CAN_EDIT = ["owner", "admin", "editor"];

function ProjectsPage() {
  const { tenantId } = Route.useParams();
  const [archived, setArchived] = useState(false);
  const ws = useQuery(workspaceQuery(tenantId));
  const { data, error, isPending, refetch } = useQuery(projectsQuery(tenantId, archived));
  const [open, setOpen] = useState(false);
  const canEdit = CAN_EDIT.includes(ws.data?.role);
  const newButton = canEdit && (
    <Button onClick={() => setOpen(true)}>
      <Plus className="mr-1 h-4 w-4" /> New project
    </Button>
  );

  return (
    <>
      <PageHeader title="Projects" description="Each project groups the briefs, assets and spending for one campaign or piece of work." actions={newButton} />
      <div className="mb-4 flex items-center gap-2">
        <Switch id="show-archived" checked={archived} onCheckedChange={setArchived} />
        <Label htmlFor="show-archived" className="text-sm font-normal text-muted-foreground">Show archived</Label>
      </div>
      {isPending && <Loading />}
      {error && <ErrorState error={error} onRetry={refetch} />}
      {data &&
        (data.projects.length === 0 ? (
          <EmptyState
            icon={FolderKanban}
            title={archived ? "No projects" : "No projects yet"}
            description={canEdit ? "Start a project for your next campaign, product launch or video." : "Projects your team creates will appear here."}
            action={newButton}
          />
        ) : (
          <div className="overflow-hidden rounded-xl border border-border">
            <table className="w-full text-sm">
              <thead className="bg-secondary/50 text-left text-xs uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th scope="col" className="px-4 py-3 font-medium">Name</th>
                  <th scope="col" className="px-4 py-3 font-medium">Status</th>
                  <th scope="col" className="hidden px-4 py-3 font-medium md:table-cell">Brand</th>
                  <th scope="col" className="hidden px-4 py-3 font-medium sm:table-cell">Mode · Tier</th>
                  <th scope="col" className="hidden px-4 py-3 text-right font-medium md:table-cell">Updated</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {data.projects.map((p) => (
                  <tr key={p.id} className="hover:bg-secondary/30">
                    <td className="px-4 py-3">
                      <Link to="/w/$tenantId/projects/$projectId" params={{ tenantId, projectId: p.id }} className="font-medium hover:text-primary">
                        {p.name}
                      </Link>
                    </td>
                    <td className="px-4 py-3"><Badge variant="secondary">{STATUS_LABELS[p.status] ?? p.status}</Badge></td>
                    <td className="hidden px-4 py-3 text-muted-foreground md:table-cell">{data.brands.find((b) => b.id === p.brand_id)?.name ?? "—"}</td>
                    <td className="hidden px-4 py-3 text-muted-foreground sm:table-cell">{MODE_LABELS[p.mode]} · {TIER_LABELS[p.tier]}</td>
                    <td className="hidden px-4 py-3 text-right text-muted-foreground md:table-cell">{formatDate(p.updated_date)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
      {canEdit && <NewProjectDialog open={open} onOpenChange={setOpen} tenantId={tenantId} brands={data?.brands ?? []} defaults={ws.data?.workspace.onboarding ?? {}} canSetCap={["owner", "admin"].includes(ws.data?.role)} />}
    </>
  );
}

function NewProjectDialog({ open, onOpenChange, tenantId, brands, defaults, canSetCap }) {
  const [project, setProject] = useState(() => emptyProject(defaults));
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const create = useMutation({
    mutationFn: () => createProject({ data: { tenantId, project: { ...project, name: project.name.trim() } } }),
    onSuccess: async ({ id }) => {
      await queryClient.invalidateQueries({ queryKey: ["ws", tenantId] });
      onOpenChange(false);
      setProject(emptyProject(defaults));
      navigate({ to: "/w/$tenantId/projects/$projectId", params: { tenantId, projectId: id } });
    },
    onError: (e) => toast.error(friendlyError(e)),
  });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <form onSubmit={(e) => { e.preventDefault(); if (project.name.trim()) create.mutate(); }}>
          <DialogHeader>
            <DialogTitle>New project</DialogTitle>
            <DialogDescription>Creating a project is free. Credits are only used when you approve a paid job.</DialogDescription>
          </DialogHeader>
          <div className="mt-6"><ProjectFields value={project} onChange={setProject} brands={brands} canSetCap={canSetCap} /></div>
          <DialogFooter className="mt-6">
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>Cancel</Button>
            <Button type="submit" disabled={!project.name.trim() || create.isPending}>{create.isPending ? "Creating…" : "Create project"}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
