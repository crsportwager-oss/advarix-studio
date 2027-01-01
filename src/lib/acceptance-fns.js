// Acceptance of published legal documents (legal framework, Phase 6). People accept the Terms of Service and
// read the Privacy Policy once they're published after counsel review, and again when counsel publishes a
// version that requires re-acceptance. Nothing here asks for analytics or marketing consent.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { readPublications } from "@/lib/acceptance.server";
import { requireUser } from "@/lib/auth-middleware";
import { readAll } from "@/lib/entity-pages.server";
import { ACCEPTANCE_KEYS, acceptanceDue } from "@/lib/legal-docs";
import { adminAudit, requireStaff } from "@/lib/staff.server";
import { AccessError, normalizeEmail, serviceEntities } from "@/lib/workspace.server";

const view = (a) => ({ id: a.id, context: a.context, documents: a.documents ?? [], accepted_at: a.accepted_at, purchase_kind: a.purchase_kind ?? null, tenant_id: a.tenant_id ?? null, terms_sha256: a.terms_sha256 ?? null });

/** What the signed-in person has accepted, and what they still need to. */
export const getMyAgreements = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .handler(async ({ context }) => {
    const email = normalizeEmail(context.user.email);
    const entities = serviceEntities(context);
    const [pubs, mine] = await Promise.all([readPublications(entities), entities.AgreementAcceptance.filter({ user_email: email }, "-accepted_at", 100)]);
    return { due: acceptanceDue(pubs, mine), history: mine.map(view) };
  });

/** Accepts the documents currently due, exactly as published (the versions the person saw). */
export const acceptAgreements = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ accepted: z.array(z.object({ key: z.enum(ACCEPTANCE_KEYS), version: z.number().int().min(1), sha256: z.string().length(64) })).min(1).max(ACCEPTANCE_KEYS.length) }))
  .handler(async ({ data, context }) => {
    const email = normalizeEmail(context.user.email);
    const entities = serviceEntities(context);
    const [pubs, mine] = await Promise.all([readPublications(entities), entities.AgreementAcceptance.filter({ user_email: email }, "-accepted_at", 100)]);
    const due = acceptanceDue(pubs, mine);
    const sent = new Map(data.accepted.map((a) => [a.key, a]));
    if (!due.length) return { ok: true, due: [] };
    if (due.some((d) => sent.get(d.key)?.version !== d.version || sent.get(d.key)?.sha256 !== d.sha256)) {
      throw new AccessError("A document was updated while you were reading. Please review the current version.", 409);
    }
    await entities.AgreementAcceptance.create({
      user_email: email, context: mine.length ? "reacceptance" : "signup", accepted_at: new Date().toISOString(),
      documents: due.map((d) => ({ key: d.key, version: d.version, sha256: d.sha256, publication_id: d.publication_id })),
    });
    return { ok: true, due: [] };
  });

/** Staff lookup of one person's records, for disputes. Administrators only; each lookup is logged. */
export const findAgreementAcceptances = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ email: z.string().trim().email().max(254) }))
  .handler(async ({ data, context }) => {
    const staff = await requireStaff(context, "admin.only");
    const email = normalizeEmail(data.email);
    const rows = (await readAll(staff.entities.AgreementAcceptance, { user_email: email }, "-accepted_at", 500)).items;
    await adminAudit(staff, "legal.acceptance_lookup", "AgreementAcceptance", { rows: rows.length });
    return { records: rows.map((a) => ({ ...view(a), checkout_id: a.checkout_id ?? null, purchase_ref: a.purchase_ref ?? null, terms_text: a.terms_text ?? null })) };
  });
