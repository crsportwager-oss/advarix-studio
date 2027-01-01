// Tax records and settings for staff (legal framework, Phase 2). Finance staff and administrators read
// records and export them; only administrators record registrations and exemptions.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireUser } from "@/lib/auth-middleware";
import { readAll } from "@/lib/entity-pages.server";
import { adminAudit, requireStaff } from "@/lib/staff.server";
import { SELLER, TAX_CLASSES, TAX_DISCLOSURE, collectionStatus, registrationProblems, taxCsv, taxTotals } from "@/lib/tax";
import { runTaxRecords } from "@/lib/tax-records.server";
import { AccessError } from "@/lib/workspace.server";

const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, { error: "Use a date like 2027-01-31." });
const range = z.object({ from: day, to: day }).refine((r) => r.from <= r.to, { error: "The start date must be before the end date." });

const inRange = (rows, { from, to }) => rows.filter((r) => String(r.occurred_at).slice(0, 10) >= from && String(r.occurred_at).slice(0, 10) <= to);

export const getTaxOverview = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .validator(range)
  .handler(async ({ data, context }) => {
    const { entities } = await requireStaff(context, "tax.view");
    const [regs, exemptions, records] = await Promise.all([
      readAll(entities.TaxRegistration, {}, "-created_date", 500),
      readAll(entities.TaxExemption, {}, "-created_date", 500),
      readAll(entities.TaxRecord, {}, "-occurred_at", 20000),
    ]);
    const shown = inRange(records.items, data);
    return {
      seller: SELLER, classes: TAX_CLASSES, disclosure: TAX_DISCLOSURE,
      status: collectionStatus(regs.items, new Date().toISOString()),
      registrations: regs.items, exemptions: exemptions.items,
      totals: taxTotals(shown), records: shown.slice(0, 300), shown: shown.length, truncated: records.more,
    };
  });

export const exportTaxRecords = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(range)
  .handler(async ({ data, context }) => {
    const staff = await requireStaff(context, "tax.view");
    const records = inRange((await readAll(staff.entities.TaxRecord, {}, "occurred_at", 20000)).items, data);
    await adminAudit(staff, "tax.export", `${data.from}..${data.to}`, { rows: records.length });
    return { filename: `advarix-tax-records-${data.from}-to-${data.to}.csv`, csv: taxCsv(records), rows: records.length };
  });

/** Records any sales and refunds not yet recorded (the background run does the same every 15 minutes). */
export const syncTaxRecords = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .handler(async ({ context }) => {
    const staff = await requireStaff(context, "tax.view");
    const result = await runTaxRecords({ entities: staff.entities });
    await adminAudit(staff, "tax.sync", "TaxRecord", result);
    return result;
  });

const text = (max) => z.string().trim().max(max).default("");

export const saveTaxRegistration = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({
    id: z.string().max(64).optional(),
    country: z.string().trim().toUpperCase().max(2), region: text(60), tax_type: text(60), registration_number: text(80),
    status: z.enum(["active", "pending", "ended"]), effective_from: z.union([day, z.literal("")]).default(""), ended_on: z.union([day, z.literal("")]).default(""),
    filing_frequency: text(40), source_note: text(1000), confirm: z.literal(true, { error: "Confirm the details come from the tax authority or your accountant." }),
  }))
  .handler(async ({ data, context }) => {
    const staff = await requireStaff(context, "admin.only");
    const problems = registrationProblems(data);
    if (data.status === "ended" && !data.ended_on) problems.push("Enter the date it ended.");
    if (problems.length) throw new AccessError(problems.join(" "), 400);
    const { id, confirm: _confirm, ...fields } = data;
    const record = { ...fields, recorded_by_email: staff.email };
    const saved = id ? await staff.entities.TaxRegistration.update(id, record) : await staff.entities.TaxRegistration.create(record);
    await adminAudit(staff, id ? "tax.registration_update" : "tax.registration_add", saved.id, { country: data.country, region: data.region, status: data.status });
    return { registration: saved };
  });

export const saveTaxExemption = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({
    id: z.string().max(64).optional(), tenant_id: z.string().min(1).max(64), country: z.string().trim().toUpperCase().regex(/^[A-Z]{2}$/, { error: "Use a two-letter country code." }),
    region: text(60), certificate_id: text(80), expires_on: z.union([day, z.literal("")]).default(""), note: text(1000), status: z.enum(["active", "revoked"]),
  }))
  .handler(async ({ data, context }) => {
    const staff = await requireStaff(context, "admin.only");
    const ws = await staff.entities.Workspace.get(data.tenant_id).catch(() => null);
    if (!ws) throw new AccessError("That workspace doesn't exist.", 404);
    const { id, ...fields } = data;
    const record = { ...fields, recorded_by_email: staff.email };
    const saved = id ? await staff.entities.TaxExemption.update(id, record) : await staff.entities.TaxExemption.create(record);
    await adminAudit(staff, id ? "tax.exemption_update" : "tax.exemption_add", saved.id, { tenant_id: data.tenant_id, status: data.status });
    return { exemption: { ...saved, workspace: ws.name } };
  });
