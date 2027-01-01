// Pricing control centre: model prices in the ledger's registry (pricing v2.1, Sections 21 and 23).
// Finance staff and administrators; every change is audited here and in the ledger.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireUser } from "@/lib/auth-middleware";
import { isLedgerOffline, LedgerError, ledger } from "@/lib/ledger.server";
import { CONFIRM_MESSAGE, priceLiveChanges } from "@/lib/live-change";
import { MODELS } from "@/lib/models";
import { DEFAULT_MARGIN, lowestCreditPriceMicros, projectPrice } from "@/lib/pricing-admin";
import { adminAudit, requireStaff } from "@/lib/staff.server";
import { AccessError } from "@/lib/workspace.server";

const modelIds = MODELS.map((m) => m.id);
const modelId = z.string().min(1).max(120);

async function lowestFor(entities) {
  const [plans, packs] = await Promise.all([entities.Plan.list("sort_order", 200), entities.CreditPack.list("sort_order", 200)]);
  return lowestCreditPriceMicros(plans, packs);
}

function ledgerError(error) {
  if (isLedgerOffline(error)) return new AccessError("Billing isn't connected, so model prices can't be read or changed yet.", 503);
  if (error instanceof LedgerError) return new AccessError(error.message, error.code === "NOT_FOUND" ? 404 : 400);
  return error;
}

const view = (e) => e && ({
  id: e.id, provider_model_id: e.provider_model_id, unit: e.unit, credits_per_unit: e.credits_per_unit, cost_micros: e.direct_cost_micros_per_unit,
  effective_from: e.effective_from, provider: e.provider, model_name: e.model_name, access_route: e.access_route, allowance: e.allowance,
  margin_target: e.margin_target, min_credits: e.min_credits, status: e.status, source_url: e.source_url, verified_at: e.verified_at,
  retires_at: e.retires_at, replacement_model_id: e.replacement_model_id, note: e.note,
});

/** Every model Studio offers, with its current price, margin at the lowest credit price, scheduled changes and alerts. */
export const getPricingCentre = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .handler(async ({ context }) => {
    const staff = await requireStaff(context, "pricing.view");
    const lowest = await lowestFor(staff.entities);
    let reg;
    try {
      reg = await ledger.registry();
    } catch (error) {
      if (isLedgerOffline(error)) return { connected: false, lowestMicros: lowest, models: [], alerts: [], canEdit: staff.role !== "support" };
      throw ledgerError(error);
    }
    const byId = new Map(reg.entries.map((e) => [e.provider_model_id, e]));
    const ids = [...new Set([...modelIds, ...reg.entries.map((e) => e.provider_model_id)])];
    const models = ids.map((id) => {
      const m = MODELS.find((x) => x.id === id);
      const e = byId.get(id) ?? null;
      const proj = e && projectPrice({ costMicros: e.direct_cost_micros_per_unit, credits: e.credits_per_unit, marginTarget: e.margin_target ?? DEFAULT_MARGIN, unit: e.unit, lowestMicros: lowest });
      return {
        id, label: m?.label ?? e?.model_name ?? id, kind: m?.kind ?? null, unit: e?.unit ?? m?.unit ?? "image", unit_label: m?.unitLabel ?? e?.unit ?? "unit",
        current: view(e), margin: proj?.margin ?? null, floor: proj?.floor ?? null, below_target: proj?.belowTarget ?? false,
        scheduled: (reg.scheduled ?? []).filter((s) => s.provider_model_id === id).map(view),
      };
    });
    return { connected: true, lowestMicros: lowest, models, alerts: reg.alerts, canEdit: staff.role !== "support" };
  });

export const getModelPriceHistory = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .validator(z.object({ modelId }))
  .handler(async ({ data, context }) => {
    await requireStaff(context, "pricing.view");
    try {
      return { entries: (await ledger.priceHistory(data.modelId, 100)).map(view) };
    } catch (error) {
      throw ledgerError(error);
    }
  });

const dateOrNull = z.string().datetime({ offset: true }).nullable().optional();

export const saveModelPrice = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({
    modelId,
    unit: z.string().min(1).max(40),
    costMicros: z.number().int().min(0).max(1_000_000_000),
    credits: z.number().int().min(1).max(10_000_000).nullable(),
    allowance: z.number().min(0).max(5),
    marginTarget: z.number().gt(0).lt(1),
    minCredits: z.number().int().min(0).max(10_000_000),
    status: z.enum(["active", "inactive"]),
    provider: z.string().max(80).nullable().optional(),
    modelName: z.string().max(120).nullable().optional(),
    accessRoute: z.string().max(120).nullable().optional(),
    sourceUrl: z.string().url().startsWith("https://").max(500).nullable().optional(),
    verifiedNow: z.boolean().default(false),
    retiresAt: dateOrNull,
    replacementModelId: z.string().max(120).nullable().optional(),
    note: z.string().max(500).nullable().optional(),
    effectiveFrom: dateOrNull,
    confirmed: z.boolean().optional(),
  }))
  .handler(async ({ data, context }) => {
    const staff = await requireStaff(context, "pricing.edit");
    const lowest = await lowestFor(staff.entities);
    if (!lowest) throw new AccessError("Add a plan or credit pack first: model prices are checked against the lowest price a customer pays per credit.", 400);
    if (data.effectiveFrom && Date.parse(data.effectiveFrom) < Date.now() - 60_000) throw new AccessError("A scheduled change must start in the future.", 400);
    let before = null;
    try {
      before = (await ledger.registry()).entries.find((e) => e.provider_model_id === data.modelId) ?? null;
    } catch (error) {
      throw ledgerError(error);
    }
    const proj = projectPrice({ costMicros: data.costMicros, credits: data.credits, allowance: data.allowance, marginTarget: data.marginTarget, unit: data.unit, lowestMicros: lowest });
    const live = priceLiveChanges(before, { status: data.status, credits_per_unit: proj.credits, min_credits: data.minCredits });
    if (live.length && !data.confirmed) throw new AccessError(CONFIRM_MESSAGE, 409);
    let result;
    try {
      result = await ledger.setRegistryPrice({
        providerModelId: data.modelId, unit: data.unit, directCostMicrosPerUnit: data.costMicros, creditsPerUnit: data.credits ?? undefined,
        lowestCreditPriceMicros: lowest, allowance: data.allowance, marginTarget: data.marginTarget, minCredits: data.minCredits, status: data.status,
        provider: data.provider ?? before?.provider ?? null, modelName: data.modelName ?? before?.model_name ?? null, accessRoute: data.accessRoute ?? before?.access_route ?? null,
        modelVersion: before?.model_version ?? null, options: before?.options ?? {}, extras: before?.extras ?? {}, commercialUse: before?.commercial_use ?? null, planIds: before?.plan_ids ?? null,
        sourceUrl: data.sourceUrl ?? null, verifiedAt: data.verifiedNow ? new Date().toISOString() : (before?.verified_at ?? null),
        retiresAt: data.retiresAt ?? null, replacementModelId: data.replacementModelId ?? null, note: data.note ?? null,
        effectiveFrom: data.effectiveFrom ?? undefined, actorId: `staff:${staff.email}`,
      });
    } catch (error) {
      throw ledgerError(error);
    }
    await adminAudit(staff, data.effectiveFrom ? "price.schedule" : "price.set", data.modelId, {
      entry: result.id, credits_before: before?.credits_per_unit ?? null, credits_after: result.creditsPerUnit, cost_micros_before: before?.direct_cost_micros_per_unit ?? null,
      cost_micros_after: data.costMicros, status_before: before?.status ?? null, status_after: data.status, effective_from: data.effectiveFrom ?? null, margin: proj.margin,
    });
    return { id: result.id, credits: result.creditsPerUnit, floor: result.floorCreditsPerUnit };
  });

/** Bring back an earlier entry as a new one, now or at a set time (which also cancels a scheduled change). */
export const rollbackModelPrice = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ modelId, entryId: z.number().int().positive(), effectiveFrom: dateOrNull, confirmed: z.boolean().optional() }))
  .handler(async ({ data, context }) => {
    const staff = await requireStaff(context, "pricing.edit");
    if (!data.confirmed) throw new AccessError(CONFIRM_MESSAGE, 409);
    const lowest = await lowestFor(staff.entities);
    if (!lowest) throw new AccessError("Add a plan or credit pack first.", 400);
    let result;
    try {
      const history = await ledger.priceHistory(data.modelId, 200);
      if (!history.some((e) => e.id === data.entryId)) throw new AccessError("That entry isn't in this model's history.", 404);
      result = await ledger.rollbackPrice({ entryId: data.entryId, lowestCreditPriceMicros: lowest, actorId: `staff:${staff.email}`, effectiveFrom: data.effectiveFrom ?? undefined });
    } catch (error) {
      throw error instanceof AccessError ? error : ledgerError(error);
    }
    await adminAudit(staff, "price.rollback", data.modelId, { to_entry: data.entryId, entry: result.id, credits_after: result.creditsPerUnit, effective_from: data.effectiveFrom ?? null });
    return { id: result.id, credits: result.creditsPerUnit };
  });
