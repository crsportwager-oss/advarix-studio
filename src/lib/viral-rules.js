// Viral content engine (Section 26). Pure rules shared by the server and the Shorts tab, tested directly.
//
// A test is one vertical-video idea (Reels, Shorts, TikTok) made as two or more variants. Each variant has
// a hook, timed on-screen captions, a beat-by-beat pace and a call to action, and must state its
// hypothesis: what's different about it and which number that should move ("A question hook will raise
// 3-second retention"). Results come only from the member's own analytics (a file exported from the
// platform, or numbers copied from it), confirmed as authorized, and each result is linked to a variant.
// Verdicts and recommendations are worked out from those results alone.
//
// Nothing here promises reach. Studio never predicts virality, and blocks text that does:
// a hypothesis is a bet to test, and a recommendation is a pattern in the member's own results.
import { findBannedTerms } from "./brand-check.js";
import { findClaims, findTestimonials } from "./ad-claims.js";

// Current published limits for uploads (checked 2027-01). Configuration, not code: update here if a
// platform changes them. All three recommend 9:16 at 1080×1920.
export const SHORT_PLATFORMS = {
  reels: { label: "Instagram and Facebook Reels", short: "Reels", maxSeconds: 180 },
  shorts: { label: "YouTube Shorts", short: "Shorts", maxSeconds: 180 },
  tiktok: { label: "TikTok", short: "TikTok", maxSeconds: 600 },
};
export const VERTICAL = { width: 1080, height: 1920, label: "Vertical 9:16, 1080×1920" };
export const SAFE_ZONE_NOTE = "Keep captions out of the bottom fifth and the right edge, where each app puts its buttons and caption.";

export const HOOK_TYPES = {
  question: { label: "Question", hint: "Open with a question the viewer wants answered." },
  result_first: { label: "Result first", hint: "Show the finished result in the first second, then how." },
  bold_statement: { label: "Bold statement", hint: "A surprising, true statement. Claims still need evidence." },
  pattern_interrupt: { label: "Pattern interrupt", hint: "An unexpected sight or sound in the first second." },
  story: { label: "Story", hint: "Start mid-story: \"I almost closed the shop last winter…\"" },
  list: { label: "List or how-to", hint: "\"3 ways to…\": promise a clear payoff." },
  before_after: { label: "Before and after", hint: "The contrast, then the change." },
  direct_address: { label: "Talking to camera", hint: "Someone speaks straight to the viewer." },
};

// What a variant can aim to move. `from` says how a variant's value is worked out from its results.
export const METRICS = {
  retention_3s: { label: "3-second retention", short: "3-s retention", kind: "rate", field: "retention_3s" },
  avg_watch_pct: { label: "average watch time (% of the video)", short: "avg. watched", kind: "watch" },
  completion: { label: "completion rate", short: "completion", kind: "rate", field: "completion_rate" },
  share_rate: { label: "shares per view", short: "shares", kind: "count", field: "shares" },
  save_rate: { label: "saves per view", short: "saves", kind: "count", field: "saves" },
  comment_rate: { label: "comments per view", short: "comments", kind: "count", field: "comments" },
  follow_rate: { label: "follows per view", short: "follows", kind: "count", field: "follows" },
  click_rate: { label: "link clicks per view", short: "clicks", kind: "count", field: "clicks" },
};
export const DIRECTIONS = { raise: "raise", lower: "lower" };

export const VIRAL_LIMITS = {
  title: 120, idea: 1000, variants: 6, name: 60, hook: 150, change: 160, because: 300, cta: 120,
  beats: 30, beatText: 300, beatMin: 0.5, beatMax: 15, captions: 40, caption: 80, captionLine: 42,
  tests: 100, resultsPerTest: 500, importBytes: 1_000_000, importRows: 500, hookSecondsAdvice: 3,
};
export const TARGET_SECONDS = [15, 30, 45, 60, 90, 180];
// Verdicts: at least this many views on each side, and a relative difference beyond the noise band.
export const EVIDENCE = { minViews: 500, noise: 0.1, minTests: 2 };
export const HONEST_NOTE = "Results vary from post to post. These are patterns in your own results, not promises about reach.";

const WORDS_PER_SECOND = 2.5; // a brisk social read
const clip = (s, n) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, n);
const num = (v, lo, hi, dflt) => (Number.isFinite(Number(v)) ? Math.min(hi, Math.max(lo, Number(v))) : dflt);
const round1 = (n) => Math.round(n * 10) / 10;
const LETTERS = "ABCDEF";
const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

/** A short code for a test, used to match imported results to its variants: "K7Q2" → variants "K7Q2-A". */
export function newTestCode(random = Math.random) {
  return Array.from({ length: 4 }, () => CODE_CHARS[Math.floor(random() * CODE_CHARS.length)]).join("");
}
export const variantCode = (test, index) => `${test.code}-${LETTERS[index] ?? index + 1}`;

// --- Promises about reach -------------------------------------------------------------------------

const GUARANTEE_PATTERNS = [
  /\bguarantee[ds]?\b[^.!?\n]{0,40}\b(?:viral|views|followers|subscribers|reach|engagement|likes|fyp|for\s*you\s*page|trending|blow(?:s|ing)?\s+up)\b/i,
  /\b(?:viral|views|followers|subscribers|reach|engagement|likes)\b[^.!?\n]{0,25}\bguarantee[ds]?\b/i,
  /\b(?:will|gonna|going\s+to|sure\s+to|bound\s+to|certain\s+to)\s+(?:definitely\s+|instantly\s+)?(?:go|be|get)\s+viral\b/i,
  /\b100\s*%\s*(?:viral|views|reach|growth)\b/i,
  /\b(?:never|can'?t|cannot|won'?t)\s+flop\b/i,
  /\bviral\s+(?:every\s+time|on\s+demand)\b/i,
];

/** Phrases that promise reach (virality, views, followers), which Studio never shows, stores or exports. */
export function guaranteePhrases(texts) {
  const found = [];
  for (const t of [texts].flat()) {
    for (const re of GUARANTEE_PATTERNS) {
      const m = String(t ?? "").match(re);
      if (m && !found.includes(m[0])) found.push(m[0]);
    }
  }
  return found;
}

// --- Variants ---------------------------------------------------------------------------------------

/** A variant as stored: bounded, with timings in range and captions in order. */
export function cleanVariant(input, makeId = () => crypto.randomUUID().slice(0, 8)) {
  const h = input?.hypothesis ?? {};
  const beats = (Array.isArray(input?.beats) ? input.beats : []).slice(0, VIRAL_LIMITS.beats).map((b) => ({
    seconds: round1(num(b?.seconds, VIRAL_LIMITS.beatMin, VIRAL_LIMITS.beatMax, 2)),
    shows: clip(b?.shows, VIRAL_LIMITS.beatText),
    says: clip(b?.says, VIRAL_LIMITS.beatText),
  })).filter((b) => b.shows || b.says);
  const captions = (Array.isArray(input?.captions) ? input.captions : []).slice(0, VIRAL_LIMITS.captions)
    .map((c) => ({ at: round1(num(c?.at, 0, 600, 0)), text: clip(c?.text, VIRAL_LIMITS.caption) }))
    .filter((c) => c.text).sort((a, b) => a.at - b.at);
  return {
    id: typeof input?.id === "string" && /^[A-Za-z0-9_-]{1,40}$/.test(input.id) ? input.id : makeId(),
    name: clip(input?.name, VIRAL_LIMITS.name) || "Variant",
    is_control: input?.is_control === true,
    hook_type: Object.hasOwn(HOOK_TYPES, input?.hook_type) ? input.hook_type : "question",
    hook_text: clip(input?.hook_text, VIRAL_LIMITS.hook),
    beats, captions,
    cta: clip(input?.cta, VIRAL_LIMITS.cta),
    hypothesis: {
      change: clip(h.change, VIRAL_LIMITS.change),
      direction: Object.hasOwn(DIRECTIONS, h.direction) ? h.direction : "raise",
      metric: Object.hasOwn(METRICS, h.metric) ? h.metric : null,
      because: clip(h.because, VIRAL_LIMITS.because),
    },
    source: input?.source === "ai" ? "ai" : "manual",
    storyboard_id: typeof input?.storyboard_id === "string" ? input.storyboard_id.slice(0, 100) : null,
    exported_at: typeof input?.exported_at === "string" ? input.exported_at : null,
  };
}

export const variantSeconds = (v) => round1((v.beats ?? []).reduce((n, b) => n + (b.seconds ?? 0), 0));
/** Cuts per 10 seconds: each beat is a shot. */
export const cutsPer10 = (v) => { const s = variantSeconds(v); return s ? round1(((v.beats ?? []).length / s) * 10) : 0; };
export function pacingBand(v) {
  const c = cutsPer10(v);
  return c >= 3 ? "fast" : c >= 1.5 ? "steady" : "calm";
}
export const PACING = { calm: "Calm (under 1.5 cuts per 10 s)", steady: "Steady (1.5–3 cuts per 10 s)", fast: "Fast (3 or more cuts per 10 s)" };
export function lengthBand(v) {
  const s = variantSeconds(v);
  return s <= 15 ? "15" : s <= 30 ? "30" : s <= 60 ? "60" : "long";
}
export const LENGTHS = { 15: "15 seconds or less", 30: "16–30 seconds", 60: "31–60 seconds", long: "Over a minute" };

/** The hypothesis as one sentence: "A question hook will raise 3-second retention." */
export function hypothesisText(v) {
  const h = v?.hypothesis;
  if (!h?.change || !h.metric) return "";
  const change = h.change.replace(/[.\s]+$/, "");
  return `${change.charAt(0).toUpperCase()}${change.slice(1)} will ${h.direction} ${METRICS[h.metric].label}.${h.because ? ` Why: ${h.because}` : ""}`;
}

/** Every piece of text a variant would put in front of viewers or store. */
export const variantTexts = (v) => [v.name, v.hook_text, v.cta, v.hypothesis?.change, v.hypothesis?.because, ...(v.beats ?? []).flatMap((b) => [b.shows, b.says]), ...(v.captions ?? []).map((c) => c.text)].filter(Boolean);

/** What stops a variant being exported, and what's worth a look. */
export function variantProblems(v, test, { bannedTerms = [] } = {}) {
  const errors = [];
  const warnings = [];
  const h = v.hypothesis ?? {};
  if (!h.metric || (h.change ?? "").length < 5) {
    errors.push({ code: "HYPOTHESIS_REQUIRED", field: "hypothesis", message: "State the hypothesis: what's different about this variant and which number it should move (for example \"A question hook will raise 3-second retention\")." });
  }
  if (!v.hook_text) errors.push({ code: "VALIDATION_FAILED", field: "hook_text", message: "Write the hook: what viewers see or hear in the first seconds." });
  if (!(v.beats ?? []).length) errors.push({ code: "VALIDATION_FAILED", field: "beats", message: "Add at least one beat: what's shown and said, and for how long." });
  const seconds = variantSeconds(v);
  for (const p of test?.platforms ?? []) {
    const spec = SHORT_PLATFORMS[p];
    if (spec && seconds > spec.maxSeconds) errors.push({ code: "VALIDATION_FAILED", field: "beats", message: `It runs ${seconds} seconds; ${spec.label} takes up to ${spec.maxSeconds}.` });
  }
  const promises = guaranteePhrases(variantTexts(v));
  if (promises.length) errors.push({ code: "GUARANTEE_LANGUAGE", field: "text", message: `"${promises[0]}" promises reach. No one can promise that, so Studio won't export it. Say what the video offers instead.` });
  const banned = findBannedTerms(variantTexts(v), bannedTerms);
  if (banned.length) errors.push({ code: "BRAND_BANNED", field: "text", message: `Your brand kit bans: ${banned.join(", ")}.` });

  const hookWords = (v.hook_text ?? "").split(/\s+/).filter(Boolean).length;
  const hookSeconds = round1(hookWords / WORDS_PER_SECOND);
  if (hookSeconds > VIRAL_LIMITS.hookSecondsAdvice) warnings.push({ field: "hook_text", message: `The hook takes about ${hookSeconds} seconds to say. Viewers often decide in the first ${VIRAL_LIMITS.hookSecondsAdvice}; a shorter hook may hold more of them.` });
  if (test?.target_seconds && seconds && Math.abs(seconds - test.target_seconds) > Math.max(3, test.target_seconds * 0.2)) warnings.push({ field: "beats", message: `The beats add up to ${seconds} seconds; the test aims for ${test.target_seconds}.` });
  for (const c of v.captions ?? []) {
    if (seconds && c.at >= seconds) warnings.push({ field: "captions", message: `The caption "${c.text}" starts at ${c.at} s, after the video ends (${seconds} s).` });
    if (c.text.length > VIRAL_LIMITS.captionLine) warnings.push({ field: "captions", message: `"${c.text}" is ${c.text.length} characters; over ${VIRAL_LIMITS.captionLine} is hard to read on a phone. Split it.` });
  }
  const text = variantTexts(v).join("\n");
  for (const c of findClaims(text)) warnings.push({ field: "text", message: `"${c.phrase}" is a ${c.category} claim. Only post it if you can back it up (approved claims are kept in Products).` });
  if (findTestimonials(text).length) warnings.push({ field: "text", message: "This reads like a customer testimonial. Only use a real customer's words, with their permission; Studio never writes them." });
  return { errors, warnings, ready: errors.length === 0 };
}

/** Test-level advice: a test needs two or more variants, ideally one marked as the control. */
export function testProblems(test) {
  const out = [];
  const vs = test.variants ?? [];
  if (vs.length < 2) out.push("A test needs at least two variants to compare.");
  const controls = vs.filter((v) => v.is_control).length;
  if (vs.length >= 2 && controls === 0) out.push("No variant is marked as the control, so each one is compared with the average of the others.");
  if (controls > 1) out.push("Mark only one variant as the control.");
  if (!(test.platforms ?? []).length) out.push("Choose at least one platform.");
  return out;
}

// --- Exports ---------------------------------------------------------------------------------------

const srtTime = (s) => {
  const ms = Math.round(s * 1000);
  const p = (n, w = 2) => String(n).padStart(w, "0");
  return `${p(Math.floor(ms / 3_600_000))}:${p(Math.floor(ms / 60_000) % 60)}:${p(Math.floor(ms / 1000) % 60)},${p(ms % 1000, 3)}`;
};
/** On-screen captions as SubRip (.srt): each shows until the next one, for at most 4 seconds. */
export function captionsSrt(v) {
  const end = variantSeconds(v) || 600;
  const cs = (v.captions ?? []).filter((c) => c.at < end);
  return cs.map((c, i) => {
    const until = Math.min(cs[i + 1]?.at ?? end, c.at + 4, end);
    return `${i + 1}\n${srtTime(c.at)} --> ${srtTime(Math.max(until, c.at + 0.5))}\n${c.text}\n`;
  }).join("\n");
}

/** A plain-text production plan for filming or generating, with the variant code for later results. */
export function productionPlan(test, v, index) {
  let t = 0;
  const lines = [
    `${test.title}: ${v.name} (${variantCode(test, index)})`, `${VERTICAL.label}. ${variantSeconds(v)} seconds. ${(test.platforms ?? []).map((p) => SHORT_PLATFORMS[p]?.short).filter(Boolean).join(", ")}.`,
    `Hypothesis: ${hypothesisText(v)}`, `Hook (${HOOK_TYPES[v.hook_type].label}): ${v.hook_text}`, "", "Beats:",
  ];
  for (const b of v.beats ?? []) {
    lines.push(`${round1(t)}–${round1(t + b.seconds)} s  ${b.shows}${b.says ? `  |  Says: ${b.says}` : ""}`);
    t += b.seconds;
  }
  if (v.captions?.length) lines.push("", "On-screen captions:", ...v.captions.map((c) => `${c.at} s  ${c.text}`));
  if (v.cta) lines.push("", `Call to action: ${v.cta}`);
  lines.push("", SAFE_ZONE_NOTE, `When you import results, use the code ${variantCode(test, index)} for this variant.`, "Studio doesn't post: post it from your own account.");
  return `${lines.join("\n")}\n`;
}

/** Storyboard panels (5 or 10 seconds each, portrait) from a variant's beats, grouped in order. */
export function panelsFromVariant(v) {
  const panels = [];
  let cur = null;
  let at = 0;
  const flush = () => { if (cur) panels.push(cur); cur = null; };
  for (const b of v.beats ?? []) {
    if (cur && cur.seconds + b.seconds > 10) flush();
    if (!cur) cur = { seconds: 0, shows: [], says: [], captions: [] };
    cur.seconds += b.seconds;
    cur.shows.push(b.shows);
    if (b.says) cur.says.push(b.says);
    cur.captions.push(...(v.captions ?? []).filter((c) => c.at >= at && c.at < at + b.seconds).map((c) => c.text));
    at += b.seconds;
  }
  flush();
  return panels.map((p, i) => ({
    heading: i === 0 ? `Hook: ${clip(v.hook_text, 140)}` : `Beat ${i + 1}`,
    description: [p.shows.filter(Boolean).join(" Then: "), p.captions.length ? `On-screen text: ${p.captions.join(" / ")}` : ""].filter(Boolean).join("\n").slice(0, 800),
    dialogue: p.says.join(" ").slice(0, 1000),
    camera: "Vertical 9:16, phone-style framing",
    duration_seconds: p.seconds > 5 ? 10 : 5,
  }));
}

// --- Results ---------------------------------------------------------------------------------------

export const RESULT_FIELDS = {
  views: { label: "Views", aliases: ["views", "video views", "plays", "total plays", "total views", "reach"] },
  retention_3s: { label: "3-second retention", rate: true, aliases: ["3 second retention", "3s retention", "3 second view rate", "3 sec retention", "retention 3s", "viewed 3 seconds", "3 second views rate"] },
  views_3s: { label: "3-second views", aliases: ["3 second views", "3 second video views", "3s views", "3 sec views"] },
  avg_watch_seconds: { label: "Average watch time", time: true, aliases: ["average watch time", "avg watch time", "average view duration", "avg view duration", "average time watched", "avg time watched"] },
  completion_rate: { label: "Completion rate", rate: true, aliases: ["completion rate", "watched full video", "full video views rate", "percentage watched full video", "finish rate"] },
  likes: { label: "Likes", aliases: ["likes", "reactions"] },
  comments: { label: "Comments", aliases: ["comments"] },
  shares: { label: "Shares", aliases: ["shares"] },
  saves: { label: "Saves", aliases: ["saves", "favorites", "favourites", "bookmarks"] },
  follows: { label: "Follows", aliases: ["follows", "new followers", "followers gained", "subscribers gained", "subscribers"] },
  clicks: { label: "Link clicks", aliases: ["link clicks", "clicks", "website clicks"] },
};
const META_ALIASES = {
  variant: ["variant", "variant code", "studio code", "studio variant", "code"],
  post_ref: ["video link", "post link", "link", "url", "permalink", "video id", "post id", "content"],
  posted_on: ["date", "publish time", "published", "post time", "date posted", "video publish time"],
};
const norm = (h) => String(h ?? "").toLowerCase().replace(/%|\(.*?\)/g, " ").replace(/[^a-z0-9]+/g, " ").trim();

/** RFC 4180 CSV (quoted fields, commas or semicolons or tabs), bounded. */
export function parseCsv(text, maxRows = VIRAL_LIMITS.importRows + 2) {
  const src = String(text ?? "").replace(/^\uFEFF/, "");
  const first = src.split(/\r?\n/, 1)[0] ?? "";
  const sep = [",", ";", "\t"].map((s) => [s, first.split(s).length]).sort((a, b) => b[1] - a[1])[0][0];
  const rows = [];
  let row = [], field = "", quoted = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') { field += '"'; i++; } else if (ch === '"') quoted = false; else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === sep) { row.push(field); field = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(field); field = "";
      if (row.some((c) => c.trim())) rows.push(row);
      row = [];
      if (rows.length >= maxRows) break;
    } else field += ch;
  }
  if (field || row.length) { row.push(field); if (row.some((c) => c.trim())) rows.push(row); }
  return rows;
}

/** A number from an analytics cell: "12,345", "45%", "45.2 %", "0:12", "1:02:03", "12.5s". */
export function readValue(cell, { rate = false, time = false } = {}) {
  const s = String(cell ?? "").trim().replace(/\u00a0/g, " ");
  if (!s || /^(?:-|—|n\/a|na)$/i.test(s)) return null;
  if (time && /^\d+(?::\d{1,2}){1,2}(?:\.\d+)?$/.test(s)) return s.split(":").reduce((n, p) => n * 60 + Number(p), 0);
  const pct = /%\s*$/.test(s);
  const n = Number(s.replace(/[%s\s]/gi, "").replace(/,(?=\d{3}\b)/g, "").replace(",", "."));
  if (!Number.isFinite(n) || n < 0) return null;
  if (rate) return pct || n > 1 ? Math.min(1, n / 100) : n;
  return n;
}

/**
 * Rows of an analytics export, matched to the test's variants. With `variantId`, every row belongs to that
 * variant; otherwise each row needs a variant code column ("K7Q2-A", or just "A"). Returns the rows
 * recognised and the reasons any were skipped.
 */
export function readResults(text, test, { variantId = null } = {}) {
  const rows = parseCsv(text);
  if (rows.length < 2) return { rows: [], skipped: [], error: "The file needs a header row and at least one row of results." };
  if (rows.length > VIRAL_LIMITS.importRows + 1) return { rows: [], skipped: [], error: `The file has more than ${VIRAL_LIMITS.importRows} rows. Export fewer dates or posts.` };
  const header = rows[0].map(norm);
  const col = (aliases) => header.findIndex((h) => aliases.includes(h));
  const cols = Object.fromEntries(Object.entries(RESULT_FIELDS).map(([k, f]) => [k, col(f.aliases)]));
  const meta = Object.fromEntries(Object.entries(META_ALIASES).map(([k, a]) => [k, col(a)]));
  if (cols.views < 0) return { rows: [], skipped: [], error: "The file needs a Views column (or Plays)." };
  if (!variantId && meta.variant < 0) return { rows: [], skipped: [], error: "Choose which variant these results are for, or add a Variant column with each row's code (like " + variantCode(test, 0) + ")." };
  const byCode = new Map((test.variants ?? []).flatMap((v, i) => [[variantCode(test, i).toUpperCase(), v.id], [LETTERS[i], v.id]]));
  const out = [];
  const skipped = [];
  rows.slice(1).forEach((r, i) => {
    const line = i + 2;
    const vid = variantId ?? byCode.get(String(r[meta.variant] ?? "").trim().toUpperCase());
    if (!vid || !(test.variants ?? []).some((v) => v.id === vid)) return skipped.push(`Row ${line}: no variant with the code "${String(r[meta.variant] ?? "").trim().slice(0, 20)}".`);
    const rec = { variant_id: vid };
    for (const [k, f] of Object.entries(RESULT_FIELDS)) rec[k] = cols[k] >= 0 ? readValue(r[cols[k]], f) : null;
    if (rec.views == null || rec.views < 1) return skipped.push(`Row ${line}: no views.`);
    if (rec.retention_3s == null && rec.views_3s != null) rec.retention_3s = Math.min(1, rec.views_3s / rec.views);
    rec.views = Math.round(rec.views);
    rec.post_ref = meta.post_ref >= 0 ? clip(r[meta.post_ref], 300) || null : null;
    rec.posted_on = meta.posted_on >= 0 ? clip(r[meta.posted_on], 40) || null : null;
    delete rec.views_3s;
    out.push(rec);
  });
  return { rows: out, skipped, error: null };
}

/** A variant's value on one metric, from its results (rates weighted by views). Null without results. */
export function metricValue(metric, results, variant) {
  const rs = results.filter((r) => (r.views ?? 0) > 0);
  const views = rs.reduce((n, r) => n + r.views, 0);
  if (!views) return { value: null, views: 0 };
  const m = METRICS[metric];
  if (m.kind === "count") {
    const have = rs.filter((r) => r[m.field] != null);
    const v = have.reduce((n, r) => n + r.views, 0);
    return { value: v ? have.reduce((n, r) => n + r[m.field], 0) / v : null, views: v };
  }
  if (m.kind === "rate") {
    const have = rs.filter((r) => r[m.field] != null);
    const v = have.reduce((n, r) => n + r.views, 0);
    return { value: v ? have.reduce((n, r) => n + r[m.field] * r.views, 0) / v : null, views: v };
  }
  const seconds = variantSeconds(variant);
  const have = rs.filter((r) => r.avg_watch_seconds != null);
  const v = have.reduce((n, r) => n + r.views, 0);
  return { value: v && seconds ? Math.min(1, have.reduce((n, r) => n + r.avg_watch_seconds * r.views, 0) / v / seconds) : null, views: v };
}

/**
 * How each variant did against its comparison (the control, or the others' average) on the metric its
 * hypothesis names, and whether the results support the hypothesis.
 *   verdict: "supported" | "not_supported" | "no_clear_difference" | "not_enough_data" | "baseline"
 */
export function evaluateTest(test, results) {
  const vs = test.variants ?? [];
  const control = vs.find((v) => v.is_control) ?? null;
  const of = (v) => results.filter((r) => r.variant_id === v.id);
  return vs.map((v) => {
    const metric = v.hypothesis?.metric ?? test.primary_metric ?? "retention_3s";
    const mine = metricValue(metric, of(v), v);
    const base = { variant_id: v.id, metric, value: mine.value, views: mine.views, total_views: of(v).reduce((n, r) => n + (r.views ?? 0), 0), results: of(v).length };
    if (control && v.id === control.id) return { ...base, verdict: "baseline", lift: null, against: null };
    const others = control ? [control] : vs.filter((o) => o.id !== v.id);
    const theirs = others.map((o) => metricValue(metric, of(o), o)).filter((x) => x.value != null);
    const theirViews = theirs.reduce((n, x) => n + x.views, 0);
    const against = theirs.length ? theirs.reduce((n, x) => n + x.value * x.views, 0) / theirViews : null;
    if (mine.value == null || against == null || mine.views < EVIDENCE.minViews || theirViews < EVIDENCE.minViews * (control ? 1 : Math.min(1, theirs.length))) {
      return { ...base, verdict: "not_enough_data", lift: null, against: control ? "control" : "others" };
    }
    const lift = against > 0 ? (mine.value - against) / against : mine.value > 0 ? 1 : 0;
    const wanted = v.hypothesis?.direction === "lower" ? -1 : 1;
    const verdict = Math.abs(lift) < EVIDENCE.noise ? "no_clear_difference" : Math.sign(lift) === wanted ? "supported" : "not_supported";
    return { ...base, verdict, lift, against: control ? "control" : "others" };
  });
}

export const VERDICTS = {
  supported: "Results support the hypothesis",
  not_supported: "Results went the other way",
  no_clear_difference: "No clear difference",
  not_enough_data: `Not enough views yet (${EVIDENCE.minViews} each side)`,
  baseline: "Control",
};

/**
 * What's worked in this workspace's own tests: for each hook type, pace and length, the average lift
 * of variants that had it, against the rest of their test, on each metric. Only patterns seen in at least
 * two tests with enough views are returned, best first. Imported results change these straight away.
 */
export function recommendations(tests, results) {
  const groups = new Map();
  for (const test of tests) {
    const rs = results.filter((r) => r.test_id === test.id);
    const vs = test.variants ?? [];
    if (vs.length < 2 || !rs.length) continue;
    const metrics = [...new Set(vs.map((v) => v.hypothesis?.metric ?? test.primary_metric).filter(Boolean))];
    for (const metric of metrics) {
      const vals = vs.map((v) => ({ v, ...metricValue(metric, rs.filter((r) => r.variant_id === v.id), v) })).filter((x) => x.value != null && x.views >= EVIDENCE.minViews);
      if (vals.length < 2) continue;
      for (const x of vals) {
        const rest = vals.filter((o) => o !== x);
        const avg = rest.reduce((n, o) => n + o.value * o.views, 0) / rest.reduce((n, o) => n + o.views, 0);
        if (!(avg > 0)) continue;
        const lift = (x.value - avg) / avg;
        for (const [attr, value] of [["hook_type", x.v.hook_type], ["pacing", pacingBand(x.v)], ["length", lengthBand(x.v)]]) {
          const key = `${metric}|${attr}|${value}`;
          const g = groups.get(key) ?? { metric, attr, value, lifts: [], tests: new Set(), views: 0 };
          g.lifts.push(lift);
          g.tests.add(test.id);
          g.views += x.views;
          groups.set(key, g);
        }
      }
    }
  }
  return [...groups.values()]
    .filter((g) => g.tests.size >= EVIDENCE.minTests)
    .map((g) => ({ metric: g.metric, attr: g.attr, value: g.value, lift: g.lifts.reduce((a, b) => a + b, 0) / g.lifts.length, variants: g.lifts.length, tests: g.tests.size, views: g.views }))
    .sort((a, b) => b.lift - a.lift);
}

const ATTR_LABEL = { hook_type: (v) => `${HOOK_TYPES[v]?.label ?? v} hooks`, pacing: (v) => `${v[0].toUpperCase()}${v.slice(1)} pacing`, length: (v) => `Videos of ${LENGTHS[v]?.toLowerCase() ?? v}` };
const pct = (x) => `${x > 0 ? "+" : ""}${Math.round(x * 100)}%`;
/** One recommendation in words, with its evidence and no promise. */
export function recommendationText(r) {
  return `${ATTR_LABEL[r.attr](r.value)}: ${pct(r.lift)} ${METRICS[r.metric].short} against the rest of their test, across ${r.variants} variant${r.variants === 1 ? "" : "s"} in ${r.tests} of your tests.`;
}
/** The best-evidenced lift for a hook type on a metric, for hints in the variant form. */
export function hookHint(recs, hookType, metric) {
  const r = recs.find((x) => x.attr === "hook_type" && x.value === hookType && (!metric || x.metric === metric));
  return r ? `${pct(r.lift)} ${METRICS[r.metric].short} in ${r.tests} of your tests` : null;
}
