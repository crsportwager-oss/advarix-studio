// Competitor comparison for Advarix Studio staff (pricing v2.1, Section 29). Figures are entered by staff;
// suggestions are approved or dismissed by staff, and never change a price on their own.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireUser } from "@/lib/auth-middleware";
import { checkCompetitor, DOCUMENT_COMPETITORS, freshness, recommendations } from "@/lib/competitors";
import { ledger } from "@/lib/ledger.server";
import { adminAudit, requireStaff } from "@/lib/staff.server";
import { yearlyOnSale } from "@/lib/subscriptions";
import { AccessError } from "@/lib/workspace.server";

const DECISIONS_KEY = "competitor_decisions";
const IMAGE_MODEL = "base44.generate-image";
const id = z.string().min(1).max(100);
const https = z.string().trim().max(500).regex(/^https:\/\/\S+$/, "Use an https:// address.");
const money = z.number().min(0).max(1_000_000).nullable().optional();

async function decisionsRow(entities) {
  const [row] = await entities.PlatformSetting.filter({ key: DECISIONS_KEY }, "-updated_date", 1);
  return row ?? null;
}

const view = (c, now) => ({
  id: c.id, name: c.name, website: c.website ?? null, source_url: c.source_url ?? null, collection_method: c.collection_method ?? null,
  verified_at: c.verified_at ?? null, freshness: freshness(c, now), plans: c.plans ?? [], models: c.models ?? [], features: c.features ?? [],
  promotions: c.promotions ?? "", notes: c.notes ?? "", status: c.status, updated_by: c.updated_by ?? null, updated_date: c.updated_date ?? null,
});

export const listCompetitors = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .handler(async ({ context }) => {
    const staff = await requireStaff(context, "pricing.view");
    const { entities } = staff;
    const now = Date.now();
    const [rows, plans, row, prices] = await Promise.all([
      entities.Competitor.list("name", 200),
      entities.Plan.filter({ status: "active" }, "sort_order", 50),
      decisionsRow(entities),
      ledger.prices([IMAGE_MODEL]).catch(() => []),
    ]);
    const active = rows.filter((c) => c.status !== "archived");
    const decided = row?.value ?? {};
    const imageCredits = prices.find((p) => p.provider_model_id === IMAGE_MODEL)?.credits_per_unit ?? null;
    const all = recommendations({ competitors: active, plans, imageCredits, now });
    return {
      competitors: active.map((c) => view(c, now)),
      archived: rows.filter((c) => c.status === "archived").map((c) => view(c, now)),
      recommendations: all.filter((r) => !decided[r.key]),
      decided: Object.entries(decided).map(([key, d]) => ({ key, ...d })).sort((a, b) => String(b.at).localeCompare(String(a.at))).slice(0, 20),
      ourPlans: plans.map((p) => ({ id: p.id, name: p.name, monthly_price: p.monthly_price ?? null, yearly_price: yearlyOnSale(p) ? p.yearly_price : null, included_credits: p.included_credits })),
      imageCredits,
      canEdit: staff.role !== "support",
    };
  });

const planSchema = z.object({
  name: z.string().trim().min(1).max(80),
  monthly_usd: money, yearly_usd: money,
  allowance: z.string().trim().max(200).default(""),
  credits_per_month: money, images_per_month: money,
});

export const saveCompetitor = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({
    competitorId: id.optional(),
    competitor: z.object({
      name: z.string().trim().min(1).max(80),
      website: https.nullable().optional(),
      source_url: https.nullable().optional(),
      collection_method: z.enum(["manual", "permitted_source"]).nullable().optional(),
      verifiedNow: z.boolean().default(false),
      plans: z.array(planSchema).max(12).default([]),
      models: z.array(z.string().trim().min(1).max(80)).max(40).default([]),
      features: z.array(z.string().trim().min(1).max(120)).max(40).default([]),
      promotions: z.string().trim().max(500).default(""),
      notes: z.string().trim().max(1000).default(""),
    }),
  }))
  .handler(async ({ data, context }) => {
    const staff = await requireStaff(context, "pricing.edit");
    const { verifiedNow, ...fields } = data.competitor;
    const problems = checkCompetitor(fields);
    if (problems.length) throw new AccessError(problems.join(" "), 400);
    const before = data.competitorId ? await staff.entities.Competitor.get(data.competitorId).catch(() => null) : null;
    if (data.competitorId && !before) throw new AccessError("That competitor no longer exists.", 404);
    const record = { ...fields, updated_by: staff.email, ...(verifiedNow ? { verified_at: new Date().toISOString() } : {}) };
    const saved = before ? await staff.entities.Competitor.update(before.id, record) : await staff.entities.Competitor.create({ ...record, status: "active" });
    await adminAudit(staff, before ? "competitor.update" : "competitor.create", saved.name, { verified: verifiedNow, plans: fields.plans.length });
    return { competitor: view(saved, Date.now()) };
  });

export const archiveCompetitor = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ competitorId: id, archived: z.boolean() }))
  .handler(async ({ data, context }) => {
    const staff = await requireStaff(context, "pricing.edit");
    const c = await staff.entities.Competitor.get(data.competitorId).catch(() => null);
    if (!c) throw new AccessError("That competitor no longer exists.", 404);
    await staff.entities.Competitor.update(c.id, { status: data.archived ? "archived" : "active", updated_by: staff.email });
    await adminAudit(staff, data.archived ? "competitor.archive" : "competitor.restore", c.name);
    return { ok: true };
  });

/** Adds the platforms the pricing document names, by name and home page only; existing names are skipped. */
export const addDocumentCompetitors = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .handler(async ({ context }) => {
    const staff = await requireStaff(context, "pricing.edit");
    const rows = await staff.entities.Competitor.list("name", 200);
    const have = new Set(rows.map((c) => c.name.toLowerCase()));
    let added = 0;
    for (const c of DOCUMENT_COMPETITORS) {
      if (have.has(c.name.toLowerCase())) continue;
      await staff.entities.Competitor.create({ ...c, status: "active", plans: [], models: [], features: [], updated_by: staff.email });
      added += 1;
    }
    if (added) await adminAudit(staff, "competitor.create", `${added} from the pricing document`);
    return { added };
  });

/** Records a staff decision on a suggestion. Approving doesn't change any price: staff then edit the plan. */
export const decideRecommendation = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ key: z.string().min(3).max(300), text: z.string().max(600), decision: z.enum(["approved", "dismissed"]), note: z.string().trim().max(300).default("") }))
  .handler(async ({ data, context }) => {
    const staff = await requireStaff(context, "pricing.edit");
    const row = await decisionsRow(staff.entities);
    const value = { ...(row?.value ?? {}), [data.key]: { decision: data.decision, text: data.text, note: data.note, at: new Date().toISOString() } };
    // Who decided is in the admin history, which is cleared when an account is deleted; not stored here.
    // Keep the newest 200 decisions.
    const kept = Object.fromEntries(Object.entries(value).sort(([, a], [, b]) => String(b.at).localeCompare(String(a.at))).slice(0, 200));
    if (row) await staff.entities.PlatformSetting.update(row.id, { value: kept });
    else await staff.entities.PlatformSetting.create({ key: DECISIONS_KEY, value: kept });
    await adminAudit(staff, `recommendation.${data.decision}`, data.text.slice(0, 200), { note: data.note });
    return { ok: true };
  });
