import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, createFileRoute } from "@tanstack/react-router";
import { ArrowLeft, Clapperboard, Image as ImageIcon, Mic, Music } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { ProjectFields } from "@/components/studio/ProjectForm";
import { ErrorState, Loading, STATUS_LABELS, formatDate, friendlyError } from "@/components/studio/parts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { updateProject } from "@/lib/server-fns";
import { projectQuery } from "@/lib/studio-queries";

export const Route = createFileRoute("/_authed/w/$tenantId/projects/$projectId")({
  head: () => ({ meta: [{ title: "Project · Advarix Studio" }] }),
  component: ProjectPage,
});

const FIELDS = ["name", "brand_id", "mode", "tier", "max_approved_spend"];

function ProjectPage() {
  const { tenantId, projectId } = Route.useParams();
  const { data, error, isPending, refetch } = useQuery(projectQuery(tenantId, projectId));
  const queryClient = useQueryClient();
  const [form, setForm] = useState(null);

  useEffect(() => {
    if (data) setForm(Object.fromEntries(FIELDS.map((f) => [f, data.project[f]])));
  }, [data]);

  const save = useMutation({
    mutationFn: (changes) => updateProject({ data: { tenantId, projectId, changes } }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["ws", tenantId] });
      toast.success("Project saved");
    },
    onError: (e) => toast.error(friendlyError(e)),
  });

  if (isPending || !form) return error ? <ErrorState error={error} onRetry={refetch} /> : <Loading />;
  const { project, brands, canEdit } = data;
  const dirty = FIELDS.some((f) => (form[f] ?? null) !== (project[f] ?? null));

  return (
    <>
      <Link to="/w/$tenantId/projects" params={{ tenantId }} className="mb-6 inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-4 w-4" /> Projects
      </Link>
      <div className="mb-8 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{project.name}</h1>
          <p className="mt-1 text-sm text-muted-foreground">Created {formatDate(project.created_date)}</p>
        </div>
        {canEdit ? (
          <Select value={project.status} onValueChange={(status) => save.mutate({ status })}>
            <SelectTrigger className="w-44" aria-label="Project status"><SelectValue /></SelectTrigger>
            <SelectContent>
              {Object.entries(STATUS_LABELS).map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}
            </SelectContent>
          </Select>
        ) : (
          <Badge variant="secondary">{STATUS_LABELS[project.status]}</Badge>
        )}
      </div>

      <div className="grid gap-6 lg:grid-cols-5">
        <section className="rounded-2xl border border-border bg-card p-6 lg:col-span-3" aria-labelledby="details-h">
          <h2 id="details-h" className="mb-5 font-medium">Details</h2>
          <form onSubmit={(e) => { e.preventDefault(); if (form.name?.trim()) save.mutate({ ...form, name: form.name.trim() }); }}>
            <ProjectFields value={form} onChange={setForm} brands={brands} disabled={!canEdit} />
            {canEdit && (
              <div className="mt-6 flex justify-end">
                <Button type="submit" disabled={!dirty || !form.name?.trim() || save.isPending}>{save.isPending ? "Saving…" : "Save changes"}</Button>
              </div>
            )}
          </form>
        </section>

        <section className="rounded-2xl border border-border bg-card p-6 lg:col-span-2" aria-labelledby="create-h">
          <h2 id="create-h" className="font-medium">Create</h2>
          <p className="mt-1 text-sm text-muted-foreground">Generation is being connected. When it's ready you'll see the price of each job here before anything is charged.</p>
          <ul className="mt-5 grid grid-cols-2 gap-3">
            {[[ImageIcon, "Images"], [Clapperboard, "Video"], [Mic, "Voice-over"], [Music, "Music"]].map(([Icon, label]) => (
              <li key={label} className="flex flex-col items-start gap-2 rounded-xl border border-dashed border-border p-4 text-sm text-muted-foreground">
                <Icon className="h-5 w-5" aria-hidden="true" />
                {label}
                <span className="text-[10px] uppercase tracking-wider">Coming soon</span>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </>
  );
}
