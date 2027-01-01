import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, createFileRoute } from "@tanstack/react-router";
import { useState } from "react";
import { toast } from "sonner";
import { GoogleConnection } from "@/components/studio/GoogleConnection";
import { TikTokConnection } from "@/components/studio/TikTokConnection";
import { MetaConnection } from "@/components/studio/MetaConnection";
import { WorkspaceDataExport } from "@/components/studio/WorkspaceDataExport";
import { WorkspaceDeletion } from "@/components/studio/WorkspaceDeletion";
import { WorkspaceNotifications } from "@/components/studio/WorkspaceNotifications";
import { MODE_LABELS, PageHeader, TIER_LABELS, friendlyError } from "@/components/studio/parts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { renameWorkspace } from "@/lib/server-fns";
import { workspaceQuery } from "@/lib/studio-queries";

export const Route = createFileRoute("/_authed/w/$tenantId/settings")({
  head: () => ({ meta: [{ title: "Settings · Advarix Studio" }] }),
  component: SettingsPage,
});

function SettingsPage() {
  const { tenantId } = Route.useParams();
  const { data } = useQuery(workspaceQuery(tenantId));
  const [name, setName] = useState(data?.workspace.name ?? "");
  const queryClient = useQueryClient();
  const rename = useMutation({
    mutationFn: () => renameWorkspace({ data: { tenantId, name: name.trim() } }),
    onSuccess: async () => { await queryClient.invalidateQueries(); toast.success("Workspace renamed"); },
    onError: (e) => toast.error(friendlyError(e)),
  });
  if (!data) return null;
  const canManage = data.role === "owner" || data.role === "admin";
  const ob = data.workspace.onboarding;

  return (
    <>
      <PageHeader title="Settings" />
      <div className="max-w-2xl space-y-6">
        <section className="rounded-2xl border border-border bg-card p-6" aria-labelledby="name-h">
          <h2 id="name-h" className="font-medium">Workspace name</h2>
          <form className="mt-4 flex flex-col gap-3 sm:flex-row" onSubmit={(e) => { e.preventDefault(); if (name.trim()) rename.mutate(); }}>
            <Label htmlFor="ws-name" className="sr-only">Workspace name</Label>
            <Input id="ws-name" maxLength={120} disabled={!canManage} value={name} onChange={(e) => setName(e.target.value)} />
            {canManage && <Button type="submit" disabled={!name.trim() || name.trim() === data.workspace.name || rename.isPending}>Save</Button>}
          </form>
        </section>

        <section className="rounded-2xl border border-border bg-card p-6" aria-labelledby="def-h">
          <div className="flex items-center justify-between">
            <h2 id="def-h" className="font-medium">Defaults for new projects</h2>
            {canManage && <Button asChild variant="outline" size="sm"><Link to="/w/$tenantId/onboarding" params={{ tenantId }}>Change</Link></Button>}
          </div>
          <dl className="mt-4 grid grid-cols-2 gap-3 text-sm">
            <div><dt className="text-muted-foreground">Mode</dt><dd>{MODE_LABELS[ob?.mode] ?? "Autopilot"}</dd></div>
            <div><dt className="text-muted-foreground">Quality tier</dt><dd>{TIER_LABELS[ob?.tier] ?? "Economy"}</dd></div>
          </dl>
        </section>

        {canManage && <WorkspaceNotifications tenantId={tenantId} />}

        <div className="space-y-6" role="group" aria-labelledby="connected-h">
          <div id="connected-accounts">
            <h2 id="connected-h" className="text-lg font-semibold">Connected accounts</h2>
            <p className="mt-1 text-sm text-muted-foreground">Disconnect deletes the stored access token straight away, and the rest of what the platform sent 30 days later.</p>
          </div>
          <MetaConnection tenantId={tenantId} />
          <GoogleConnection tenantId={tenantId} />
          <TikTokConnection tenantId={tenantId} />
        </div>

        {data.role === "owner" && <WorkspaceDataExport tenantId={tenantId} />}
        {data.role === "owner" && <WorkspaceDeletion tenantId={tenantId} workspaceName={data.workspace.name} />}

        <section className="rounded-2xl border border-border bg-card p-6" aria-labelledby="sec-h">
          <h2 id="sec-h" className="font-medium">Your security</h2>
          <p className="mt-1 text-sm text-muted-foreground">Turn on two-factor authentication to protect your account and this workspace's credits.</p>
          <Button asChild variant="outline" size="sm" className="mt-4"><a href="/mfa">Manage two-factor authentication</a></Button>
        </section>
      </div>
    </>
  );
}
