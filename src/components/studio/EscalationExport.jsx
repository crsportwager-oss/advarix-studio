import { useMutation } from "@tanstack/react-query";
import { Download, Loader2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { friendlyError } from "@/components/studio/parts";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { ESCALATION_EXPORTS, ESCALATION_EXPORT_MAX, ESCALATION_EXPORT_RANGES, EXPORT_LOOKBACK_DAYS, exportSpan } from "@/lib/escalation-export";
import { exportEscalations } from "@/lib/escalation-history-fns";

const day = (ms) => new Date(ms).toISOString().slice(0, 10);
const option = "flex cursor-pointer items-start gap-2 rounded-lg border border-border px-3 py-2 font-normal has-[:checked]:border-primary has-[:checked]:bg-primary/10";

function saveFile(text, filename, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = Object.assign(document.createElement("a"), { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Owners and admins export escalations. `days` preselects a range (a range without a preset becomes custom dates). */
export function EscalationExport({ tenantId, days = 30, kind: initialKind = "events" }) {
  const [open, setOpen] = useState(false);
  const preset = ESCALATION_EXPORT_RANGES[days] ? String(days) : "custom";
  const [kind, setKind] = useState(initialKind);
  const [range, setRange] = useState(preset);
  const [from, setFrom] = useState(() => day(Date.now() - (Number(days) - 1) * 864e5));
  const [to, setTo] = useState(() => day(Date.now()));
  const [format, setFormat] = useState("csv");
  const request = range === "custom" ? { from, to } : { days: Number(range) };
  const problem = kind === "settings" ? null : exportSpan(request).error;
  const run = useMutation({
    mutationFn: () => exportEscalations({ data: { tenantId, kind, format, range: request } }),
    onSuccess: (r) => {
      saveFile(r.file, r.filename, r.type);
      setOpen(false);
      if (r.truncated) toast.warning(`Downloaded the newest ${ESCALATION_EXPORT_MAX.toLocaleString()} escalations. Choose a shorter range for the rest.`);
      else toast.success(r.rows ? `Downloaded ${r.rows.toLocaleString()} ${r.rows === 1 ? "row" : "rows"}.` : "Downloaded. Nothing in that range.");
    },
    onError: (e) => toast.error(friendlyError(e)),
  });
  const reset = (v) => { setOpen(v); if (v) { setRange(preset); setKind(initialKind); } };

  return (
    <>
      <Button variant="outline" onClick={() => reset(true)}><Download className="mr-1 h-4 w-4" aria-hidden />Export</Button>
      <Dialog open={open} onOpenChange={reset}>
        <DialogContent className="max-h-[90vh] max-w-xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Export escalations</DialogTitle>
            <DialogDescription>Download escalations for a spreadsheet or another tool. Files hold task and project names and counts, never who was told. Exports are recorded in the activity log.</DialogDescription>
          </DialogHeader>

          <fieldset className="space-y-2">
            <legend className="mb-1 text-sm font-medium">What</legend>
            <RadioGroup value={kind} onValueChange={setKind} className="grid gap-2 sm:grid-cols-2">
              {Object.entries(ESCALATION_EXPORTS).map(([k, v]) => (
                <Label key={k} htmlFor={`esc-kind-${k}`} className={option}>
                  <RadioGroupItem id={`esc-kind-${k}`} value={k} className="mt-0.5" />
                  <span><span className="block font-medium">{v.label}</span><span className="block text-xs text-muted-foreground">{v.help}</span></span>
                </Label>
              ))}
            </RadioGroup>
          </fieldset>

          {kind !== "settings" && (
            <fieldset className="space-y-2">
              <legend className="mb-1 text-sm font-medium">When</legend>
              <RadioGroup value={range} onValueChange={setRange} className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {[...Object.entries(ESCALATION_EXPORT_RANGES), ["custom", "Choose dates"]].map(([k, label]) => (
                  <Label key={k} htmlFor={`esc-range-${k}`} className={option}><RadioGroupItem id={`esc-range-${k}`} value={k} className="mt-0.5" />{label}</Label>
                ))}
              </RadioGroup>
              {range === "custom" && (
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1"><Label htmlFor="esc-from">From</Label><Input id="esc-from" type="date" value={from} min={day(Date.now() - (EXPORT_LOOKBACK_DAYS - 1) * 864e5)} max={to || day(Date.now())} onChange={(e) => setFrom(e.target.value)} /></div>
                  <div className="space-y-1"><Label htmlFor="esc-to">To</Label><Input id="esc-to" type="date" value={to} min={from} max={day(Date.now())} onChange={(e) => setTo(e.target.value)} /></div>
                </div>
              )}
              <p className="text-xs text-muted-foreground">Dates are in UTC. Escalation history is kept for a year.</p>
            </fieldset>
          )}

          <fieldset className="space-y-2">
            <legend className="mb-1 text-sm font-medium">Format</legend>
            <RadioGroup value={format} onValueChange={setFormat} className="grid grid-cols-2 gap-2">
              <Label htmlFor="esc-fmt-csv" className={option}><RadioGroupItem id="esc-fmt-csv" value="csv" className="mt-0.5" /><span><span className="block">CSV</span><span className="block text-xs text-muted-foreground">For Excel, Numbers or Google Sheets</span></span></Label>
              <Label htmlFor="esc-fmt-json" className={option}><RadioGroupItem id="esc-fmt-json" value="json" className="mt-0.5" /><span><span className="block">JSON</span><span className="block text-xs text-muted-foreground">For other tools and scripts</span></span></Label>
            </RadioGroup>
          </fieldset>

          {problem && <p role="alert" className="text-sm text-destructive">{problem}</p>}
          <DialogFooter>
            <Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
            <Button disabled={Boolean(problem) || run.isPending} onClick={() => run.mutate()}>{run.isPending ? <Loader2 className="mr-1 h-4 w-4 animate-spin" /> : <Download className="mr-1 h-4 w-4" aria-hidden />}Download</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
