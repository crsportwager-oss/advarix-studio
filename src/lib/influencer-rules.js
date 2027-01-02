// Virtual influencers (Section 24): rules shared by the server and the browser.
//
// A virtual influencer is an original digital ambassador built on a character (Section 23): the character
// holds the face, wardrobe and voice; the influencer adds a persona, products it may feature and a content
// calendar. Four rules run through everything here:
// - A character based on a real person needs that person's recorded consent, or nothing can be made or
//   approved with it (characterProblems, Section 23).
// - Influencer content always says it's AI-generated: a label at the start of every caption and metadata in
//   every exported image. The label's wording can change; it can't be switched off.
// - Product posts need the product owner's authorization, use only the brand's approved claims (each backed
//   by evidence, Section 25), and can't have the influencer claim personal experience of the product.
// - The calendar plans posts. Studio never publishes them; an approved post is exported and posted by the
//   account owner (Section 26).
import { findBannedTerms } from "./brand-check.js";
import { contentSafetyProblems } from "./content-safety.js";

export const INFLUENCER_LIMITS = {
  name: 60,
  bio: 600,
  lifestyle: 400,
  pillars: 6,
  pillar: 40,
  label: 150,
  products: 20,
  productName: 80,
  ownerName: 80,
  posts: 200,
  brief: 400,
  caption: 2000,
  claimsPerPost: 3,
  imagesPerPost: 4,
  claimText: 300,
  claimEvidence: 5,
};

export const PLATFORMS = { instagram: "Instagram", tiktok: "TikTok", youtube: "YouTube", facebook: "Facebook", x: "X", linkedin: "LinkedIn" };
export const POST_KINDS = { lifestyle: "Lifestyle", product: "Product" };
export const POST_STATES = { draft: "Draft", approved: "Approved, ready to post" };

export const CALENDAR_NOTE = "Studio plans posts; it never posts them. Export an approved post and post it from the account yourself, or have the account owner do it.";

/** The default disclosure, at the start of every caption. */
export const defaultLabel = (name) => `AI-generated: ${name || "this account"} is a virtual influencer, not a real person.`;

/** A disclosure label must plainly say the content is AI-generated or virtual. */
export function labelProblem(label) {
  const text = String(label ?? "").trim();
  if (!text) return "The disclosure label can't be empty: influencer content always says it's AI-generated.";
  if (text.length > INFLUENCER_LIMITS.label) return `Keep the disclosure label under ${INFLUENCER_LIMITS.label} characters.`;
  if (!/\bAI\b|artificial intelligence|computer[- ]generated|digitally (created|generated)|virtual (influencer|creator|person|character)/i.test(text)) {
    return "The disclosure label must say plainly that the influencer is AI-generated or virtual, for example \"AI-generated\".";
  }
  return null;
}

const isoDay = (d) => /^\d{4}-\d{2}-\d{2}$/.test(String(d ?? "")) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`));
const trim = (s, n) => String(s ?? "").trim().slice(0, n);

/** The influencer's editable fields, trimmed and bounded. */
export function cleanInfluencer(p) {
  const pillars = [];
  for (const x of p.content_pillars ?? []) {
    const t = trim(x, INFLUENCER_LIMITS.pillar);
    if (t && !pillars.some((y) => y.toLowerCase() === t.toLowerCase())) pillars.push(t);
  }
  return {
    name: trim(p.name, INFLUENCER_LIMITS.name),
    character_id: p.character_id,
    project_id: p.project_id,
    bio: trim(p.bio, INFLUENCER_LIMITS.bio),
    lifestyle: trim(p.lifestyle, INFLUENCER_LIMITS.lifestyle),
    content_pillars: pillars.slice(0, INFLUENCER_LIMITS.pillars),
    disclosure_label: trim(p.disclosure_label, INFLUENCER_LIMITS.label) || defaultLabel(trim(p.name, INFLUENCER_LIMITS.name)),
  };
}

/** A calendar post's editable fields, trimmed and bounded. */
export function cleanPost(p) {
  const kind = Object.hasOwn(POST_KINDS, p.kind) ? p.kind : "lifestyle";
  return {
    date: isoDay(p.date) ? p.date : null,
    platform: Object.hasOwn(PLATFORMS, p.platform) ? p.platform : "instagram",
    kind,
    brief: trim(p.brief, INFLUENCER_LIMITS.brief),
    caption: trim(p.caption, INFLUENCER_LIMITS.caption),
    product_id: kind === "product" ? (p.product_id || null) : null,
    claim_ids: kind === "product" ? [...new Set(p.claim_ids ?? [])].slice(0, INFLUENCER_LIMITS.claimsPerPost) : [],
    asset_ids: [...new Set(p.asset_ids ?? [])].slice(0, INFLUENCER_LIMITS.imagesPerPost),
  };
}

/** Did an edit change what was approved? Then the post goes back to draft. */
export function postChanged(before, after) {
  return ["date", "platform", "kind", "brief", "caption", "product_id"].some((k) => (before?.[k] ?? null) !== (after?.[k] ?? null))
    || JSON.stringify(before?.claim_ids ?? []) !== JSON.stringify(after?.claim_ids ?? [])
    || JSON.stringify(before?.asset_ids ?? []) !== JSON.stringify(after?.asset_ids ?? []);
}

/** Posts in date order (undated last), grouped by month: [{ month: "2027-01", label, posts }]. */
export function calendarMonths(posts) {
  const sorted = [...(posts ?? [])].sort((a, b) => (a.date ?? "9999").localeCompare(b.date ?? "9999") || String(a.id).localeCompare(String(b.id)));
  const months = [];
  for (const p of sorted) {
    const month = p.date ? p.date.slice(0, 7) : "undated";
    let m = months.at(-1);
    if (!m || m.month !== month) {
      const label = p.date ? new Date(`${month}-01T00:00:00Z`).toLocaleDateString("en-CA", { month: "long", year: "numeric", timeZone: "UTC" }) : "No date yet";
      months.push((m = { month, label, posts: [] }));
    }
    m.posts.push(p);
  }
  return months;
}

// ── claims and endorsements ──

/** An approved claim usable today: approved, with evidence, not expired. */
export function claimProblem(claim, now = Date.now()) {
  if (!claim) return "That claim isn't one of the brand's approved claims.";
  if (!claim.approved_by) return `"${claim.claim_text}" hasn't been approved.`;
  if (!(claim.evidence_asset_ids ?? []).length) return `"${claim.claim_text}" has no evidence attached.`;
  if (claim.expires_at && Date.parse(claim.expires_at) <= now) return `"${claim.claim_text}" has expired and needs approving again.`;
  return null;
}

// A virtual influencer has never used anything, so first-person experience of a product is a fabricated
// endorsement. So is saying someone else recommends it, unless that's an approved claim with evidence.
const EXPERIENCE = [
  /\bI(?:'ve| have|'m| am)?\s+(?:been\s+)?(?:us(?:e|ed|ing)|tr(?:y|ied|ying)|test(?:ed|ing)?|swear by|can'?t live without|rely on|drink(?:ing)?|eat(?:ing)?)\b/i,
  /\bI\s+(?:love|adore)\s+(?:this|it|these|using|how)\b/i,
  /\bmy\s+(?:skin|hair|results?|routine|body|face|scalp|glow|curls|edges)\b/i,
  /\b(?:changed|transformed|saved)\s+my\b/i,
  /\b(?:it|this|they)\s+(?:worked|works|work)\s+(?:for|on)\s+me\b/i,
  /\bI\s+(?:noticed|saw|got|had|felt)\s+(?:(?:a|real|huge|big|amazing|great|visible|noticeable)\s+){0,3}(?:results?|difference|change)\b/i,
  /\bfor\s+(?:\d+|a few|two|three|several)\s+(?:days|weeks|months|years)\s+now\b/i,
];
const THIRD_PARTY = /\b(?:recommended|endorsed|approved|trusted|loved|used)\s+by\s+\w+|\b(?:doctor|dermatologist|derm|expert|celebrity|nurse|stylist)[- ](?:recommended|approved|tested)\b|\bas seen (?:on|in)\b/i;
// Words that make a product claim; they're fine inside an approved claim, not in free text.
const CLAIM_WORDS = /\b(?:clinically|proven|guarantee[ds]?|cures?|heals?|prevents?|eliminates?|removes?|reduces?|boosts?|repairs?|regrows?|whitens?|lightens?|number one|best[- ]selling|the best)\b|\b\d+(?:\.\d+)?\s*%|\b\d+x\b|#1\b/i;

/** Remove the approved claims' exact words from the caption before checking what's left. */
const withoutClaims = (text, claims) => (claims ?? []).reduce((t, c) => (c?.claim_text ? t.split(c.claim_text).join(" ") : t), String(text ?? ""));

/** Fabricated-endorsement and unsupported-claim problems in a product post's caption. */
export function endorsementProblems(caption, claims = []) {
  const text = withoutClaims(caption, claims);
  const problems = [];
  const exp = EXPERIENCE.map((re) => text.match(re)).find(Boolean);
  if (exp) problems.push({ code: "FABRICATED_ENDORSEMENT", message: `"${exp[0].trim()}" has the influencer claim personal experience of the product. A virtual influencer hasn't used it, so that would be a fabricated endorsement; describe the product instead.` });
  const third = text.match(THIRD_PARTY);
  if (third) problems.push({ code: "FABRICATED_ENDORSEMENT", message: `"${third[0].trim()}" says someone endorses the product. Only use that if it's one of the brand's approved claims, with evidence.` });
  const claim = text.match(CLAIM_WORDS);
  if (claim) problems.push({ code: "CLAIM_UNSUPPORTED", message: `"${claim[0].trim()}" reads as a product claim. Use the brand's approved claims for anything the product does, word for word.` });
  return problems;
}

// ── products ──

/** Problems with a product the influencer may feature: its brand, and the owner's authorization. */
export function productProblems({ product, brand, evidence }, now = Date.now()) {
  if (!product) return [{ code: "PRODUCT_UNAUTHORIZED", message: "Choose a product the influencer is authorized to feature." }];
  const problems = [];
  if (!brand) problems.push({ code: "PRODUCT_UNAUTHORIZED", message: `${product.name} needs a brand kit, where its approved claims are kept.` });
  if (!product.authorized_by || !product.authorized_at) problems.push({ code: "PRODUCT_UNAUTHORIZED", message: `Confirm that ${product.owner_name || "the product's owner"} has authorized this influencer to feature ${product.name}.` });
  if (product.relationship === "partner" && !(evidence && evidence.status === "ready")) problems.push({ code: "PRODUCT_UNAUTHORIZED", message: `Attach ${product.owner_name || "the owner"}'s written authorization for ${product.name}.` });
  if (product.expires_at && Date.parse(product.expires_at) <= now) problems.push({ code: "PRODUCT_UNAUTHORIZED", message: `The authorization to feature ${product.name} has expired.` });
  return problems;
}

// ── captions ──

/** The first line of every caption: the AI disclosure, and for product posts, that it's an ad. */
export function disclosureLine(influencer, product, brand) {
  const label = String(influencer?.disclosure_label ?? "").trim() || defaultLabel(influencer?.name);
  if (!product) return label;
  const who = product.relationship === "partner" ? (product.owner_name || brand?.name || "the brand") : (brand?.name || product.owner_name || "us");
  return `Ad · Paid partnership with ${who}. ${label}`;
}

/** The caption as exported: disclosure first, where it can't be cut off, then the caption. */
export function captionWithDisclosure(influencer, post, product = null, brand = null) {
  const caption = String(post?.caption ?? "").trim();
  return caption ? `${disclosureLine(influencer, product, brand)}\n\n${caption}` : disclosureLine(influencer, product, brand);
}

// ── readiness ──

/** What an image must be to go in a post: made with this influencer's character and passed (or approved) in its identity check. */
export function imageProblem(asset, check, characterId) {
  if (!asset || asset.status !== "ready" || asset.type !== "image") return "An image in this post is missing or isn't ready.";
  if (asset.provenance?.character_id !== characterId) return `${asset.name} wasn't made with this influencer's character.`;
  if (!check || check.state === "unscored" || check.state === "review") return `${asset.name} needs its identity review in Characters first.`;
  if (check.state === "rejected" || check.state === "superseded") return `${asset.name} was rejected or replaced in its identity check; choose another image.`;
  return null;
}

/**
 * Everything that stops a post being approved or exported, as { code, message }.
 * @param {object} p
 * @param {object} p.influencer
 * @param {object} p.post
 * @param {{ code: string, message: string }[]} p.characterProblems   from characterProblems (rights, consent, archived)
 * @param {object|null} p.product, p.brand, p.evidence               the post's product, its brand kit and the authorization document
 * @param {object[]} p.claims                                        the post's chosen claims (null where not found)
 * @param {{ asset: object|null, check: object|null }[]} p.images
 * @param {boolean} p.characterMissing
 */
export function postProblems({ influencer, post, characterProblems = [], characterMissing = false, product = null, brand = null, evidence = null, claims = [], images = [] }, now = Date.now()) {
  const problems = [];
  if (influencer.status === "archived") problems.push({ code: "ARCHIVED", message: `${influencer.name} is archived.` });
  if (characterMissing) problems.push({ code: "CHARACTER_MISSING", message: "This influencer's character was deleted." });
  problems.push(...characterProblems);
  const label = labelProblem(influencer.disclosure_label);
  if (label) problems.push({ code: "DISCLOSURE_REQUIRED", message: label });
  if (!post.date) problems.push({ code: "VALIDATION_FAILED", message: "Give the post a date." });
  if (!post.caption?.trim()) problems.push({ code: "VALIDATION_FAILED", message: "Write the post's caption." });
  if (!images.length) problems.push({ code: "VALIDATION_FAILED", message: "Add at least one image made with the influencer's character." });
  for (const { asset, check } of images) {
    const p = imageProblem(asset, check, influencer.character_id);
    if (p) problems.push({ code: "IDENTITY_REVIEW", message: p });
  }
  if (post.kind === "product") {
    problems.push(...productProblems({ product, brand, evidence }, now));
    for (const c of claims) {
      const p = claimProblem(c, now);
      if (p) problems.push({ code: "CLAIM_UNSUPPORTED", message: p });
      else if (brand && c.brand_id !== brand.id) problems.push({ code: "CLAIM_UNSUPPORTED", message: `"${c.claim_text}" is approved for a different brand.` });
    }
    problems.push(...endorsementProblems(post.caption, claims.filter(Boolean)));
  }
  const texts = [post.caption, post.brief];
  problems.push(...contentSafetyProblems({ texts, realPerson: false }));
  const banned = findBannedTerms(texts, brand?.banned_terms);
  if (banned.length) problems.push({ code: "BRAND_BANNED_TERM", message: `The brand kit bans: ${banned.join(", ")}.` });
  return problems;
}
