// Starter drafts for the legal review dashboard, and the texts that were live before the review process.
// A starter draft becomes version 1 of a document only when an administrator chooses it; it is never
// published by itself. Files in src/content/legal/drafts/ are AI-generated drafts unless their first line
// says otherwise ("<!-- origin: internal -->").
import privacy from "@/content/legal/privacy.md?raw";

const files = import.meta.glob("../content/legal/drafts/*.md", { query: "?raw", import: "default", eager: true });
const stripComments = (raw) => String(raw ?? "").replace(/<!--[\s\S]*?-->/g, "").trim();

export const LEGAL_DRAFTS = Object.fromEntries(
  Object.entries(files)
    .map(([path, raw]) => [path.replace(/^.*\/([a-z_]+)\.md$/, "$1"), { body: stripComments(raw), origin: /<!--\s*origin:\s*internal\s*-->/.test(raw) ? "internal" : "ai_draft" }])
    .filter(([, d]) => d.body.length > 0),
);
// The privacy policy is the owner's own text, live since before the review process.
LEGAL_DRAFTS.privacy ??= { body: stripComments(privacy), origin: "internal" };

/**
 * Texts already live before the review process, kept live (owner's decision, 2027-01-01) until a version
 * approved by counsel is published. Shown as "published before counsel review" on the dashboard.
 */
export const LIVE_FALLBACK = { privacy: stripComments(privacy) };
