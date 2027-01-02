// Server functions for the Shorts tab (Section 26): short-video tests, their variants and hypotheses,
// results imported from the member's own analytics, exports and vertical storyboards. None of this is
// charged; the AI variant writer is in src/lib/viral-copy-fns.js.
//
// Results come only from the member: a file they exported from the platform's own analytics, or numbers
// copied from it, with their confirmation that the account is one the workspace owns or manages. Studio
// doesn't read anyone's analytics itself and never posts.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { logActivity } from "@/lib/activity.server";
import { bannedTermsOf } from "@/lib/ad-data.server";
import { requireUser } from "@/lib/auth-middleware";
import { buildShotGraph, ensureScenes } from "@/lib/shot-graph";
import { cleanPanel } from "@/lib/storyboard-rules";
import {
  METRICS, RESULT_FIELDS, SHORT_PLATFORMS, TARGET_SECONDS, VIRAL_LIMITS, captionsSrt, cleanVariant, guaranteePhrases, newTestCode, panelsFromVariant,
  productionPlan, readResults, recommendations, variantCode, variantProblems,
} from "@/lib/viral-rules";
import { AccessError, CAN, getOwned, normalizeEmail, requireWorkspaceRole } from "@/lib/workspace.server";

const id = z.string().min(1).max(100);
const vid = z.string().min(1).max(40);
const VIEW_ROLES = ["owner", "admin", "editor", "reviewer", "viewer"];
const invalid = (message, code = "VALIDATION_FAILED") => Object.assign(new AccessError(message, 422), { code });
const RESULT_LIMIT = 2000;

const testView = (t) => ({
  id: t.id, code: t.code, title: t.title, idea: t.idea ?? "", platforms: t.platforms ?? [], target_seconds: t.target_seconds ?? 30,
  primary_metric: t.primary_metric ?? "retention_3s", variants: (t.variants ?? []).map((v) => cleanVariant(v)), updated_date: t.updated_date ?? t.created_date,
});
const resultView = (r) => ({
  id: r.id, test_id: r.test_id, variant_id: r.variant_id, import_id: r.import_id ?? r.id, source: r.source ?? "upload", file_name: r.file_name ?? null,
  platform: r.platform ?? null, post_ref: r.post_ref ?? null, posted_on: r.posted_on ?? null, imported_by: r.imported_by ?? null, created_date: r.created_date,
  ...Object.fromEntries(Object.keys(RESULT_FIELDS).filter((k) => k !== "views_3s").map((k) => [k, r[k] ?? null])),
});

async function ownTest(entities, workspace, testId) {
  return getOwned(entities, "ViralTest", testId, workspace.id);
}

/** The project's tests and results, and what's worked across the workspace's own tests. */
export const getViralTests = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, projectId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace, membership } = await requireWorkspaceRole(context, data.tenantId, VIEW_ROLES);
    const project = await getOwned(entities, "Project", data.projectId, workspace.id);
    const [all, results, bannedTerms] = await Promise.all([
      entities.ViralTest.filter({ tenant_id: workspace.id }, "-updated_date", VIRAL_LIMITS.tests * 5),
      entities.PerformanceResult.filter({ tenant_id: workspace.id }, "-created_date", RESULT_LIMIT),
      bannedTermsOf(entities, workspace.id, project),
    ]);
    const tests = all.map(testView);
    const views = results.map(resultView);
    const here = tests.filter((t) => all.find((a) => a.id === t.id)?.project_id === project.id);
    return {
      tests: here,
      results: views.filter((r) => here.some((t) => t.id === r.test_id)),
      // From every test in the workspace, so each new test starts from what the team has learned.
      recommendations: recommendations(tests, views),
      bannedTerms,
      canEdit: CAN.edit.includes(membership.role),
    };
  });

const testInput = z.object({
  title: z.string().trim().min(1).max(VIRAL_LIMITS.title),
  idea: z.string().trim().max(VIRAL_LIMITS.idea).default(""),
  platforms: z.array(z.enum(Object.keys(SHORT_PLATFORMS))).min(1).max(3),
  target_seconds: z.number().int().refine((n) => TARGET_SECONDS.includes(n), "Choose one of the lengths offered."),
  primary_metric: z.enum(Object.keys(METRICS)),
});

/** Create a test, or save its title, idea, platforms, length and main metric. */
export const saveViralTest = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, projectId: id, testId: id.nullable().default(null), test: testInput }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.edit);
    const project = await getOwned(entities, "Project", data.projectId, workspace.id);
    const promise = guaranteePhrases([data.test.title, data.test.idea]);
    if (promise.length) throw invalid(`"${promise[0]}" promises reach. No one can promise that, so Studio won't store it. Describe what the video offers instead.`, "GUARANTEE_LANGUAGE");
    const email = normalizeEmail(context.user.email);
    let saved;
    if (data.testId) {
      const test = await ownTest(entities, workspace, data.testId);
      if (test.project_id !== project.id) throw new AccessError("Not found.", 404);
      saved = await entities.ViralTest.update(test.id, { ...data.test, updated_by: email });
    } else {
      const count = await entities.ViralTest.filter({ tenant_id: workspace.id, project_id: project.id }, "-created_date", VIRAL_LIMITS.tests);
      if (count.length >= VIRAL_LIMITS.tests) throw invalid(`A project can have up to ${VIRAL_LIMITS.tests} tests.`);
      saved = await entities.ViralTest.create({ tenant_id: workspace.id, project_id: project.id, code: newTestCode(), ...data.test, variants: [], created_by: email, updated_by: email });
    }
    await logActivity({ context, entities, tenantId: workspace.id, action: "viral.save", target: { type: "viral_test", id: saved.id, name: saved.title }, detail: { project_id: project.id } });
    return { test: testView(saved) };
  });

const text = (n) => z.string().max(n * 2).default("");
const variantInput = z.object({
  id: vid.optional(),
  name: text(VIRAL_LIMITS.name),
  is_control: z.boolean().default(false),
  hook_type: z.string().max(40),
  hook_text: text(VIRAL_LIMITS.hook),
  beats: z.array(z.object({ seconds: z.number().min(0).max(60), shows: text(VIRAL_LIMITS.beatText), says: text(VIRAL_LIMITS.beatText) })).max(VIRAL_LIMITS.beats),
  captions: z.array(z.object({ at: z.number().min(0).max(600), text: text(VIRAL_LIMITS.caption) })).max(VIRAL_LIMITS.captions),
  cta: text(VIRAL_LIMITS.cta),
  hypothesis: z.object({ change: text(VIRAL_LIMITS.change), direction: z.enum(["raise", "lower"]), metric: z.enum(Object.keys(METRICS)).nullable(), because: text(VIRAL_LIMITS.because) }),
});

/** Add or save a variant. Marking one as the control unmarks the others. */
export const saveVariant = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, testId: id, variant: variantInput }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.edit);
    const test = await ownTest(entities, workspace, data.testId);
    const variants = (test.variants ?? []).map((v) => cleanVariant(v));
    const before = data.variant.id ? variants.find((v) => v.id === data.variant.id) : null;
    if (data.variant.id && !before) throw new AccessError("Not found.", 404);
    if (!before && variants.length >= VIRAL_LIMITS.variants) throw invalid(`A test can have up to ${VIRAL_LIMITS.variants} variants.`);
    const v = cleanVariant({ ...data.variant, source: before?.source ?? "manual", storyboard_id: before?.storyboard_id ?? null, exported_at: before?.exported_at ?? null });
    const promise = guaranteePhrases([v.name, v.hook_text, v.cta, v.hypothesis.change, v.hypothesis.because, ...v.beats.flatMap((b) => [b.shows, b.says]), ...v.captions.map((c) => c.text)]);
    if (promise.length) throw invalid(`"${promise[0]}" promises reach. No one can promise that, so Studio won't store it. Say what the video offers instead.`, "GUARANTEE_LANGUAGE");
    const next = before ? variants.map((x) => (x.id === v.id ? v : x)) : [...variants, v];
    const out = v.is_control ? next.map((x) => ({ ...x, is_control: x.id === v.id })) : next;
    const saved = await entities.ViralTest.update(test.id, { variants: out, updated_by: normalizeEmail(context.user.email) });
    return { test: testView(saved), variantId: v.id };
  });

/** Delete a variant that has no results linked to it. */
export const deleteVariant = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, testId: id, variantId: vid }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.edit);
    const test = await ownTest(entities, workspace, data.testId);
    const linked = await entities.PerformanceResult.filter({ tenant_id: workspace.id, test_id: test.id, variant_id: data.variantId }, "-created_date", 1);
    if (linked.length) throw Object.assign(new AccessError("This variant has results linked to it. Remove its results first, so your recommendations stay accurate.", 409), { code: "IN_USE" });
    const saved = await entities.ViralTest.update(test.id, { variants: (test.variants ?? []).filter((v) => v.id !== data.variantId), updated_by: normalizeEmail(context.user.email) });
    return { test: testView(saved) };
  });

/** Delete a test and the results linked to it. */
export const deleteViralTest = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, testId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.edit);
    const test = await ownTest(entities, workspace, data.testId);
    const results = await entities.PerformanceResult.filter({ tenant_id: workspace.id, test_id: test.id }, "-created_date", VIRAL_LIMITS.resultsPerTest);
    for (const r of results) await entities.PerformanceResult.delete(r.id);
    await entities.ViralTest.delete(test.id);
    await logActivity({ context, entities, tenantId: workspace.id, action: "viral.delete", target: { type: "viral_test", id: test.id, name: test.title }, detail: { results: results.length } });
    return { ok: true };
  });

async function readyVariant(entities, workspace, data) {
  const test = await ownTest(entities, workspace, data.testId);
  const project = await getOwned(entities, "Project", test.project_id, workspace.id);
  const view = testView(test);
  const index = view.variants.findIndex((v) => v.id === data.variantId);
  if (index < 0) throw new AccessError("Not found.", 404);
  const v = view.variants[index];
  const { errors } = variantProblems(v, view, { bannedTerms: await bannedTermsOf(entities, workspace.id, project) });
  if (errors.length) throw invalid(`Fix these first: ${errors.map((e) => e.message).join(" ")}`, errors[0].code);
  return { test, project, view, index, v };
}

/** The captions (.srt) and production plan for filming or generating a variant. Studio doesn't post. */
export const exportVariant = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, testId: id, variantId: vid }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.edit);
    const { test, view, index, v } = await readyVariant(entities, workspace, data);
    const at = new Date().toISOString();
    await entities.ViralTest.update(test.id, { variants: view.variants.map((x) => (x.id === v.id ? { ...x, exported_at: at } : x)) });
    await logActivity({ context, entities, tenantId: workspace.id, action: "viral.export", target: { type: "viral_test", id: test.id, name: test.title }, detail: { variant: variantCode(view, index) } });
    const base = `${view.title}-${variantCode(view, index)}`.replace(/[^A-Za-z0-9-]+/g, "-").replace(/-+/g, "-").slice(0, 80);
    return { code: variantCode(view, index), srt: captionsSrt(v), plan: productionPlan(view, v, index), filename: base };
  });

/** A portrait storyboard from a variant's beats, to preview and render in the Storyboard tab. */
export const makeVariantStoryboard = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, testId: id, variantId: vid }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.edit);
    const { test, project, view, index, v } = await readyVariant(entities, workspace, data);
    const email = normalizeEmail(context.user.email);
    const made = ensureScenes({ scenes: [], panels: panelsFromVariant(v).map((p) => cleanPanel(p)) });
    const board = await entities.Storyboard.create({
      tenant_id: workspace.id, project_id: project.id, title: `${view.title} · ${v.name} (${variantCode(view, index)})`.slice(0, 120), ratio: "portrait", ...made,
      shot_graph: buildShotGraph(made), graph_version: 1, created_by: email, updated_by: email,
    });
    await entities.ViralTest.update(test.id, { variants: view.variants.map((x) => (x.id === v.id ? { ...x, storyboard_id: board.id } : x)) });
    await logActivity({ context, entities, tenantId: workspace.id, action: "viral.storyboard", target: { type: "viral_test", id: test.id, name: test.title }, detail: { storyboard_id: board.id, panels: made.panels.length } });
    return { storyboardId: board.id, panels: made.panels.length };
  });

async function storeResults(entities, workspace, membership, context, test, rows, meta) {
  const existing = await entities.PerformanceResult.filter({ tenant_id: workspace.id, test_id: test.id }, "-created_date", VIRAL_LIMITS.resultsPerTest);
  if (existing.length + rows.length > VIRAL_LIMITS.resultsPerTest) throw invalid(`A test can hold up to ${VIRAL_LIMITS.resultsPerTest} rows of results. Remove an older import first.`);
  const importId = crypto.randomUUID();
  const at = new Date().toISOString();
  const email = normalizeEmail(context.user.email);
  for (const r of rows) {
    await entities.PerformanceResult.create({
      tenant_id: workspace.id, project_id: test.project_id, test_id: test.id, import_id: importId, ...meta, ...r,
      authorized_by: membership.id, authorized_at: at, imported_by: email,
    });
  }
  await logActivity({ context, entities, tenantId: workspace.id, action: "viral.import_results", target: { type: "viral_test", id: test.id, name: test.title }, detail: { rows: rows.length, source: meta.source, platform: meta.platform } });
  return importId;
}

/**
 * Import a file exported from the platform's own analytics (CSV). Each row is linked to a variant: the
 * one chosen, or the one whose code is in the row's Variant column. Nothing is read from anywhere else.
 */
export const importResults = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({
    tenantId: id, testId: id, variantId: vid.nullable().default(null), platform: z.enum(Object.keys(SHORT_PLATFORMS)),
    fileName: z.string().trim().max(200).default(""), csv: z.string().min(1).max(VIRAL_LIMITS.importBytes),
    confirmAuthorized: z.literal(true),
  }))
  .handler(async ({ data, context }) => {
    const { entities, workspace, membership } = await requireWorkspaceRole(context, data.tenantId, CAN.edit);
    const test = await ownTest(entities, workspace, data.testId);
    const view = testView(test);
    if (data.variantId && !view.variants.some((v) => v.id === data.variantId)) throw new AccessError("Not found.", 404);
    const read = readResults(data.csv, view, { variantId: data.variantId });
    if (read.error) throw invalid(read.error);
    if (!read.rows.length) throw invalid(`No rows could be matched to this test's variants. ${read.skipped.slice(0, 3).join(" ")}`);
    const importId = await storeResults(entities, workspace, membership, context, test, read.rows, { source: "upload", file_name: data.fileName || null, platform: data.platform });
    return { importId, imported: read.rows.length, skipped: read.skipped.slice(0, 20) };
  });

const rate = z.number().min(0).max(100).nullable().default(null);
const count = z.number().min(0).max(1e10).nullable().default(null);

/** Numbers typed in from the platform's analytics for one posted variant. Rates are percentages. */
export const recordResult = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({
    tenantId: id, testId: id, variantId: vid, platform: z.enum(Object.keys(SHORT_PLATFORMS)), postRef: z.string().trim().max(300).default(""),
    result: z.object({ views: z.number().int().min(1).max(1e10), retention_3s: rate, avg_watch_seconds: z.number().min(0).max(36000).nullable().default(null), completion_rate: rate, likes: count, comments: count, shares: count, saves: count, follows: count, clicks: count }),
    confirmAuthorized: z.literal(true),
  }))
  .handler(async ({ data, context }) => {
    const { entities, workspace, membership } = await requireWorkspaceRole(context, data.tenantId, CAN.edit);
    const test = await ownTest(entities, workspace, data.testId);
    if (!testView(test).variants.some((v) => v.id === data.variantId)) throw new AccessError("Not found.", 404);
    const r = data.result;
    const row = { ...r, variant_id: data.variantId, retention_3s: r.retention_3s == null ? null : r.retention_3s / 100, completion_rate: r.completion_rate == null ? null : r.completion_rate / 100, post_ref: data.postRef || null };
    const importId = await storeResults(entities, workspace, membership, context, test, [row], { source: "manual", platform: data.platform });
    return { importId, imported: 1, skipped: [] };
  });

/** Remove the rows of one import (a file or one entry). Recommendations update at once. */
export const removeResults = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, testId: id, importId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.edit);
    const test = await ownTest(entities, workspace, data.testId);
    const rows = await entities.PerformanceResult.filter({ tenant_id: workspace.id, test_id: test.id, import_id: data.importId }, "-created_date", VIRAL_LIMITS.resultsPerTest);
    const legacy = rows.length ? [] : await entities.PerformanceResult.filter({ tenant_id: workspace.id, test_id: test.id }, "-created_date", VIRAL_LIMITS.resultsPerTest).then((all) => all.filter((r) => r.id === data.importId));
    for (const r of [...rows, ...legacy]) await entities.PerformanceResult.delete(r.id);
    await logActivity({ context, entities, tenantId: workspace.id, action: "viral.remove_results", target: { type: "viral_test", id: test.id, name: test.title }, detail: { rows: rows.length + legacy.length } });
    return { removed: rows.length + legacy.length };
  });
