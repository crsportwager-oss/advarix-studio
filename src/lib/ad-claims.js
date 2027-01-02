// Advertising studio (Section 25): claim and testimonial rules for ad copy. Pure, so the Ads tab shows the
// same flags live that the server applies before any export or send.
//
// - Every factual claim (price, performance, ranking, rating, health, financial) must be supported: it's the
//   exact text of an approved claim linked to the ad (approved with evidence), or a price that matches the
//   linked product's price. Anything else is flagged, and blocks export until a brand approver has reviewed
//   it when approving the ad.
// - Testimonials are never made up: a customer quote, review, rating or "what customers say" must be the
//   exact words of a real testimonial recorded with evidence and the customer's permission, linked to the ad.
// - A UGC-style ad made with AI-generated people is labelled as AI-generated, and never carries a real
//   customer's testimonial (that would present a synthetic person as the customer).
import { claimProblem } from "./influencer-rules.js";

export const AD_STYLES = {
  social: "Social ad",
  display: "Display ad",
  commercial: "Product commercial",
  ugc: "UGC-style",
  demo: "Demonstration",
};

export const CLAIM_CATEGORIES = {
  price: "price",
  performance: "performance",
  ranking: "ranking",
  rating: "rating",
  health: "health",
  financial: "financial",
};

// Each pattern finds a phrase that states a fact someone could check.
const CLAIM_PATTERNS = [
  ["price", /(?:[$€£]\s?\d[\d,]*(?:\.\d{1,2})?|\b\d[\d,]*(?:\.\d{1,2})?\s?(?:dollars|CAD|USD)\b|\b\d{1,3}\s?%\s?off\b|\bhalf[- ]price\b|\bsave\s+(?:up\s+to\s+)?[$€£]?\d+|\b(?:lowest|cheapest|best)\s+price\b|\bfree\s+(?:shipping|delivery|trial|gift)\b|\bbuy\s+one,?\s+get\s+one\b)/i],
  ["rating", /(?:★{2,}|\b[1-5](?:\.\d)?\s?(?:\/\s?5\s?)?stars?\b|\brated\s+[1-5](?:\.\d)?\b|\b\d[\d,]*\+?\s+(?:five[- ]star\s+)?reviews\b)/i],
  ["ranking", /(?:#1\b|\bnumber\s+one\b|\bno\.\s?1\b|\bbest[- ]sell(?:ing|er)\b|\bthe\s+best\b|\bleading\b|\btop[- ]rated\b|\baward[- ]winning\b|\bmost\s+(?:popular|trusted|loved)\b|\bworld'?s\s+(?:first|best)\b|\bonly\s+\w+\s+(?:that|which|with)\b)/i],
  ["performance", /(?:\b\d+(?:\.\d+)?\s?%(?!\s?off)|\b\d+x\b|\bclinically\b|\bproven\b|\b(?:lab|dermatologist|doctor)[- ]tested\b|\blasts?\s+(?:up\s+to\s+)?\d+|\bin\s+(?:just\s+)?\d+\s+(?:minutes|hours|days|weeks)\b|\b(?:twice|three times)\s+as\b|\blong[- ]lasting\b|\bwaterproof\b)/i],
  ["health", /\b(?:cures?|heals?|treats?|prevents?|relieves?|reverses?|eczema|acne|psoriasis|hair\s+loss|regrows?|weight\s+loss|lose\s+\d+|detox(?:es|ifies)?|immun(?:e|ity)|anti[- ]?aging|hypoallergenic|non[- ]toxic|(?:certified\s+)?organic|all[- ]natural|chemical[- ]free|FDA|Health\s+Canada|dermatologist[- ]recommended|doctor[- ]recommended|vegan)\b/i],
  ["financial", /\b(?:earn\s+(?:\$|up\s+to|money|cash|\d)|income|returns?\s+of|profit|interest\s+rate|APR|risk[- ]free|get\s+rich|passive\s+income|guaranteed\s+(?:returns?|income|results?)|money[- ]back\s+guarantee|pays?\s+for\s+itself)\b/i],
];

// Signs that copy presents a customer's words or reviews.
const TESTIMONIAL_PATTERNS = [
  /["“][^"”]{3,}\b(?:I|I'm|I've|my|me)\b[^"”]*["”]/i, // a quoted first-person statement
  /["”]\s*[—–-]\s*\p{Lu}[\p{L}.]+/u, // a quote followed by an attribution
  /\b(?:testimonials?|customer\s+reviews?|what\s+(?:our\s+)?customers\s+(?:are\s+)?say(?:ing)?|real\s+(?:customers|people|reviews)|verified\s+(?:buyer|purchase|customer)|our\s+customers\s+love)\b/i,
  /\b(?:says|said)\s+\p{Lu}\p{L}+(?:\s+\p{Lu}\.?)?,?\s+(?:a\s+)?(?:customer|mom|mother|client|user|buyer)\b/u,
];

const sentences = (text) => String(text ?? "").split(/(?<=[.!?])\s+|\n+/).map((s) => s.trim()).filter(Boolean);
const remove = (text, parts) => parts.reduce((t, p) => (p ? t.split(p).join(" ") : t), String(text ?? ""));
const money = (s) => {
  const m = String(s).replace(/,/g, "").match(/\d+(?:\.\d{1,2})?/);
  return m ? Number(m[0]) : null;
};

/** The ad's text fields joined, in the order they're read. */
export const adText = (ad) => ["headline", "long_headline", "primary_text", "description"].map((f) => String(ad?.[f] ?? "").trim()).filter(Boolean).join("\n");

/**
 * The factual claims in some text that aren't supported, as [{ category, phrase, sentence }]. Text inside a
 * linked approved claim is supported; so is a price equal to the linked product's price.
 */
export function findClaims(text, { claims = [], product = null } = {}) {
  const rest = remove(text, claims.map((c) => c?.claim_text));
  const found = [];
  for (const sentence of sentences(rest)) {
    for (const [category, re] of CLAIM_PATTERNS) {
      const g = new RegExp(re.source, re.flags.includes("g") ? re.flags : `${re.flags}g`);
      for (const m of sentence.matchAll(g)) {
        const phrase = m[0].trim();
        if (category === "price" && product?.price != null && /\d/.test(phrase) && money(phrase) === Number(product.price) && !/%|half|save|lowest|cheapest|best/i.test(phrase)) continue;
        if (!found.some((f) => f.phrase.toLowerCase() === phrase.toLowerCase() && f.sentence === sentence)) found.push({ category, phrase, sentence });
      }
    }
  }
  return found;
}

/** Testimonial-like text not covered by a linked real testimonial: [{ phrase, sentence }]. */
export function findTestimonials(text, testimonials = []) {
  // Whole "quote — attribution" forms first, so nothing half-removed is left to look like a new quote.
  const forms = (t) => (t?.quote ? [...["“”", '""'].flatMap(([o, c]) => ["—", "–", "-"].map((dash) => `${o}${t.quote}${c} ${dash} ${t.attribution}`)), `“${t.quote}”`, `"${t.quote}"`, t.quote, t.attribution] : []);
  const rest = remove(text, testimonials.flatMap(forms));
  const found = [];
  for (const re of TESTIMONIAL_PATTERNS) {
    const m = rest.match(re);
    if (m && !found.some((f) => f.phrase === m[0].trim())) found.push({ phrase: m[0].trim() });
  }
  return found;
}

/** A recorded testimonial usable in ads: real words, evidence, the customer's permission, not withdrawn. */
export function testimonialProblem(t) {
  if (!t) return "That testimonial isn't recorded in this workspace.";
  if (t.status === "withdrawn") return `${t.attribution || "The customer"} withdrew permission to use their testimonial.`;
  if (!t.evidence_asset_id) return `The testimonial from ${t.attribution || "this customer"} has no evidence attached.`;
  if (!t.permission_confirmed_by) return `Confirm ${t.attribution || "the customer"} gave permission to use their testimonial in ads.`;
  return null;
}

/** Does the text carry a plain AI-generated label? */
export const hasAiLabel = (text) => /\bAI[- ](?:generated|created|made)\b|\bmade with AI\b|\bcreated with AI\b|\bartificial intelligence\b|\bdigitally (?:created|generated)\b|\bsynthetic (?:person|people|actor|actors|model|models)\b/i.test(String(text ?? ""));
export const AI_LABEL = "AI-generated people shown.";

/** A stable fingerprint of what an approver approved: any change to copy, files, links or evidence changes it. */
export function adFingerprint(ad) {
  const parts = [
    ad.name, (ad.platforms ?? []).slice().sort().join(","), ad.primary_text, ad.headline, ad.long_headline, ad.description, ad.business_name,
    ad.cta, ad.destination_url, (ad.asset_ids ?? []).join(","), ad.style ?? "social", ad.product_id ?? "",
    (ad.claim_ids ?? []).slice().sort().join(","), (ad.testimonial_ids ?? []).slice().sort().join(","),
  ].map((s) => String(s ?? "").trim());
  // FNV-1a over the joined parts, twice with different seeds, as 16 hex characters.
  const h = (seed) => {
    let x = seed >>> 0;
    for (const ch of parts.join("\u241f")) {
      x ^= ch.codePointAt(0);
      x = Math.imul(x, 16777619) >>> 0;
    }
    return x.toString(16).padStart(8, "0");
  };
  return h(2166136261) + h(33554467);
}

/**
 * Claim, testimonial, label and approval problems for an ad, as { errors, warnings, flagged }.
 * @param {object} ad
 * @param {object} e
 * @param {object[]} e.claims            the linked approved claims (null where missing)
 * @param {object[]} e.testimonials      the linked testimonials (null where missing)
 * @param {object|null} e.product        the linked product
 * @param {string|null} e.brandId        the project's brand kit
 * @param {boolean} e.generated          whether any chosen creative is AI-generated
 * @param {boolean} e.checkApproval      whether a current brand approval is required (every export and send)
 */
export function adEvidenceProblems(ad, { claims = [], testimonials = [], product = null, brandId = null, generated = false, checkApproval = true } = {}, now = Date.now()) {
  const errors = [];
  const warnings = [];
  const text = adText(ad);
  const okClaims = [];
  for (const c of claims) {
    const p = claimProblem(c, now);
    if (p) errors.push({ field: "claims", message: p });
    else if (brandId && c.brand_id !== brandId) errors.push({ field: "claims", message: `"${c.claim_text}" is approved for a different brand.` });
    else {
      okClaims.push(c);
      if (!text.includes(c.claim_text)) warnings.push({ field: "claims", message: `The linked claim "${c.claim_text}" isn't in the copy word for word, so it doesn't support anything.` });
    }
  }
  const okTestimonials = [];
  for (const t of testimonials) {
    const p = testimonialProblem(t);
    if (p) errors.push({ field: "testimonials", message: p });
    else okTestimonials.push(t);
  }

  const unsupported = findClaims(text, { claims: okClaims, product });
  const reviewed = new Set((checkApproval && ad.approval?.fingerprint === adFingerprint(ad) ? ad.approval.reviewed_claims ?? [] : []).map((s) => s.toLowerCase()));
  const flagged = [];
  for (const c of unsupported) {
    if (reviewed.has(c.phrase.toLowerCase())) warnings.push({ field: "claims", message: `"${c.phrase}" (${c.category} claim) has no linked evidence; the approver reviewed it.` });
    else {
      flagged.push(c);
      errors.push({ field: "claims", code: "CLAIM_UNSUPPORTED", message: `"${c.phrase}" is a ${c.category} claim with no evidence linked. Link an approved claim with these exact words, or have a brand approver review it.` });
    }
  }
  for (const t of findTestimonials(text, okTestimonials)) {
    errors.push({ field: "testimonials", code: "TESTIMONIAL_UNSUPPORTED", message: `"${t.phrase}" reads as a customer testimonial or review. Studio never makes those up: record the real testimonial (with evidence and the customer's permission) in Products, link it, and use its exact words.` });
  }

  if (ad.style === "ugc" && generated) {
    if (!hasAiLabel(text)) errors.push({ field: "copy", code: "DISCLOSURE_REQUIRED", message: `This UGC-style ad uses AI-generated images or video, so the copy must say so, for example "${AI_LABEL}"` });
    if (okTestimonials.length) errors.push({ field: "testimonials", code: "TESTIMONIAL_UNSUPPORTED", message: "A UGC-style ad with AI-generated people can't carry a real customer's testimonial: it would present a synthetic person as that customer. Use real footage of the customer, or remove the testimonial." });
  }

  if (checkApproval) {
    if (!ad.approval?.at) errors.push({ field: "approval", code: "APPROVAL_REQUIRED", message: "A brand approver needs to approve this ad before it's exported or sent." });
    else if (ad.approval.fingerprint !== adFingerprint(ad)) errors.push({ field: "approval", code: "APPROVAL_REQUIRED", message: "The ad changed after it was approved. A brand approver needs to approve this version." });
  }
  return { errors, warnings, flagged };
}

// ── requests to the AI copywriter ──

const NUMBER_WORDS = { one: 1, a: 1, an: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, few: 3, several: 3, some: 2 };

/**
 * Does a writing request ask for testimonials or reviews, and how many? Returns null, or { count } where
 * count is null when no number was given.
 */
export function testimonialRequest(instructions) {
  const text = String(instructions ?? "").toLowerCase();
  const m = text.match(/\b(?:(\d+|one|a|an|two|three|four|five|six|seven|eight|nine|ten|few|several|some)\s+)?(?:(?:real|customer|client|user|fake|made[- ]up|short|glowing|5[- ]star|five[- ]star)\s+)*(?:testimonials?|reviews?|quotes?\s+from\s+(?:customers|clients|users)|customer\s+quotes?|endorsements?)\b/);
  if (!m) return null;
  const n = m[1] ? (/^\d+$/.test(m[1]) ? Number(m[1]) : NUMBER_WORDS[m[1]]) : null;
  return { count: n ?? null };
}

/**
 * Refuse, or route to the member, a request for testimonials that weren't supplied. Returns a problem, or
 * null when the request can go ahead (no testimonials asked for, or enough real ones chosen).
 */
export function testimonialRequestProblem(instructions, supplied = 0) {
  const req = testimonialRequest(instructions);
  if (!req) return null;
  if (supplied === 0) {
    return { code: "TESTIMONIALS_REQUIRED", message: "Studio doesn't write testimonials or reviews: they have to be a real customer's words. Record the real testimonials in Products (with evidence and each customer's permission), choose them here, and Studio will use their exact words." };
  }
  if (req.count && req.count > supplied) {
    return { code: "TESTIMONIALS_REQUIRED", message: `You asked for ${req.count} testimonials but chose ${supplied}. Studio only uses real testimonials, so record ${req.count - supplied} more in Products, or ask for ${supplied}.` };
  }
  return null;
}
