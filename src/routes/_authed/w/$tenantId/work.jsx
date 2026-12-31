import { useMutation, useQuery } from "@tanstack/react-query";
import { Link, createFileRoute } from "@tanstack/react-router";
import { AtSign, CalendarDays, CheckCircle2, FileImage, ListChecks } from "lucide-react";
import { useEffect, useRef } from "react";
import { CommentBody } from "@/components/studio/CommentsPanel";
import { EmailSettingsButton } from "@/components/studio/EmailSettings";
import { DUE_STYLE, TaskStatusControl, dueLabel, localToday, useTaskStatus } from "@/components/studio/TasksPanel";
import { EmptyState, ErrorState, Loading, PageHeader } from "@/components/studio/parts";
import { Badge } from "@/components/ui/badge";
import { dueState } from "@/lib/collab";
import { markWorkSeen } from "@/lib/collab-fns";
import { myWorkQuery } from "@/lib/studio-queries";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/_authed/w/$tenantId/work")({
  head: () => ({ meta: [{ title: "My work · Advarix Studio" }] }),
  component: MyWorkPage,
});

const when = (iso) => new Intl.DateTimeFormat("en-US", { dateStyle: "medium", timeStyle: "short" }).format(new Date(iso));
const GROUPS = [
  ["overdue", "Overdue"],
  ["today", "Due today"],
  ["upcoming", "Coming up"],
  ["undated", "No due date"],
  ["done", "Done this week"],
];

function MyWorkPage() {
  const { tenantId } = Route.useParams();
  const { data, error, isPending, refetch } = useQuery(myWorkQuery(tenantId));
  const status = useTaskStatus(tenantId, [["ws", tenantId, "my-work"], ["ws", tenantId, "project"]]);
  // Keep the "new" markers for this visit, then remember the visit for next time.
  const seenAt = useRef(undefined);
  const seen = useMutation({ mutationFn: () => markWorkSeen({ data: { tenantId, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone } }) });
  useEffect(() => {
    if (data && seenAt.current === undefined) {
      seenAt.current = data.seenAt;
      seen.mutate();
    }
  }, [data, seen]);

  if (isPending) return <><PageHeader title="My work" /><Loading /></>;
  if (error) return <><PageHeader title="My work" /><ErrorState error={error} onRetry={refetch} /></>;
  const today = localToday();
  const lastSeen = seenAt.current === undefined ? data.seenAt : seenAt.current;
  const grouped = Object.fromEntries(GROUPS.map(([k]) => [k, []]));
  for (const t of data.tasks) grouped[t.status === "done" ? "done" : t.due_date ? dueState(t, today) : "undated"].push(t);
  const open = data.tasks.filter((t) => t.status !== "done").length;
  const fresh = data.mentions.filter((m) => !lastSeen || m.created_date > lastSeen).length;

  return (
    <>
      <PageHeader title="My work" description="Tasks assigned to you and comments that mention you, across every project in this workspace." actions={<EmailSettingsButton tenantId={tenantId} />} />
      <div className="grid gap-8 xl:grid-cols-[minmax(0,1fr)_minmax(0,26rem)]">
        <section aria-labelledby="tasks-h">
          <h2 id="tasks-h" className="mb-3 flex items-center gap-2 text-lg font-semibold"><ListChecks className="h-5 w-5 text-primary" /> Assigned to you <Badge variant="secondary">{open} open</Badge></h2>
          {data.tasks.length === 0 ? (
            <EmptyState icon={CheckCircle2} title="Nothing assigned to you" description="When someone assigns you a task on a project, it shows up here." />
          ) : (
            <div className="space-y-5">
              {GROUPS.filter(([k]) => grouped[k].length).map(([k, label]) => (
                <div key={k}>
                  <h3 className={cn("mb-2 text-xs font-medium uppercase tracking-wide", k === "overdue" ? "text-destructive" : "text-muted-foreground")}>{label} · {grouped[k].length}</h3>
                  <ul className="divide-y divide-border rounded-xl border border-border">
                    {grouped[k].map((t) => {
                      const due = dueState(t, today);
                      return (
                        <li key={t.id} className="flex flex-col gap-2 px-4 py-3 sm:flex-row sm:items-center">
                          <div className="min-w-0 flex-1">
                            <Link to="/w/$tenantId/projects/$projectId" params={{ tenantId, projectId: t.project_id }} search={{ tab: "tasks" }}
                              className={cn("break-words font-medium hover:underline", t.status === "done" && "text-muted-foreground line-through")}>{t.title}</Link>
                            <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                              <span>{t.project_name}</span>
                              {t.due_date && <Badge className={cn("gap-1", DUE_STYLE[due ?? "upcoming"])}><CalendarDays className="h-3 w-3" />{dueLabel(t.due_date)}</Badge>}
                              {t.asset_id && <span className="flex items-center gap-1"><FileImage className="h-3.5 w-3.5" /> About an asset</span>}
                              <span>From {t.created_by_email === data.me ? "you" : t.created_by_email}</span>
                            </div>
                          </div>
                          <TaskStatusControl task={t} busy={status.isPending} onSet={(s) => status.mutate({ taskId: t.id, status: s })} />
                        </li>
                      );
                    })}
                  </ul>
                </div>
              ))}
            </div>
          )}
        </section>

        <section aria-labelledby="mentions-h">
          <h2 id="mentions-h" className="mb-3 flex items-center gap-2 text-lg font-semibold"><AtSign className="h-5 w-5 text-primary" /> Mentions {fresh > 0 && <Badge>{fresh} new</Badge>}</h2>
          {data.mentions.length === 0 ? (
            <EmptyState icon={AtSign} title="No mentions yet" description="When someone types @ and your address in a comment, it shows up here." />
          ) : (
            <ul className="space-y-3">
              {data.mentions.map((m) => {
                const isNew = !lastSeen || m.created_date > lastSeen;
                return (
                  <li key={m.id} className={cn("rounded-xl border border-border p-4", isNew && "border-primary/50 bg-primary/5")}>
                    <div className="mb-1.5 flex flex-wrap items-baseline gap-x-2 text-sm">
                      <span className="font-medium" title={m.author_email}>{m.author_name}</span>
                      <span className="text-muted-foreground">in</span>
                      <Link to="/w/$tenantId/projects/$projectId" params={{ tenantId, projectId: m.project_id }} search={{ tab: "comments" }} className="font-medium text-primary underline underline-offset-2 hover:decoration-2">{m.project_name}</Link>
                      {isNew && <Badge className="text-[10px]">New</Badge>}
                      <time dateTime={m.created_date} className="ml-auto text-xs text-muted-foreground">{when(m.created_date)}</time>
                    </div>
                    <CommentBody body={m.body.length > 400 ? `${m.body.slice(0, 400)}…` : m.body} mentions={m.mentions} me={data.me} />
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>
      <p className="mt-8 text-xs text-muted-foreground">You also get emails, and push notifications on devices where you turn them on, for new mentions, assignments, replies and tasks coming due. Change this in Notification settings.</p>
    </>
  );
}
