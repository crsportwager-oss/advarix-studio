import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, createFileRoute, useNavigate } from "@tanstack/react-router";
import { z } from "zod";
import { ArrowLeft, Clapperboard, Image as ImageIcon, Mic } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { AdsPanel } from "@/components/studio/AdsPanel";
import { AssetLibrary } from "@/components/studio/AssetLibrary";
import { BriefPanel } from "@/components/studio/BriefPanel";
import { GeneratePanel } from "@/components/studio/GeneratePanel";
import { ReviewPanel } from "@/components/studio/ReviewPanel";
import { ScriptsPanel } from "@/components/studio/ScriptsPanel";
import { ShortsPanel } from "@/components/studio/ShortsPanel";
import { AudioPanel } from "@/components/studio/AudioPanel";
import { MusicPanel } from "@/components/studio/MusicPanel";
import { LocalizePanel } from "@/components/studio/LocalizePanel";
import { StoryboardPanel } from "@/components/studio/StoryboardPanel";
import { CommentsPanel } from "@/components/studio/CommentsPanel";
import { TasksPanel } from "@/components/studio/TasksPanel";
import { ProjectFields } from "@/components/studio/ProjectForm";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ErrorState, Loading, STATUS_LABELS, formatDate, friendlyError } from "@/components/studio/parts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { updateProject } from "@/lib/server-fns";
import { FORMATS, FORMAT_STATUS } from "@/lib/formats";
import { projectQuery } from "@/lib/studio-queries";

const CREATE_ICONS = { image: ImageIcon, video: Clapperboard, voice: Mic };

export const Route = createFileRoute("/_authed/w/$tenantId/projects/$projectId")({
  head: () => ({ meta: [{ title: "Project · Advarix Studio" }] }),
  validateSearch: z.object({ tab: z.enum(["details", "brief", "create", "scripts", "storyboard", "shorts", "audio", "music", "languages", "assets", "ads", "review", "comments", "tasks"]).catch("details").default("details"), character: z.string().max(100).optional().catch(undefined) }),
  component: ProjectPage,
});

const FIELDS = ["name", "brand_id", "mode", "tier", "max_approved_spend"];

function ProjectPage() {
  const { tenantId, projectId } = Route.useParams();
  const { tab, character } = Route.useSearch();
  const navigate = useNavigate({ from: Route.fullPath });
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
  const { project, brands, canEdit, canSetCap } = data;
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

      <Tabs value={tab} onValueChange={(t) => navigate({ search: { tab: t }, replace: true })}>
        <TabsList className="mb-6 h-auto flex-wrap justify-start">
          <TabsTrigger value="details">Details</TabsTrigger>
          <TabsTrigger value="brief">Brief</TabsTrigger>
          <TabsTrigger value="create">Create</TabsTrigger>
          <TabsTrigger value="scripts">Scripts</TabsTrigger>
          <TabsTrigger value="storyboard">Storyboard</TabsTrigger>
          <TabsTrigger value="shorts">Shorts</TabsTrigger>
          <TabsTrigger value="audio">Audio</TabsTrigger>
          <TabsTrigger value="music">Music</TabsTrigger>
          <TabsTrigger value="languages">Languages</TabsTrigger>
          <TabsTrigger value="assets">Assets</TabsTrigger>
          <TabsTrigger value="ads">Ads</TabsTrigger>
          <TabsTrigger value="review">Review</TabsTrigger>
          <TabsTrigger value="comments">Comments</TabsTrigger>
          <TabsTrigger value="tasks">Tasks</TabsTrigger>
        </TabsList>
        <TabsContent value="details">
          <div className="grid gap-6 lg:grid-cols-5">
            <section className="rounded-2xl border border-border bg-card p-6 lg:col-span-3" aria-labelledby="details-h">
              <h2 id="details-h" className="mb-5 font-medium">Details</h2>
              <form onSubmit={(e) => { e.preventDefault(); if (form.name?.trim()) save.mutate({ ...form, name: form.name.trim() }); }}>
                <ProjectFields value={form} onChange={setForm} brands={brands} disabled={!canEdit} canSetCap={canSetCap} />
                {canEdit && (
                  <div className="mt-6 flex justify-end">
                    <Button type="submit" disabled={!dirty || !form.name?.trim() || save.isPending}>{save.isPending ? "Saving…" : "Save changes"}</Button>
                  </div>
                )}
              </form>
            </section>

            <section className="rounded-2xl border border-border bg-card p-6 lg:col-span-2" aria-labelledby="create-h">
              <h2 id="create-h" className="font-medium">Create</h2>
              <p className="mt-1 text-sm text-muted-foreground">Every job shows its price before anything is charged, and failed work isn't charged.</p>
              <ul className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-1 xl:grid-cols-3">
                {FORMATS.filter((f) => CREATE_ICONS[f.id]).map((f) => {
                  const Icon = CREATE_ICONS[f.id];
                  const ready = f.status === "available";
                  return (
                    <li key={f.id} className={`flex flex-col items-start gap-2 rounded-xl border p-4 text-sm ${ready ? "border-border text-foreground" : "border-dashed border-border text-muted-foreground"}`}>
                      <Icon className="h-5 w-5" aria-hidden="true" />
                      {f.title}
                      <span className="text-[10px] uppercase tracking-wider text-muted-foreground">{FORMAT_STATUS[f.status]}</span>
                    </li>
                  );
                })}
              </ul>
              <Button size="sm" className="mt-4" onClick={() => navigate({ search: { tab: "create" }, replace: true })}>Open Create</Button>
            </section>
          </div>
        </TabsContent>
        <TabsContent value="brief"><BriefPanel tenantId={tenantId} projectId={projectId} /></TabsContent>
        <TabsContent value="create"><GeneratePanel tenantId={tenantId} projectId={projectId} initialCharacterId={character ?? null} /></TabsContent>
        <TabsContent value="scripts"><ScriptsPanel tenantId={tenantId} projectId={projectId} /></TabsContent>
        <TabsContent value="storyboard"><StoryboardPanel tenantId={tenantId} projectId={projectId} /></TabsContent>
        <TabsContent value="shorts"><ShortsPanel tenantId={tenantId} projectId={projectId} /></TabsContent>
        <TabsContent value="audio"><AudioPanel tenantId={tenantId} projectId={projectId} /></TabsContent>
        <TabsContent value="music"><MusicPanel tenantId={tenantId} projectId={projectId} /></TabsContent>
        <TabsContent value="languages"><LocalizePanel tenantId={tenantId} projectId={projectId} /></TabsContent>
        <TabsContent value="assets"><AssetLibrary tenantId={tenantId} projectId={projectId} /></TabsContent>
        <TabsContent value="ads"><AdsPanel tenantId={tenantId} projectId={projectId} /></TabsContent>
        <TabsContent value="review"><ReviewPanel tenantId={tenantId} projectId={projectId} /></TabsContent>
        <TabsContent value="comments"><CommentsPanel tenantId={tenantId} projectId={projectId} /></TabsContent>
        <TabsContent value="tasks"><TasksPanel tenantId={tenantId} projectId={projectId} /></TabsContent>
      </Tabs>
    </>
  );
}
