// Review links (Section 39): rules shared by the team's screens and the outside reviewer page. Pure functions.
// A review link shows outside reviewers only the assets it was made for. It can expire, need a password
// and be revoked; reviewers can comment and approve or ask for changes, and see nothing else.

export const REVIEW = {
  TITLE_MAX: 120,
  MESSAGE_MAX: 1000,
  MAX_ASSETS: 50,
  EXPIRY_DAYS: [1, 3, 7, 14, 30, 90],
  PASSWORD_MIN: 8,
  PASSWORD_MAX: 200,
  NAME_MAX: 80,
  BODY_MAX: 2000,
  MAX_COMMENTS: 1000,
  MAX_FAILED: 10,
  LOCK_MINUTES: 15,
  PREVIEW_SECONDS: 3600,
};

export const DECISIONS = ["comment", "approved", "changes_requested"];
export const DECISION_LABEL = { comment: "Comment", approved: "Approved", changes_requested: "Changes requested" };
const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
export const isWellFormedToken = (token) => typeof token === "string" && TOKEN_RE.test(token);

/** active, expired or revoked. A link with no expiry date counts as expired, so a bad record never stays open. */
export function linkStatus(link, now = Date.now()) {
  if (!link) return "missing";
  if (link.revoked_at) return "revoked";
  if (!link.expires_at || Date.parse(link.expires_at) <= now) return "expired";
  return "active";
}

export const isLocked = (link, now = Date.now()) => Boolean(link?.locked_until && Date.parse(link.locked_until) > now);

/** Record one wrong password: after MAX_FAILED in a row the link is locked for LOCK_MINUTES. */
export function afterFailedPassword(link, now = Date.now()) {
  const failed = (link.failed_attempts ?? 0) + 1;
  if (failed >= REVIEW.MAX_FAILED) return { failed_attempts: 0, locked_until: new Date(now + REVIEW.LOCK_MINUTES * 60_000).toISOString() };
  return { failed_attempts: failed };
}

/** Problems with a new review link; empty when valid. */
export function checkNewLink({ title, message = "", assetIds = [], expiresInDays, password = null }) {
  const problems = [];
  const t = String(title ?? "").trim();
  if (!t) problems.push("Give the review a title.");
  if (t.length > REVIEW.TITLE_MAX) problems.push(`Titles can be up to ${REVIEW.TITLE_MAX} characters.`);
  if (String(message).length > REVIEW.MESSAGE_MAX) problems.push(`The message can be up to ${REVIEW.MESSAGE_MAX} characters.`);
  const unique = new Set(assetIds);
  if (unique.size === 0) problems.push("Choose at least one asset to share.");
  if (unique.size > REVIEW.MAX_ASSETS) problems.push(`A review link can share up to ${REVIEW.MAX_ASSETS} assets.`);
  if (!REVIEW.EXPIRY_DAYS.includes(expiresInDays)) problems.push("Choose when the link expires.");
  if (password != null && (password.length < REVIEW.PASSWORD_MIN || password.length > REVIEW.PASSWORD_MAX)) {
    problems.push(`Passwords must be ${REVIEW.PASSWORD_MIN} to ${REVIEW.PASSWORD_MAX} characters.`);
  }
  return problems;
}

/** Problems with a comment; empty when valid. Reviewers give a name so the team knows who said what. */
export function checkComment({ name, body, decision }, { needsName = true } = {}) {
  const problems = [];
  const n = String(name ?? "").trim();
  const b = String(body ?? "").trim();
  if (needsName && !n) problems.push("Add your name.");
  if (n.length > REVIEW.NAME_MAX) problems.push(`Names can be up to ${REVIEW.NAME_MAX} characters.`);
  if (!DECISIONS.includes(decision)) problems.push("Choose comment, approve or request changes.");
  if (!b && decision !== "approved") problems.push("Write a comment.");
  if (b.length > REVIEW.BODY_MAX) problems.push(`Comments can be up to ${REVIEW.BODY_MAX} characters.`);
  return problems;
}

/** The latest approve / request-changes decision on each asset, from oldest-first or any-order comments. */
export function latestDecisions(comments) {
  const out = {};
  const sorted = [...comments].sort((a, b) => Date.parse(a.created_date) - Date.parse(b.created_date));
  for (const c of sorted) if (c.decision === "approved" || c.decision === "changes_requested") out[c.asset_id] = { decision: c.decision, by: c.author_name, at: c.created_date };
  return out;
}

/** Counts for a link's summary line. */
export function reviewSummary(link, comments) {
  const decided = latestDecisions(comments);
  const ids = link.asset_ids ?? [];
  return {
    assets: ids.length,
    comments: comments.length,
    approved: ids.filter((id) => decided[id]?.decision === "approved").length,
    changes: ids.filter((id) => decided[id]?.decision === "changes_requested").length,
    open: comments.filter((c) => !c.resolved_at && c.decision !== "approved" && c.author_type === "reviewer").length,
  };
}

/**
 * Who hears about a reviewer's feedback: the person who shared the link while they're still an active
 * member, otherwise the workspace's owners and admins, so feedback never goes unseen.
 */
export function feedbackRecipients(activeMembers, creatorEmail) {
  const norm = (e) => String(e ?? "").trim().toLowerCase();
  const creator = norm(creatorEmail);
  const active = (activeMembers ?? []).filter((m) => m?.status === "active");
  if (creator && active.some((m) => norm(m.user_email) === creator)) return [creator];
  return [...new Set(active.filter((m) => m.role === "owner" || m.role === "admin").map((m) => norm(m.user_email)))].filter(Boolean);
}
