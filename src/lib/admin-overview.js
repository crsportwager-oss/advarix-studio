// Platform admin overview (Section 46): the platform's state at a glance and what needs attention. Pure.
import { setupSummary } from "@/lib/setup-status";
import { tickHealth } from "@/lib/tick-run";

export const READ_CAP = 1000; // records read per kind; counts at the cap show as "1,000+"
const DAY = 24 * 3600 * 1000;
const since = (rows, field, ms, now) => rows.filter((r) => now - Date.parse(r[field] ?? r.created_date ?? 0) <= ms);

/**
 * input: { workspaces, generations, purchases, support, tickRuns (newest first), breakers: { offline, breakers } | null, setupItems }
 * Returns numbers for the tiles and an `attention` list, most urgent first.
 */
export function buildOverview(input, now = Date.now()) {
  const { workspaces = [], generations = [], purchases = [], support = [], tickRuns = [], breakers = null, setupItems = [] } = input;
  const capped = (rows) => rows.length >= READ_CAP;

  const live = workspaces.filter((w) => !["closed", "deleting", "erased"].includes(w.status));
  const week = since(generations, "created_date", 7 * DAY, now);
  const finished = (s) => week.filter((g) => g.state === s).length;
  const gen = {
    jobs: week.length,
    succeeded: finished("succeeded"),
    partial: finished("partially_succeeded"),
    failed: week.filter((g) => ["failed_technical", "failed_policy", "reconciled"].includes(g.state)).length,
    images: week.reduce((n, g) => n + (g.output_asset_ids?.length ?? 0), 0),
    credits: week.reduce((n, g) => n + (Number(g.charged_credits) || 0), 0),
  };
  const done = gen.succeeded + gen.partial + gen.failed;
  gen.failureRate = done ? gen.failed / done : null;

  const paid = since(purchases.filter((p) => p.status === "paid"), "credited_at", 30 * DAY, now);
  const revenue = {};
  for (const p of paid) revenue[(p.currency ?? "usd").toLowerCase()] = (revenue[(p.currency ?? "usd").toLowerCase()] ?? 0) + (Number(p.amount_minor) || 0);

  const waiting = support.filter((r) => r.status === "open");
  const oldestWait = waiting.reduce((m, r) => Math.max(m, now - Date.parse(r.last_message_at ?? r.created_date)), 0);
  const tick = tickHealth(tickRuns, now);
  const openBreakers = breakers?.offline ? null : (breakers?.breakers ?? []).filter((b) => b.state !== "closed");
  const setup = setupSummary(setupItems);

  const attention = [];
  const add = (level, text, to) => attention.push({ level, text, to });
  if (setup.problems) add("problem", `${setup.problems} setup ${setup.problems === 1 ? "check has" : "checks have"} a problem.`, "/admin/setup");
  if (tick.status === "problem") add("problem", tick.detail, "/admin/setup");
  if (openBreakers?.length) add("problem", `${openBreakers.length} circuit ${openBreakers.length === 1 ? "breaker is" : "breakers are"} paused.`, "/admin/safety");
  if (breakers?.offline) add("warning", "The credit ledger isn't answering, so credits and breakers can't be checked.", "/admin/setup");
  if (waiting.length && oldestWait > DAY) add("warning", `${waiting.length} support ${waiting.length === 1 ? "request is" : "requests are"} waiting; the oldest for ${Math.floor(oldestWait / DAY)} day${Math.floor(oldestWait / DAY) === 1 ? "" : "s"}.`, "/admin/support");
  else if (waiting.length) add("info", `${waiting.length} support ${waiting.length === 1 ? "request is" : "requests are"} waiting for an answer.`, "/admin/support");
  if (gen.failureRate != null && done >= 10 && gen.failureRate >= 0.2) add("warning", `${Math.round(gen.failureRate * 100)}% of image jobs failed in the last 7 days.`, "/admin/safety");
  if (setup.total && setup.done < setup.total && !setup.problems) add("info", `Setup: ${setup.done} of ${setup.total} done.`, "/admin/setup");
  const deleting = workspaces.filter((w) => w.status === "deleting").length;
  if (deleting) add("info", `${deleting} workspace${deleting === 1 ? " is" : "s are"} in the 7-day undo period before erasure.`, null);

  return {
    workspaces: { live: live.length, newThisWeek: since(live, "created_date", 7 * DAY, now).length, deleting, capped: capped(workspaces) },
    generations: { ...gen, capped: capped(generations) },
    sales: { purchases: paid.length, revenue, capped: capped(purchases) },
    support: { waiting: waiting.length, answered: support.filter((r) => r.status === "answered").length, oldestWaitHours: waiting.length ? Math.floor(oldestWait / 3600000) : null },
    background: tick,
    breakers: openBreakers == null ? null : openBreakers.length,
    setup,
    attention,
  };
}
