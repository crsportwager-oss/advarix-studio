import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { AlertTriangle, Loader2, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { friendlyError } from "@/components/studio/parts";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { DELETION_GRACE_DAYS, nameConfirms } from "@/lib/workspace-deletion";
import { getWorkspaceDeletion, requestWorkspaceDeletion } from "@/lib/workspace-deletion-fns";

const longDate = (iso) => new Date(iso).toLocaleDateString(undefined, { dateStyle: "long" });

/** Owners: delete the workspace, with a 7-day undo. */
export function WorkspaceDeletion({ tenantId, workspaceName }) {
  const [open, setOpen] = useState(false);
  const info = useQuery({ queryKey: ["workspace-deletion", tenantId], queryFn: () => getWorkspaceDeletion({ data: { tenantId } }) });
  return (
    <section className="rounded-2xl border border-destructive/40 bg-card p-6" aria-labelledby="delete-h">
      <h2 id="delete-h" className="font-medium">Delete this workspace</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        The workspace locks straight away for everyone. Any owner can restore it for {DELETION_GRACE_DAYS} days; after that its projects, assets, brand kits, consent records, licences, comments, tasks, teams and members are erased for good. Purchase and subscription records are kept for billing, without names or emails.
      </p>
      <p className="mt-2 text-xs text-muted-foreground">Uploaded files are stored privately and can only be opened through links the app creates, so nobody can reach them once the workspace is erased. Removing the stored copies themselves isn't available yet.</p>
      {info.data?.blocker && <p role="status" className="mt-3 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-100">{info.data.blocker}</p>}
      <Button variant="outline" size="sm" className="mt-4 border-destructive/50 text-destructive hover:bg-destructive/10 hover:text-destructive" disabled={!info.data || !!info.data.blocker} onClick={() => setOpen(true)}>
        <Trash2 className="mr-1 h-4 w-4" aria-hidden /> Delete workspace…
      </Button>
      {info.data && <ConfirmDelete open={open} onOpenChange={setOpen} tenantId={tenantId} name={workspaceName} credits={info.data.credits} />}
    </section>
  );
}

function ConfirmDelete({ open, onOpenChange, tenantId, name, credits }) {
  const [typed, setTyped] = useState("");
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const run = useMutation({
    mutationFn: () => requestWorkspaceDeletion({ data: { tenantId, confirmName: typed } }),
    onSuccess: async (r) => {
      await queryClient.invalidateQueries({ queryKey: ["me"] });
      toast.success(`${name} is locked and will be erased on ${longDate(r.dueAt)}. Owners can restore it from the workspace list until then.`);
      navigate({ to: "/workspaces" });
    },
    onError: (e) => toast.error(friendlyError(e)),
  });
  const ok = nameConfirms(typed, name);
  return (
    <Dialog open={open} onOpenChange={(v) => { if (!run.isPending) { onOpenChange(v); if (!v) setTyped(""); } }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Delete {name}?</DialogTitle>
          <DialogDescription>It locks now and is erased in {DELETION_GRACE_DAYS} days unless an owner restores it. Every owner gets an email.</DialogDescription>
        </DialogHeader>
        {credits > 0 && (
          <p role="alert" className="flex gap-2 rounded-lg border border-destructive/40 bg-destructive/10 p-3 text-sm">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" aria-hidden />
            <span>This workspace has <strong>{credits.toLocaleString()} unused credits</strong>. They'll be lost when it's erased, and they aren't refunded.</span>
          </p>
        )}
        <form id="delete-ws" onSubmit={(e) => { e.preventDefault(); if (ok) run.mutate(); }} className="space-y-2">
          <Label htmlFor="delete-name">Type <span className="font-semibold">{name}</span> to confirm</Label>
          <Input id="delete-name" autoComplete="off" value={typed} onChange={(e) => setTyped(e.target.value)} />
        </form>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={run.isPending}>Keep workspace</Button>
          <Button type="submit" form="delete-ws" variant="destructive" disabled={!ok || run.isPending}>
            {run.isPending && <Loader2 className="mr-1 h-4 w-4 animate-spin" aria-hidden />} Delete workspace
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
