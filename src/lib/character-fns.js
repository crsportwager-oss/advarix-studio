// Server functions for characters (Section 23). Characters belong to the workspace, so they can be used
// in any of its projects. Saving and reviewing are free; images made with a character are paid jobs in
// the Create tab (estimateGeneration / approveGeneration in src/lib/job-fns.js), where every image is
// scored for identity drift and corrected within the credits approved up front.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { logActivity } from "@/lib/activity.server";
import { requireUser } from "@/lib/auth-middleware";
import { loadCharacter } from "@/lib/character.server";
import { CHARACTER_LIMITS, CHECK_MODEL, IDENTITY_BOUNDS, characterProblems, cleanCharacter, identitySettings, needsReview } from "@/lib/identity-rules";
import { isLedgerOffline, ledger } from "@/lib/ledger.server";
import { consentStatus, licenceStatus } from "@/lib/rights";
import { isEvidence, signedUrl } from "@/lib/uploads.server";
import { AccessError, CAN, getOwned, normalizeEmail, requireWorkspaceRole } from "@/lib/workspace.server";

const id = z.string().min(1).max(100);
const VIEW_ROLES = ["owner", "admin", "editor", "reviewer", "viewer"];
// Reviewing an image is a judgement call on the output, so reviewers can do it as well as editors.
const REVIEW_ROLES = ["owner", "admin", "editor", "reviewer"];

const invalid = (message) => Object.assign(new AccessError(message, 422), { code: "VALIDATION_FAILED" });

async function characterView(context, entities, workspace, character) {
  const loaded = await loadCharacter(entities, workspace, character.id);
  const references = await Promise.all(loaded.references.map(async (r, i) => ({
    asset_id: character.references[i].asset_id,
    name: r.asset?.name ?? "Missing image",
    url: r.asset ? await signedUrl(context, r.asset, 3600) : null,
    licensed: Boolean(r.licence?.commercial_use && licenceStatus(r.licence) !== "expired"),
    confirmed: r.confirmed,
    confirmed_at: character.references[i].confirmed_at ?? null,
  })));
  return {
    id: character.id, name: character.name, appearance: character.appearance ?? "", wardrobe: character.wardrobe ?? "",
    expressions: character.expressions ?? "", poses: character.poses ?? "", personality: character.personality ?? "",
    voice_id: character.voice_id ?? null, voice_name: character.voice_name ?? null,
    real_person: Boolean(character.real_person), consent_record_id: character.consent_record_id ?? null, consent_name: loaded.consent?.subject_name ?? null,
    locked_model_id: character.locked_model_id ?? null, status: character.status, references,
    problems: characterProblems(loaded).map((p) => p.message),
    updated_date: character.updated_date ?? character.created_date,
  };
}

async function checkView(context, entities, c) {
  const asset = await entities.Asset.get(c.asset_id).catch(() => null);
  return {
    id: c.id, character_id: c.character_id, project_id: c.project_id, generation_id: c.generation_id, asset_id: c.asset_id,
    url: asset && asset.tenant_id === c.tenant_id && asset.status !== "deleted" ? await signedUrl(context, asset, 3600) : null,
    output: c.output ?? 0, attempt: c.attempt ?? 0, drift: c.drift ?? null, threshold: c.threshold ?? null, differences: c.differences ?? [],
    state: c.state, reviewed_at: c.reviewed_at ?? null, review_note: c.review_note ?? "", created_date: c.created_date,
  };
}

/** The workspace's characters, images they can use as references, consents, the review queue and prices. */
export const getCharacters = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace, membership } = await requireWorkspaceRole(context, data.tenantId, VIEW_ROLES);
    const [characters, images, consents, queue] = await Promise.all([
      entities.Character.filter({ tenant_id: workspace.id }, "-updated_date", 100),
      entities.Asset.filter({ tenant_id: workspace.id, type: "image", status: "ready" }, "-created_date", 100),
      entities.ConsentRecord.filter({ tenant_id: workspace.id }, "-created_date", 200),
      entities.IdentityCheck.filter({ tenant_id: workspace.id }, "-created_date", 200),
    ]);
    const licences = new Map();
    const licenceOf = async (a) => {
      if (!a.licence_id) return null;
      if (!licences.has(a.licence_id)) licences.set(a.licence_id, await entities.Licence.get(a.licence_id).catch(() => null));
      const l = licences.get(a.licence_id);
      return l?.tenant_id === workspace.id ? l : null;
    };
    const choices = await Promise.all(images.filter((a) => !isEvidence(a)).slice(0, 60).map(async (a) => {
      const l = await licenceOf(a);
      return { id: a.id, name: a.name, url: await signedUrl(context, a, 3600), licensed: Boolean(l?.commercial_use && licenceStatus(l) !== "expired") };
    }));
    // Stock voices only: a cloned voice would need the person's consent to AI voice, which isn't offered.
    const { voiceClient, voiceConfigured } = await import("@/lib/providers/elevenlabs-voice.server");
    const voices = voiceConfigured() ? await voiceClient().listVoices().catch(() => null) : [];
    let checkPrice = null;
    try {
      checkPrice = (await ledger.prices([CHECK_MODEL]))[0]?.credits_per_unit ?? null;
    } catch (error) {
      if (!isLedgerOffline(error)) throw error;
    }
    return {
      characters: await Promise.all(characters.map((c) => characterView(context, entities, workspace, c))),
      images: choices,
      consents: consents.filter((c) => consentStatus(c) === "active" && c.scope !== "voice" && (c.permitted_uses ?? []).includes("ai_likeness"))
        .map((c) => ({ id: c.id, subject_name: c.subject_name })),
      reviews: await Promise.all(queue.filter((c) => needsReview(c.state)).slice(0, 48).map((c) => checkView(context, entities, c))),
      checkPrice,
      voices: voices?.map((v) => ({ id: v.id, name: v.name })) ?? null,
      canEdit: CAN.edit.includes(membership.role),
      canReview: REVIEW_ROLES.includes(membership.role),
    };
  });

/** One character with its identity history: every image made with it and its drift score. */
export const getCharacterHistory = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, characterId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, VIEW_ROLES);
    const character = await getOwned(entities, "Character", data.characterId, workspace.id);
    const checks = await entities.IdentityCheck.filter({ tenant_id: workspace.id, character_id: character.id }, "-created_date", 100);
    return { checks: await Promise.all(checks.map((c) => checkView(context, entities, c))) };
  });

/**
 * Make or change a character. Each reference image needs the member to confirm they have the rights to
 * it (recorded with the member's membership and when); a confirmation stays with the image while it remains a reference.
 */
export const saveCharacter = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({
    tenantId: id,
    character: z.object({
      id: id.optional(),
      name: z.string().trim().min(1).max(CHARACTER_LIMITS.name),
      appearance: z.string().max(CHARACTER_LIMITS.appearance).default(""),
      wardrobe: z.string().max(CHARACTER_LIMITS.wardrobe).default(""),
      expressions: z.string().max(CHARACTER_LIMITS.expressions).default(""),
      poses: z.string().max(CHARACTER_LIMITS.poses).default(""),
      personality: z.string().max(CHARACTER_LIMITS.personality).default(""),
      real_person: z.boolean().default(false),
      consent_record_id: id.nullable().default(null),
      voice_id: z.string().max(100).nullable().default(null),
    }),
    references: z.array(z.object({ asset_id: id, confirmRights: z.boolean().default(false) })).min(CHARACTER_LIMITS.minReferences).max(CHARACTER_LIMITS.references),
  }))
  .handler(async ({ data, context }) => {
    const { entities, workspace, membership } = await requireWorkspaceRole(context, data.tenantId, CAN.edit);
    const email = normalizeEmail(context.user.email);
    const before = data.character.id ? await getOwned(entities, "Character", data.character.id, workspace.id) : null;
    const fields = cleanCharacter(data.character);
    if (fields.real_person) {
      if (!fields.consent_record_id) throw invalid("A character based on a real person needs their consent record. Add it in Rights, then choose it here.");
      await getOwned(entities, "ConsentRecord", fields.consent_record_id, workspace.id);
    }
    let voice = {};
    if (fields.voice_id && fields.voice_id !== before?.voice_id) {
      const { voiceClient } = await import("@/lib/providers/elevenlabs-voice.server");
      const voices = await voiceClient().listVoices().catch(() => { throw new AccessError("The voice service didn't answer. Try again in a moment.", 503); });
      const v = voices.find((x) => x.id === fields.voice_id);
      if (!v) throw invalid("That voice isn't available. Choose another.");
      voice = { voice_name: v.name };
    } else if (!fields.voice_id) voice = { voice_name: null };

    const previous = new Map((before?.references ?? []).map((r) => [r.asset_id, r]));
    const now = new Date().toISOString();
    const references = [];
    for (const r of data.references) {
      if (references.some((x) => x.asset_id === r.asset_id)) continue;
      const asset = await getOwned(entities, "Asset", r.asset_id, workspace.id);
      if (asset.type !== "image" || asset.status !== "ready" || isEvidence(asset)) throw invalid(`"${asset.name}" can't be a reference; only ready images can.`);
      const kept = previous.get(r.asset_id);
      if (kept?.confirmed_at) references.push(kept);
      // Recorded by membership, not email, so deleting the member's account leaves no email behind; the
      // activity log names who saved it until then.
      else if (r.confirmRights) references.push({ asset_id: asset.id, confirmed_by: membership.id, confirmed_at: now });
      else throw invalid(`Confirm you have the rights to use "${asset.name}" as a reference for this character.`);
    }
    const record = { ...fields, ...voice, references, updated_by: email };
    const saved = before
      ? await entities.Character.update(before.id, record)
      : await entities.Character.create({ tenant_id: workspace.id, status: "active", created_by: email, ...record });
    await logActivity({ context, entities, tenantId: workspace.id, action: before ? "character.edit" : "character.create", target: { type: "character", id: saved.id, name: saved.name }, detail: { references: references.length, real_person: fields.real_person } });
    return { character: await characterView(context, entities, workspace, saved) };
  });

/** Archive a character (it can't be used until restored), or restore it. Its images and history stay. */
export const setCharacterArchived = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, characterId: id, archived: z.boolean() }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.edit);
    const character = await getOwned(entities, "Character", data.characterId, workspace.id);
    await entities.Character.update(character.id, { status: data.archived ? "archived" : "active", updated_by: normalizeEmail(context.user.email) });
    await logActivity({ context, entities, tenantId: workspace.id, action: data.archived ? "character.archive" : "character.restore", target: { type: "character", id: character.id, name: character.name }, detail: {} });
    return { ok: true };
  });

/** Approve or reject an image made with a character (manual approval, Section 23). */
export const reviewIdentityCheck = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, checkId: id, decision: z.enum(["approved", "rejected"]), note: z.string().max(300).default("") }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, REVIEW_ROLES);
    const check = await getOwned(entities, "IdentityCheck", data.checkId, workspace.id);
    if (check.state === "superseded") throw Object.assign(new AccessError("This image was replaced by a correction; review the one that replaced it.", 409), { code: "CONFLICT" });
    const updated = await entities.IdentityCheck.update(check.id, { state: data.decision, reviewed_by: normalizeEmail(context.user.email), reviewed_at: new Date().toISOString(), review_note: data.note.trim() });
    const character = await entities.Character.get(check.character_id).catch(() => null);
    await logActivity({ context, entities, tenantId: workspace.id, action: "character.review", target: { type: "character", id: check.character_id, name: character?.name ?? "a character" }, detail: { check: check.id, decision: data.decision, drift: check.drift ?? null } });
    return { check: await checkView(context, entities, updated) };
  });

/** A project's drift limit and corrections per image. */
export const updateIdentitySettings = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({
    tenantId: id, projectId: id,
    threshold: z.number().int().min(IDENTITY_BOUNDS.threshold[0]).max(IDENTITY_BOUNDS.threshold[1]),
    maxCorrections: z.number().int().min(IDENTITY_BOUNDS.maxCorrections[0]).max(IDENTITY_BOUNDS.maxCorrections[1]),
  }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.edit);
    const project = await getOwned(entities, "Project", data.projectId, workspace.id);
    const updated = await entities.Project.update(project.id, { identity_threshold: data.threshold, identity_max_corrections: data.maxCorrections });
    await logActivity({ context, entities, tenantId: workspace.id, action: "project.identity_settings", target: { type: "project", id: project.id, name: project.name }, detail: { threshold: data.threshold, max_corrections: data.maxCorrections } });
    return { settings: identitySettings(updated) };
  });
