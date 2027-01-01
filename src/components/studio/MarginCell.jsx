import { AlertTriangle } from "lucide-react";
import { MARGIN_TARGET } from "@/lib/billing";

/** A full-use margin after fees, flagged in words and with an icon when it's below the 60% target. */
export function MarginCell({ value }) {
  const pct = Number.isFinite(value) ? Math.floor(value * 100) : null;
  if (pct === null) return <span>—</span>;
  const low = value < MARGIN_TARGET;
  return (
    <span className={low ? "inline-flex items-center gap-1 text-destructive" : ""}>
      {low && <AlertTriangle className="h-3.5 w-3.5" aria-hidden />}
      {pct}%{low && <span className="sr-only"> (below the {Math.round(MARGIN_TARGET * 100)}% target)</span>}
    </span>
  );
}
