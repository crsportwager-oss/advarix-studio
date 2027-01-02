// Server functions for editable ad export presets (Section 25): Advarix Studio administrators update a
// platform's published limits here when the platform changes them. Values are bounded (cleanPreset), so a
// typo can't switch a check off, and every change is recorded in the admin audit log.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { AD_PRESETS_KEY, adPresetsOf } from "@/lib/ad-data.server";
import { AD_PLATFORMS, cleanPreset, platformSpec } from "@/lib/ad-specs";
import { requireUser } from "@/lib/auth-middleware";
import { adminAudit, requireStaff } from "@/lib/staff.server";

const specView = (id, presets) => {
  const s = platformSpec(id, presets);
  return {
    id, label: s.label,
    fields: Object.entries(s.fields).map(([f, r]) => ({ id: f, label: r.label, max: r.max ?? null, advise: r.advise ?? null, default_max: AD_PLATFORMS[id].fields[f].max ?? null, default_advise: AD_PLATFORMS[id].fields[f].advise ?? null })),
    placements: s.placements.map((pl) => ({ id: pl.id, label: pl.label, min: pl.min ?? null, seconds: pl.seconds ?? null, maxMb: pl.maxBytes ? Math.round(pl.maxBytes / 1024 / 1024) : null, tolerance: pl.tolerance ?? null })),
    source: s.preset?.source ?? null, checked_at: s.preset?.checked_at ?? null, overridden: Boolean(presets?.[id]),
  };
};

export const getAdPresets = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .validator(z.object({}).default({}))
  .handler(async ({ context }) => {
    const { entities } = await requireStaff(context, "admin.only");
    const presets = await adPresetsOf(entities);
    return { platforms: Object.keys(AD_PLATFORMS).map((id) => specView(id, presets)) };
  });

const num = z.number().finite().nullable().optional();
export const saveAdPreset = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({
    platform: z.enum(Object.keys(AD_PLATFORMS)),
    reset: z.boolean().default(false),
    preset: z.object({
      fields: z.record(z.string().max(40), z.object({ max: num, advise: num })).default({}),
      placements: z.record(z.string().max(40), z.object({ min: z.array(z.number()).length(2).nullable().optional(), seconds: z.array(z.number()).length(2).nullable().optional(), maxMb: num, tolerance: num })).default({}),
      source: z.string().trim().url().max(500).startsWith("https://"),
      checked_at: z.string().datetime(),
    }).optional(),
  }))
  .handler(async ({ data, context }) => {
    const staff = await requireStaff(context, "admin.only");
    const { entities } = staff;
    const [row] = await entities.PlatformSetting.filter({ key: AD_PRESETS_KEY }, "-updated_date", 1);
    const value = { ...(row?.value ?? {}) };
    if (data.reset || !data.preset) delete value[data.platform];
    else {
      const cleaned = cleanPreset(data.platform, data.preset);
      if (!cleaned) throw new Error("That preset couldn't be read.");
      value[data.platform] = cleaned;
    }
    if (row) await entities.PlatformSetting.update(row.id, { value, updated_by: staff.email });
    else await entities.PlatformSetting.create({ key: AD_PRESETS_KEY, value, updated_by: staff.email });
    await adminAudit(staff, data.reset ? "ad_presets.reset" : "ad_presets.save", data.platform, { preset: value[data.platform] ?? null });
    return { platform: specView(data.platform, value) };
  });
