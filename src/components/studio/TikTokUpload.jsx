// Ads tab, TikTok card: upload a ready ad's videos to the connected TikTok ad account with the name and
// picture the ad shows, then finish the ad in TikTok Ads Manager. Owners and admins only, like sending.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ExternalLink, Loader2, Upload } from "lucide-react";
import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { toast } from "sonner";
import { tiktokQuery } from "@/components/studio/TikTokConnection";
import { formatDate, friendlyError } from "@/components/studio/parts";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { uploadAdToTikTokFn } from "@/lib/tiktok-fns";
import { bigTikTokVideos, isTikTokAvatar } from "@/lib/tiktok-publishing";

const NONE = "none";

export function TikTokUpload({ tenantId, ad, ready, dirty, hasFile, creatives = [], businessName = "" }) {
  const qc = useQueryClient();
  const q = useQuery(tiktokQuery(tenantId, ad?.id ?? null));
  const [open, setOpen] = useState(false);
  const squares = creatives.filter(isTikTokAvatar);
  const big = ad ? bigTikTokVideos(creatives.filter((c) => c.type === "video" && (ad.asset_ids ?? []).includes(c.id))) : [];
  const [form, setForm] = useState(null);
  const conn = q.data?.connection;
  const start = () => { setForm({ name: conn?.identityName || businessName || "", avatar: NONE }); setOpen(true); };
  const send = useMutation({
    mutationFn: () => uploadAdToTikTokFn({ data: { tenantId, adId: ad.id, displayName: form.name.trim(), avatarAssetId: form.avatar === NONE ? null : form.avatar } }),
    onSuccess: async (r) => {
      await qc.invalidateQueries({ queryKey: ["ws", tenantId, "tiktok"] });
      if (r.publish.status === "uploaded") { setOpen(false); toast.success(`Uploaded ${r.publish.video_count} video${r.publish.video_count === 1 ? "" : "s"} to TikTok ad account ${r.publish.account}. Finish the ad in TikTok Ads Manager.`); }
      else toast.error(r.publish.error_message ?? "Uploading to TikTok failed.");
    },
    onError: (e) => toast.error(friendlyError(e)),
  });
  if (!q.data || !ad) return null;
  const { configured, canManage, publishes } = q.data;
  if (!configured) return null;
  const linked = Boolean(conn?.adAccount) && !conn.needsReconnect;

  return (
    <div className="space-y-2 border-t border-border pt-2">
      {conn?.needsReconnect ? (
        <p className="text-xs text-destructive">
          TikTok refused Studio's access. To upload this ad's videos to TikTok, {canManage ? <Link to="/w/$tenantId/settings" params={{ tenantId }} className="underline">connect again in Settings</Link> : "an owner or admin needs to connect again in Settings"}.
        </p>
      ) : !linked ? (
        <p className="text-xs text-muted-foreground">
          To upload this ad's videos to TikTok, {canManage ? <Link to="/w/$tenantId/settings" params={{ tenantId }} className="underline">connect a TikTok ad account in Settings</Link> : "an owner or admin needs to connect a TikTok ad account"}.
        </p>
      ) : canManage ? (
        <Button size="sm" className="w-full" disabled={!ready || dirty || !hasFile || publishes.some((p) => p.status === "sending")} onClick={start}>
          <Upload className="h-4 w-4" />Upload to TikTok
        </Button>
      ) : <p className="text-xs text-muted-foreground">Owners and admins can upload this ad to TikTok.</p>}

      {publishes.length > 0 && (
        <ul className="space-y-1 text-xs">
          {publishes.slice(0, 5).map((p) => (
            <li key={p.id} className="text-muted-foreground">
              {p.status === "uploaded" ? (
                <>Uploaded {formatDate(p.finished_at ?? p.created_date)} to {p.account}: {p.video_count} video{p.video_count === 1 ? "" : "s"}, shown as {p.identity_name}.{" "}
                  <a href={p.ads_manager_url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-0.5 underline">Open TikTok Ads Manager<ExternalLink className="h-3 w-3" aria-hidden="true" /></a></>
              ) : p.status === "failed" ? (
                <span className="text-destructive">Failed {formatDate(p.finished_at ?? p.created_date)}: {p.error_message}</span>
              ) : (
                <span className="inline-flex items-center gap-1"><Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />Uploading…</span>
              )}
            </li>
          ))}
        </ul>
      )}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Upload "{ad.name}" to TikTok</DialogTitle>
            <DialogDescription>
              Studio uploads this ad's 9:16 videos to the library of {linked ? `${conn.adAccount.name} (${conn.adAccount.id})` : "your ad account"}, and sets the name and picture the ad shows. No campaign or ad is created, so <strong>nothing runs or spends</strong>.
            </DialogDescription>
          </DialogHeader>
          {form && (
            <div className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="tiktok-name">Name shown on the ad</Label>
                <Input id="tiktok-name" value={form.name} maxLength={100} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="tiktok-avatar">Profile picture</Label>
                <Select value={form.avatar} onValueChange={(v) => setForm((f) => ({ ...f, avatar: v }))}>
                  <SelectTrigger id="tiktok-avatar" aria-describedby="tiktok-avatar-hint"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NONE}>TikTok's default picture</SelectItem>
                    {squares.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}
                  </SelectContent>
                </Select>
                <p id="tiktok-avatar-hint" className="text-xs text-muted-foreground">{squares.length ? "Exactly square images from this project are listed." : "Add an exactly square image to this project to use it as the picture."}</p>
              </div>
              {big.length > 0 && <p className="text-xs text-amber-400">Over 10 MB: {big.join(", ")}. TikTok advises keeping videos uploaded by link under about 10 MB, so it may refuse {big.length === 1 ? "it" : "them"}. If it does, use a shorter or smaller version.</p>}
              <p className="text-xs text-muted-foreground">Then in TikTok Ads Manager, create a campaign and ad group, and in the ad choose these videos from the library, the identity "{form.name.trim() || "…"}", and copy the ad text, call to action and web address from the ad sheet.</p>
            </div>
          )}
          <DialogFooter>
            <Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
            <Button onClick={() => send.mutate()} disabled={send.isPending || !form?.name.trim()}>
              {send.isPending && <Loader2 className="h-4 w-4 animate-spin" />}Upload
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
