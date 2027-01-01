import { AlertTriangle, ArrowRight } from "lucide-react";

/**
 * The second confirmation for changes customers would see or pay (pricing v2.1, Section 23): what changes,
 * from what to what, and a warning when the margin falls below target. The dialog supplies the buttons.
 */
export function LiveChangeReview({ changes, labels, format = (_f, v) => String(v ?? "—"), warning = null, note = null }) {
  return (
    <section aria-labelledby="review-h" className="mt-6 space-y-4">
      <h3 id="review-h" className="font-medium">Review this change</h3>
      <p className="text-sm text-muted-foreground">It affects what customers pay or get. Check it, then confirm.</p>
      <dl className="divide-y divide-border rounded-lg border border-border text-sm">
        {changes.map((c) => (
          <div key={c.field} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
            <dt className="text-muted-foreground">{labels[c.field] ?? c.field}</dt>
            <dd className="flex items-center gap-2 tabular-nums">
              <span>{format(c.field, c.before)}</span>
              <ArrowRight className="h-3.5 w-3.5 text-muted-foreground" aria-label="changes to" />
              <span className="font-medium">{format(c.field, c.after)}</span>
            </dd>
          </div>
        ))}
      </dl>
      {warning && <p className="flex items-start gap-2 text-sm text-destructive"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />{warning}</p>}
      {note && <p className="text-xs text-muted-foreground">{note}</p>}
    </section>
  );
}
