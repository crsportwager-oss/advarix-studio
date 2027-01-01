// Server-only helpers for acceptance records (legal framework, Phases 6 and 7).
import { documentsFor, PURCHASE_KEYS, sha256Text } from "@/lib/legal-docs";
import { termsText } from "@/lib/checkout-terms";

/** Publications made through counsel review, newest first. Empty if none or unreadable. */
export async function readPublications(entities) {
  try {
    return (await entities.LegalPublication.list("-published_at", 50)).filter((p) => p.counsel_approved);
  } catch {
    return [];
  }
}

/** Keys of the purchase documents that are published. */
export const publishedPurchaseKeys = (pubs) => PURCHASE_KEYS.filter((k) => pubs.some((p) => p.document_key === k));

/** The terms with their hash, as the server builds them. */
export async function hashedTerms(terms) {
  return { ...terms, sha256: await sha256Text(termsText(terms)) };
}

/** Records a purchase's acceptance. Never blocks the purchase if the record fails: it's logged instead. */
export async function recordPurchaseAcceptance(entities, { email, tenantId, kind, ref, checkoutId, terms, pubs }) {
  try {
    await entities.AgreementAcceptance.create({
      user_email: email, context: "purchase", documents: documentsFor(pubs, PURCHASE_KEYS), tenant_id: tenantId, purchase_kind: kind, purchase_ref: ref,
      checkout_id: checkoutId, terms_text: termsText(terms), terms_sha256: terms.sha256, accepted_at: new Date().toISOString(),
    });
  } catch (error) {
    console.error("acceptance record failed", kind, String(error?.message ?? "").slice(0, 120));
  }
}
