// Finishes Meta sends whose videos are still processing: from the 15-minute background run, and from
// the Ads tab while it's open. Each send is checked at most every few seconds (advanceMetaPublish).
import { advanceMetaPublish, metaConnectionOf, settleStaleSend } from "@/lib/meta-publishing";
import { metaSettings } from "@/lib/providers/meta-ads.server";

/** Advances one workspace's sending records (already loaded); returns the updated ones by id. */
export async function advanceSends({ entities, workspaceId, publishes }) {
  const sending = publishes.filter((p) => p.status === "sending");
  if (!sending.length) return new Map();
  const settings = metaSettings();
  const conn = await metaConnectionOf(entities, workspaceId);
  const out = new Map();
  for (const p of sending) {
    if (!(p.pending_videos ?? []).length) {
      const settled = await settleStaleSend({ entities, publish: p, conn, settings }).catch(() => null);
      if (settled) out.set(p.id, settled);
      continue;
    }
    const ad = await entities.Ad.get(p.ad_id).catch(() => null);
    const updated = await advanceMetaPublish({ entities, publish: p, ad: ad?.tenant_id === workspaceId ? ad : null, conn, settings }).catch((error) => {
      console.error("meta video check failed", String(error?.message ?? "").slice(0, 200));
      return null;
    });
    if (updated) out.set(p.id, updated);
  }
  return out;
}

/** Background run: every workspace's sends still waiting on videos. */
export async function runMetaSweep({ entities, max = 20 }) {
  // Every send still under way, including ones interrupted part-way, which are settled here too,
  // so stuck records never crowd out the rest.
  const sending = await entities.AdPublish.filter({ status: "sending" }, "created_date", max);
  let finished = 0;
  const byWorkspace = new Map();
  for (const p of sending) byWorkspace.set(p.tenant_id, [...(byWorkspace.get(p.tenant_id) ?? []), p]);
  for (const [workspaceId, publishes] of byWorkspace) {
    const done = await advanceSends({ entities, workspaceId, publishes });
    finished += [...done.values()].filter((p) => p.status !== "sending").length;
  }
  return { checked: sending.length, finished };
}
