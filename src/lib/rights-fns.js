// Server functions for consent records and licences (Section 44). Same rules as server-fns.js:
// sign-in, validated input, workspace role checked, records confirmed to belong to the workspace.
//
// Consent records are never edited after they are saved, so they can be relied on as evidence:
// to change one, withdraw it and record a new one. Personal details and the signed document are
// shown only to owners and admins.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { logActivity } from "@/lib/activity.server";
import { requireUser } from "@/lib/auth-middleware";
import { CONSENT_USES, consentStatus, licenceStatus } from "@/lib/rights";
import { EVIDENCE_SOURCE, isEvidence, signedUrl, storeUpload } from "@/lib/uploads.server";
import { AccessError, CAN, getOwned, normalizeEmail, requireWorkspaceRole } from "@/lib/workspace.server";

const id = z.string().min(1).max(100);
const isoDate = z.string().refine((v) => !Number.isNaN(Date.parse(v)), "Use a valid date.");
const PRIVATE_ROLES = ["owner", "admin"];
const RECORD_ROLES = ["owner", "admin", "editor"];
const VIEW_ROLES = ["owner", "admin", "editor", "reviewer"];

const pick = (record, fields) => Object.fromEntries(fields.map((f) => [f, record[f] ?? null]));
const PUBLIC_CONSENT = ["id", "subject_name", "subject_type", "scope", "permitted_uses", "granted_at", "expires_at", "withdrawn_at", "jurisdiction", "created_date"];
const PRIVATE_CONSENT = [...PUBLIC_CONSENT, "subject_contact", "guardian_name", "evidence_asset_id", "evidence_checksum", "recorded_by", "withdrawn_by", "withdrawal_reason", "notes"];

// ───────────────────────────── consent ─────────────────────────────

export const listConsents = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace, membership } = await requireWorkspaceRole(context, data.tenantId, VIEW_ROLES);
    const rows = await entities.ConsentRecord.filter({ tenant_id: workspace.id }, "-created_date", 500);
    const seesPrivate = PRIVATE_ROLES.includes(membership.role);
    const now = Date.now();
    return {
      consents: rows.map((r) => ({ ...pick(r, seesPrivate ? PRIVATE_CONSENT : PUBLIC_CONSENT), status: consentStatus(r, now) })),
      canRecord: RECORD_ROLES.includes(membership.role),
      canWithdraw: PRIVATE_ROLES.includes(membership.role),
      seesPrivate,
    };
  });

/** Upload the signed consent form (PDF or photo). It is stored privately and kept out of the asset library. */
export const uploadConsentEvidence = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator((form) => {
    if (!(form instanceof FormData)) throw new Error("Expected a file upload.");
    const file = form.get("file");
    if (!(file instanceof File)) throw new Error("No file was sent.");
    return { tenantId: id.parse(form.get("tenantId")), file };
  })
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, RECORD_ROLES);
    const { asset } = await storeUpload(context, entities, workspace, data.file, { source: EVIDENCE_SOURCE, allowDocuments: true });
    return { evidenceAssetId: asset.id, name: asset.name };
  });

export const recordConsent = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(
    z
      .object({
        tenantId: id,
        consent: z.object({
          subject_name: z.string().trim().min(1, "Enter the person's name.").max(120),
          subject_contact: z.string().trim().min(3, "Enter how to reach the person.").max(200),
          subject_type: z.enum(["adult", "minor_with_guardian"]),
          guardian_name: z.string().trim().max(120).default(""),
          scope: z.enum(["likeness", "voice", "both"]),
          permitted_uses: z.array(z.enum(Object.keys(CONSENT_USES))).min(1, "Choose at least one use.").max(20),
          granted_at: isoDate,
          expires_at: isoDate.nullable().default(null),
          jurisdiction: z.string().trim().max(80).default(""),
          evidence_asset_id: id,
          notes: z.string().trim().max(2000).default(""),
          confirmed: z.literal(true, { message: "Confirm that the person signed this consent." }),
        }),
      })
      .superRefine(({ consent: c }, ctx) => {
        if (c.subject_type === "minor_with_guardian" && !c.guardian_name) ctx.addIssue({ code: "custom", message: "Enter the parent or guardian who signed." });
        if (c.expires_at && Date.parse(c.expires_at) <= Date.parse(c.granted_at)) ctx.addIssue({ code: "custom", message: "The end date must be after the start date." });
        if (Date.parse(c.granted_at) > Date.now() + 366 * 864e5) ctx.addIssue({ code: "custom", message: "The start date is too far in the future." });
      }),
  )
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, RECORD_ROLES);
    const evidence = await getOwned(entities, "Asset", data.consent.evidence_asset_id, workspace.id);
    if (!isEvidence(evidence) || evidence.status !== "ready") throw new AccessError("Upload the signed consent document first.", 400);
    const { confirmed: _confirmed, ...c } = data.consent;
    const record = await entities.ConsentRecord.create({
      tenant_id: workspace.id,
      ...c,
      guardian_name: c.subject_type === "minor_with_guardian" ? c.guardian_name : null,
      evidence_checksum: evidence.checksum,
      recorded_by: normalizeEmail(context.user.email),
      withdrawn_at: null,
    });
    // The person's name stays on the consent record only: activity events can't be edited or erased.
    await logActivity({ context, entities, tenantId: workspace.id, action: "consent.record", target: { type: "consent", id: record.id }, detail: { subject_type: c.subject_type } });
    return { id: record.id };
  });

/** Record that the person withdrew consent. Takes effect immediately and can't be undone; record new consent instead. */
export const withdrawConsent = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, consentId: id, reason: z.string().trim().min(1, "Say how and why the person withdrew.").max(1000) }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, PRIVATE_ROLES);
    const record = await getOwned(entities, "ConsentRecord", data.consentId, workspace.id);
    if (record.withdrawn_at) throw new AccessError("This consent was already withdrawn.", 409);
    await entities.ConsentRecord.update(record.id, {
      withdrawn_at: new Date().toISOString(),
      withdrawn_by: normalizeEmail(context.user.email),
      withdrawal_reason: data.reason,
    });
    await logActivity({ context, entities, tenantId: workspace.id, action: "consent.withdraw", target: { type: "consent", id: record.id } });
    return { ok: true };
  });

/** Open the signed document (owners and admins), with a check that it hasn't changed since it was recorded. */
export const getConsentEvidence = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, consentId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, PRIVATE_ROLES);
    const record = await getOwned(entities, "ConsentRecord", data.consentId, workspace.id);
    const evidence = await getOwned(entities, "Asset", record.evidence_asset_id, workspace.id);
    const url = await signedUrl(context, evidence, 300);
    if (!url) throw new AccessError("The document can't be opened right now. Please try again.", 503);
    return { url, name: evidence.name, unchanged: !!record.evidence_checksum && record.evidence_checksum === evidence.checksum };
  });

// ───────────────────────────── licences ─────────────────────────────

const LICENCE_FIELDS = ["id", "name", "type", "licensor", "source", "commercial_use", "attribution_required", "attribution_text", "territory", "reference", "terms_text", "expires_at", "created_date", "updated_date"];

export const listLicences = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace, membership } = await requireWorkspaceRole(context, data.tenantId);
    const [licences, assets] = await Promise.all([
      entities.Licence.filter({ tenant_id: workspace.id }, "name", 500),
      entities.Asset.filter({ tenant_id: workspace.id, status: "ready" }, "-created_date", 2000),
    ]);
    const usage = new Map();
    for (const a of assets) if (a.licence_id && !isEvidence(a)) usage.set(a.licence_id, (usage.get(a.licence_id) ?? 0) + 1);
    const visible = assets.filter((a) => !isEvidence(a));
    const now = Date.now();
    return {
      licences: licences.map((l) => ({ ...pick(l, LICENCE_FIELDS), status: licenceStatus(l, now), asset_count: usage.get(l.id) ?? 0 })),
      unlicensedCount: visible.filter((a) => !a.licence_id).length,
      canEdit: CAN.edit.includes(membership.role),
    };
  });

const licenceInput = z.object({
  name: z.string().trim().min(1, "Give the licence a name.").max(120),
  type: z.string().trim().min(1, "Choose a licence type.").max(80),
  licensor: z.string().trim().max(120).default(""),
  source: z.enum(["provider", "marketplace", "upload"]),
  commercial_use: z.boolean(),
  attribution_required: z.boolean(),
  attribution_text: z.string().trim().max(300).default(""),
  territory: z.string().trim().max(120).default(""),
  reference: z.string().trim().max(120).default(""),
  terms_text: z.string().trim().max(10_000).default(""),
  expires_at: isoDate.nullable().default(null),
});

export const saveLicence = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, licenceId: id.optional(), licence: licenceInput }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.edit);
    const licence = { ...data.licence, attribution_text: data.licence.attribution_required ? data.licence.attribution_text : "" };
    if (data.licenceId) {
      await getOwned(entities, "Licence", data.licenceId, workspace.id);
      await entities.Licence.update(data.licenceId, licence);
      await logActivity({ context, entities, tenantId: workspace.id, action: "licence.save", target: { type: "licence", id: data.licenceId, name: licence.name || licence.type } });
      return { id: data.licenceId };
    }
    const created = await entities.Licence.create({ tenant_id: workspace.id, ...licence });
    await logActivity({ context, entities, tenantId: workspace.id, action: "licence.save", target: { type: "licence", id: created.id, name: licence.name || licence.type }, detail: { created: true, commercial_use: !!licence.commercial_use } });
    return { id: created.id };
  });

export const deleteLicence = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, licenceId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.edit);
    const existing = await getOwned(entities, "Licence", data.licenceId, workspace.id);
    const inUse = await entities.Asset.filter({ tenant_id: workspace.id, licence_id: data.licenceId, status: "ready" }, "-created_date", 1);
    if (inUse.length) throw new AccessError("Assets still use this licence. Change their licence first.", 409);
    await entities.Licence.delete(data.licenceId);
    await logActivity({ context, entities, tenantId: workspace.id, action: "licence.delete", target: { type: "licence", id: existing.id, name: existing.name || existing.type } });
    return { ok: true };
  });
