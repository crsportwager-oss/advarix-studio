// Server functions for the Scripts tab (Section 21). AI drafts and revisions are paid jobs and follow the
// same flow as images (Sections 11–14): price → the member approves → credits reserved → the AI writes →
// charged only if a usable script came back. Editing, locking, restoring and comparing are free.
// Every check runs here; the rules themselves are in src/lib/script-rules.js.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { logActivity } from "@/lib/activity.server";
import { requireUser } from "@/lib/auth-middleware";
import { runSingleAndSettle } from "@/lib/job-runner";
import { LedgerError, isLedgerOffline, ledger } from "@/lib/ledger.server";
import { FINAL_STATES, getModel, jobDeadlineSeconds, syncFromJob } from "@/lib/models";
import { ScreenError, screenText } from "@/lib/moderation";
import { moderation } from "@/lib/moderation.server";
import { ProviderError } from "@/lib/providers/base44-image.server";
import { writeScript } from "@/lib/providers/base44-script.server";
import {
  LANGUAGES, LINE_KINDS, SCRIPT_FORMATS, SCRIPT_LIMITS, TARGET_SECONDS, allLines, bannedLineFlags, buildScriptPrompt, checkScriptRequest,
  enforceLocks, estimateSeconds, extractJson, lockFor, lockedChanges, normalizeScenes, scriptUnits, spokenCount,
} from "@/lib/script-rules";
import { AccessError, CAN, getOwned, normalizeEmail, requireWorkspaceRole } from "@/lib/workspace.server";

const id = z.string().min(1).max(100);
const MODEL_ID = "base44.script";
const VIEW_ROLES = ["owner", "admin", "editor", "reviewer", "viewer"];
// Locking a line approves its wording, so reviewers can lock and unlock as well as editors.
const LOCK_ROLES = ["owner", "admin", "editor", "reviewer"];

const requestSchema = z.object({
  title: z.string().trim().max(SCRIPT_LIMITS.title).default(""),
  format: z.enum(Object.keys(SCRIPT_FORMATS)),
  audience: z.string().trim().max(SCRIPT_LIMITS.audience).default(""),
  tone: z.string().trim().max(SCRIPT_LIMITS.tone).default(""),
  language: z.enum(Object.keys(LANGUAGES)),
  target_seconds: z.number().int().refine((n) => TARGET_SECONDS.includes(n), "Choose a length."),
  notes: z.string().trim().max(SCRIPT_LIMITS.notes).default(""),
  use_brief: z.boolean().default(false),
});
const scenesSchema = z.array(z.object({
  id: z.string().max(40).optional(),
  heading: z.string().max(SCRIPT_LIMITS.heading * 2).default(""),
  description: z.string().max(SCRIPT_LIMITS.description * 2).default(""),
  lines: z.array(z.object({
    id: z.string().max(40).optional(),
    kind: z.enum(Object.keys(LINE_KINDS)),
    speaker: z.string().max(SCRIPT_LIMITS.speaker * 2).default(""),
    text: z.string().max(SCRIPT_LIMITS.line),
  })).max(SCRIPT_LIMITS.linesPerScene),
})).min(1).max(SCRIPT_LIMITS.scenes);

function blocked(problems) {
  return Object.assign(new AccessError(problems.map((p) => p.message).join(" "), 422), { code: problems[0]?.code });
}

const settingsOf = (s) => ({ title: s.title, format: s.format, audience: s.audience ?? "", tone: s.tone ?? "", language: s.language, target_seconds: s.target_seconds, notes: s.notes ?? "", use_brief: Boolean(s.use_brief) });
const scriptView = (s, current) => ({
  id: s.id, project_id: s.project_id, ...settingsOf(s), current_version: s.current_version,
  locked_lines: s.locked_lines ?? [], updated_date: s.updated_date ?? s.created_date, created_by: s.created_by ?? null,
  estimated_seconds: current?.estimated_seconds ?? null, word_count: current?.word_count ?? null,
});
const versionMeta = (v) => ({
  id: v.id, number: v.number, parent_number: v.parent_number ?? null, source: v.source, instructions: v.instructions ?? "",
  word_count: v.word_count ?? 0, estimated_seconds: v.estimated_seconds ?? 0, refused_line_ids: v.refused_line_ids ?? [],
  created_by: v.created_by ?? null, created_date: v.created_date,
});
const jobView = (g) => ({
  id: g.id, state: g.state, mode: g.script_request?.mode ?? "draft", script_id: g.script_id ?? null, script_version: g.script_version ?? null,
  title: g.script_request?.title ?? "", instructions: g.script_request?.mode === "revise" ? g.prompt : "",
  count: g.count, estimated_credits: g.estimated_credits ?? null, charged_credits: g.charged_credits ?? null,
  error_message: g.error_message ?? null, requested_by: g.requested_by, created_date: g.created_date,
});

async function loadBrand(entities, workspace, project) {
  const brand = project.brand_id ? await entities.Brand.get(project.brand_id).catch(() => null) : null;
  return brand?.tenant_id === workspace.id ? brand : null;
}
async function loadBrief(entities, workspace, project) {
  const [latest] = await entities.Brief.filter({ tenant_id: workspace.id, project_id: project.id }, "-version", 1);
  return latest ?? null;
}
async function currentVersion(entities, workspace, script) {
  const [v] = await entities.ScriptVersion.filter({ tenant_id: workspace.id, script_id: script.id, number: script.current_version }, "-created_date", 1);
  if (!v) throw new AccessError("This script's latest version is missing.", 500);
  return v;
}
async function addVersion(entities, workspace, script, { scenes, source, instructions = "", refused = [], generationId = null, email }) {
  const number = (script.current_version ?? 0) + 1;
  const version = await entities.ScriptVersion.create({
    tenant_id: workspace.id, project_id: script.project_id, script_id: script.id, number, parent_number: script.current_version || null, source,
    instructions, scenes, word_count: spokenCount(scenes, script.language), estimated_seconds: estimateSeconds(scenes, script.language),
    refused_line_ids: refused.map((r) => r.lineId), ...(generationId ? { generation_id: generationId } : {}), created_by: email,
  });
  const updated = await entities.Script.update(script.id, { current_version: number, updated_by: email });
  return { version, script: updated };
}
/** Brings unfinished script jobs up to date with the ledger (for example one the ledger stopped after its deadline). */
async function syncJobs(entities, workspace, email, rows) {
  return Promise.all(rows.map(async (g) => {
    if (FINAL_STATES.has(g.state) || g.state === "estimated") return g;
    try {
      const change = syncFromJob(g, await ledger.getJob(workspace.id, email, g.ledger_job_id));
      return change ? await entities.Generation.update(g.id, change) : g;
    } catch {
      return g;
    }
  }));
}

/** The project's scripts, script jobs, the price per minute and the member's balance. */
export const getScriptsOverview = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, projectId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace, membership } = await requireWorkspaceRole(context, data.tenantId, VIEW_ROLES);
    const project = await getOwned(entities, "Project", data.projectId, workspace.id);
    const email = normalizeEmail(context.user.email);
    let price = null;
    let balance = null;
    let billing = "connected";
    try {
      const [prices, bal] = await Promise.all([ledger.prices([MODEL_ID]), ledger.balance(workspace.id, email)]);
      price = prices.find((p) => p.provider_model_id === MODEL_ID)?.credits_per_unit ?? null;
      balance = bal;
    } catch (error) {
      if (!isLedgerOffline(error)) throw error;
      billing = "offline";
    }
    const [scripts, jobs, brand, brief] = await Promise.all([
      entities.Script.filter({ tenant_id: workspace.id, project_id: project.id }, "-updated_date", 100),
      entities.Generation.filter({ tenant_id: workspace.id, project_id: project.id, model_id: MODEL_ID }, "-created_date", 20),
      loadBrand(entities, workspace, project),
      loadBrief(entities, workspace, project),
    ]);
    return {
      scripts: scripts.map((s) => scriptView(s)),
      jobs: (await syncJobs(entities, workspace, email, jobs)).map(jobView),
      price, balance, billing,
      canRun: CAN.edit.includes(membership.role),
      canLock: LOCK_ROLES.includes(membership.role),
      brand: brand ? { name: brand.name, voice: Boolean(brand.voice_rules), banned: (brand.banned_terms ?? []).length } : null,
      hasBrief: Boolean(brief),
      model: { label: getModel(MODEL_ID).label, unitLabel: getModel(MODEL_ID).unitLabel },
    };
  });

/** One script: settings, locked lines, every version's details, and one version's scenes (the latest by default). */
export const getScript = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, scriptId: id, number: z.number().int().min(1).max(100_000).nullable().default(null) }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, VIEW_ROLES);
    const script = await getOwned(entities, "Script", data.scriptId, workspace.id);
    const project = await getOwned(entities, "Project", script.project_id, workspace.id);
    const versions = await entities.ScriptVersion.filter({ tenant_id: workspace.id, script_id: script.id }, "-number", 200);
    const shown = versions.find((v) => v.number === (data.number ?? script.current_version));
    if (!shown) throw new AccessError("Not found.", 404);
    const brand = await loadBrand(entities, workspace, project);
    const current = versions.find((v) => v.number === script.current_version);
    return {
      script: scriptView(script, current),
      versions: versions.map(versionMeta),
      version: { ...versionMeta(shown), scenes: shown.scenes ?? [] },
      flags: bannedLineFlags(shown.scenes, brand),
      brandName: brand?.name ?? null,
    };
  });

/** Check a draft or revision and get its price. Nothing is charged until the member approves. */
export const estimateScript = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({
    tenantId: id,
    projectId: id,
    mode: z.enum(["draft", "revise"]),
    scriptId: id.nullable().default(null),
    request: requestSchema.nullable().default(null),
    instructions: z.string().trim().max(SCRIPT_LIMITS.instructions).default(""),
    idempotencyKey: z.string().uuid(),
  }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.edit);
    const project = await getOwned(entities, "Project", data.projectId, workspace.id);
    const existing = await entities.Generation.filter({ tenant_id: workspace.id, idempotency_key: data.idempotencyKey }, "-created_date", 1);
    if (existing[0]) return { job: jobView(existing[0]) };

    let request;
    let units;
    let script = null;
    if (data.mode === "draft") {
      if (!data.request) throw blocked([{ code: "VALIDATION_FAILED", message: "Fill in what the script is for." }]);
      request = data.request;
      units = scriptUnits(request.target_seconds);
    } else {
      if (!data.scriptId) throw blocked([{ code: "VALIDATION_FAILED", message: "Choose the script to revise." }]);
      script = await getOwned(entities, "Script", data.scriptId, workspace.id);
      if (script.project_id !== project.id) throw new AccessError("Not found.", 404);
      request = settingsOf(script);
      const current = await currentVersion(entities, workspace, script);
      units = scriptUnits(Math.max(request.target_seconds, current.estimated_seconds ?? 0));
    }
    const brand = await loadBrand(entities, workspace, project);
    const problems = checkScriptRequest({ request, instructions: data.instructions, brand, mode: data.mode });
    if (data.mode === "draft" && request.use_brief && !(await loadBrief(entities, workspace, project))) problems.push({ code: "VALIDATION_FAILED", message: "This project has no brief yet. Write one in the Brief tab, or describe the script yourself." });
    if (units > getModel(MODEL_ID).maxCount) problems.push({ code: "VALIDATION_FAILED", message: "This script is too long to revise in one go." });
    if (problems.length) throw blocked(problems);
    const screened = await screenText({ client: moderation(), texts: [request.title, request.audience, request.tone, request.notes, data.instructions].filter(Boolean) });
    if (screened.problems[0]?.code === "MODERATION_UNAVAILABLE") throw new AccessError(screened.problems[0].message, 503);
    if (screened.problems.length) throw blocked(screened.problems);

    const email = normalizeEmail(context.user.email);
    const job = await ledger.estimate({
      tenantId: workspace.id, planId: workspace.plan_id ?? null, projectId: project.id, userId: email, channel: "ui", providerModelId: MODEL_ID,
      unitsWorstCase: units, unitsExpected: units, idempotencyKey: data.idempotencyKey, deadlineSeconds: jobDeadlineSeconds(getModel(MODEL_ID)),
    });
    const gen = await entities.Generation.create({
      tenant_id: workspace.id, project_id: project.id, ledger_job_id: job.id, idempotency_key: data.idempotencyKey, model_id: MODEL_ID,
      prompt: (data.mode === "revise" ? data.instructions : request.notes || "Script from the project brief").slice(0, 2000),
      count: units, state: job.state, estimated_credits: job.worst_case_credits, output_asset_ids: [], requested_by: email,
      ...(script ? { script_id: script.id } : {}),
      script_request: { ...request, mode: data.mode, base_version: script?.current_version ?? null },
    });
    return { job: jobView(gen) };
  });

/**
 * Approve the price and write. Checks run again first. Credits are reserved before the AI is called;
 * the job is charged only when a usable script came back and passed the safety check. Locked lines
 * the AI changed or removed are put back as they were locked, and the new version lists them.
 */
export const approveScript = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, generationId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.edit);
    const gen = await getOwned(entities, "Generation", data.generationId, workspace.id);
    if (gen.model_id !== MODEL_ID) throw new AccessError("Not found.", 404);
    if (gen.state !== "estimated") return { job: jobView(gen) };
    const email = normalizeEmail(context.user.email);
    const project = await getOwned(entities, "Project", gen.project_id, workspace.id);
    const req = gen.script_request ?? {};
    const mode = req.mode === "revise" ? "revise" : "draft";
    const script = mode === "revise" ? await getOwned(entities, "Script", gen.script_id, workspace.id) : null;
    const brand = await loadBrand(entities, workspace, project);
    const brief = req.use_brief ? await loadBrief(entities, workspace, project) : null;

    const problems = checkScriptRequest({ request: req, instructions: mode === "revise" ? gen.prompt : "", brand, mode });
    if (script && script.current_version !== req.base_version) problems.push({ code: "VALIDATION_FAILED", message: "The script has changed since you got the price. Get a new price." });
    if (problems.length) {
      const job = await ledger.cancel(gen.ledger_job_id, email).catch(() => null);
      await entities.Generation.update(gen.id, { state: job?.state ?? "cancelled", error_code: problems[0].code, error_message: problems.map((p) => p.message).join(" "), finished_at: new Date().toISOString() });
      throw blocked(problems);
    }

    await ledger.setProjectCap(workspace.id, project.id, project.max_approved_spend ?? null);
    let job = await ledger.reserve(gen.ledger_job_id, email);
    try {
      job = await ledger.claimQueued(job.id);
    } catch (error) {
      if (error instanceof LedgerError && error.code === "INVALID_STATE_TRANSITION") return { job: jobView(await entities.Generation.get(gen.id)) };
      throw error;
    }
    await entities.Generation.update(gen.id, { state: "queued", approved_by: email });
    job = await ledger.running(job.id);
    await entities.Generation.update(gen.id, { state: "running" });

    const previous = script ? await currentVersion(entities, workspace, script) : null;
    const locks = script?.locked_lines ?? [];
    const run = await runSingleAndSettle({
      job, units: gen.count, ledger, eventId: `generation:${gen.id}`,
      produce: async () => {
        const prompt = buildScriptPrompt({ mode, request: req, brand, brief, previous: previous?.scenes ?? null, locks, instructions: gen.prompt });
        const reply = extractJson(await writeScript(context, job, prompt));
        const proposed = normalizeScenes(reply?.scenes, previous?.scenes ?? []);
        // The model was paid for, but what came back can't be used.
        if (!proposed) throw Object.assign(new ProviderError("technical", "The writing service didn't return a usable script."), { failure: "corrupt_output", charged: true });
        const { scenes, refused } = enforceLocks(proposed, previous?.scenes ?? [], locks);
        // The safety check reads what was written before anything is saved (Section 30).
        const screened = await screenText({ client: moderation(), texts: allLines(scenes).map((l) => l.text) });
        if (screened.problems[0]?.code === "MODERATION_UNAVAILABLE") throw Object.assign(new ProviderError("technical", screened.problems[0].message), { charged: true });
        if (screened.problems.length) throw Object.assign(new ProviderError("policy", "What was written didn't pass the safety check, so it wasn't saved."), { charged: true });

        let target = script;
        if (!target) {
          const title = String(req.title || reply?.title || "Untitled script").replace(/\s+/g, " ").trim().slice(0, SCRIPT_LIMITS.title);
          target = await entities.Script.create({
            tenant_id: workspace.id, project_id: project.id, title, format: req.format, audience: req.audience ?? "", tone: req.tone ?? "",
            language: req.language, target_seconds: req.target_seconds, notes: req.notes ?? "", use_brief: Boolean(req.use_brief),
            current_version: 0, locked_lines: [], created_by: email, updated_by: email,
          });
        }
        const { version } = await addVersion(entities, workspace, target, { scenes, source: mode === "revise" ? "ai_revision" : "ai_draft", instructions: mode === "revise" ? gen.prompt : "", refused, generationId: gen.id, email });
        return { scriptId: target.id, number: version.number, refused: refused.length };
      },
    });
    const out = run.outputs[0];
    if (run.failures[0] && !(run.failures[0] instanceof ProviderError || run.failures[0] instanceof ScreenError)) console.error("script job failed", run.failures[0]?.message);
    const updated = await entities.Generation.update(gen.id, {
      state: run.job.state, charged_credits: run.job.consumed_credits, error_code: run.code, error_message: run.message, finished_at: new Date().toISOString(),
      ...(out ? { script_id: out.scriptId, script_version: out.number } : {}),
    });
    if (out) await logActivity({ context, entities, tenantId: workspace.id, action: "script.approve", target: { type: "script", id: out.scriptId, name: req.title || "script" }, detail: { mode, version: out.number, credits: run.job.consumed_credits, locked_lines_kept: out.refused } });
    return { job: jobView(updated), refused: out?.refused ?? 0 };
  });

/** Save the member's edits as a new version. Refused while it changes or removes a locked line. */
export const saveScriptEdit = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, scriptId: id, baseVersion: z.number().int().min(1), scenes: scenesSchema }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.edit);
    const script = await getOwned(entities, "Script", data.scriptId, workspace.id);
    if (script.current_version !== data.baseVersion) throw new AccessError("Someone saved a newer version while you were editing. Reload it and make your change again.", 409);
    const previous = await currentVersion(entities, workspace, script);
    const scenes = normalizeScenes(data.scenes, previous.scenes);
    if (!scenes) throw blocked([{ code: "VALIDATION_FAILED", message: "A script needs at least one line." }]);
    const changed = lockedChanges(scenes, script.locked_lines ?? []);
    if (changed.length) throw blocked([{ code: "LINE_LOCKED", message: `${changed.length === 1 ? "A locked line was" : `${changed.length} locked lines were`} changed or removed. Unlock a line before changing it.` }]);
    const email = normalizeEmail(context.user.email);
    const { version } = await addVersion(entities, workspace, script, { scenes, source: "edit", email });
    await logActivity({ context, entities, tenantId: workspace.id, action: "script.edit", target: { type: "script", id: script.id, name: script.title }, detail: { version: version.number } });
    return { number: version.number };
  });

/** Make an earlier version the latest again, as a new version. Locked lines keep their locked wording. */
export const restoreScriptVersion = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, scriptId: id, number: z.number().int().min(1), baseVersion: z.number().int().min(1) }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.edit);
    const script = await getOwned(entities, "Script", data.scriptId, workspace.id);
    if (script.current_version !== data.baseVersion) throw new AccessError("Someone saved a newer version. Reload and try again.", 409);
    const [old] = await entities.ScriptVersion.filter({ tenant_id: workspace.id, script_id: script.id, number: data.number }, "-created_date", 1);
    if (!old) throw new AccessError("Not found.", 404);
    const previous = await currentVersion(entities, workspace, script);
    const { scenes, refused } = enforceLocks(old.scenes ?? [], previous.scenes, script.locked_lines ?? []);
    const email = normalizeEmail(context.user.email);
    const { version } = await addVersion(entities, workspace, script, { scenes, source: "restore", instructions: `Restored version ${old.number}`, refused, email });
    await logActivity({ context, entities, tenantId: workspace.id, action: "script.restore", target: { type: "script", id: script.id, name: script.title }, detail: { from: old.number, version: version.number } });
    return { number: version.number, refused: refused.length };
  });

/** Lock a line of the latest version to its current wording, or unlock it. */
export const setLineLock = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, scriptId: id, lineId: z.string().min(1).max(40), locked: z.boolean() }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, LOCK_ROLES);
    const script = await getOwned(entities, "Script", data.scriptId, workspace.id);
    const others = (script.locked_lines ?? []).filter((l) => l.line_id !== data.lineId);
    let locks = others;
    if (data.locked) {
      const lock = lockFor((await currentVersion(entities, workspace, script)).scenes, data.lineId);
      if (!lock) throw new AccessError("That line isn't in the latest version.", 404);
      locks = [...others, lock];
    }
    if (locks.length > 500) throw blocked([{ code: "VALIDATION_FAILED", message: "A script can have at most 500 locked lines." }]);
    await entities.Script.update(script.id, { locked_lines: locks });
    await logActivity({ context, entities, tenantId: workspace.id, action: data.locked ? "script.lock" : "script.unlock", target: { type: "script", id: script.id, name: script.title }, detail: { line: data.lineId } });
    return { locked_lines: locks };
  });

/** Change a script's title and the settings used for its next AI revision. Free; makes no new version. */
export const updateScriptSettings = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, scriptId: id, settings: requestSchema.extend({ title: z.string().trim().min(1).max(SCRIPT_LIMITS.title) }) }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.edit);
    const script = await getOwned(entities, "Script", data.scriptId, workspace.id);
    const updated = await entities.Script.update(script.id, { ...data.settings, updated_by: normalizeEmail(context.user.email) });
    return { script: scriptView(updated) };
  });

/** Delete a script and all its versions. Jobs that wrote it stay in the billing history. */
export const deleteScript = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, scriptId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.edit);
    const script = await getOwned(entities, "Script", data.scriptId, workspace.id);
    const versions = await entities.ScriptVersion.filter({ tenant_id: workspace.id, script_id: script.id }, "-number", 1000);
    for (const v of versions) await entities.ScriptVersion.delete(v.id);
    await entities.Script.delete(script.id);
    await logActivity({ context, entities, tenantId: workspace.id, action: "script.delete", target: { type: "script", id: script.id, name: script.title }, detail: { versions: versions.length } });
    return { ok: true };
  });
