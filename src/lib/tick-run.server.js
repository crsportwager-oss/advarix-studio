// Runs the background steps one by one, each on its own, and records the run (counts only).
import { TICK_KEEP, countsOnly } from "@/lib/tick-run";

const clip = (error) => String(error?.message ?? error ?? "error").replace(/\S+@\S+/g, "[address]").slice(0, 200);

/** steps: [[name, () => Promise<summary>]]. A failing step is logged and the rest still run. */
export async function runTickSteps({ entities, steps, now = () => Date.now(), log = console }) {
  const started = now();
  const result = {};
  const failed = [];
  for (const [name, fn] of steps) {
    const t = now();
    try {
      result[name] = { ...countsOnly(await fn()), ms: now() - t };
    } catch (error) {
      log.error(`${name} step failed`, clip(error));
      failed.push(name);
      result[name] = { failed: 1, ms: now() - t };
    }
  }
  const record = { started_at: new Date(started).toISOString(), duration_ms: now() - started, ok: failed.length === 0, failed_steps: failed, steps: result };
  try {
    await entities.TickRun.create(record);
    for (const old of await entities.TickRun.filter({}, "-started_at", 50, TICK_KEEP)) await entities.TickRun.delete(old.id);
  } catch (error) {
    log.error("recording the background run failed", clip(error));
  }
  return record;
}

export const recentTickRuns = (entities) => entities.TickRun.filter({}, "-started_at", TICK_KEEP);
