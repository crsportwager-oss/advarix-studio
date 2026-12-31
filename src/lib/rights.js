// Rules for consent and licences (Section 44). Pure functions, shared by the screens and the
// server, and used later by the job flow to block generation (CONSENT_REQUIRED, RIGHTS_UNVERIFIED).

export const CONSENT_USES = {
  advertising: "Advertising and paid ads",
  social_media: "Social media posts",
  website: "Website and e-commerce",
  ai_likeness: "AI-generated images or video of their likeness",
  ai_voice: "AI-generated speech in their voice (voice cloning)",
  dubbing: "Dubbing and translation in their voice",
  virtual_influencer: "A virtual influencer based on them",
  internal: "Internal use only",
};

const DAY = 24 * 3600 * 1000;
const time = (v) => (v ? Date.parse(v) : NaN);

/** "withdrawn", "expired", "not_started" or "active". */
export function consentStatus(record, now = Date.now()) {
  if (!record) return "missing";
  if (record.withdrawn_at && time(record.withdrawn_at) <= now) return "withdrawn";
  if (record.expires_at && time(record.expires_at) <= now) return "expired";
  if (record.granted_at && time(record.granted_at) > now) return "not_started";
  return "active";
}

/** Days until a date, rounded down; null without a date. */
export const daysUntil = (iso, now = Date.now()) => (iso ? Math.floor((time(iso) - now) / DAY) : null);

/**
 * May this consent record be used for `use` (a CONSENT_USES key) of `kind` ("likeness" or "voice")?
 * Returns { ok: true } or { ok: false, code: "CONSENT_REQUIRED", reason }.
 */
export function checkConsent(record, { use, kind }, now = Date.now()) {
  const fail = (reason) => ({ ok: false, code: "CONSENT_REQUIRED", reason });
  const status = consentStatus(record, now);
  if (status === "missing") return fail("No consent is recorded for this person.");
  if (status === "withdrawn") return fail(`${record.subject_name} has withdrawn consent.`);
  if (status === "expired") return fail(`${record.subject_name}'s consent expired.`);
  if (status === "not_started") return fail(`${record.subject_name}'s consent hasn't started yet.`);
  if (!record.evidence_asset_id) return fail("The signed consent document is missing.");
  if (kind && record.scope !== "both" && record.scope !== kind) return fail(`${record.subject_name} consented to their ${record.scope} only, not their ${kind}.`);
  if (use && !(record.permitted_uses ?? []).includes(use)) return fail(`${record.subject_name} didn't consent to: ${CONSENT_USES[use] ?? use}.`);
  return { ok: true };
}

/** "expired", "expiring" (within 30 days) or "active". */
export function licenceStatus(licence, now = Date.now()) {
  if (!licence) return "missing";
  if (licence.expires_at && time(licence.expires_at) <= now) return "expired";
  if (licence.expires_at && time(licence.expires_at) - now <= 30 * DAY) return "expiring";
  return "active";
}

/**
 * May this asset be published commercially? Uploads need a licence that allows commercial use and
 * hasn't expired. Returns { ok: true, attribution } or { ok: false, code: "RIGHTS_UNVERIFIED", reason }.
 */
export function checkCommercialUse(asset, licence, now = Date.now()) {
  const fail = (reason) => ({ ok: false, code: "RIGHTS_UNVERIFIED", reason });
  if (!asset?.licence_id || !licence) return fail("No licence is recorded for this asset.");
  if (licence.id && licence.id !== asset.licence_id) return fail("The licence doesn't match this asset.");
  if (licenceStatus(licence, now) === "expired") return fail("The licence for this asset has expired.");
  if (!licence.commercial_use) return fail("The licence doesn't allow commercial use.");
  return { ok: true, attribution: licence.attribution_required ? licence.attribution_text || "Attribution required" : null };
}
