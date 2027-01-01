// Profitability report and emergency model pause for Advarix Studio staff (pricing v2.1, Sections 27, 28).
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireUser } from "@/lib/auth-middleware";
import { isLedgerOffline, ledger } from "@/lib/ledger.server";
import { loadProfitInputs, PROFIT_SETTINGS_KEY, profitSettings } from "@/lib/profit.server";
import { MODELS } from "@/lib/models";
import { buildProfitReport, PERIODS, PROFIT_DEFAULTS } from "@/lib/profitability";
import { adminAudit, requireStaff } from "@/lib/staff.server";
import { AccessError } from "@/lib/workspace.server";

const soft = (p) => p.catch(() => null);

export const getProfitReport = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .validator(z.object({ period: z.enum(Object.keys(PERIODS)).default("30d") }))
  .handler(async ({ data, context }) => {
    const staff = await requireStaff(context, "pricing.view");
    const { entities } = staff;
    const until = new Date();
    const since = new Date(until.getTime() - PERIODS[data.period] * 86_400_000);
    let inputs;
    try {
      inputs = await loadProfitInputs(entities, { since: since.toISOString(), until: until.toISOString() });
    } catch (error) {
      if (isLedgerOffline(error)) return { offline: true, settings: (await profitSettings(entities)).settings, canEdit: staff.role !== "support" };
      throw error;
    }
    const { report } = inputs;
    // Names for the people-facing tables only; ids stay on the server otherwise.
    const tenantIds = [...new Set([...report.tenants.map((t) => t.tenant_id), ...inputs.subscriptions.map((s) => s.tenant_id)])].slice(0, 120);
    const tenants = {};
    await Promise.all(tenantIds.map(async (id) => { const w = await soft(entities.Workspace.get(id)); if (w?.name) tenants[id] = w.name; }));
    const projects = {};
    await Promise.all(report.projects.map(async (p) => { const r = await soft(entities.Project.get(p.project_id)); if (r?.name) projects[p.project_id] = r.name; }));
    const models = Object.fromEntries(MODELS.map((m) => [m.id, m.label]));
    const built = buildProfitReport({ ...inputs, names: { tenants, projects, models } });
    const breakers = await soft(ledger.breakers(50));
    const paused = (breakers?.breakers ?? []).filter((b) => b.scope === "provider_model" && b.state === "open").map((b) => b.scopeId);
    return { offline: false, period: data.period, report: built, settings: inputs.settings, paused, partial: inputs.partial, canEdit: staff.role !== "support" };
  });

const amount = z.number().min(0).max(10_000_000);
export const saveProfitSettings = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({
    marginFloor: z.number().min(0).max(0.95),
    failedShareMax: z.number().min(0).max(1),
    infraMonthlyUsd: amount,
  }))
  .handler(async ({ data, context }) => {
    const staff = await requireStaff(context, "pricing.edit");
    const { row } = await profitSettings(staff.entities);
    const value = { ...(row?.value ?? {}), ...data };
    if (row) await staff.entities.PlatformSetting.update(row.id, { value });
    else await staff.entities.PlatformSetting.create({ key: PROFIT_SETTINGS_KEY, value });
    await adminAudit(staff, "profit.settings", "profit_settings", data);
    return { ok: true, settings: { ...PROFIT_DEFAULTS, ...value } };
  });

/** Emergency stop for a model that's losing money (Section 28): new jobs are refused until it's resumed. */
export const setModelPaused = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ modelId: z.string().min(1).max(200), paused: z.boolean(), reason: z.string().trim().min(3).max(300) }))
  .handler(async ({ data, context }) => {
    const staff = await requireStaff(context, "pricing.edit");
    if (!MODELS.some((m) => m.id === data.modelId)) throw new AccessError("Unknown model.", 400);
    await ledger.setBreaker({ scope: "provider_model", scopeId: data.modelId, state: data.paused ? "open" : "closed", reason: data.reason, actorId: context.user.id });
    await adminAudit(staff, data.paused ? "model.pause" : "model.resume", data.modelId, { reason: data.reason });
    return { ok: true };
  });
