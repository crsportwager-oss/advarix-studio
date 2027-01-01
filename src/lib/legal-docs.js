// Legal documents, their review workflow and publication rules. Pure, tested directly
// (services/ledger/test/legalDocs.test.ts).
//
// Nothing here makes a document lawyer-approved: an administrator records counsel's decision, with the
// reviewer, firm, jurisdictions, date and evidence, for one exact version (identified by the SHA-256 of
// its text). Only that exact text can then be published. Studio and its AI features are not legal counsel.

/** Every document the legal review dashboard tracks. `route` is its public page, if it has one. */
export const LEGAL_DOCUMENTS = [
  { key: "privacy", title: "Privacy Policy", route: "/privacy", audience: "public" },
  { key: "terms", title: "Terms of Service", route: "/terms-of-service", audience: "public" },
  { key: "cookies", title: "Cookie Policy", route: "/cookie-policy", audience: "public" },
  { key: "refunds", title: "Refund and Cancellation Policy", route: "/refund-policy", audience: "public" },
  { key: "tax", title: "Tax Policy", route: "/tax-policy", audience: "public" },
  { key: "aup", title: "AI Services and Acceptable Use Policy", route: "/acceptable-use", audience: "public" },
  { key: "saas_agreement", title: "SaaS Subscription Agreement", route: null, audience: "contract" },
  { key: "dev_agreement", title: "Software Development Agreement", route: null, audience: "contract" },
  { key: "msa", title: "Master Services Agreement", route: null, audience: "contract" },
  { key: "nda", title: "Non-Disclosure Agreement", route: null, audience: "contract" },
  { key: "dpa", title: "Data Processing Agreement", route: null, audience: "contract" },
];
export const LEGAL_KEYS = LEGAL_DOCUMENTS.map((d) => d.key);
export const legalDocument = (key) => LEGAL_DOCUMENTS.find((d) => d.key === key) ?? null;
/** Documents people accept on first sign-in and when counsel publishes a version needing re-acceptance (Phase 6). */
export const ACCEPTANCE_KEYS = ["terms", "privacy"];
/** Documents a purchase is made under (Phase 7). */
export const PURCHASE_KEYS = ["terms", "refunds"];
/** Agreed to (terms) or acknowledged (privacy): a privacy policy informs, it isn't a contract. */
export const ACCEPT_VERB = { terms: "agree to", refunds: "agree to", privacy: "have read" };

/**
 * Which published documents the person still has to accept. Only counsel-approved publications count: text
 * that was never published through review (today's bundled privacy page) is never put to people to accept.
 * A document is due if they never accepted any version of it, or if the live version requires re-acceptance
 * and they accepted an older one.
 */
export function acceptanceDue(publications, acceptances) {
  const latest = {};
  for (const a of acceptances) for (const d of a.documents ?? []) latest[d.key] = Math.max(latest[d.key] ?? 0, Number(d.version) || 0);
  return ACCEPTANCE_KEYS.map((key) => publications.find((p) => p.document_key === key && p.counsel_approved))
    .filter(Boolean)
    .filter((p) => latest[p.document_key] == null || (p.requires_reacceptance && latest[p.document_key] < p.version))
    .map((p) => ({ key: p.document_key, title: p.title, version: p.version, sha256: p.sha256, publication_id: p.id, route: legalDocument(p.document_key)?.route ?? null, reaccept: latest[p.document_key] != null }));
}

/** The published versions a record should name, for the given keys. */
export const documentsFor = (publications, keys) => keys.map((key) => publications.find((p) => p.document_key === key && p.counsel_approved))
  .filter(Boolean).map((p) => ({ key: p.document_key, version: p.version, sha256: p.sha256, publication_id: p.id }));

export const LEGAL_STATUSES = ["draft", "internal_review", "awaiting_counsel", "changes_requested", "approved", "published", "superseded"];
export const STATUS_LABEL = {
  draft: "Draft",
  internal_review: "Internal review",
  awaiting_counsel: "Awaiting lawyer review",
  changes_requested: "Lawyer changes requested",
  approved: "Approved by counsel",
  published: "Published",
  superseded: "Superseded",
};

/** Who wrote a version's text. Shown on every version, so an AI draft is never mistaken for counsel's text. */
export const LEGAL_ORIGINS = ["ai_draft", "internal", "counsel"];
export const ORIGIN_LABEL = {
  ai_draft: "AI-generated draft (not legal advice)",
  internal: "Written or edited internally",
  counsel: "Text supplied by counsel",
};

/**
 * Status changes an administrator can make directly. Approval, changes requested and publication have
 * their own actions with extra checks (recordCounselDecision, publishBlockers); superseded is set only
 * when a newer version is published.
 */
const MOVES = {
  draft: ["internal_review"],
  internal_review: ["draft", "awaiting_counsel"],
  awaiting_counsel: ["internal_review"], // withdraw from counsel before they answer
};
export const canMove = (from, to) => Boolean(MOVES[from]?.includes(to));
/** Only a draft's text can change. Anything later is fixed, so a review always refers to the text it saw. */
export const isEditable = (version) => version?.status === "draft";

export const MAX_LEGAL_BODY = 200_000;

/** The text as stored and hashed: Unix newlines, no trailing spaces on lines, one final newline. */
export const normalizeBody = (body) => `${String(body ?? "").replace(/\r\n?/g, "\n").split("\n").map((l) => l.replace(/[ \t]+$/, "")).join("\n").trim()}\n`;

export async function sha256Text(text) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(text)));
  return [...new Uint8Array(digest)].map((x) => x.toString(16).padStart(2, "0")).join("");
}

/**
 * What's missing before counsel's approval can be recorded, as messages; [] when complete. Evidence is
 * a file (counsel's sign-off letter or email) or, at least, a note of where it's kept.
 */
export function approvalProblems(decision) {
  const p = [];
  if (!String(decision?.reviewer_name ?? "").trim()) p.push("Enter the lawyer who reviewed it.");
  if (!String(decision?.law_firm ?? "").trim()) p.push("Enter the lawyer's firm.");
  if (!decision?.jurisdictions?.length) p.push("Enter at least one jurisdiction they reviewed it for.");
  if (!decision?.reviewed_at) p.push("Enter the date of their decision.");
  if (decision?.outcome === "approved" && !decision?.evidence_file_uri && String(decision?.evidence_note ?? "").trim().length < 10) {
    p.push("Attach counsel's written approval, or say where it's kept.");
  }
  if (decision?.outcome === "changes_requested" && !String(decision?.requested_revisions ?? "").trim()) p.push("Enter the changes counsel asked for.");
  return p;
}

/**
 * Why this version can't be published, as messages; [] when it can. `review` is counsel's approval for
 * it; `currentHash` is the SHA-256 of the version's text now. The text must be exactly what was approved.
 */
export function publishBlockers(version, review, currentHash) {
  const doc = legalDocument(version?.document_key);
  if (!doc) return ["Unknown document."];
  if (version.status !== "approved") return [`Only a version approved by counsel can be published. This one is "${STATUS_LABEL[version.status] ?? version.status}".`];
  if (!review || review.outcome !== "approved" || review.version_id !== version.id) return ["No approval by counsel is recorded for this version."];
  if (!currentHash || review.approved_sha256 !== currentHash || version.sha256 !== currentHash) return ["This text isn't exactly the text counsel approved. Start a new version and send it for review."];
  return [];
}

/** The dashboard's one-line state for a document, from its versions and what's live. */
export function documentState({ versions = [], publication = null, fallbackLive = false }) {
  const latest = [...versions].sort((a, b) => b.version - a.version)[0] ?? null;
  const live = publication
    ? { kind: publication.counsel_approved ? "approved" : "unreviewed", version: publication.version }
    : fallbackLive ? { kind: "unreviewed", version: null } : { kind: "none", version: null };
  return { latest, live };
}

/** The next version number for a document. */
export const nextVersionNumber = (versions) => Math.max(0, ...versions.map((v) => Number(v.version) || 0)) + 1;

/** Status history entry, kept on the version for its audit trail. */
export const historyEntry = (status, email, note = "") => ({ status, at: new Date().toISOString(), by: String(email ?? "").slice(0, 254), ...(note ? { note: String(note).slice(0, 500) } : {}) });
