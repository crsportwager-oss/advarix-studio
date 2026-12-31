import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarDays, FileImage, ListChecks, Loader2, Pencil, Plus, Trash2, UserRound } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { EmptyState, ErrorState, Loading, friendlyError } from "@/components/studio/parts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { COLLAB, TASK_STATUS, checkTask, dueState } from "@/lib/collab";
import { deleteTask, saveTask, setTaskStatus } from "@/lib/collab-fns";
import { tasksQuery } from "@/lib/studio-queries";
import { cn } from "@/lib/utils";

const NONE = "__none";
/** Today in the viewer's own calendar, as YYYY-MM-DD. */
export const localToday = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
export const dueLabel = (iso) => new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: iso.slice(0, 4) === String(new Date().getFullYear()) ? undefined : "numeric", timeZone: "UTC" }).format(new Date(`${iso}T00:00:00Z`));
export const DUE_STYLE = {
  overdue: "bg-destructive/15 text-destructive hover:bg-destructive/15",
  today: "bg-amber-500/15 text-amber-400 hover:bg-amber-500/15",
  upcoming: "bg-secondary text-muted-foreground hover:bg-secondary",
};

/** Status control for one task: a checkbox to finish it and a menu for the stage. */
export function TaskStatusControl({ task, onSet, busy }) {
  if (!task.can.setStatus) return <Badge variant="secondary">{TASK_STATUS[task.status]}</Badge>;
  return (
    <Select value={task.status} onValueChange={onSet} disabled={busy}>
      <SelectTrigger className="h-8 w-36" aria-label={`Status of ${task.title}`}><SelectValue /></SelectTrigger>
      <SelectContent>{Object.entries(TASK_STATUS).map(([k, l]) => <SelectItem key={k} value={k}>{l}</SelectItem>)}</SelectContent>
    </Select>
  );
}

export function useTaskStatus(tenantId, keys) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ taskId, status }) => setTaskStatus({ data: { tenantId, taskId, status } }),
    onSuccess: async (r) => {
      await Promise.all(keys.map((k) => queryClient.invalidateQueries({ queryKey: k })));
      if (r.task.status === "done") toast.success("Task done");
    },
    onError: (e) => toast.error(friendlyError(e)),
  });
}

export function TasksPanel({ tenantId, projectId }) {
  const queryClient = useQueryClient();
  const { data, error, isPending, refetch } = useQuery(tasksQuery(tenantId, projectId));
  const [view, setView] = useState("open");
  const [editing, setEditing] = useState(null);
  const keys = [["ws", tenantId, "project", projectId, "tasks"], ["ws", tenantId, "my-work"]];
  const status = useTaskStatus(tenantId, keys);
  const remove = useMutation({
    mutationFn: (taskId) => deleteTask({ data: { tenantId, taskId } }),
    onSuccess: () => Promise.all(keys.map((k) => queryClient.invalidateQueries({ queryKey: k }))),
    onError: (e) => toast.error(friendlyError(e)),
  });

  if (isPending) return <Loading />;
  if (error) return <ErrorState error={error} onRetry={refetch} />;
  const { tasks, members, assets, me, canManage } = data;
  const today = localToday();
  const assetName = Object.fromEntries(assets.map((a) => [a.id, a.name]));
  const counts = { open: tasks.filter((t) => t.status !== "done").length, mine: tasks.filter((t) => t.assignee_email === me && t.status !== "done").length, done: tasks.filter((t) => t.status === "done").length };
  const shown = tasks.filter((t) => (view === "open" ? t.status !== "done" : view === "mine" ? t.assignee_email === me && t.status !== "done" : view === "done" ? t.status === "done" : true));

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div role="group" aria-label="Which tasks" className="inline-flex rounded-lg bg-secondary p-1">
          {[["open", `Open (${counts.open})`], ["mine", `Assigned to me (${counts.mine})`], ["done", `Done (${counts.done})`], ["all", "All"]].map(([k, l]) => (
            <button key={k} type="button" aria-pressed={view === k} onClick={() => setView(k)} className={cn("rounded-md px-3 py-1.5 text-sm", view === k ? "bg-background font-medium shadow-sm" : "text-muted-foreground hover:text-foreground")}>{l}</button>
          ))}
        </div>
        {canManage && <Button className="ml-auto" onClick={() => setEditing({})}><Plus className="mr-1 h-4 w-4" /> New task</Button>}
      </div>

      {shown.length === 0 ? (
        <EmptyState icon={ListChecks} title={tasks.length ? "Nothing here" : "No tasks yet"}
          description={tasks.length ? "No tasks match this view." : canManage ? "Assign work on this project to people in your workspace." : "Owners, admins and editors can assign work here."}
          action={canManage && !tasks.length && <Button onClick={() => setEditing({})}>New task</Button>} />
      ) : (
        <ul className="divide-y divide-border rounded-xl border border-border">
          {shown.map((t) => {
            const due = dueState(t, today);
            const done = t.status === "done";
            return (
              <li key={t.id} className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center">
                <div className="flex min-w-0 flex-1 items-start gap-3">
                  <Checkbox className="mt-0.5" checked={done} disabled={!t.can.setStatus || status.isPending} aria-label={done ? `Reopen ${t.title}` : `Mark ${t.title} done`}
                    onCheckedChange={(v) => status.mutate({ taskId: t.id, status: v ? "done" : "open" })} />
                  <div className="min-w-0">
                    <p className={cn("break-words font-medium", done && "text-muted-foreground line-through")}>{t.title}</p>
                    {t.notes && <p className="mt-0.5 line-clamp-2 whitespace-pre-wrap text-sm text-muted-foreground">{t.notes}</p>}
                    <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                      {t.assignee_email && !members.includes(t.assignee_email)
                        ? <span className="flex items-center gap-1 text-amber-400"><UserRound className="h-3.5 w-3.5" />{t.assignee_email} (left the workspace)</span>
                        : <span className="flex items-center gap-1"><UserRound className="h-3.5 w-3.5" />{t.assignee_email ? (t.assignee_email === me ? "You" : t.assignee_email) : "Unassigned"}</span>}
                      {t.due_date && <Badge className={cn("gap-1", DUE_STYLE[due ?? "upcoming"])}><CalendarDays className="h-3 w-3" />{due === "overdue" ? "Overdue · " : due === "today" ? "Due today · " : "Due "}{dueLabel(t.due_date)}</Badge>}
                      {t.asset_id && <span className="flex items-center gap-1"><FileImage className="h-3.5 w-3.5" />{assetName[t.asset_id] ?? "Removed asset"}</span>}
                      {done && t.completed_by && <span>Done by {t.completed_by === me ? "you" : t.completed_by}</span>}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-1 pl-7 sm:pl-0">
                  <TaskStatusControl task={t} busy={status.isPending} onSet={(s) => status.mutate({ taskId: t.id, status: s })} />
                  {t.can.edit && <Button size="icon" variant="ghost" aria-label={`Edit ${t.title}`} onClick={() => setEditing(t)}><Pencil className="h-4 w-4" /></Button>}
                  {t.can.remove && <Button size="icon" variant="ghost" aria-label={`Delete ${t.title}`} disabled={remove.isPending} onClick={() => window.confirm(`Delete the task "${t.title}"?`) && remove.mutate(t.id)}><Trash2 className="h-4 w-4" /></Button>}
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {editing && <TaskDialog tenantId={tenantId} projectId={projectId} task={editing} members={members} assets={assets} me={me} onClose={() => setEditing(null)} onSaved={async () => { setEditing(null); await Promise.all(keys.map((k) => queryClient.invalidateQueries({ queryKey: k }))); }} />}
    </div>
  );
}

function TaskDialog({ tenantId, projectId, task, members, assets, me, onClose, onSaved }) {
  const [form, setForm] = useState({
    title: task.title ?? "", notes: task.notes ?? "", assignee_email: task.assignee_email ?? null, due_date: task.due_date ?? null, asset_id: task.asset_id ?? null,
  });
  const set = (k) => (v) => setForm((f) => ({ ...f, [k]: v }));
  const problems = checkTask(form, members);
  const save = useMutation({
    mutationFn: () => saveTask({ data: { tenantId, projectId, taskId: task.id ?? null, task: form } }),
    onSuccess: () => { toast.success(task.id ? "Task saved" : "Task created"); return onSaved(); },
    onError: (e) => toast.error(friendlyError(e)),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{task.id ? "Edit task" : "New task"}</DialogTitle>
          <DialogDescription>The person you assign sees it in My work and can update its status.</DialogDescription>
        </DialogHeader>
        <form id="task-form" className="space-y-4" onSubmit={(e) => { e.preventDefault(); if (!problems.length) save.mutate(); }}>
          <div className="space-y-1.5"><Label htmlFor="task-title">Title</Label><Input id="task-title" autoFocus maxLength={COLLAB.MAX_TITLE} value={form.title} onChange={(e) => set("title")(e.target.value)} placeholder="e.g. Retouch the hero image" /></div>
          <div className="space-y-1.5"><Label htmlFor="task-notes">Notes <span className="font-normal text-muted-foreground">(optional)</span></Label><Textarea id="task-notes" rows={3} maxLength={COLLAB.MAX_NOTES} value={form.notes} onChange={(e) => set("notes")(e.target.value)} /></div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label>Assigned to</Label>
              <Select value={form.assignee_email ?? NONE} onValueChange={(v) => set("assignee_email")(v === NONE ? null : v)}>
                <SelectTrigger aria-label="Assigned to"><SelectValue /></SelectTrigger>
                <SelectContent><SelectItem value={NONE}>Unassigned</SelectItem>{form.assignee_email && !members.includes(form.assignee_email) && <SelectItem value={form.assignee_email} disabled>{form.assignee_email} (left)</SelectItem>}{members.map((m) => <SelectItem key={m} value={m}>{m === me ? `${m} (you)` : m}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5"><Label htmlFor="task-due">Due <span className="font-normal text-muted-foreground">(optional)</span></Label><Input id="task-due" type="date" value={form.due_date ?? ""} onChange={(e) => set("due_date")(e.target.value || null)} /></div>
          </div>
          <div className="space-y-1.5">
            <Label>About</Label>
            <Select value={form.asset_id ?? NONE} onValueChange={(v) => set("asset_id")(v === NONE ? null : v)}>
              <SelectTrigger aria-label="Asset the task is about"><SelectValue /></SelectTrigger>
              <SelectContent><SelectItem value={NONE}>The whole project</SelectItem>{assets.map((a) => <SelectItem key={a.id} value={a.id}>{a.name}</SelectItem>)}</SelectContent>
            </Select>
          </div>
          {form.title.trim() && problems.length > 0 && <p className="text-sm text-destructive">{problems.join(" ")}</p>}
        </form>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" form="task-form" disabled={problems.length > 0 || save.isPending}>{save.isPending && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}{task.id ? "Save" : "Create task"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
