// Review before paying (legal framework, Phase 7): what's bought, price, renewal and cancellation, refunds,
// tax and total, with the legal documents linked, and an agreement the server records with the purchase.
import { useQuery } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { useState } from "react";
import { ErrorState } from "@/components/studio/parts";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";

export function CheckoutReview({ queryKey, load, onConfirm, onClose, pending }) {
  const { data, error, refetch, isPending } = useQuery({ queryKey, queryFn: load, staleTime: 0, gcTime: 0 });
  const [agreed, setAgreed] = useState(false);
  return (
    <Dialog open onOpenChange={(o) => !o && !pending && onClose()}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Review before paying</DialogTitle>
          <DialogDescription>{data?.title ?? "Loading the terms…"}</DialogDescription>
        </DialogHeader>
        {isPending ? <Loader2 className="mx-auto h-5 w-5 animate-spin text-muted-foreground" aria-label="Loading" /> : error ? <ErrorState error={error} onRetry={refetch} /> : (
          <>
            <ul className="list-disc space-y-2 pl-5 text-sm">{data.lines.map((l) => <li key={l}>{l}</li>)}</ul>
            <p className="text-sm text-muted-foreground">
              Read: {data.links.map((l, i) => (
                <span key={l.href}>{i > 0 && (i === data.links.length - 1 ? " and " : ", ")}<a href={l.href} target="_blank" rel="noreferrer" className="text-primary underline underline-offset-2">{l.title}</a></span>
              ))}.
            </p>
            <label className="flex items-start gap-2 text-sm"><Checkbox checked={agreed} onCheckedChange={(v) => setAgreed(Boolean(v))} className="mt-0.5" /> {data.agreement}</label>
          </>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={pending}>Cancel</Button>
          <Button onClick={() => onConfirm(data.sha256)} disabled={!data || !agreed || pending}>{pending && <Loader2 className="mr-1 h-4 w-4 animate-spin" />}Continue to payment</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
