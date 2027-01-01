// Checking on running video jobs, from the job list (signed in) and the 15-minute background run (no user).
import { RUNWAY } from "@/lib/providers/runway-client";
import { videoClient, videoConfigured } from "@/lib/providers/runway-video.server";
import { getModel } from "@/lib/models";
import { storeUpload } from "@/lib/uploads.server";
import { advanceVideoJob } from "@/lib/video-runner";

const videoName = (gen) => `${gen.prompt.slice(0, 40).replace(/[^\p{L}\p{N} -]/gu, "").trim() || "Generated video"}.mp4`;

/** Moves one running video Generation forward and saves the changes. Returns the updated Generation. */
export async function advanceVideo({ context, entities, ledger, gen, client = videoClient(), now = new Date() }) {
  const model = getModel(gen.model_id);
  const workspace = await entities.Workspace.get(gen.tenant_id);
  const store = async (bytes) => {
    const file = new File([bytes], videoName(gen), { type: "video/mp4" });
    const { asset } = await storeUpload(context, entities, workspace, file, {
      projectId: gen.project_id, source: "generated", tags: ["generated", "video"], maxBytes: RUNWAY.maxVideoBytes,
      dims: { duration_seconds: gen.count },
      provenance: {
        job_id: gen.ledger_job_id, generation_id: gen.id, provider: model?.provider, model: gen.model_id, prompt: gen.prompt,
        consent_ids: gen.consent_id ? [gen.consent_id] : [], reference_asset_ids: gen.reference_asset_ids ?? [], uploaded_by: gen.approved_by ?? gen.requested_by,
      },
    });
    return asset.id;
  };
  const change = await advanceVideoJob({ gen, client, ledger, store, now, minPollSeconds: RUNWAY.minPollSeconds });
  return change ? entities.Generation.update(gen.id, change) : gen;
}

/** Background run step: finish video jobs nobody is watching. Counts only. */
export async function runVideoSweep({ context, entities, ledger, now = new Date(), max = 20 }) {
  const summary = { checked: 0, finished: 0 };
  if (!videoConfigured()) return summary;
  const running = (await entities.Generation.filter({ state: "running" }, "-created_date", 100)).filter((g) => g.provider_task_id && getModel(g.model_id)?.async);
  const client = videoClient();
  for (const gen of running.slice(0, max)) {
    const updated = await advanceVideo({ context, entities, ledger, gen, client, now }).catch(() => gen);
    summary.checked += 1;
    if (updated.state !== "running") summary.finished += 1;
  }
  return summary;
}
