// Settings: connect the workspace's Google Ads account, choose the account ads go to, or disconnect.
// Owners and admins only. The sign-in stays on the server; this screen sees names only.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Loader2, Search } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { friendlyError } from "@/components/studio/parts";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { GOOGLE_CONNECT_ERRORS } from "@/lib/google-publishing";
import { chooseGoogleAccount, disconnectGoogle, getGoogleConnection, listGoogleAccounts, startGoogleConnect } from "@/lib/google-fns";

export const googleQuery = (tenantId, adId = null) => ({
  queryKey: ["ws", tenantId, "google", adId ?? "-"],
  queryFn: () => getGoogleConnection({ data: { tenantId, adId } }),
});

/** Removes only these parameters, so the Meta card's own result still shows. */
const dropParams = (...names) => {
  const url = new URL(window.location.href);
  for (const n of names) url.searchParams.delete(n);
  window.history.replaceState(null, "", `${url.pathname}${url.search}`);
};

export function GoogleConnection({ tenantId }) {
  const qc = useQueryClient();
  const q = useQuery(googleQuery(tenantId));
  const conn = q.data?.connection;
  const [pick, setPick] = useState({ customerId: "", open: false });
  const choosing = Boolean(conn && !conn.needsReconnect && (!conn.adAccount || pick.open));
  const choices = useQuery({ queryKey: ["ws", tenantId, "google-accounts"], queryFn: () => listGoogleAccounts({ data: { tenantId } }), enabled: choosing && Boolean(q.data?.canManage), retry: false });
  const refresh = () => qc.invalidateQueries({ queryKey: ["ws", tenantId, "google"] });

  // Back from Google's sign-in: say how it went. Only known codes are shown.
  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    const result = p.get("google");
    if (!result) return;
    if (result === "connected") toast.success("Google Ads connected. Now choose the account.");
    else toast.error(GOOGLE_CONNECT_ERRORS[p.get("gcode")] ?? GOOGLE_CONNECT_ERRORS.failed);
    dropParams("google", "gcode");
    refresh();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const connect = useMutation({
    mutationFn: () => startGoogleConnect({ data: { tenantId } }),
    onSuccess: (r) => { window.location.assign(r.url); },
    onError: (e) => toast.error(friendlyError(e)),
  });
  const choose = useMutation({
    mutationFn: () => chooseGoogleAccount({ data: { tenantId, customerId: pick.customerId } }),
    onSuccess: async () => { await refresh(); setPick({ customerId: "", open: false }); toast.success("Google Ads account saved"); },
    onError: (e) => toast.error(friendlyError(e)),
  });
  const disconnect = useMutation({
    mutationFn: () => disconnectGoogle({ data: { tenantId } }),
    onSuccess: async () => { await refresh(); toast.success("Google Ads disconnected"); },
    onError: (e) => toast.error(friendlyError(e)),
  });

  if (!q.data) return null;
  const { configured, canManage } = q.data;

  return (
    <section className="rounded-2xl border border-border bg-card p-6" aria-labelledby="google-h">
      <h2 id="google-h" className="flex items-center gap-2 font-medium"><Search className="h-4 w-4" aria-hidden="true" />Google Ads account</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Send ads from a project's Ads tab to Google Ads as responsive display ads. They arrive <strong className="text-foreground">paused</strong>: nothing is shown or spent until you turn them on in Google Ads.
      </p>
      {!configured ? (
        <p className="mt-4 text-sm text-amber-400">Google Ads isn't set up for this app yet. The app's owner needs to add the Google Ads settings (see the setup guide).</p>
      ) : !conn ? (
        canManage
          ? <Button className="mt-4" onClick={() => connect.mutate()} disabled={connect.isPending}>{connect.isPending && <Loader2 className="h-4 w-4 animate-spin" />}Connect Google Ads</Button>
          : <p className="mt-4 text-sm text-muted-foreground">Not connected. An owner or admin can connect it.</p>
      ) : (
        <div className="mt-4 space-y-4 text-sm">
          <dl className="grid gap-3 sm:grid-cols-2">
            <div><dt className="text-muted-foreground">Connected by</dt><dd>{conn.connectedBy ?? "A workspace admin"}</dd></div>
            {conn.adAccount && (
              <div>
                <dt className="text-muted-foreground">Google Ads account</dt>
                <dd>{conn.adAccount.name} ({conn.adAccount.label}, {conn.adAccount.currency}){conn.adAccount.test ? " · test account" : ""}</dd>
              </div>
            )}
          </dl>
          {conn.needsReconnect && <p role="status" className="text-destructive">Google Ads refused Studio's access, so nothing can be sent until someone connects again. This happens when access is removed in Google Ads or the sign-in is cancelled there.</p>}
          {canManage && choosing && (
            <div className="space-y-3 rounded-lg border border-border p-3">
              {choices.isPending ? <p className="text-muted-foreground">Loading your Google Ads accounts…</p>
                : choices.isError ? <p className="text-destructive">{friendlyError(choices.error)}</p>
                : (
                  <>
                    <div className="space-y-1.5">
                      <Label htmlFor="google-account">Google Ads account</Label>
                      <Select value={pick.customerId} onValueChange={(v) => setPick((p) => ({ ...p, customerId: v }))}>
                        <SelectTrigger id="google-account"><SelectValue placeholder={choices.data.accounts.length ? "Choose" : "None available"} /></SelectTrigger>
                        <SelectContent>{choices.data.accounts.map((a) => <SelectItem key={a.id} value={a.id}>{a.name} ({a.currency}){a.test ? " · test" : ""}</SelectItem>)}</SelectContent>
                      </Select>
                    </div>
                    <p className="text-xs text-muted-foreground">Active accounts this Google account can use are listed, including those under a manager account. Manager accounts themselves can't run ads.</p>
                    <div className="flex gap-2">
                      <Button size="sm" onClick={() => choose.mutate()} disabled={!pick.customerId || choose.isPending}>Save choice</Button>
                      {conn.adAccount && <Button size="sm" variant="ghost" onClick={() => setPick({ customerId: "", open: false })}>Cancel</Button>}
                    </div>
                  </>
                )}
            </div>
          )}
          {canManage && (
            <div className="flex flex-wrap gap-2">
              {conn.needsReconnect && <Button size="sm" onClick={() => connect.mutate()} disabled={connect.isPending}>{connect.isPending && <Loader2 className="h-4 w-4 animate-spin" />}Connect again</Button>}
              {conn.adAccount && !conn.needsReconnect && !pick.open && <Button size="sm" variant="outline" onClick={() => setPick((p) => ({ ...p, open: true }))}>Change account</Button>}
              <Button size="sm" variant="ghost" className="text-destructive" onClick={() => disconnect.mutate()} disabled={disconnect.isPending}>Disconnect</Button>
            </div>
          )}
          {conn.adAccount && !conn.needsReconnect && <p className="flex items-center gap-1.5 text-xs text-emerald-400"><CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />Ready: ads can be sent from any project's Ads tab.</p>}
        </div>
      )}
    </section>
  );
}
