// Ad builder rules (no provider calls, no credits): each platform's text limits and creative shapes,
// and the checks an ad must pass before its ad sheet can be downloaded. Pure, so the screen shows the
// same checks live that the server applies on export.
//
// Figures from the platforms' own help pages (January 2027); re-check them there when a platform changes:
// - Meta Ads Guide: primary text 125 and headline 40 characters before text may be cut off (longer is
//   allowed, so these are warnings; the description has no confirmed figure, so none is shown); Feed 1:1 or 4:5, Stories and Reels 9:16; 3% ratio tolerance.
// - Google Ads, responsive display ads: headline 30, long headline 90, description 90 characters;
//   landscape 1.91:1 (at least 600×314) and square 1:1 (at least 300×300) images, 5120 KB each, within
//   ±1% of the shape (Google's API definitions, ResponsiveDisplayAdInfo).
// - TikTok Ads, video ads: ad text up to 100 characters, no emoji; 9:16 video at least 540×960,
//   5 to 60 seconds, with sound.
import { adEvidenceProblems } from "@/lib/ad-claims";
import { findBannedTerms } from "@/lib/brand-check";
import { checkCommercialUse, checkConsent } from "@/lib/rights";
import { contentSafetyProblems } from "@/lib/content-safety";

export const AD_LIMITS = { MAX_ADS: 100, MAX_CREATIVES: 10, NAME: 80, PRIMARY: 2000, HEADLINE: 255, LONG_HEADLINE: 255, DESCRIPTION: 255, BUSINESS: 60, URL: 2000 };

export const CTAS = {
  learn_more: "Learn more",
  shop_now: "Shop now",
  sign_up: "Sign up",
  book_now: "Book now",
  contact_us: "Contact us",
  get_offer: "Get offer",
  download: "Download",
};

const TOLERANCE = 0.03;
const SHAPES = {
  square: { label: "Square 1:1", ratio: 1 },
  vertical45: { label: "Vertical 4:5", ratio: 4 / 5 },
  vertical916: { label: "Vertical 9:16", ratio: 9 / 16 },
  landscape191: { label: "Landscape 1.91:1", ratio: 1.91 },
};

export const AD_PLATFORMS = {
  meta: {
    label: "Meta (Facebook and Instagram)",
    short: "Meta",
    fields: {
      primary_text: { label: "Primary text", advise: 125, required: true },
      headline: { label: "Headline", advise: 40, required: true },
      description: { label: "Description" },
    },
    placements: [
      { id: "feed", label: "Feed", shapes: ["square", "vertical45"], types: ["image", "video"] },
      { id: "stories", label: "Stories and Reels", shapes: ["vertical916"], types: ["image", "video"] },
    ],
    needsAll: false,
  },
  google: {
    label: "Google Ads (responsive display)",
    short: "Google Ads",
    fields: {
      headline: { label: "Headline", max: 30, required: true },
      long_headline: { label: "Long headline", max: 90, required: true },
      description: { label: "Description", max: 90, required: true },
      business_name: { label: "Business name", max: 25, required: true },
    },
    placements: [
      { id: "landscape", label: "Landscape image", shapes: ["landscape191"], types: ["image"], min: [600, 314], maxBytes: 5120 * 1024, tolerance: 0.01 },
      { id: "square", label: "Square image", shapes: ["square"], types: ["image"], min: [300, 300], maxBytes: 5120 * 1024, tolerance: 0.01 },
    ],
    // Google needs at least one landscape and one square image.
    needsAll: true,
  },
  tiktok: {
    label: "TikTok",
    short: "TikTok",
    fields: {
      primary_text: { label: "Ad text", max: 100, required: true, noEmoji: true },
    },
    placements: [
      { id: "in_feed", label: "In-feed video", shapes: ["vertical916"], types: ["video"], min: [540, 960], seconds: [5, 60] },
    ],
    needsAll: false,
  },
};

export const AD_FIELDS = {
  primary_text: "Primary text",
  headline: "Headline",
  long_headline: "Long headline",
  description: "Description",
  business_name: "Business name",
};

// Editable export presets (Section 25): staff can update a platform's limits from Admin › Ad presets when the
// platform changes its published specs, without a release. Only these numbers can be changed; each
// override is bounded so a typo can't switch a check off.
export const PRESET_BOUNDS = { chars: [1, 5000], px: [1, 10000], mb: [1, 4096], seconds: [1, 3600], tolerance: [0, 0.1] };
const inRange = (v, [lo, hi]) => (typeof v === "number" && Number.isFinite(v) && v >= lo && v <= hi ? v : undefined);

/** Clean a preset override: { fields: { f: { max, advise } }, placements: { id: { min, seconds, maxMb, tolerance } }, source, checked_at }. */
export function cleanPreset(platformId, raw) {
  const base = AD_PLATFORMS[platformId];
  if (!base || !raw || typeof raw !== "object") return null;
  const fields = {};
  for (const f of Object.keys(base.fields)) {
    const r = raw.fields?.[f];
    if (!r) continue;
    const max = inRange(r.max, PRESET_BOUNDS.chars), advise = inRange(r.advise, PRESET_BOUNDS.chars);
    if (max !== undefined || advise !== undefined) fields[f] = { ...(max !== undefined ? { max } : {}), ...(advise !== undefined ? { advise } : {}) };
  }
  const placements = {};
  for (const pl of base.placements) {
    const r = raw.placements?.[pl.id];
    if (!r) continue;
    const out = {};
    if (Array.isArray(r.min) && r.min.length === 2 && r.min.every((n) => inRange(n, PRESET_BOUNDS.px) !== undefined)) out.min = [r.min[0], r.min[1]];
    if (Array.isArray(r.seconds) && r.seconds.length === 2 && r.seconds.every((n) => inRange(n, PRESET_BOUNDS.seconds) !== undefined) && r.seconds[0] <= r.seconds[1]) out.seconds = [r.seconds[0], r.seconds[1]];
    if (inRange(r.maxMb, PRESET_BOUNDS.mb) !== undefined) out.maxMb = r.maxMb;
    if (inRange(r.tolerance, PRESET_BOUNDS.tolerance) !== undefined) out.tolerance = r.tolerance;
    if (Object.keys(out).length) placements[pl.id] = out;
  }
  const source = typeof raw.source === "string" && /^https:\/\//.test(raw.source) ? raw.source.slice(0, 500) : null;
  const checked_at = typeof raw.checked_at === "string" && !Number.isNaN(Date.parse(raw.checked_at)) ? raw.checked_at : null;
  return { fields, placements, source, checked_at };
}

/** A platform's spec with any saved preset applied on top of the built-in figures. */
export function platformSpec(platformId, presets = {}) {
  const base = AD_PLATFORMS[platformId];
  const o = cleanPreset(platformId, presets?.[platformId]);
  if (!o) return base;
  return {
    ...base,
    fields: Object.fromEntries(Object.entries(base.fields).map(([f, r]) => [f, { ...r, ...(o.fields[f] ?? {}) }])),
    placements: base.placements.map((pl) => {
      const x = o.placements[pl.id] ?? {};
      return { ...pl, ...(x.min ? { min: x.min } : {}), ...(x.seconds ? { seconds: x.seconds } : {}), ...(x.maxMb ? { maxBytes: x.maxMb * 1024 * 1024 } : {}), ...(x.tolerance !== undefined ? { tolerance: x.tolerance } : {}) };
    }),
    preset: { source: o.source, checked_at: o.checked_at },
  };
}

const EMOJI = /\p{Extended_Pictographic}/u;
const len = (s) => [...String(s ?? "").trim()].length;

/** Which shape an asset is, within the tolerance; null when it's none of them or has no size. */
export function shapeOf(asset, tolerance = TOLERANCE) {
  const w = Number(asset?.width), h = Number(asset?.height);
  if (!(w > 0 && h > 0)) return null;
  const r = w / h;
  return Object.keys(SHAPES).find((k) => Math.abs(r / SHAPES[k].ratio - 1) <= tolerance) ?? null;
}
export const shapeLabel = (k) => SHAPES[k]?.label ?? "another shape";
const p = (t) => `within ${Math.round((t ?? TOLERANCE) * 100)}%`;

/** Why an asset doesn't fit a placement, or null when it fits. */
export function placementProblem(asset, placement) {
  if (!placement.types.includes(asset.type)) return placement.types.length === 1 ? `needs ${placement.types[0] === "image" ? "an image" : "a video"}` : "needs an image or video";
  const shape = shapeOf(asset, placement.tolerance);
  if (!shape) {
    if (!asset.width) return "its size isn't known";
    // Close to a shape, but outside this platform's stricter tolerance.
    const near = shapeOf(asset);
    return near && placement.shapes.includes(near) ? `isn't exactly ${shapeLabel(near)} (${p(placement.tolerance)} allowed)` : "isn't a shape this placement takes";
  }
  if (!placement.shapes.includes(shape)) return `is ${shapeLabel(shape)}, needs ${placement.shapes.map(shapeLabel).join(" or ")}`;
  if (placement.min && (asset.width < placement.min[0] || asset.height < placement.min[1])) return `is ${asset.width}×${asset.height}, needs at least ${placement.min[0]}×${placement.min[1]}`;
  if (placement.maxBytes && asset.size_bytes > placement.maxBytes) return `is over ${Math.round(placement.maxBytes / 1024 / 1024)} MB`;
  if (placement.seconds) {
    const s = Number(asset.duration_seconds);
    if (!(s > 0)) return "its length isn't known";
    if (s < placement.seconds[0] || s > placement.seconds[1]) return `is ${Math.round(s)} seconds, needs ${placement.seconds[0]} to ${placement.seconds[1]}`;
  }
  return null;
}

export const isHttpsUrl = (v) => {
  try {
    const u = new URL(String(v ?? "").trim());
    return u.protocol === "https:" && u.hostname.includes(".");
  } catch {
    return false;
  }
};

/**
 * Checks one ad for one platform. `creatives` are the chosen assets, each with `rights`:
 * { ok, reason } worked out on the server (licence for uploads, consent for people shown).
 * Returns { ready, errors: [{ field, message }], warnings: [...], placements: [{ id, label, assets: [ids] }] }.
 */
export function checkAdFor(platformId, ad, creatives, { bannedTerms = [], evidence = {}, presets = {} } = {}) {
  const p = platformSpec(platformId, presets);
  const errors = [];
  const warnings = [];
  for (const [field, rule] of Object.entries(p.fields)) {
    const n = len(ad[field]);
    const name = rule.label;
    if (rule.required && n === 0) errors.push({ field, message: `Add the ${name.toLowerCase()}.` });
    if (rule.max && n > rule.max) errors.push({ field, message: `${name} is ${n} characters; ${p.short} allows ${rule.max}.` });
    if (rule.advise && n > rule.advise) warnings.push({ field, message: `${name} is ${n} characters; ${p.short} may cut it off after ${rule.advise}.` });
    if (rule.noEmoji && EMOJI.test(String(ad[field] ?? ""))) errors.push({ field, message: `${p.short} doesn't allow emoji in the ${name.toLowerCase()}.` });
  }
  if (!ad.cta || !CTAS[ad.cta]) errors.push({ field: "cta", message: "Choose a call to action." });
  if (!isHttpsUrl(ad.destination_url)) errors.push({ field: "destination_url", message: "Add the web address people go to, starting with https://." });

  const texts = Object.keys(p.fields).map((f) => ad[f]);
  const banned = findBannedTerms(texts, bannedTerms);
  if (banned.length) errors.push({ field: "copy", message: `Your brand kit bans: ${banned.join(", ")}.` });
  for (const problem of contentSafetyProblems({ texts })) errors.push({ field: "copy", message: problem.message });
  // Claims, testimonials, the UGC label and brand approval (Section 25), on every platform's text.
  const ev = adEvidenceProblems(ad, { ...evidence, generated: creatives.some((a) => a.generated) });
  errors.push(...ev.errors);
  warnings.push(...ev.warnings);

  if (!creatives.length) errors.push({ field: "creatives", message: "Choose at least one image or video." });
  for (const a of creatives) {
    if (a.rights && !a.rights.ok) errors.push({ field: "creatives", message: `${a.name}: ${a.rights.reason}` });
  }

  const placements = p.placements.map((pl) => ({ id: pl.id, label: pl.label, assets: creatives.filter((a) => !placementProblem(a, pl)).map((a) => a.id) }));
  const filled = placements.filter((pl) => pl.assets.length);
  if (creatives.length) {
    if (p.needsAll) {
      for (const pl of placements) if (!pl.assets.length) errors.push({ field: "creatives", message: `${p.short} needs a ${pl.label.toLowerCase()} (${p.placements.find((x) => x.id === pl.id).shapes.map(shapeLabel).join(" or ")}).` });
    } else if (!filled.length) {
      errors.push({ field: "creatives", message: `None of the chosen files fit ${p.short}: ${p.placements.map((pl) => `${pl.label} takes ${pl.types.join(" or ")} in ${pl.shapes.map(shapeLabel).join(" or ")}`).join("; ")}.` });
    }
    for (const a of creatives) {
      if (!p.placements.some((pl) => !placementProblem(a, pl))) warnings.push({ field: "creatives", message: `${a.name} won't be used for ${p.short}: it ${placementProblem(a, p.placements[0])}.` });
    }
  }
  if (platformId === "tiktok" && placements[0].assets.length) warnings.push({ field: "creatives", message: "TikTok videos need sound. Check each video has audio before uploading." });
  return { ready: errors.length === 0, errors, warnings, placements };
}

/** Checks for every platform the ad is meant for. */
export function checkAd(ad, creatives, opts) {
  return Object.fromEntries((ad.platforms ?? []).filter((id) => AD_PLATFORMS[id]).map((id) => [id, checkAdFor(id, ad, creatives, opts)]));
}

const csvCell = (v) => {
  let s = String(v ?? "").replace(/\r?\n/g, " ");
  // A leading =, +, - or @ would run as a formula in a spreadsheet.
  if (/^[=+\-@\t]/.test(s)) s = `'${s}`;
  return /[",]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/**
 * The ad sheet for one platform: every setting to enter in that platform's ads manager, and one row
 * per creative and placement it fits. Links to the files are short-lived; the files are named too.
 */
export function adSheet(platformId, ad, creatives, check) {
  const p = AD_PLATFORMS[platformId];
  const rows = [["Field", "Value"], ["Platform", p.label], ["Ad name", ad.name]];
  for (const [field, rule] of Object.entries(p.fields)) rows.push([rule.label, String(ad[field] ?? "").trim()]);
  rows.push(["Call to action", CTAS[ad.cta] ?? ""], ["Destination URL", String(ad.destination_url ?? "").trim()], []);
  rows.push(["Placement", "File", "Type", "Size", "Length (s)", "Download link (expires)"]);
  const byId = new Map(creatives.map((a) => [a.id, a]));
  for (const pl of check.placements) {
    for (const id of pl.assets) {
      const a = byId.get(id);
      rows.push([pl.label, a.name, a.type, a.width && a.height ? `${a.width}×${a.height}` : "", a.duration_seconds ?? "", a.download_url ?? ""]);
    }
  }
  return `${rows.map((r) => r.map(csvCell).join(",")).join("\r\n")}\r\n`;
}

export const adSheetName = (platformId, ad) =>
  `${String(ad.name || "ad").replace(/[^\p{L}\p{N} -]/gu, "").trim().replace(/\s+/g, "-").slice(0, 50) || "ad"}-${platformId}.csv`;

/**
 * May this file appear in an ad? An upload needs a licence that allows commercial use; a generated file
 * needs every person it shows to have consented to advertising. Returns { ok } or { ok: false, reason }.
 */
export function creativeRights(asset, { licence = null, consentById = new Map() } = {}, now = Date.now()) {
  if (!asset?.provenance?.job_id) {
    const r = checkCommercialUse(asset, licence, now);
    return r.ok ? { ok: true } : { ok: false, reason: r.reason };
  }
  for (const consentId of asset.provenance.consent_ids ?? []) {
    const r = checkConsent(consentById.get(consentId) ?? null, { use: "advertising", kind: "likeness" }, now);
    if (!r.ok) return { ok: false, reason: r.reason };
  }
  return { ok: true };
}
