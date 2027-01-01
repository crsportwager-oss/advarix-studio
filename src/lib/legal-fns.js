// Legal review dashboard (Phase 5): versions, counsel's decisions and publication. Administrators only,
// except getPublishedLegal, which reads published text with the visitor's own (possibly anonymous) client:
// LegalPublication is the one entity anyone may read, and it holds only published text.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireUser } from "@/lib/auth-middleware";
import { adminAudit, requireStaff } from "@/lib/staff.server";
import { AccessError } from "@/lib/workspace.server";
import {
  LEGAL_DOCUMENTS, LEGAL_KEYS, MAX_LEGAL_BODY, approvalProblems, canMove, documentState, historyEntry, isEditable,
  legalDocument, nextVersionNumber, normalizeBody, publishBlockers, sha256Text,
} from "@/lib/legal-docs";
import { LEGAL_DRAFTS, LIVE_FALLBACK } from "@/lib/legal-drafts";
import { cleanFileName, detectFileType, sha256Hex } from "@/lib/file-types";

const key = z.enum(LEGAL_KEYS);
const id = z.string().min(1).max(64);
const EVIDENCE_MAX_BYTES = 10 * 1024 * 1024;

const getVersion = async (entities, versionId) => {
  const v = await entities.LegalVersion.get(versionId).catch(() => null);
  if (!v) throw new AccessError("That version doesn't exist.", 404);
  return v;
};
const versionsOf = (entities, documentKey) => entities.LegalVersion.filter({ document_key: documentKey }, "-version", 200);
const publicationOf = async (entities, documentKey) => (await entities.LegalPublication.filter({ document_key: documentKey }, "-published_at", 1))[0] ?? null;
const summary = (v) => v && { id: v.id, version: v.version, status: v.status, origin: v.origin, sha256: v.sha256, created_date: v.created_date, created_by_email: v.created_by_email, based_on_version: v.based_on_version ?? null, notes: v.notes ?? "" };

/** Every document with its latest version and what's live. */
export const listLegalDocuments = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .handler(async ({ context }) => {
    const { entities } = await requireStaff(context, "admin.only");
    const [versions, pubs] = await Promise.all([entities.LegalVersion.list("-version", 1000), entities.LegalPublication.list("-published_at", 100)]);
    return {
      documents: LEGAL_DOCUMENTS.map((d) => {
        const mine = versions.filter((v) => v.document_key === d.key);
        const publication = pubs.find((p) => p.document_key === d.key) ?? null;
        const { latest, live } = documentState({ versions: mine, publication, fallbackLive: Boolean(LIVE_FALLBACK[d.key]) });
        return { ...d, latest: summary(latest), live, versions: mine.length, hasDraft: Boolean(LEGAL_DRAFTS[d.key]) };
      }),
    };
  });

/** One document: every version (with text), every review, and what's live. */
export const getLegalDocument = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .validator(z.object({ key }))
  .handler(async ({ data, context }) => {
    const { entities } = await requireStaff(context, "admin.only");
    const [versions, reviews, publication] = await Promise.all([
      versionsOf(entities, data.key),
      entities.LegalReview.filter({ document_key: data.key }, "-created_date", 200),
      publicationOf(entities, data.key),
    ]);
    const { live } = documentState({ versions, publication, fallbackLive: Boolean(LIVE_FALLBACK[data.key]) });
    return {
      document: legalDocument(data.key),
      live,
      publication: publication && { version: publication.version, version_id: publication.version_id, counsel_approved: publication.counsel_approved, published_at: publication.published_at, effective_date: publication.effective_date ?? null, requires_reacceptance: Boolean(publication.requires_reacceptance) },
      versions: versions.map((v) => ({ ...summary(v), title: v.title, body: v.body, history: v.history ?? [] })),
      reviews: reviews.map((r) => ({ ...r, evidence_file_uri: undefined, has_evidence_file: Boolean(r.evidence_file_uri) })),
      starterDraft: Boolean(LEGAL_DRAFTS[data.key]),
    };
  });

/** A new draft: from the built-in starter draft, a copy of an earlier version, or pasted text. */
export const createLegalVersion = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({
    key,
    source: z.enum(["starter", "copy", "paste"]),
    fromVersionId: id.optional(),
    body: z.string().max(MAX_LEGAL_BODY).optional(),
    origin: z.enum(["internal", "counsel"]).optional(),
    notes: z.string().max(2000).optional(),
  }))
  .handler(async ({ data, context }) => {
    const staff = await requireStaff(context, "admin.only");
    const { entities } = staff;
    const existing = await versionsOf(entities, data.key);
    let body;
    let origin;
    let basedOn = null;
    if (data.source === "starter") {
      const starter = LEGAL_DRAFTS[data.key];
      if (!starter) throw new AccessError("There's no starter draft for this document. Paste the text instead.", 400);
      ({ body, origin } = starter);
    } else if (data.source === "copy") {
      const from = await getVersion(entities, data.fromVersionId ?? "");
      if (from.document_key !== data.key) throw new AccessError("That version belongs to another document.", 400);
      body = from.body;
      origin = from.origin;
      basedOn = from.version;
    } else {
      body = data.body ?? "";
      origin = data.origin ?? "internal";
    }
    body = normalizeBody(body);
    if (body.trim().length < 20) throw new AccessError("The text is too short.", 400);
    const version = nextVersionNumber(existing);
    const created = await entities.LegalVersion.create({
      document_key: data.key, version, title: legalDocument(data.key).title, body, sha256: await sha256Text(body), origin,
      status: "draft", notes: data.notes ?? "", based_on_version: basedOn, created_by_email: staff.email,
      history: [historyEntry("draft", staff.email, data.source === "copy" ? `Copied from version ${basedOn}` : data.source === "starter" ? "Starter draft" : "")],
    });
    await adminAudit(staff, "legal.version_create", `${legalDocument(data.key).title} v${version}`, { origin, source: data.source });
    return { versionId: created.id, version };
  });

/** Edit a draft's text. Only drafts can change. */
export const updateLegalDraft = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ versionId: id, body: z.string().max(MAX_LEGAL_BODY), notes: z.string().max(2000).optional(), origin: z.enum(["ai_draft", "internal", "counsel"]).optional() }))
  .handler(async ({ data, context }) => {
    const staff = await requireStaff(context, "admin.only");
    const v = await getVersion(staff.entities, data.versionId);
    if (!isEditable(v)) throw new AccessError("Only a draft can be edited. Start a new version from this one instead.", 409);
    const body = normalizeBody(data.body);
    if (body.trim().length < 20) throw new AccessError("The text is too short.", 400);
    const sha256 = await sha256Text(body);
    // Editing an AI draft makes it an internal text: it has now been written or checked by a person.
    const origin = data.origin ?? (v.origin === "ai_draft" && sha256 !== v.sha256 ? "internal" : v.origin);
    await staff.entities.LegalVersion.update(v.id, { body, sha256, origin, notes: data.notes ?? v.notes ?? "" });
    await adminAudit(staff, "legal.draft_edit", `${v.title} v${v.version}`, { changed: sha256 !== v.sha256 });
    return { sha256 };
  });

/** Draft ⇄ internal review ⇄ awaiting counsel. Sending to counsel opens a review record. */
export const moveLegalVersion = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({
    versionId: id,
    to: z.enum(["draft", "internal_review", "awaiting_counsel"]),
    note: z.string().max(500).optional(),
    reviewer_name: z.string().max(120).optional(),
    law_firm: z.string().max(160).optional(),
    jurisdictions: z.array(z.string().min(1).max(60)).max(20).optional(),
  }))
  .handler(async ({ data, context }) => {
    const staff = await requireStaff(context, "admin.only");
    const { entities } = staff;
    const v = await getVersion(entities, data.versionId);
    if (!canMove(v.status, data.to)) throw new AccessError(`A version that is "${v.status}" can't move to "${data.to}".`, 409);
    if (data.to === "awaiting_counsel") {
      // Someone else may have changed the text since it was loaded; review what's stored now.
      const sha = await sha256Text(v.body);
      await entities.LegalReview.create({
        document_key: v.document_key, version_id: v.id, version: v.version, reviewed_sha256: sha, outcome: "pending",
        reviewer_name: data.reviewer_name ?? "", law_firm: data.law_firm ?? "", jurisdictions: data.jurisdictions ?? [],
        submitted_at: new Date().toISOString(), recorded_by_email: staff.email,
      });
    }
    if (v.status === "awaiting_counsel") {
      for (const r of await entities.LegalReview.filter({ version_id: v.id, outcome: "pending" }, "-created_date", 10)) {
        await entities.LegalReview.update(r.id, { outcome: "withdrawn", recorded_by_email: staff.email });
      }
    }
    await entities.LegalVersion.update(v.id, { status: data.to, history: [...(v.history ?? []), historyEntry(data.to, staff.email, data.note)] });
    await adminAudit(staff, "legal.status", `${v.title} v${v.version}`, { from: v.status, to: data.to });
    return { status: data.to };
  });

const formText = (form, name, max) => {
  const v = form.get(name);
  return typeof v === "string" ? v.slice(0, max) : "";
};

/**
 * Records counsel's decision on a version awaiting review, with evidence. Approval fixes the exact text
 * (its SHA-256). Changes requested marks the version and starts a new draft copied from it, so the
 * reviewed text is kept unchanged.
 */
export const recordCounselDecision = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator((form) => {
    if (!(form instanceof FormData)) throw new Error("Expected a form.");
    const file = form.get("evidence");
    return {
      ...z.object({
        versionId: id,
        outcome: z.enum(["approved", "changes_requested"]),
        reviewer_name: z.string().max(120),
        law_firm: z.string().max(160),
        jurisdictions: z.array(z.string().min(1).max(60)).max(20),
        reviewed_at: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).or(z.literal("")),
        comments: z.string().max(10_000),
        requested_revisions: z.string().max(20_000),
        evidence_note: z.string().max(1000),
        confirm: z.literal("yes", { error: "Confirm that counsel made this decision on this exact version." }),
      }).parse({
        versionId: formText(form, "versionId", 64),
        outcome: formText(form, "outcome", 40),
        reviewer_name: formText(form, "reviewer_name", 120).trim(),
        law_firm: formText(form, "law_firm", 160).trim(),
        jurisdictions: formText(form, "jurisdictions", 1300).split(/[,\n]/).map((s) => s.trim()).filter(Boolean).slice(0, 20),
        reviewed_at: formText(form, "reviewed_at", 10),
        comments: formText(form, "comments", 10_000),
        requested_revisions: formText(form, "requested_revisions", 20_000),
        evidence_note: formText(form, "evidence_note", 1000),
        confirm: formText(form, "confirm", 3),
      }),
      file: file instanceof File && file.size > 0 ? file : null,
    };
  })
  .handler(async ({ data, context }) => {
    const staff = await requireStaff(context, "admin.only");
    const { entities } = staff;
    const v = await getVersion(entities, data.versionId);
    if (v.status !== "awaiting_counsel") throw new AccessError("Only a version awaiting lawyer review can have counsel's decision recorded.", 409);
    const [pending] = await entities.LegalReview.filter({ version_id: v.id, outcome: "pending" }, "-created_date", 1);
    if (!pending) throw new AccessError("This version has no open review. Send it to counsel again.", 409);
    const currentSha = await sha256Text(v.body);
    if (currentSha !== pending.reviewed_sha256 || currentSha !== v.sha256) throw new AccessError("The text changed after it was sent to counsel. Send it for review again.", 409);

    let evidence = {};
    if (data.file) {
      if (data.file.size > EVIDENCE_MAX_BYTES) throw new AccessError("The evidence file is larger than 10 MB.", 413);
      const buffer = await data.file.arrayBuffer();
      const kind = detectFileType(new Uint8Array(buffer, 0, Math.min(64, buffer.byteLength)), { allowDocuments: true });
      if (!kind || !["application/pdf", "image/png", "image/jpeg", "image/webp"].includes(kind.mime)) throw new AccessError("Evidence must be a PDF or an image (PNG, JPEG or WebP).", 415);
      const stored = new File([buffer], `legal-${(await sha256Hex(buffer)).slice(0, 16)}.${kind.ext}`, { type: kind.mime });
      const { file_uri } = await context.getBase44().asServiceRole.integrations.Core.UploadPrivateFile({ file: stored });
      evidence = { evidence_file_uri: file_uri, evidence_file_name: cleanFileName(data.file.name) };
    }
    const decision = { ...data, ...evidence };
    const problems = approvalProblems(decision);
    if (problems.length) throw new AccessError(problems.join(" "), 400);

    const approved = data.outcome === "approved";
    await entities.LegalReview.update(pending.id, {
      outcome: data.outcome, reviewer_name: data.reviewer_name, law_firm: data.law_firm, jurisdictions: data.jurisdictions,
      reviewed_at: data.reviewed_at, comments: data.comments, requested_revisions: data.requested_revisions,
      evidence_note: data.evidence_note, ...evidence, recorded_by_email: staff.email,
      ...(approved ? { approved_sha256: currentSha, approval_date: data.reviewed_at } : {}),
    });
    await entities.LegalVersion.update(v.id, { status: approved ? "approved" : "changes_requested", history: [...(v.history ?? []), historyEntry(approved ? "approved" : "changes_requested", staff.email, `${data.reviewer_name}, ${data.law_firm}`)] });
    let newDraft = null;
    if (!approved) {
      const version = nextVersionNumber(await versionsOf(entities, v.document_key));
      const copy = await entities.LegalVersion.create({
        document_key: v.document_key, version, title: v.title, body: v.body, sha256: v.sha256, origin: v.origin, status: "draft",
        notes: "Counsel asked for changes: see the review on the previous version.", based_on_version: v.version, created_by_email: staff.email,
        history: [historyEntry("draft", staff.email, `Changes requested on version ${v.version}`)],
      });
      newDraft = { versionId: copy.id, version };
    }
    await adminAudit(staff, approved ? "legal.counsel_approved" : "legal.counsel_changes", `${v.title} v${v.version}`, { reviewer: data.reviewer_name, firm: data.law_firm, jurisdictions: data.jurisdictions, sha256: currentSha, evidence_file: Boolean(evidence.evidence_file_uri) });
    return { outcome: data.outcome, newDraft };
  });

/** A short-lived link to counsel's written decision. */
export const legalEvidenceLink = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ reviewId: id }))
  .handler(async ({ data, context }) => {
    const { entities } = await requireStaff(context, "admin.only");
    const r = await entities.LegalReview.get(data.reviewId).catch(() => null);
    if (!r?.evidence_file_uri) throw new AccessError("No evidence file is attached.", 404);
    const { signed_url } = await context.getBase44().asServiceRole.integrations.Core.CreateFileSignedUrl({ file_uri: r.evidence_file_uri, expires_in: 300 });
    return { url: signed_url };
  });

/** Publishes an approved version: only the exact text counsel approved. Never automatic. */
export const publishLegalVersion = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ versionId: id, effective_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), requires_reacceptance: z.boolean() }))
  .handler(async ({ data, context }) => {
    const staff = await requireStaff(context, "admin.only");
    const { entities } = staff;
    const v = await getVersion(entities, data.versionId);
    const doc = legalDocument(v.document_key);
    if (!doc?.route) throw new AccessError("This document is a contract template: it isn't published as a page. Its approved version is what you send to customers.", 400);
    const [review] = await entities.LegalReview.filter({ version_id: v.id, outcome: "approved" }, "-created_date", 1);
    const blockers = publishBlockers(v, review, await sha256Text(v.body));
    if (blockers.length) throw new AccessError(blockers.join(" "), 409);

    const previous = await publicationOf(entities, v.document_key);
    const row = {
      document_key: v.document_key, version_id: v.id, version: v.version, title: v.title, body: v.body, sha256: v.sha256,
      counsel_approved: true, counsel_review_id: review.id, effective_date: data.effective_date, requires_reacceptance: data.requires_reacceptance,
      published_at: new Date().toISOString(),
    };
    if (previous) await entities.LegalPublication.update(previous.id, row);
    else await entities.LegalPublication.create(row);
    await entities.LegalVersion.update(v.id, { status: "published", history: [...(v.history ?? []), historyEntry("published", staff.email, `Effective ${data.effective_date}`)] });
    if (previous?.version_id && previous.version_id !== v.id) {
      const old = await entities.LegalVersion.get(previous.version_id).catch(() => null);
      if (old && old.status === "published") await entities.LegalVersion.update(old.id, { status: "superseded", history: [...(old.history ?? []), historyEntry("superseded", staff.email, `Replaced by version ${v.version}`)] });
    }
    await adminAudit(staff, "legal.publish", `${v.title} v${v.version}`, { effective_date: data.effective_date, requires_reacceptance: data.requires_reacceptance, sha256: v.sha256 });
    return { published: true };
  });

/**
 * The published text of a public legal page, or null. Reads with the visitor's own client (often
 * anonymous): no service role, since LegalPublication is readable by anyone. If that read fails, the page
 * falls back to the text bundled with the app for the documents already live before the review process
 * (the privacy policy), and otherwise says it isn't published.
 */
export const getPublishedLegal = createServerFn({ method: "GET" })
  .validator(z.object({ key }))
  .handler(async ({ data, context }) => {
    const doc = legalDocument(data.key);
    let row = null;
    try {
      [row] = await context.getBase44().entities.LegalPublication.filter({ document_key: data.key }, "-published_at", 1);
    } catch (error) {
      console.error("legal publication read failed", data.key, error?.status ?? "");
    }
    if (row) return { key: data.key, title: doc.title, body: row.body, version: row.version, effective_date: row.effective_date ?? null, counsel_approved: Boolean(row.counsel_approved), source: "published" };
    const fallback = LIVE_FALLBACK[data.key];
    if (fallback) return { key: data.key, title: doc.title, body: fallback, version: null, effective_date: null, counsel_approved: false, source: "bundled" };
    return { key: data.key, title: doc.title, body: null, version: null, effective_date: null, counsel_approved: false, source: "none" };
  });

/** Which public legal pages are live, for footers and links. Same visitor-client read as above. */
export const listPublishedLegal = createServerFn({ method: "GET" }).handler(async ({ context }) => {
  let rows = [];
  try {
    rows = await context.getBase44().entities.LegalPublication.list("-published_at", 50);
  } catch (error) {
    console.error("legal publication list failed", error?.status ?? "");
  }
  const live = new Set([...rows.map((r) => r.document_key), ...Object.keys(LIVE_FALLBACK)]);
  return { pages: LEGAL_DOCUMENTS.filter((d) => d.route && live.has(d.key)).map((d) => ({ key: d.key, title: d.title, route: d.route })) };
});
