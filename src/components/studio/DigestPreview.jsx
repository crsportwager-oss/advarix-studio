import { keepPreviousData, useMutation, useQuery } from "@tanstack/react-query";
import { Eye, Loader2, Send } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { ErrorState, friendlyError } from "@/components/studio/parts";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { getDigestPreview, sendTestDigest } from "@/lib/digest-preview-fns";

const PERIODS = { daily: "Daily", weekly: "Weekly", quiet: "While you were away" };
const SOURCES = { sample: "Sample content", mine: "My unread items" };

/** Owners and admins: see the summary emails as members get them, and send a test to themselves. */
export function DigestPreviewButton({ tenantId }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button type="button" variant="outline" onClick={() => setOpen(true)}><Eye className="mr-1 h-4 w-4" aria-hidden /> Preview summary email</Button>
      {open && <PreviewDialog tenantId={tenantId} onClose={() => setOpen(false)} />}
    </>
  );
}

function PreviewDialog({ tenantId, onClose }) {
  const [period, setPeriod] = useState("daily");
  const [source, setSource] = useState("sample");
  const { data, error, isFetching, refetch } = useQuery({
    queryKey: ["ws", tenantId, "digest-preview", period, source],
    queryFn: () => getDigestPreview({ data: { tenantId, period, source } }),
    placeholderData: keepPreviousData,
  });
  const test = useMutation({
    mutationFn: () => sendTestDigest({ data: { tenantId, period, source } }),
    onSuccess: (r) => toast.success(`Test sent to ${r.to}. ${r.left === 0 ? "That was your last test for today." : `${r.left} more ${r.left === 1 ? "test" : "tests"} today.`}`),
    onError: (e) => toast.error(friendlyError(e)),
  });

  return (
    <Dialog open onOpenChange={(v) => !v && onClose()}>
      <DialogContent className="max-h-[92vh] max-w-3xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Summary email preview</DialogTitle>
          <DialogDescription>What members on a daily or weekly summary, or with quiet hours, get by email. Each person's summary only ever lists their own unread items.</DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap gap-3">
          <ToggleGroup type="single" variant="outline" size="sm" value={period} onValueChange={(v) => v && setPeriod(v)} aria-label="Which summary">
            {Object.entries(PERIODS).map(([k, l]) => <ToggleGroupItem key={k} value={k} className="px-3">{l}</ToggleGroupItem>)}
          </ToggleGroup>
          <ToggleGroup type="single" variant="outline" size="sm" value={source} onValueChange={(v) => v && setSource(v)} aria-label="Content">
            {Object.entries(SOURCES).map(([k, l]) => <ToggleGroupItem key={k} value={k} className="px-3">{l}</ToggleGroupItem>)}
          </ToggleGroup>
          {isFetching && <Loader2 className="h-4 w-4 animate-spin self-center text-muted-foreground" aria-label="Loading" />}
        </div>
        {error ? <ErrorState error={error} onRetry={refetch} /> : !data ? <div className="h-[32rem] animate-pulse rounded-xl bg-muted/40" /> : (
          <div className="space-y-3">
            {!data.emailAllowed && <p role="status" className="rounded-lg border border-border px-3 py-2 text-sm text-muted-foreground">Notification emails are turned off for this workspace, so nobody gets summaries right now.</p>}
            {data.empty ? (
              <p className="rounded-xl border border-dashed border-border px-4 py-10 text-center text-sm text-muted-foreground">You have no unread items, so your summary would be empty and wouldn't be sent. Switch to sample content to see the layout.</p>
            ) : (
              <>
                <div className="rounded-lg bg-muted/40 px-3 py-2 text-sm">
                  <span className="text-muted-foreground">Subject: </span><span className="font-medium">{data.subject}</span>
                  <span className="block text-xs text-muted-foreground">From Advarix Studio · {data.count} {data.count === 1 ? "item" : "items"}{source === "sample" ? " of sample content" : " from your inbox"}</span>
                </div>
                <Tabs defaultValue="html">
                  <TabsList><TabsTrigger value="html">Email</TabsTrigger><TabsTrigger value="text">Plain text</TabsTrigger></TabsList>
                  <TabsContent value="html">
                    {/* sandbox with no permissions: no scripts, forms or navigation from the preview. */}
                    <iframe title={`Preview: ${data.subject}`} sandbox="" srcDoc={data.html} className="h-[32rem] w-full rounded-xl border border-border bg-white" />
                  </TabsContent>
                  <TabsContent value="text">
                    <pre className="h-[32rem] overflow-auto whitespace-pre-wrap rounded-xl border border-border bg-muted/30 p-4 text-sm">{data.text}</pre>
                  </TabsContent>
                </Tabs>
              </>
            )}
          </div>
        )}
        <DialogFooter className="items-center gap-2 sm:justify-between">
          <p className="text-xs text-muted-foreground">Links in the preview are turned off. A test goes only to {data?.to ?? "you"}, up to 5 a day.</p>
          <div className="flex gap-2">
            <Button variant="ghost" onClick={onClose}>Close</Button>
            <Button disabled={!data || data.empty || !data.emailAllowed || test.isPending} onClick={() => test.mutate()}>
              {test.isPending ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Send className="mr-1 h-4 w-4" aria-hidden />}Send me a test
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
