// Server functions for the team's side of review links (Section 39). Members make, watch and revoke
// links and answer reviewers; the outside reviewer page is src/lib/review-page.server.js.
import { createServerFn } from "@tanstack/react-start";
import { logActivity } from "@/lib/activity.server";
import { z } from "zod";
import { requireUser } from "@/lib/auth-middleware";
import { hashPassword, hashToken, newToken } from "@/lib/review-crypto";
import { REVIEW, checkComment, checkNewLink, latestDecisions, linkStatus, reviewSummary } from "@/lib/review-links";
import { isEvidence, signedUrl } from "@/lib/uploads.server";
import { AccessError, CAN, getOwned, normalizeEmail, requireWorkspaceRole } from "@/lib/workspace.server";

const id = z.string().min(1).max(100);
const COMMENTERS = ["owner", "admin", "editor", "reviewer"];

const linkView = (l, comments, now = Date.now()) => ({
  id: l.id, title: l.title, message: l.message ?? "", asset_ids: l.asset_ids ?? [], status: linkStatus(l, now),
  expires_at: l.expires_at, revoked_at: l.revoked_at ?? null, has_password: Boolean(l.password_hash), allow_download: Boolean(l.allow_download),
  token_hint: l.token_hint ?? "", created_by_email: l.created_by_email, created_date: l.created_date,
  view_count: l.view_count ?? 0, last_viewed_at: l.last_viewed_at ?? null, summary: reviewSummary(l, comments),
});
const commentView = (c) => ({
  id: c.id, asset_id: c.asset_id, author_type: c.author_type, author_name: c.author_name, member_email: c.member_email ?? null,
  body: c.body ?? "", decision: c.decision, created_date: c.created_date, resolved_at: c.resolved_at ?? null, resolved_by: c.resolved_by ?? null,
});

/** The project's review links with a summary of feedback. Anyone in the workspace can see them. */
export const listReviews = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, projectId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace, membership } = await requireWorkspaceRole(context, data.tenantId);
    const project = await getOwned(entities, "Project", data.projectId, workspace.id);
    const [links, comments] = await Promise.all([
      entities.ReviewLink.filter({ tenant_id: workspace.id, project_id: project.id }, "-created_date", 100),
      entities.ReviewComment.filter({ tenant_id: workspace.id, project_id: project.id }, "-created_date", 5000),
    ]);
    return {
      links: links.map((l) => linkView(l, comments.filter((c) => c.review_link_id === l.id))),
      canCreate: CAN.edit.includes(membership.role),
    };
  });

/** One link with its assets and every comment, for the team. */
export const getReview = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, linkId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace, membership } = await requireWorkspaceRole(context, data.tenantId);
    const link = await getOwned(entities, "ReviewLink", data.linkId, workspace.id);
    const [comments, assets] = await Promise.all([
      entities.ReviewComment.filter({ tenant_id: workspace.id, review_link_id: link.id }, "created_date", REVIEW.MAX_COMMENTS),
      Promise.all((link.asset_ids ?? []).map((a) => entities.Asset.get(a).catch(() => null))),
    ]);
    const shown = assets.filter((a) => a && a.tenant_id === workspace.id && !isEvidence(a));
    const previews = await Promise.all(shown.map((a) => (a.type === "image" || a.type === "video" ? signedUrl(context, a, 600) : null)));
    const decided = latestDecisions(comments);
    return {
      link: linkView(link, comments),
      assets: shown.map((a, i) => ({ id: a.id, name: a.name, type: a.type, available: a.status === "ready" && !a.deleted_at, preview_url: previews[i], decision: decided[a.id] ?? null })),
      comments: comments.map(commentView),
      canManage: CAN.edit.includes(membership.role),
      canComment: COMMENTERS.includes(membership.role),
    };
  });

/** Make a link. The token is returned once and only its hash is kept, so it can't be shown again. */
export const createReviewLink = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({
    tenantId: id,
    projectId: id,
    title: z.string().trim().max(REVIEW.TITLE_MAX),
    message: z.string().trim().max(REVIEW.MESSAGE_MAX).default(""),
    assetIds: z.array(id).max(REVIEW.MAX_ASSETS),
    expiresInDays: z.number().int(),
    password: z.string().max(REVIEW.PASSWORD_MAX).nullable().default(null),
    allowDownload: z.boolean().default(false),
  }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.edit);
    const project = await getOwned(entities, "Project", data.projectId, workspace.id);
    const assetIds = [...new Set(data.assetIds)];
    const problems = checkNewLink({ ...data, assetIds });
    if (problems.length) throw new AccessError(problems.join(" "), 400);
    const assets = await Promise.all(assetIds.map((a) => entities.Asset.get(a).catch(() => null)));
    if (assets.some((a) => !a || a.tenant_id !== workspace.id || a.status !== "ready" || a.deleted_at)) throw new AccessError("One of the chosen assets isn't available.", 404);
    if (assets.some(isEvidence)) throw new AccessError("Consent documents can't be shared on a review link.", 400);

    const token = newToken();
    const pw = data.password ? await hashPassword(data.password) : null;
    const link = await entities.ReviewLink.create({
      tenant_id: workspace.id, project_id: project.id, title: data.title, message: data.message, asset_ids: assetIds,
      token_hash: await hashToken(token), token_hint: token.slice(-4),
      ...(pw ? { password_salt: pw.salt, password_hash: pw.hash } : {}),
      expires_at: new Date(Date.now() + data.expiresInDays * 864e5).toISOString(), allow_download: data.allowDownload,
      created_by_email: normalizeEmail(context.user.email), view_count: 0, failed_attempts: 0,
    });
    await logActivity({ context, entities, tenantId: workspace.id, action: "review.create", target: { type: "review_link", id: link.id, name: link.title }, detail: { assets: assetIds.length, expires_in_days: data.expiresInDays, password: Boolean(pw), downloads: data.allowDownload } });
    return { id: link.id, token };
  });

/** Turn a link off for good. */
export const revokeReviewLink = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, linkId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.edit);
    const link = await getOwned(entities, "ReviewLink", data.linkId, workspace.id);
    if (!link.revoked_at) {
      await entities.ReviewLink.update(link.id, { revoked_at: new Date().toISOString(), revoked_by: normalizeEmail(context.user.email) });
      await logActivity({ context, entities, tenantId: workspace.id, action: "review.revoke", target: { type: "review_link", id: link.id, name: link.title } });
    }
    return { ok: true };
  });

/** A member's reply, shown to reviewers on the link with the workspace name. */
export const replyToReview = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, linkId: id, assetId: id, body: z.string().trim().max(REVIEW.BODY_MAX) }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, COMMENTERS);
    const link = await getOwned(entities, "ReviewLink", data.linkId, workspace.id);
    if (!(link.asset_ids ?? []).includes(data.assetId)) throw new AccessError("That asset isn't part of this review.", 404);
    const problems = checkComment({ name: "member", body: data.body, decision: "comment" });
    if (problems.length) throw new AccessError(problems.join(" "), 400);
    const count = (await entities.ReviewComment.filter({ tenant_id: workspace.id, review_link_id: link.id }, "-created_date", REVIEW.MAX_COMMENTS)).length;
    if (count >= REVIEW.MAX_COMMENTS) throw new AccessError("This review has reached its comment limit.", 409);
    // Reviewers see the member's name, never their email address.
    const name = String(context.user.full_name ?? "").trim().slice(0, REVIEW.NAME_MAX) || "Team member";
    const c = await entities.ReviewComment.create({
      tenant_id: workspace.id, review_link_id: link.id, project_id: link.project_id, asset_id: data.assetId,
      author_type: "member", author_name: name, member_email: normalizeEmail(context.user.email), body: data.body, decision: "comment",
    });
    await logActivity({ context, entities, tenantId: workspace.id, action: "review.reply", target: { type: "review_link", id: link.id, name: link.title } });
    return { comment: commentView(c) };
  });

/** Mark a comment resolved (or open again). Only the team sees this. */
export const resolveReviewComment = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, commentId: id, resolved: z.boolean() }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, CAN.edit);
    const c = await getOwned(entities, "ReviewComment", data.commentId, workspace.id);
    if (data.resolved && !c.resolved_at) {
      const link = await entities.ReviewLink.get(c.review_link_id).catch(() => null);
      await logActivity({ context, entities, tenantId: workspace.id, action: "review.resolve", target: { type: "review_link", id: c.review_link_id, name: link?.title } });
    }
    await entities.ReviewComment.update(c.id, data.resolved ? { resolved_at: new Date().toISOString(), resolved_by: normalizeEmail(context.user.email) } : { resolved_at: null, resolved_by: null });
    return { ok: true };
  });
