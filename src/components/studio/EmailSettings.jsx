import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Mail } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ErrorState, Loading, friendlyError } from "@/components/studio/parts";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { EMAIL_KINDS } from "@/lib/notify";
import { saveEmailSettings } from "@/lib/collab-fns";
import { emailSettingsQuery } from "@/lib/studio-queries";

const browserZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

/** A button that opens the member's email choices for this workspace. Each switch saves at once. */
export function EmailSettingsButton({ tenantId }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}><Mail className="mr-1 h-4 w-4" /> Email settings</Button>
      {open && <EmailSettingsDialog tenantId={tenantId} onClose={() => setOpen(false)} />}
    </>
  );
}

function EmailSettingsDialog({ tenantId, onClose }) {
  const queryClient = useQueryClient();
  const { data, error, isPending, refetch } = useQuery(emailSettingsQuery(tenantId));
  const save = useMutation({
    mutationFn: (prefs) => saveEmailSettings({ data: { tenantId, prefs, timeZone: browserZone() } }),
    onMutate: async (prefs) => {
      const key = emailSettingsQuery(tenantId).queryKey;
      const before = queryClient.getQueryData(key);
      queryClient.setQueryData(key, (d) => ({ ...d, prefs }));
      return { before, key };
    },
    onError: (e, _p, ctx) => { queryClient.setQueryData(ctx.key, ctx.before); toast.error(friendlyError(e)); },
    onSuccess: () => toast.success("Email settings saved"),
  });
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Email settings</DialogTitle>
          <DialogDescription>{data ? <>Emails go to <span className="font-medium text-foreground">{data.email}</span>. These choices are for this workspace only.</> : "Choose which emails you get from this workspace."}</DialogDescription>
        </DialogHeader>
        {isPending ? <Loading /> : error ? <ErrorState error={error} onRetry={refetch} /> : (
          <ul className="divide-y divide-border">
            {Object.entries(EMAIL_KINDS).map(([k, { label, help }]) => (
              <li key={k} className="flex items-start justify-between gap-4 py-3">
                <div>
                  <Label htmlFor={`email-${k}`} className="font-medium">{label}</Label>
                  <p className="text-sm text-muted-foreground">{help}</p>
                </div>
                <Switch id={`email-${k}`} checked={data.prefs[k]} disabled={save.isPending} onCheckedChange={(v) => save.mutate({ ...data.prefs, [k]: v })} />
              </li>
            ))}
          </ul>
        )}
        {data && <p className="text-xs text-muted-foreground">Reminders arrive soon after {data.reminderHour}:00 in {data.timeZone ?? browserZone() ?? "UTC"}. Your time zone is taken from your browser when you open My work.</p>}
        <p className="text-xs text-muted-foreground">To stop repeats, you get at most one reply email per thread every 15 minutes, one reviewer email per review link every 30 minutes, and 50 emails a day from a workspace.</p>
      </DialogContent>
    </Dialog>
  );
}
