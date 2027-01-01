// Competitor comparison (pricing v2.1, Section 29). Pure, tested directly.
// Staff enter competitors' public prices by hand, or from sources whose terms allow it. Studio never
// changes its own prices from these figures: it suggests reviews, and staff approve or dismiss each one.

const DAY = 86_400_000;

export const COMPETITOR_RULES = {
  staleDays: 90, // figures older than this need checking again
  compareDays: 180, // figures older than this aren't compared at all
  minComparable: 2, // need at least this many comparable plans to suggest anything
  band: [0.5, 2], // a competitor plan is comparable if its monthly price is within this range of ours
  high: 1.25, // ours more than 25% above the median: suggest a review
  low: 0.75, // ours more than 25% below the median: there may be room to raise it
};

/** The platforms the pricing document names, added on request with their home pages only. */
export const DOCUMENT_COMPETITORS = [
  { name: "OpenArt", website: "https://openart.ai" },
  { name: "Runway", website: "https://runwayml.com" },
  { name: "Kling AI", website: "https://klingai.com" },
  { name: "Leonardo AI", website: "https://leonardo.ai" },
  { name: "Midjourney", website: "https://midjourney.com" },
];

export function median(values) {
  const v = values.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!v.length) return null;
  const mid = Math.floor(v.length / 2);
  return v.length % 2 ? v[mid] : (v[mid - 1] + v[mid]) / 2;
}

/** Problems with a competitor an admin is saving; empty when valid. */
export function checkCompetitor(c) {
  const problems = [];
  if (!String(c.name ?? "").trim()) problems.push("Give the platform a name.");
  for (const [label, url] of [["website", c.website], ["source", c.source_url]]) {
    if (url && !/^https:\/\/[^\s]+$/.test(url)) problems.push(`The ${label} address must start with https://.`);
  }
  const priced = (c.plans ?? []).some((p) => p.monthly_usd != null || p.yearly_usd != null);
  if (priced && !c.source_url) problems.push("Add the page the prices came from.");
  if (priced && !c.collection_method) problems.push("Say how the prices were collected: by hand, or from a source whose terms allow it.");
  for (const p of c.plans ?? []) {
    if (!String(p.name ?? "").trim()) problems.push("Give every plan a name.");
    for (const k of ["monthly_usd", "yearly_usd", "credits_per_month", "images_per_month"]) {
      if (p[k] != null && !(Number.isFinite(p[k]) && p[k] >= 0 && p[k] <= 1_000_000)) problems.push(`${p.name || "A plan"}: ${k.replace(/_/g, " ")} must be a number from 0 to 1,000,000.`);
    }
  }
  return [...new Set(problems)];
}

/** How old a competitor's figures are: "fresh", "stale" (check again) or "unverified" (never checked). */
export function freshness(c, now = Date.now()) {
  if (!c.verified_at) return "unverified";
  return now - Date.parse(c.verified_at) > COMPETITOR_RULES.staleDays * DAY ? "stale" : "fresh";
}

/**
 * Suggestions for staff to approve or dismiss. Nothing here changes a price.
 * @param {object[]} competitors  active Competitor records
 * @param {object[]} plans        Studio's plans on sale: { id, name, monthly_price, included_credits }
 * @param {number|null} imageCredits credits Studio charges per standard image, for images per dollar
 */
export function recommendations({ competitors = [], plans = [], imageCredits = null, now = Date.now() }) {
  const r = COMPETITOR_RULES;
  const out = [];
  for (const c of competitors) {
    const f = freshness(c, now);
    if (f !== "fresh" && (c.plans ?? []).length) {
      out.push({ key: `check:${c.id}:${c.verified_at ?? "never"}`, kind: "check", competitorId: c.id, text: f === "unverified" ? `${c.name}'s prices have never been checked against their source.` : `${c.name}'s prices were last checked more than ${r.staleDays} days ago. Check them again before relying on them.` });
    }
  }
  const usable = competitors.filter((c) => c.verified_at && now - Date.parse(c.verified_at) <= r.compareDays * DAY);
  const offers = usable.flatMap((c) => (c.plans ?? []).filter((p) => p.monthly_usd > 0).map((p) => ({ ...p, competitor: c.name })));
  for (const plan of plans.filter((p) => p.monthly_price > 0)) {
    const ours = plan.monthly_price;
    const comparable = offers.filter((o) => o.monthly_usd >= ours * r.band[0] && o.monthly_usd <= ours * r.band[1]);
    if (comparable.length < r.minComparable) continue;
    const mid = median(comparable.map((o) => o.monthly_usd));
    const basis = `${comparable.length} comparable plans (${[...new Set(comparable.map((o) => o.competitor))].join(", ")})`;
    const version = `${plan.id}:${ours}:${mid.toFixed(2)}`;
    if (ours > mid * r.high) {
      out.push({ key: `price-high:${version}`, kind: "price", planId: plan.id, text: `${plan.name} at $${ours.toFixed(2)} a month is ${Math.round((ours / mid - 1) * 100)}% above the median of ${basis}, $${mid.toFixed(2)}. Consider more credits or a lower price.` });
    } else if (ours < mid * r.low) {
      out.push({ key: `price-low:${version}`, kind: "price", planId: plan.id, text: `${plan.name} at $${ours.toFixed(2)} a month is ${Math.round((1 - ours / mid) * 100)}% below the median of ${basis}, $${mid.toFixed(2)}. There may be room to raise it.` });
    }
    // Images per dollar, where competitors state an image allowance.
    if (imageCredits > 0 && plan.included_credits > 0) {
      const withImages = comparable.filter((o) => o.images_per_month > 0);
      if (withImages.length >= r.minComparable) {
        const oursPerDollar = Math.floor(plan.included_credits / imageCredits) / ours;
        const midPerDollar = median(withImages.map((o) => o.images_per_month / o.monthly_usd));
        if (oursPerDollar < midPerDollar * r.low) {
          out.push({ key: `images-low:${version}:${imageCredits}`, kind: "value", planId: plan.id, text: `${plan.name} gives about ${oursPerDollar.toFixed(1)} images per dollar; comparable plans give a median of ${midPerDollar.toFixed(1)}. Consider more credits or a lower image price.` });
        }
      }
    }
  }
  return out;
}
