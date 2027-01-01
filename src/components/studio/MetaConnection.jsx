// Settings: connect the workspace's Meta account, choose the ad account and Page ads go to, or disconnect.
// Owners and admins only. The token stays on the server; this screen sees names only.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Loader2, Megaphone } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { formatDate, friendlyError } from "@/components/studio/parts";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { CONNECT_ERRORS } from "@/lib/meta-publishing";
import { chooseMetaAccount, disconnectMeta, getMetaConnection, listMetaChoices, startMetaConnect } from "@/lib/meta-fns";

export const metaQuery = (tenantId, adId = null) => ({
  queryKey: ["ws", tenantId, "meta", adId ?? "-"],
  queryFn: () => getMetaConnection({ data: { tenantId, adId } }),
});

export function MetaConnection({ tenantId }) {
  const qc = useQueryClient();
  const q = useQuery(metaQuery(tenantId));
  const conn = q.data?.connection;
  const [pick, setPick] = useState({ adAccountId: "", pageId: "" });
  const choosing = Boolean(conn && !conn.expired && (!conn.adAccount || !conn.page || pick.open));
  const choices = useQuery({ queryKey: ["ws", tenantId, "meta-choices"], queryFn: () => listMetaChoices({ data: { tenantId } }), enabled: choosing && Boolean(q.data?.canManage), retry: false });
  const refresh = () => qc.invalidateQueries({ queryKey: ["ws", tenantId, "meta"] });

  // Back from Meta's sign-in: say how it went, then tidy the address bar.
  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    const result = p.get("meta");
    if (!result) return;
    if (result === "connected") toast.success("Meta connected. Now choose the ad account and Page.");
    // Only known codes are shown; anything else in the address is ignored.
    else toast.error(CONNECT_ERRORS[p.get("code")] ?? CONNECT_ERRORS.failed);
    // Removes only Meta's parameters, so the Google Ads card's own result still shows.
    const url = new URL(window.location.href);
    url.searchParams.delete("meta");
    url.searchParams.delete("code");
    window.history.replaceState(null, "", `${url.pathname}${url.search}`);
    refresh();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const connect = useMutation({
    mutationFn: () => startMetaConnect({ data: { tenantId } }),
    onSuccess: (r) => { window.location.assign(r.url); },
    onError: (e) => toast.error(friendlyError(e)),
  });
  const choose = useMutation({
    mutationFn: () => chooseMetaAccount({ data: { tenantId, adAccountId: pick.adAccountId, pageId: pick.pageId } }),
    onSuccess: async () => { await refresh(); setPick({ adAccountId: "", pageId: "" }); toast.success("Ad account and Page saved"); },
    onError: (e) => toast.error(friendlyError(e)),
  });
  const disconnect = useMutation({
    mutationFn: () => disconnectMeta({ data: { tenantId } }),
    onSuccess: async () => { await refresh(); toast.success("Meta disconnected"); },
    onError: (e) => toast.error(friendlyError(e)),
  });

  if (!q.data) return null;
  const { configured, canManage } = q.data;

  return (
    <section className="rounded-2xl border border-border bg-card p-6" aria-labelledby="meta-h">
      <h2 id="meta-h" className="flex items-center gap-2 font-medium"><Megaphone className="h-4 w-4" aria-hidden="true" />Meta ad account</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Send ads from a project's Ads tab straight to Facebook and Instagram. They arrive <strong className="text-foreground">paused</strong>: nothing is shown or spent until you turn them on in Meta Ads Manager.
      </p>
      {!configured ? (
        <p className="mt-4 text-sm text-amber-400">Meta isn't set up for this app yet. The app's owner needs to add the Meta app's settings (see the setup guide).</p>
      ) : !conn ? (
        canManage
          ? <Button className="mt-4" onClick={() => connect.mutate()} disabled={connect.isPending}>{connect.isPending && <Loader2 className="h-4 w-4 animate-spin" />}Connect Meta</Button>
          : <p className="mt-4 text-sm text-muted-foreground">Not connected. An owner or admin can connect it.</p>
      ) : (
        <div className="mt-4 space-y-4 text-sm">
          <dl className="grid gap-3 sm:grid-cols-2">
            <div><dt className="text-muted-foreground">Connected as</dt><dd>{conn.providerUserName ?? "Meta account"}{conn.connectedBy ? ` · by ${conn.connectedBy}` : ""}</dd></div>
            <div>
              <dt className="text-muted-foreground">Connection</dt>
              <dd className={conn.expired ? "text-destructive" : conn.expiresSoon ? "text-amber-400" : ""}>
                {conn.refused ? "Meta refused Studio's access. Connect again." : conn.expired ? "Expired. Connect again." : conn.expiresAt ? `Works until ${formatDate(conn.expiresAt)}` : "Connected"}
              </dd>
            </div>
            {conn.adAccount && <div><dt className="text-muted-foreground">Ad account</dt><dd>{conn.adAccount.name} ({conn.adAccount.currency})</dd></div>}
            {conn.page && <div><dt className="text-muted-foreground">Facebook Page</dt><dd>{conn.page.name}</dd></div>}
          </dl>
          {canManage && choosing && (
            <div className="space-y-3 rounded-lg border border-border p-3">
              {choices.isPending ? <p className="text-muted-foreground">Loading your ad accounts and Pages…</p>
                : choices.isError ? <p className="text-destructive">{friendlyError(choices.error)}</p>
                : (
                  <>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <div className="space-y-1.5">
                        <Label htmlFor="meta-account">Ad account</Label>
                        <Select value={pick.adAccountId} onValueChange={(v) => setPick((p) => ({ ...p, adAccountId: v }))}>
                          <SelectTrigger id="meta-account"><SelectValue placeholder={choices.data.adAccounts.length ? "Choose" : "None available"} /></SelectTrigger>
                          <SelectContent>{choices.data.adAccounts.map((a) => <SelectItem key={a.id} value={a.id}>{a.name} ({a.currency})</SelectItem>)}</SelectContent>
                        </Select>
                      </div>
                      <div className="space-y-1.5">
                        <Label htmlFor="meta-page">Facebook Page</Label>
                        <Select value={pick.pageId} onValueChange={(v) => setPick((p) => ({ ...p, pageId: v }))}>
                          <SelectTrigger id="meta-page"><SelectValue placeholder={choices.data.pages.length ? "Choose" : "None available"} /></SelectTrigger>
                          <SelectContent>{choices.data.pages.map((p) => <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>)}</SelectContent>
                        </Select>
                      </div>
                    </div>
                    <p className="text-xs text-muted-foreground">Only active ad accounts, and Pages this Meta account can advertise for, are listed.</p>
                    <Button size="sm" onClick={() => choose.mutate()} disabled={!pick.adAccountId || !pick.pageId || choose.isPending}>Save choice</Button>
                  </>
                )}
            </div>
          )}
          {canManage && (
            <div className="flex flex-wrap gap-2">
              {conn.adAccount && conn.page && !conn.expired && !pick.open && <Button size="sm" variant="outline" onClick={() => setPick((p) => ({ ...p, open: true }))}>Change ad account or Page</Button>}
              {(conn.expired || conn.expiresSoon) && <Button size="sm" onClick={() => connect.mutate()} disabled={connect.isPending}>Connect again</Button>}
              <Button size="sm" variant="ghost" className="text-destructive" onClick={() => disconnect.mutate()} disabled={disconnect.isPending}>Disconnect</Button>
            </div>
          )}
          {conn.adAccount && conn.page && !conn.expired && <p className="flex items-center gap-1.5 text-xs text-emerald-400"><CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />Ready: ads can be sent from any project's Ads tab.</p>}
        </div>
      )}
    </section>
  );
}
