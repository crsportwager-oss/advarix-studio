import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Eye, Loader2, Mail } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ErrorState, friendlyError } from "@/components/studio/parts";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { ESCALATION_DIGEST } from "@/lib/escalation-digest";
import { getEscalationDigest, previewEscalationDigest, saveEscalationDigest } from "@/lib/escalation-digest-fns";

/** An owner's or admin's own escalation summary email: off, daily or weekly, with a preview. */
export function EscalationDigestSettings({ tenantId }) {
  const queryClient = useQueryClient();
  const key = ["ws", tenantId, "escalation-digest"];
  const { data, error, refetch } = useQuery({ queryKey: key, queryFn: () => getEscalationDigest({ data: { tenantId } }) });
  const [previewing, setPreviewing] = useState(false);
  const save = useMutation({
    mutationFn: (mode) => saveEscalationDigest({ data: { tenantId, mode, timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone } }),
    onSuccess: (r) => {
      queryClient.setQueryData(key, (d) => ({ ...d, mode: r.mode }));
      toast.success(r.mode === "off" ? "Escalation summary turned off." : `You'll get a ${r.mode} escalation summary.`);
    },
    onError: (e) => toast.error(friendlyError(e)),
  });
  if (error) return <ErrorState error={error} onRetry={refetch} />;
  const mode = data?.mode ?? "off";
  return (
    <Card className="mb-6 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="max-w-xl">
          <h2 className="flex items-center gap-2 font-medium"><Mail className="h-4 w-4" aria-hidden />Your escalation summary email</h2>
          <p className="text-sm text-muted-foreground">One email with what the rules flagged and which escalated tasks are still open. Just for you; other owners and admins choose their own. Skipped when there's nothing to report.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <ToggleGroup type="single" variant="outline" value={mode} onValueChange={(v) => v && v !== mode && save.mutate(v)} disabled={!data || save.isPending} aria-label="Escalation summary email">
            {Object.entries(ESCALATION_DIGEST).map(([k, v]) => <ToggleGroupItem key={k} value={k} className="px-3 text-sm">{v.label}</ToggleGroupItem>)}
          </ToggleGroup>
          <Button variant="ghost" size="sm" onClick={() => setPreviewing(true)}><Eye className="mr-1 h-4 w-4" aria-hidden />Preview</Button>
        </div>
      </div>
      {mode !== "off" && <p className="mt-2 text-xs text-muted-foreground">{ESCALATION_DIGEST[mode].help} It waits until your quiet hours end.</p>}
      {data && !data.emailAllowed && <p role="status" className="mt-2 text-sm text-amber-300">Notification emails are turned off for this workspace, so no summary is sent until they're turned back on.</p>}
      <PreviewDialog key={mode} tenantId={tenantId} open={previewing} onOpenChange={setPreviewing} initial={mode === "weekly" ? "weekly" : "daily"} />
    </Card>
  );
}

function PreviewDialog({ tenantId, open, onOpenChange, initial }) {
  const [period, setPeriod] = useState(initial);
  const preview = useQuery({ queryKey: ["ws", tenantId, "escalation-digest-preview", period], queryFn: () => previewEscalationDigest({ data: { tenantId, period } }), enabled: open });
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[92vh] max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Escalation summary preview</DialogTitle>
          <DialogDescription>What your summary would say if it went out now, from this workspace's real escalations. Links in the preview are turned off.</DialogDescription>
        </DialogHeader>
        <ToggleGroup type="single" variant="outline" value={period} onValueChange={(v) => v && setPeriod(v)} aria-label="Which summary" className="justify-start">
          <ToggleGroupItem value="daily" className="px-3 text-sm">Daily</ToggleGroupItem>
          <ToggleGroupItem value="weekly" className="px-3 text-sm">Weekly</ToggleGroupItem>
        </ToggleGroup>
        {preview.isPending ? <div className="flex h-64 items-center justify-center"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" aria-label="Loading preview" /></div>
          : preview.error ? <ErrorState error={preview.error} onRetry={preview.refetch} />
          : preview.data.empty ? <p className="rounded-lg border border-dashed border-border px-4 py-10 text-center text-sm text-muted-foreground">Nothing to report: no escalations in the last {period === "weekly" ? "week" : "day"} and no escalated tasks still open. No email would be sent.</p>
          : (
            <div className="space-y-3">
              <div className="rounded-lg bg-muted/40 px-3 py-2 text-sm"><span className="text-muted-foreground">Subject: </span><span className="font-medium">{preview.data.subject}</span></div>
              <Tabs defaultValue="html">
                <TabsList><TabsTrigger value="html">Email</TabsTrigger><TabsTrigger value="text">Plain text</TabsTrigger></TabsList>
                <TabsContent value="html"><iframe title={`Preview: ${preview.data.subject}`} sandbox="" srcDoc={preview.data.html} className="h-[30rem] w-full rounded-xl border border-border bg-white" /></TabsContent>
                <TabsContent value="text"><pre className="h-[30rem] overflow-auto whitespace-pre-wrap rounded-xl border border-border bg-muted/30 p-4 text-sm">{preview.data.text}</pre></TabsContent>
              </Tabs>
            </div>
          )}
      </DialogContent>
    </Dialog>
  );
}
