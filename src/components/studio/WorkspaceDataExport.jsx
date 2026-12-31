import { useMutation } from "@tanstack/react-query";
import { Download, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { friendlyError } from "@/components/studio/parts";
import { Button } from "@/components/ui/button";
import { EXPORT_COOLDOWN_MINUTES } from "@/lib/workspace-export";
import { exportWorkspaceData } from "@/lib/workspace-export-fns";

function saveFile(text, filename, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = Object.assign(document.createElement("a"), { href: url, download: filename });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Owners: download everything the workspace holds, as one JSON file. */
export function WorkspaceDataExport({ tenantId }) {
  const run = useMutation({
    mutationFn: () => exportWorkspaceData({ data: { tenantId } }),
    onSuccess: (r) => {
      saveFile(r.file, r.filename, r.type);
      if (r.truncated.length) toast.warning(`Downloaded ${r.rows.toLocaleString()} records. Some lists were too long to include in full: ${r.truncated.join(", ")}.`);
      else toast.success(`Downloaded ${r.rows.toLocaleString()} ${r.rows === 1 ? "record" : "records"}.`);
    },
    onError: (e) => toast.error(friendlyError(e)),
  });
  return (
    <section className="rounded-2xl border border-border bg-card p-6" aria-labelledby="export-h">
      <h2 id="export-h" className="font-medium">Export this workspace's data</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        One JSON file with the workspace's projects, briefs, asset details, brand kits, consent records, licences, comments, tasks, review links and outside reviewer comments, teams and members, generations, purchases and subscriptions, escalations and the activity log.
      </p>
      <details className="mt-3 text-sm">
        <summary className="cursor-pointer text-muted-foreground hover:text-foreground">What isn't included</summary>
        <ul className="mt-2 list-disc space-y-1 pl-5 text-muted-foreground">
          <li>The files themselves: download them from the asset library.</li>
          <li>Each member's notification settings, inbox and email or push history. Members export their own from My work.</li>
          <li>Secrets such as review link passwords, sign-in and unsubscribe tokens, and device keys.</li>
          <li>Credit balances and spending, which the credit ledger keeps.</li>
        </ul>
      </details>
      <p className="mt-3 text-xs text-muted-foreground">Only owners can export. The file includes personal details such as members' and consent subjects' names and contacts, so store it safely. Each export is recorded in the activity log, and you can export once every {EXPORT_COOLDOWN_MINUTES} minutes.</p>
      <Button variant="outline" size="sm" className="mt-4" onClick={() => run.mutate()} disabled={run.isPending}>
        {run.isPending ? <Loader2 className="mr-1 h-4 w-4 animate-spin" aria-hidden /> : <Download className="mr-1 h-4 w-4" aria-hidden />}
        {run.isPending ? "Preparing…" : "Download workspace data"}
      </Button>
    </section>
  );
}
