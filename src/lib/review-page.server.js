// Server-only: the outside reviewer's page for a review link (Section 39), rendered as plain HTML with
// no scripts. It runs for visitors without a login, so it only ever reads the one link the token
// proves, and only the assets and comments of that link. Kept apart from the route so it can be tested.
import { logActivity } from "@/lib/activity.server";
import { sendNotifications } from "@/lib/notify.server";
import { checkSession, hashToken, makeSession, verifyPassword } from "@/lib/review-crypto";
import { DECISION_LABEL, REVIEW, feedbackRecipients, afterFailedPassword, checkComment, isLocked, isWellFormedToken, latestDecisions, linkStatus } from "@/lib/review-links";
import { isEvidence } from "@/lib/uploads.server";
import { isLiveWorkspace } from "@/lib/workspace-deletion";

export const REVIEW_BASE = "/api/public-routes/review";
const SESSION_COOKIE = "rv_s";
const NAME_COOKIE = "rv_name";

const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const when = (iso) => new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" }).format(new Date(iso)) + " UTC";

export function parseCookies(header) {
  const out = {};
  for (const part of String(header ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}

const SECURITY_HEADERS = {
  "Content-Type": "text/html; charset=utf-8",
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer", // the token is in the URL: never send it to other sites
  "X-Robots-Tag": "noindex, nofollow",
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy": "default-src 'none'; img-src https: data:; media-src https:; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
};

const page = (status, title, body, extraHeaders = {}) => ({
  status,
  headers: { ...SECURITY_HEADERS, ...extraHeaders },
  body: `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>${esc(title)}</title><style>${CSS}</style></head><body><main>${body}</main><footer>Shared with Advarix Studio. Only the files on this page can be seen through this link.</footer></body></html>`,
});
const redirect = (location, extraHeaders = {}) => ({ status: 303, headers: { Location: location, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer", ...extraHeaders }, body: "" });

const unavailable = (status, heading, text) => page(status, heading, `<section class="card narrow"><h1>${esc(heading)}</h1><p class="muted">${esc(text)}</p></section>`);

/** Shown when the storage or records service fails, so reviewers never see a raw error. */
export const outagePage = () => unavailable(503, "This review can't be opened right now", "Please try again in a few minutes.");

const ERRORS = {
  password: "That password isn't right.",
  locked: `Too many wrong passwords. Try again in ${REVIEW.LOCK_MINUTES} minutes.`,
  comment: "Your comment couldn't be saved. Check it and try again.",
  full: "This review has reached its comment limit. Contact the person who sent it.",
  asset: "That file isn't part of this review.",
};

async function findLink(entities, token) {
  if (!isWellFormedToken(token)) return null;
  const rows = await entities.ReviewLink.filter({ token_hash: await hashToken(token) }, "-created_date", 1);
  return rows[0] ?? null;
}

/** Assets of this link only, in the order chosen, skipping anything deleted, private or from another workspace. */
async function linkAssets(entities, link) {
  const rows = await Promise.all((link.asset_ids ?? []).slice(0, REVIEW.MAX_ASSETS).map((id) => entities.Asset.get(id).catch(() => null)));
  return rows.filter((a) => a && a.tenant_id === link.tenant_id && a.status === "ready" && !a.deleted_at && !isEvidence(a));
}

/**
 * Handle one request to a review link page.
 * deps: { entities (service role), signedUrl(asset, seconds) }
 */
export async function handleReview({ method, token, search, form, cookieHeader, now = Date.now(), deps }) {
  const { entities } = deps;
  const base = `${REVIEW_BASE}/${token}`;
  const link = await findLink(entities, token);
  const status = linkStatus(link, now);
  if (status === "missing") return unavailable(404, "This review link isn't available", "Check that you have the whole link, or ask the person who sent it for a new one.");
  if (status === "revoked") return unavailable(410, "This review link was turned off", "Ask the person who sent it for a new link.");
  if (status === "expired") return unavailable(410, "This review link has expired", "Ask the person who sent it for a new link.");
  // A workspace that is closed, locked for deletion or erased shares nothing, and takes no comments.
  if (!isLiveWorkspace(await entities.Workspace.get(link.tenant_id).catch(() => null))) {
    return unavailable(410, "This review isn't available", "The team that shared it has closed it. Ask them for a new link if you still need it.");
  }

  const cookies = parseCookies(cookieHeader);
  const cookieAttrs = `Path=${base}; HttpOnly; Secure; SameSite=Lax`;
  const needsPassword = Boolean(link.password_hash);
  const unlocked = !needsPassword || (await checkSession(link, cookies[SESSION_COOKIE], now));

  if (method === "POST") {
    const action = form?.get("action");
    if (action === "password") {
      if (!needsPassword || unlocked) return redirect(base);
      if (isLocked(link, now)) return redirect(`${base}?e=locked`);
      if (await verifyPassword(String(form.get("password") ?? "").slice(0, REVIEW.PASSWORD_MAX), link)) {
        if (link.failed_attempts) await entities.ReviewLink.update(link.id, { failed_attempts: 0 });
        return redirect(base, { "Set-Cookie": `${SESSION_COOKIE}=${await makeSession(link, now)}; ${cookieAttrs}; Max-Age=${12 * 3600}` });
      }
      const change = afterFailedPassword(link, now);
      await entities.ReviewLink.update(link.id, change);
      return redirect(`${base}?e=${change.locked_until ? "locked" : "password"}`);
    }
    if (action === "comment") {
      if (!unlocked) return redirect(base);
      const assetId = String(form.get("asset_id") ?? "").slice(0, 100);
      const anchor = `#asset-${encodeURIComponent(assetId)}`;
      if (!(link.asset_ids ?? []).includes(assetId) || !(await linkAssets(entities, { ...link, asset_ids: [assetId] })).length) return redirect(`${base}?e=asset`);
      const input = { name: String(form.get("name") ?? "").trim(), body: String(form.get("body") ?? "").trim(), decision: String(form.get("decision") ?? "comment") };
      if (checkComment(input).length) return redirect(`${base}?e=comment&a=${encodeURIComponent(assetId)}${anchor}`);
      const existing = await entities.ReviewComment.filter({ tenant_id: link.tenant_id, review_link_id: link.id }, "-created_date", REVIEW.MAX_COMMENTS);
      if (existing.length >= REVIEW.MAX_COMMENTS) return redirect(`${base}?e=full${anchor}`);
      await entities.ReviewComment.create({
        tenant_id: link.tenant_id, review_link_id: link.id, project_id: link.project_id, asset_id: assetId,
        author_type: "reviewer", author_name: input.name, body: input.body, decision: input.decision,
      });
      const action = { approved: "review.approve", changes_requested: "review.changes" }[input.decision] ?? "review.comment";
      await logActivity({ entities, tenantId: link.tenant_id, action, actor: { type: "reviewer", name: input.name }, target: { type: "review_link", id: link.id, name: link.title }, detail: { asset_id: assetId } });
      if (deps.sendEmail) {
        const active = await entities.Membership.filter({ tenant_id: link.tenant_id, status: "active" }, "-created_date", 500);
        const recipients = feedbackRecipients(active, link.created_by_email);
        const project = recipients.length ? await entities.Project.get(link.project_id).catch(() => null) : null;
        if (recipients.length) await sendNotifications({
          entities, send: deps.sendEmail, appUrl: deps.appUrl, tenantId: link.tenant_id, kind: "review_feedback", recipients, ref: link.id,
          data: { actorName: input.name, projectId: link.project_id, projectName: project?.name, linkTitle: link.title, decision: input.decision, body: input.body },
        });
      }
      return redirect(`${base}?ok=1${anchor}`, { "Set-Cookie": `${NAME_COOKIE}=${encodeURIComponent(input.name)}; ${cookieAttrs}; Max-Age=${30 * 86400}` });
    }
    return redirect(base);
  }

  const error = ERRORS[search?.get("e")] ?? null;
  if (!unlocked) {
    const locked = isLocked(link, now);
    return page(200, "Password needed", `<section class="card narrow"><h1>This review needs a password</h1>
      <p class="muted">Enter the password you were given with the link.</p>
      ${error || locked ? `<p class="error" role="alert">${esc(locked ? ERRORS.locked : error)}</p>` : ""}
      <form method="post" action="${esc(base)}"><input type="hidden" name="action" value="password">
      <label for="pw">Password</label><input id="pw" name="password" type="password" required maxlength="${REVIEW.PASSWORD_MAX}" autocomplete="current-password" ${locked ? "disabled" : ""}>
      <button type="submit" ${locked ? "disabled" : ""}>Open review</button></form></section>`);
  }

  const [workspace, assets, comments] = await Promise.all([
    entities.Workspace.get(link.tenant_id).catch(() => null),
    linkAssets(entities, link),
    entities.ReviewComment.filter({ tenant_id: link.tenant_id, review_link_id: link.id }, "created_date", REVIEW.MAX_COMMENTS),
  ]);
  await entities.ReviewLink.update(link.id, { view_count: (link.view_count ?? 0) + 1, last_viewed_at: new Date(now).toISOString() }).catch(() => null);
  const urls = await Promise.all(assets.map((a) => deps.signedUrl(a, REVIEW.PREVIEW_SECONDS)));
  const decided = latestDecisions(comments);
  const savedName = cookies[NAME_COOKIE]?.slice(0, REVIEW.NAME_MAX) ?? "";
  const errorAsset = search?.get("a");
  const team = workspace?.name ?? "The team";

  const cards = assets.map((a, i) => {
    const url = urls[i];
    const preview = !url ? `<div class="ph">Preview unavailable</div>`
      : a.type === "image" ? `<img src="${esc(url)}" alt="${esc(a.name)}" loading="lazy">`
      : a.type === "video" ? `<video src="${esc(url)}" controls preload="metadata" ${link.allow_download ? "" : 'controlslist="nodownload"'}></video>`
      : a.type === "audio" ? `<audio src="${esc(url)}" controls preload="none" ${link.allow_download ? "" : 'controlslist="nodownload"'}></audio>`
      : `<div class="ph">${esc((a.mime_type ?? "File").split("/").pop().toUpperCase())}</div>`;
    const d = decided[a.id];
    const thread = comments.filter((c) => c.asset_id === a.id).map((c) => `<li class="${c.author_type === "member" ? "member" : ""}">
      <p class="meta"><strong>${esc(c.author_name)}</strong>${c.author_type === "member" ? ` <span class="tag">${esc(team)}</span>` : ""} · ${esc(when(c.created_date))}${c.decision !== "comment" ? ` · <span class="d-${esc(c.decision)}">${esc(DECISION_LABEL[c.decision])}</span>` : ""}</p>
      ${c.body ? `<p class="body">${esc(c.body)}</p>` : ""}</li>`).join("");
    return `<article class="card asset" id="asset-${esc(a.id)}">
      <div class="preview">${preview}</div>
      <div class="info">
        <div class="row"><h2>${esc(a.name)}</h2>${d ? `<span class="badge d-${esc(d.decision)}">${esc(DECISION_LABEL[d.decision])}</span>` : ""}</div>
        ${link.allow_download && url ? `<p><a href="${esc(url)}" rel="noreferrer" download>Download</a></p>` : ""}
        ${thread ? `<ul class="thread">${thread}</ul>` : `<p class="muted small">No comments yet.</p>`}
        ${error && errorAsset === a.id ? `<p class="error" role="alert">${esc(error)}</p>` : ""}
        <form method="post" action="${esc(base)}" class="comment">
          <input type="hidden" name="action" value="comment"><input type="hidden" name="asset_id" value="${esc(a.id)}">
          <label for="n-${esc(a.id)}">Your name</label><input id="n-${esc(a.id)}" name="name" required maxlength="${REVIEW.NAME_MAX}" value="${esc(savedName)}" autocomplete="name">
          <label for="b-${esc(a.id)}">Comment</label><textarea id="b-${esc(a.id)}" name="body" rows="3" maxlength="${REVIEW.BODY_MAX}" placeholder="What do you think?"></textarea>
          <fieldset><legend>Your decision</legend>
            <label class="opt"><input type="radio" name="decision" value="comment" checked> Just a comment</label>
            <label class="opt"><input type="radio" name="decision" value="approved"> Approve</label>
            <label class="opt"><input type="radio" name="decision" value="changes_requested"> Request changes</label>
          </fieldset>
          <button type="submit">Send</button>
        </form>
      </div></article>`;
  }).join("");

  const banner = search?.get("ok") ? `<p class="ok" role="status">Thanks, your feedback was sent to ${esc(team)}.</p>` : error && !errorAsset ? `<p class="error" role="alert">${esc(error)}</p>` : "";
  return page(200, link.title, `<header class="head"><p class="muted">${esc(team)} shared this for review</p><h1>${esc(link.title)}</h1>
    ${link.message ? `<p class="message">${esc(link.message)}</p>` : ""}
    <p class="muted small">${assets.length} file${assets.length === 1 ? "" : "s"} · Link works until ${esc(when(link.expires_at))}${link.allow_download ? "" : " · Preview only"}</p></header>
    ${banner}${cards || `<section class="card narrow"><p class="muted">The files in this review are no longer available.</p></section>`}`);
}

const CSS = `
*{box-sizing:border-box}body{margin:0;background:#070a14;color:#e7e9f2;font:15px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{max-width:1100px;margin:0 auto;padding:40px 20px}footer{max-width:1100px;margin:0 auto;padding:0 20px 40px;color:#8b90a5;font-size:12px}
h1{font-size:28px;margin:4px 0 8px}h2{font-size:16px;margin:0;word-break:break-word}
.muted{color:#8b90a5}.small{font-size:13px}.message{white-space:pre-wrap;max-width:70ch}
.card{background:#0e1220;border:1px solid #232a3d;border-radius:16px;padding:20px;margin:0 0 20px}
.narrow{max-width:440px;margin:60px auto}
.asset{display:grid;grid-template-columns:minmax(0,1.3fr) minmax(0,1fr);gap:24px}
@media(max-width:800px){.asset{grid-template-columns:1fr}}
.preview img,.preview video{width:100%;border-radius:10px;background:#000;display:block;max-height:640px;object-fit:contain}
.preview audio{width:100%}.ph{aspect-ratio:4/3;display:grid;place-items:center;border-radius:10px;background:#151a2b;color:#8b90a5}
.row{display:flex;gap:8px;align-items:flex-start;justify-content:space-between}
.badge{font-size:12px;border-radius:999px;padding:2px 10px;white-space:nowrap}
.d-approved{color:#22d3ee}.badge.d-approved{background:rgba(34,211,238,.15)}
.d-changes_requested{color:#fbbf24}.badge.d-changes_requested{background:rgba(251,191,36,.15)}
.thread{list-style:none;padding:0;margin:14px 0;display:grid;gap:10px}
.thread li{background:#151a2b;border-radius:10px;padding:10px 12px}.thread li.member{border-left:3px solid #22d3ee}
.meta{margin:0;font-size:12px;color:#8b90a5}.meta strong{color:#e7e9f2}.body{margin:4px 0 0;white-space:pre-wrap;word-break:break-word}
.tag{color:#22d3ee}
label{display:block;font-size:13px;margin:10px 0 4px}fieldset{border:0;padding:0;margin:10px 0 0}legend{font-size:13px;margin-bottom:4px}
.opt{display:inline-flex;gap:6px;align-items:center;margin:0 14px 4px 0}
input:not([type=radio]),textarea{width:100%;background:#070a14;color:#e7e9f2;border:1px solid #2c344b;border-radius:8px;padding:9px 10px;font:inherit}
input:focus,textarea:focus,button:focus,a:focus{outline:2px solid #22d3ee;outline-offset:2px}
button{margin-top:14px;background:#22d3ee;color:#04121a;border:0;border-radius:8px;padding:10px 18px;font:600 14px system-ui;cursor:pointer}
button:disabled{opacity:.5;cursor:not-allowed}a{color:#22d3ee}
.error{color:#fca5a5;background:rgba(239,68,68,.12);border-radius:8px;padding:8px 12px}
.ok{color:#a5f3fc;background:rgba(34,211,238,.12);border-radius:8px;padding:8px 12px}
.head{margin-bottom:24px}`;
