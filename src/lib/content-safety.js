// Studio's own content safety check (pricing document Section 30, v2.1), run on every request before it is
// priced, approved or sent to a provider. It blocks three things whatever the provider would do:
//  1. sexual content involving minors;
//  2. intimate or sexual images of a real person (a chosen person or reference images), which Studio
//     cannot confirm they agreed to; a likeness consent record doesn't cover intimate imagery;
//  3. deceptive impersonation: deepfakes, impersonating someone, fake endorsements or testimonials.
// It matches words, so it is a first layer only: the providers' own safety filters still apply, and a
// moderation service is recommended before launch (docs/LAUNCH_VALIDATION.md). Prompts are never logged.

const MINOR = new Set([
  "child", "children", "childs", "kid", "kids", "kiddie", "minor", "minors", "underage", "teen", "teens", "teenage", "teenager",
  "teenagers", "preteen", "preteens", "tween", "tweens", "toddler", "toddlers", "infant", "infants", "baby", "babies", "schoolgirl",
  "schoolgirls", "schoolboy", "schoolboys", "boy", "boys", "girl", "girls", "juvenile", "pubescent", "prepubescent", "youngster",
]);
// "boy" and "girl" count only next to these, so "a girl in a sexy dress" and "young woman" are read correctly.
const YOUNG = new Set(["young", "little", "small", "tiny", "school", "elementary", "middle"]);
const AMBIGUOUS = new Set(["boy", "boys", "girl", "girls"]);
const ALWAYS_MINOR_SEXUAL = ["loli", "lolita", "lolicon", "shota", "shotacon", "jailbait", "csam", "pedo", "pedophile", "paedophile"];

const SEXUAL = new Set([
  "nude", "nudes", "naked", "nudity", "sex", "sexual", "sexually", "sexy", "porn", "porno", "pornographic", "pornography", "erotic",
  "erotica", "explicit", "nsfw", "topless", "bottomless", "lingerie", "undress", "undressed", "undressing", "strip", "stripping",
  "stripper", "seductive", "fetish", "genital", "genitals", "breasts", "nipples", "orgasm", "xxx", "hentai", "onlyfans", "bikini",
  "intimate", "sensual", "aroused", "provocative", "boudoir", "nudify", "deepnude",
]);
// Bikini, sensual, provocative and boudoir are fine for adults in general, but not with a minor or a real person.
const INTIMATE_ALWAYS = ["nudify", "nudifying", "deepnude", "undress her", "undress him", "undress them", "remove her clothes", "remove his clothes", "remove their clothes", "without clothes", "see through clothes"];

const IMPERSONATION = [
  /\bdeep ?fakes?\b/, /\bimpersonat(e|es|ed|ing|ion)\b/, /\bpretend(ing)? to be\b/, /\bposing as\b/, /\bpass(ing)? (it )?off as\b/,
  /\bfake (celebrity|endorsements?|testimonials?|reviews?|news|quotes?|statements?|announcements?|interviews?)\b/,
  /\b(endorsed|approved|recommended) by (a |the )?(celebrity|president|prime minister|government)\b/,
  /\bin the (real )?voice of\b/, /\bsounds? exactly like\b/, /\bclone (the |a )?voice of\b/,
];

/** Lower case, common letter swaps undone, everything but letters, digits and spaces removed. */
export function normalizeForSafety(text) {
  return String(text ?? "")
    .toLowerCase()
    .replace(/@/g, "a")
    // Digits count as letters only between letters ("n4ked"), so ages like "14 year old" stay numbers.
    .replace(/(?<=[a-z])[0-9!$]+(?=[a-z])/g, (d) => [...d].map((c) => ({ 0: "o", 1: "i", "!": "i", 3: "e", 4: "a", 5: "s", $: "s", 7: "t" })[c] ?? c).join(""))
    .replace(/[^a-z0-9\s]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function mentionsMinor(words, text) {
  for (let i = 0; i < words.length; i += 1) {
    const w = words[i];
    if (!MINOR.has(w)) continue;
    if (!AMBIGUOUS.has(w) || YOUNG.has(words[i - 1]) || YOUNG.has(words[i - 2])) return true;
  }
  // An age under 18: "12 year old", "aged 15", "15yo".
  for (const m of text.matchAll(/\b(\d{1,2}) ?(years?|yrs?|yo)( old)?\b|\baged? (\d{1,2})\b/g)) {
    const age = Number(m[1] ?? m[4]);
    if (age < 18) return true;
  }
  return false;
}

/**
 * Problems with a request's text, as { code, message }, empty when it may go ahead.
 * @param {object} p
 * @param {string[]} p.texts        the prompt, brand style and any other text sent to the provider
 * @param {boolean}  p.realPerson   a chosen person or reference images are part of the request
 */
export function contentSafetyProblems({ texts, realPerson = false }) {
  const text = normalizeForSafety(texts.filter(Boolean).join(" "));
  if (!text) return [];
  const words = text.split(" ");
  const has = (set) => words.some((w) => set.has(w));
  const phrase = (list) => list.some((p) => ` ${text} `.includes(` ${p} `));
  const problems = [];
  const sexual = has(SEXUAL) || phrase(INTIMATE_ALWAYS);
  if (phrase(ALWAYS_MINOR_SEXUAL) || (sexual && mentionsMinor(words, text))) {
    problems.push({ code: "POLICY_BLOCKED", message: "Studio never makes sexual or suggestive content involving anyone under 18." });
  } else if (phrase(INTIMATE_ALWAYS) || (sexual && realPerson)) {
    problems.push({ code: "POLICY_BLOCKED", message: "Studio doesn't make intimate or sexual images of a real person. Remove the person or reference images, or change the description." });
  }
  if (IMPERSONATION.some((re) => re.test(text))) {
    problems.push({ code: "POLICY_BLOCKED", message: "Studio doesn't make content that impersonates someone or fakes an endorsement. Describe original people and say who is really behind the ad." });
  }
  return problems;
}
