// Settings: connect the workspace's TikTok ad account, choose which one Studio uploads to, or disconnect.
// Owners and admins only. The sign-in stays on the server; this screen sees names only.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Loader2, Music2 } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { friendlyError } from "@/components/studio/parts";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { TIKTOK_CONNECT_ERRORS } from "@/lib/tiktok-publishing";
import { chooseTikTokAccount, disconnectTikTok, getTikTokConnection, listTikTokAccounts, startTikTokConnect } from "@/lib/tiktok-fns";

export const tiktokQuery = (tenantId, adId = null) => ({
  queryKey: ["ws", tenantId, "tiktok", adId ?? "-"],
  queryFn: () => getTikTokConnection({ data: { tenantId, adId } }),
});

/** Removes only these parameters, so the other cards' own results still show. */
const dropParams = (...names) => {
  const url = new URL(window.location.href);
  for (const n of names) url.searchParams.delete(n);
  window.history.replaceState(null, "", `${url.pathname}${url.search}`);
};

export function TikTokConnection({ tenantId }) {
  const qc = useQueryClient();
  const q = useQuery(tiktokQuery(tenantId));
  const conn = q.data?.connection;
  const [pick, setPick] = useState({ advertiserId: "", open: false });
  const choosing = Boolean(conn && !conn.needsReconnect && (!conn.adAccount || pick.open));
  const choices = useQuery({ queryKey: ["ws", tenantId, "tiktok-accounts"], queryFn: () => listTikTokAccounts({ data: { tenantId } }), enabled: choosing && Boolean(q.data?.canManage), retry: false });
  const refresh = () => qc.invalidateQueries({ queryKey: ["ws", tenantId, "tiktok"] });

  // Back from TikTok's sign-in: say how it went. Only known codes are shown.
  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    const result = p.get("tiktok");
    if (!result) return;
    if (result === "connected") toast.success("TikTok connected.");
    else toast.error(TIKTOK_CONNECT_ERRORS[p.get("tcode")] ?? TIKTOK_CONNECT_ERRORS.failed);
    dropParams("tiktok", "tcode");
    refresh();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const connect = useMutation({
    mutationFn: () => startTikTokConnect({ data: { tenantId } }),
    onSuccess: (r) => { window.location.assign(r.url); },
    onError: (e) => toast.error(friendlyError(e)),
  });
  const choose = useMutation({
    mutationFn: () => chooseTikTokAccount({ data: { tenantId, advertiserId: pick.advertiserId } }),
    onSuccess: async () => { await refresh(); setPick({ advertiserId: "", open: false }); toast.success("TikTok ad account saved"); },
    onError: (e) => toast.error(friendlyError(e)),
  });
  const disconnect = useMutation({
    mutationFn: () => disconnectTikTok({ data: { tenantId } }),
    onSuccess: async () => { await refresh(); toast.success("TikTok disconnected"); },
    onError: (e) => toast.error(friendlyError(e)),
  });

  if (!q.data) return null;
  const { configured, canManage } = q.data;

  return (
    <section className="rounded-2xl border border-border bg-card p-6" aria-labelledby="tiktok-h">
      <h2 id="tiktok-h" className="flex items-center gap-2 font-medium"><Music2 className="h-4 w-4" aria-hidden="true" />TikTok ad account</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Upload an ad's videos from a project's Ads tab to your TikTok ad account, with the name and picture the ad shows. You then build the ad in TikTok Ads Manager from them. <strong className="text-foreground">Nothing runs or spends</strong>: Studio creates no campaign.
      </p>
      {!configured ? (
        <p className="mt-4 text-sm text-amber-400">TikTok isn't set up for this app yet. The app's owner needs to add the TikTok settings (see the setup guide).</p>
      ) : !conn ? (
        canManage
          ? <Button className="mt-4" onClick={() => connect.mutate()} disabled={connect.isPending}>{connect.isPending && <Loader2 className="h-4 w-4 animate-spin" />}Connect TikTok</Button>
          : <p className="mt-4 text-sm text-muted-foreground">Not connected. An owner or admin can connect it.</p>
      ) : (
        <div className="mt-4 space-y-4 text-sm">
          <dl className="grid gap-3 sm:grid-cols-2">
            <div><dt className="text-muted-foreground">Connected by</dt><dd>{conn.connectedBy ?? "A workspace admin"}</dd></div>
            {conn.adAccount && <div><dt className="text-muted-foreground">TikTok ad account</dt><dd>{conn.adAccount.name} ({conn.adAccount.id})</dd></div>}
            {conn.identityName && <div><dt className="text-muted-foreground">Name shown on ads</dt><dd>{conn.identityName}</dd></div>}
          </dl>
          {conn.needsReconnect && <p role="status" className="text-destructive">TikTok refused Studio's access, so nothing can be sent until someone connects again. This happens when access is removed in TikTok or the sign-in is cancelled there.</p>}
          {canManage && choosing && (
            <div className="space-y-3 rounded-lg border border-border p-3">
              {choices.isPending ? <p className="text-muted-foreground">Loading your TikTok ad accounts…</p>
                : choices.isError ? <p className="text-destructive">{friendlyError(choices.error)}</p>
                : (
                  <>
                    <div className="space-y-1.5">
                      <Label htmlFor="tiktok-account">TikTok ad account</Label>
                      <Select value={pick.advertiserId} onValueChange={(v) => setPick((p) => ({ ...p, advertiserId: v }))}>
                        <SelectTrigger id="tiktok-account"><SelectValue placeholder={choices.data.accounts.length ? "Choose" : "None available"} /></SelectTrigger>
                        <SelectContent>{choices.data.accounts.map((a) => <SelectItem key={a.id} value={a.id}>{a.name} ({a.id})</SelectItem>)}</SelectContent>
                      </Select>
                    </div>
                    <p className="text-xs text-muted-foreground">The ad accounts you allowed Studio to use when you connected are listed. To add another, connect again and tick it.</p>
                    <div className="flex gap-2">
                      <Button size="sm" onClick={() => choose.mutate()} disabled={!pick.advertiserId || choose.isPending}>Save choice</Button>
                      {conn.adAccount && <Button size="sm" variant="ghost" onClick={() => setPick({ advertiserId: "", open: false })}>Cancel</Button>}
                    </div>
                  </>
                )}
            </div>
          )}
          {canManage && (
            <div className="flex flex-wrap gap-2">
              {conn.needsReconnect && <Button size="sm" onClick={() => connect.mutate()} disabled={connect.isPending}>{connect.isPending && <Loader2 className="h-4 w-4 animate-spin" />}Connect again</Button>}
              {conn.adAccount && !conn.needsReconnect && !pick.open && <Button size="sm" variant="outline" onClick={() => setPick((p) => ({ ...p, open: true }))}>Change ad account</Button>}
              <Button size="sm" variant="ghost" className="text-destructive" onClick={() => disconnect.mutate()} disabled={disconnect.isPending}>Disconnect</Button>
            </div>
          )}
          {conn.adAccount && !conn.needsReconnect && <p className="flex items-center gap-1.5 text-xs text-emerald-400"><CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />Ready: ads' videos can be uploaded from any project's Ads tab.</p>}
        </div>
      )}
    </section>
  );
}
