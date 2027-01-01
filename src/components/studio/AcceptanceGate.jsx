// Asks signed-in people to accept published legal documents (legal framework, Phase 6): on first sign-in
// after the Terms are published, and again when counsel publishes a version that requires re-acceptance.
// Only documents published after counsel review are ever shown. No analytics or marketing consent is asked.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { friendlyError } from "@/components/studio/parts";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { acceptAgreements, getMyAgreements } from "@/lib/acceptance-fns";
import { ACCEPT_VERB } from "@/lib/legal-docs";
import { useAuth } from "@/lib/AuthContext";

export const agreementsQuery = { queryKey: ["me", "agreements"], queryFn: () => getMyAgreements(), staleTime: 5 * 60_000, retry: false };

export function AcceptanceGate() {
  const { data } = useQuery(agreementsQuery);
  const due = data?.due ?? [];
  if (!due.length) return null;
  return <AcceptDialog due={due} />;
}

function AcceptDialog({ due }) {
  const qc = useQueryClient();
  const { logout } = useAuth();
  const [ticked, setTicked] = useState({});
  const accept = useMutation({
    mutationFn: () => acceptAgreements({ data: { accepted: due.map((d) => ({ key: d.key, version: d.version, sha256: d.sha256 })) } }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["me", "agreements"] }),
    onError: (e) => { toast.error(friendlyError(e)); qc.invalidateQueries({ queryKey: ["me", "agreements"] }); },
  });
  const updated = due.some((d) => d.reaccept);
  return (
    <Dialog open onOpenChange={() => {}}>
      <DialogContent className="max-w-lg [&>button]:hidden" onEscapeKeyDown={(e) => e.preventDefault()} onPointerDownOutside={(e) => e.preventDefault()}>
        <DialogHeader>
          <DialogTitle>{updated ? "We've updated our terms" : "Before you continue"}</DialogTitle>
          <DialogDescription>{updated ? "Please read the updated documents below. You can keep using Advarix Studio once you've accepted them." : "Please read these documents. You can use Advarix Studio once you've accepted them."}</DialogDescription>
        </DialogHeader>
        <ul className="space-y-3">
          {due.map((d) => (
            <li key={d.key}>
              <label className="flex items-start gap-2 text-sm">
                <Checkbox checked={Boolean(ticked[d.key])} onCheckedChange={(v) => setTicked({ ...ticked, [d.key]: Boolean(v) })} className="mt-0.5" />
                <span>I {ACCEPT_VERB[d.key] ?? "agree to"} the <a href={d.route} target="_blank" rel="noreferrer" className="text-primary underline underline-offset-2">{d.title}</a> (version {d.version}).</span>
              </label>
            </li>
          ))}
        </ul>
        <DialogFooter>
          <Button variant="outline" onClick={logout}>Sign out</Button>
          <Button onClick={() => accept.mutate()} disabled={accept.isPending || !due.every((d) => ticked[d.key])}>Accept and continue</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
