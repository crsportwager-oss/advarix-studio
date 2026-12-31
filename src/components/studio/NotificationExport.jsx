import { useMutation } from "@tanstack/react-query";
import { Download, Loader2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { friendlyError } from "@/components/studio/parts";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { EXPORT_MAX_ROWS, EXPORT_RANGES } from "@/lib/notification-export";
import { exportMyNotifications, exportNotificationSummary } from "@/lib/notify-export-fns";

function saveFile(csv, filename) {
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
  const a = Object.assign(document.createElement("a"), { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function RangePicker({ id, value, onChange }) {
  return (
    <RadioGroup value={value} onValueChange={onChange} className="grid gap-2 sm:grid-cols-3" aria-label="Time range">
      {Object.entries(EXPORT_RANGES).map(([k, label]) => (
        <Label key={k} htmlFor={`${id}-${k}`} className="flex cursor-pointer items-center gap-2 rounded-lg border border-border px-3 py-2 font-normal has-[:checked]:border-primary has-[:checked]:bg-primary/10">
          <RadioGroupItem id={`${id}-${k}`} value={k} /> {label}
        </Label>
      ))}
    </RadioGroup>
  );
}

/** A member downloads their own notification history as a CSV. */
export function MyHistoryExport({ tenantId }) {
  const [open, setOpen] = useState(false);
  const [days, setDays] = useState("90");
  const run = useMutation({
    mutationFn: () => exportMyNotifications({ data: { tenantId, days: Number(days) } }),
    onSuccess: (r) => {
      saveFile(r.csv, r.filename);
      setOpen(false);
      if (r.truncated) toast.warning(`Downloaded the newest ${EXPORT_MAX_ROWS.toLocaleString()} of each. Choose a shorter range for the rest.`);
      else toast.success(r.rows ? `Downloaded ${r.rows.toLocaleString()} ${r.rows === 1 ? "row" : "rows"}.` : "Downloaded. Nothing in that range yet.");
    },
    onError: (e) => toast.error(friendlyError(e)),
  });
  return (
    <>
      <Button variant="outline" onClick={() => setOpen(true)}><Download className="mr-1 h-4 w-4" aria-hidden /> Download history</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Download your notification history</DialogTitle>
            <DialogDescription>A CSV of what reached your inbox in this workspace, and every email and push sent to you: when, what kind, and whether it arrived. Only you can download yours.</DialogDescription>
          </DialogHeader>
          <RangePicker id="my-range" value={days} onChange={setDays} />
          <p className="text-xs text-muted-foreground">Read inbox items are removed after 90 days, so older history lists emails and pushes only. Times are in UTC.</p>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
            <Button disabled={run.isPending} onClick={() => run.mutate()}>{run.isPending ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Download className="mr-1 h-4 w-4" aria-hidden />}Download CSV</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** Owners and admins download counts of what the workspace sent. No names or addresses. */
export function DeliverySummaryExport({ tenantId }) {
  const [days, setDays] = useState("30");
  const run = useMutation({
    mutationFn: () => exportNotificationSummary({ data: { tenantId, days: Number(days) } }),
    onSuccess: (r) => {
      saveFile(r.csv, r.filename);
      if (r.truncated) toast.warning("That range had too many deliveries to count them all. Choose a shorter range.");
      else toast.success(r.deliveries ? `Downloaded counts for ${r.deliveries.toLocaleString()} ${r.deliveries === 1 ? "delivery" : "deliveries"}.` : "Downloaded. Nothing was sent in that range.");
    },
    onError: (e) => toast.error(friendlyError(e)),
  });
  return (
    <section aria-labelledby="delivery-h" className="space-y-3 rounded-xl border border-border p-4">
      <div>
        <h3 id="delivery-h" className="font-medium">Delivery summary</h3>
        <p className="text-sm text-muted-foreground">A CSV counting the emails and push notifications this workspace sent each day, by kind and whether they arrived. Counts only: no names, addresses or message text. Downloads are recorded in the activity log.</p>
      </div>
      <RangePicker id="ws-range" value={days} onChange={setDays} />
      <Button type="button" variant="outline" disabled={run.isPending} onClick={() => run.mutate()}>
        {run.isPending ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Download className="mr-1 h-4 w-4" aria-hidden />}Download summary
      </Button>
    </section>
  );
}
