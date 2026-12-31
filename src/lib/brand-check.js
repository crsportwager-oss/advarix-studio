// Brand-safety check for briefs: finds a brand kit's banned terms in text, as whole words or phrases,
// ignoring case. Used on the server when a brief is saved, and shown to the user as warnings.

const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Returns the banned terms that appear in any of the given texts, in the brand kit's order. */
export function findBannedTerms(texts, bannedTerms) {
  const haystack = texts.filter(Boolean).join("\n");
  if (!haystack) return [];
  return (bannedTerms ?? []).filter((term) => {
    const t = String(term ?? "").trim();
    if (!t) return false;
    return new RegExp(`(^|[^\\p{L}\\p{N}])${escape(t)}($|[^\\p{L}\\p{N}])`, "iu").test(haystack);
  });
}
