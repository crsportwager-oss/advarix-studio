// Server functions for in-app comments and assignments (Section 39). Every member can read a
// project's comments and tasks; commenting, task management and moderation follow src/lib/collab.js.
import { createServerFn } from "@tanstack/react-start";
import { emailSender, sendNotifications } from "@/lib/notify.server";
import { z } from "zod";
import { logActivity } from "@/lib/activity.server";
import { requireUser } from "@/lib/auth-middleware";
import {
  COLLAB, COMMENT_ROLES, TASK_ROLES, checkCommentBody, checkTask, commentRights, extractMentions, sortTasks, taskRights, toThreads,
} from "@/lib/collab";
import { DELIVERY, EMAIL_KINDS, REMINDER_HOUR, SNOOZE, VIBRATION, alertFor, deviceAlerts, cleanQuiet, deliveryOf, emailPrefs, isQuiet, normalizePolicy, oneLine, pushPrefs, quietOf, snoozeUntil, threadSnoozedUntil, usesDefaults, validTimeZone, withSnooze } from "@/lib/notify";
import { updateCommentText } from "@/lib/inbox.server";
import { readVapid } from "@/lib/notify.server";
import { checkSubscription, sendWebPush } from "@/lib/webpush.server";
import { isEvidence } from "@/lib/uploads.server";
import { AccessError, getOwned, normalizeEmail, requireWorkspaceRole } from "@/lib/workspace.server";

const id = z.string().min(1).max(100);
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const nowIso = () => new Date().toISOString();

const activeMembers = async (entities, tenantId) =>
  [...new Set((await entities.Membership.filter({ tenant_id: tenantId, status: "active" }, "-created_date", 500)).map((m) => normalizeEmail(m.user_email)))].sort();

const projectAssets = async (entities, tenantId, projectId) =>
  (await entities.Asset.filter({ tenant_id: tenantId, project_id: projectId }, "-created_date", 500))
    .filter((a) => !a.deleted_at && !isEvidence(a))
    .map((a) => ({ id: a.id, name: a.name, type: a.type }));

/** An asset the caller may pin a comment or task to: it must be one of this project's assets. */
async function pinnable(entities, tenantId, projectId, assetId) {
  if (!assetId) return null;
  const asset = await getOwned(entities, "Asset", assetId, tenantId);
  if (asset.project_id !== projectId || asset.deleted_at || isEvidence(asset)) throw new AccessError("That asset isn't part of this project.", 400);
  return asset;
}

const commentView = (c, role, email) => ({
  id: c.id, project_id: c.project_id, asset_id: c.asset_id ?? null, parent_id: c.parent_id ?? null,
  author_email: c.author_email, author_name: c.author_name || c.author_email,
  body: c.deleted_at ? "" : c.body, mentions: c.deleted_at ? [] : c.mentions ?? [],
  created_date: c.created_date, edited_at: c.edited_at ?? null, deleted_at: c.deleted_at ?? null,
  resolved_at: c.resolved_at ?? null, resolved_by: c.resolved_by ?? null,
  can: commentRights(c, role, email),
});

const taskView = (t, role, email) => ({
  id: t.id, project_id: t.project_id, asset_id: t.asset_id ?? null, title: t.title, notes: t.notes ?? "",
  assignee_email: t.assignee_email || null, due_date: t.due_date || null, status: t.status,
  created_by_email: t.created_by_email, created_date: t.created_date, completed_at: t.completed_at ?? null, completed_by: t.completed_by ?? null,
  can: taskRights(t, role, email),
});

// ---------- Comments ----------

/** A project's comment threads, the members who can be mentioned and the assets a thread can be about. */
export const getComments = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, projectId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace, membership } = await requireWorkspaceRole(context, data.tenantId);
    const project = await getOwned(entities, "Project", data.projectId, workspace.id);
    const email = normalizeEmail(context.user.email);
    const [comments, members, assets] = await Promise.all([
      entities.Comment.filter({ tenant_id: workspace.id, project_id: project.id }, "created_date", COLLAB.MAX_COMMENTS),
      activeMembers(entities, workspace.id),
      projectAssets(entities, workspace.id, project.id),
    ]);
    const views = comments.filter((c) => c.tenant_id === workspace.id).map((c) => commentView(c, membership.role, email));
    const threads = toThreads(views).map((t) => ({ ...t, snoozed_until: threadSnoozedUntil(membership, t.id) }));
    return { threads, members, assets, me: email, canComment: COMMENT_ROLES.includes(membership.role) };
  });

/** Snooze (or unsnooze) reply notifications from one thread, for the signed-in member only. */
export const setThreadSnooze = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, commentId: id, option: z.enum([...Object.keys(SNOOZE), "off"]), timeZone: z.string().max(64).optional() }))
  .handler(async ({ data, context }) => {
    const { entities, workspace, membership } = await requireWorkspaceRole(context, data.tenantId);
    const thread = await getOwned(entities, "Comment", data.commentId, workspace.id);
    if (thread.parent_id) throw new AccessError("Snooze the thread from its first comment.", 400);
    const now = Date.now();
    const until = data.option === "off" ? null : snoozeUntil(data.option, now, validTimeZone(data.timeZone) ?? membership.reminder_timezone);
    await entities.Membership.update(membership.id, { thread_snoozes: withSnooze(membership.thread_snoozes, thread.id, until, now) });
    return { snoozed_until: until };
  });

export const addComment = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, projectId: id, body: z.string().max(COLLAB.MAX_BODY + 100), assetId: id.nullable().optional(), parentId: id.nullable().optional() }))
  .handler(async ({ data, context }) => {
    const { entities, workspace, membership } = await requireWorkspaceRole(context, data.tenantId, COMMENT_ROLES);
    const project = await getOwned(entities, "Project", data.projectId, workspace.id);
    const problems = checkCommentBody(data.body);
    if (problems.length) throw new AccessError(problems.join(" "), 400);
    const email = normalizeEmail(context.user.email);

    let parent = null;
    if (data.parentId) {
      parent = await getOwned(entities, "Comment", data.parentId, workspace.id);
      if (parent.parent_id) parent = await getOwned(entities, "Comment", parent.parent_id, workspace.id);
      if (parent.project_id !== project.id) throw new AccessError("Not found.", 404);
      if (parent.deleted_at) throw new AccessError("That thread's first comment was deleted, so it can't take new replies.", 409);
    }
    // Replies belong to their thread's asset; a new thread can be about one of the project's assets.
    const asset = parent ? null : await pinnable(entities, workspace.id, project.id, data.assetId);
    const members = await activeMembers(entities, workspace.id);
    const mentions = extractMentions(data.body, members).filter((m) => m !== email);

    const comment = await entities.Comment.create({
      tenant_id: workspace.id, project_id: project.id, asset_id: parent ? parent.asset_id ?? null : asset?.id ?? null,
      parent_id: parent?.id ?? null, author_email: email, author_name: context.user.full_name || email,
      body: data.body.trim(), mentions,
    });
    // A reply reopens a resolved thread, so new feedback isn't hidden.
    if (parent?.resolved_at) await entities.Comment.update(parent.id, { resolved_at: null, resolved_by: null });

    // Emails: mentioned members, then everyone else already in the thread (once each).
    const send = emailSender(context);
    const mailData = { actorName: context.user.full_name || email, actorEmail: email, projectId: project.id, projectName: project.name, workspaceName: workspace.name, body: comment.body, commentId: comment.id };
    const mailing = [sendNotifications({ entities, send, tenantId: workspace.id, kind: "mention", recipients: mentions, actorEmail: email, ref: comment.id, data: mailData })];
    if (parent) {
      const earlier = await entities.Comment.filter({ tenant_id: workspace.id, parent_id: parent.id }, "created_date", 200);
      const inThread = [parent, ...earlier].filter((c) => !c.deleted_at).map((c) => c.author_email).filter((e) => !mentions.includes(e));
      mailing.push(sendNotifications({ entities, send, tenantId: workspace.id, kind: "reply", recipients: inThread, actorEmail: email, ref: parent.id, data: mailData }));
    }
    await Promise.all(mailing);
    await logActivity({
      context, entities, tenantId: workspace.id, action: "comment.add", target: { type: "project", id: project.id, name: project.name },
      detail: { reply: Boolean(parent), mentions: mentions.length, asset: asset?.name ?? null },
    });
    return { comment: commentView(comment, membership.role, email) };
  });

export const editComment = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, commentId: id, body: z.string().max(COLLAB.MAX_BODY + 100) }))
  .handler(async ({ data, context }) => {
    const { entities, workspace, membership } = await requireWorkspaceRole(context, data.tenantId, COMMENT_ROLES);
    const comment = await getOwned(entities, "Comment", data.commentId, workspace.id);
    const email = normalizeEmail(context.user.email);
    if (!commentRights(comment, membership.role, email).edit) throw new AccessError("You can only edit your own comments.");
    const problems = checkCommentBody(data.body);
    if (problems.length) throw new AccessError(problems.join(" "), 400);
    const mentions = extractMentions(data.body, await activeMembers(entities, workspace.id)).filter((m) => m !== email);
    const updated = await entities.Comment.update(comment.id, { body: data.body.trim(), mentions, edited_at: nowIso() });
    const project = await entities.Project.get(comment.project_id).catch(() => null);
    await updateCommentText({ entities, tenantId: workspace.id, commentId: comment.id, text: updated.body ?? data.body.trim(), projectName: project?.name });
    return { comment: commentView({ ...comment, ...updated }, membership.role, email) };
  });

/** Deleting keeps a placeholder so replies still make sense; the text and mentions are removed. */
export const deleteComment = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, commentId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace, membership } = await requireWorkspaceRole(context, data.tenantId);
    const comment = await getOwned(entities, "Comment", data.commentId, workspace.id);
    const email = normalizeEmail(context.user.email);
    if (!commentRights(comment, membership.role, email).remove) throw new AccessError("You can only delete your own comments.");
    await entities.Comment.update(comment.id, { body: "", mentions: [], deleted_at: nowIso(), deleted_by: email });
    await updateCommentText({ entities, tenantId: workspace.id, commentId: comment.id, text: null });
    const project = await entities.Project.get(comment.project_id).catch(() => null);
    await logActivity({
      context, entities, tenantId: workspace.id, action: "comment.delete", target: { type: "project", id: comment.project_id, name: project?.name },
      detail: { own: comment.author_email === email },
    });
    return { ok: true };
  });

export const setThreadResolved = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, commentId: id, resolved: z.boolean() }))
  .handler(async ({ data, context }) => {
    const { entities, workspace, membership } = await requireWorkspaceRole(context, data.tenantId, COMMENT_ROLES);
    const comment = await getOwned(entities, "Comment", data.commentId, workspace.id);
    if (comment.parent_id) throw new AccessError("Resolve the thread from its first comment.", 400);
    const email = normalizeEmail(context.user.email);
    if (!commentRights(comment, membership.role, email).resolve) throw new AccessError("Only the person who started the thread, or an owner, admin or editor, can resolve it.");
    if (data.resolved === Boolean(comment.resolved_at)) return { ok: true };
    await entities.Comment.update(comment.id, data.resolved ? { resolved_at: nowIso(), resolved_by: email } : { resolved_at: null, resolved_by: null });
    if (data.resolved) {
      const project = await entities.Project.get(comment.project_id).catch(() => null);
      await logActivity({ context, entities, tenantId: workspace.id, action: "comment.resolve", target: { type: "project", id: comment.project_id, name: project?.name } });
    }
    return { ok: true };
  });

// ---------- Tasks ----------

const emailAssignee = (context, entities, workspace, project, task, taskId) => sendNotifications({
  entities, send: emailSender(context), tenantId: workspace.id, kind: "assignment", recipients: [task.assignee_email], ref: taskId,
  actorEmail: context.user.email,
  data: { actorName: context.user.full_name || normalizeEmail(context.user.email), projectId: project.id, projectName: project.name, workspaceName: workspace.name, taskTitle: task.title, dueDate: task.due_date || null },
});

/** A project's tasks, the members they can be assigned to and the assets they can be about. */
export const getTasks = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, projectId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace, membership } = await requireWorkspaceRole(context, data.tenantId);
    const project = await getOwned(entities, "Project", data.projectId, workspace.id);
    const email = normalizeEmail(context.user.email);
    const [tasks, members, assets] = await Promise.all([
      entities.Task.filter({ tenant_id: workspace.id, project_id: project.id }, "-created_date", COLLAB.MAX_TASKS),
      activeMembers(entities, workspace.id),
      projectAssets(entities, workspace.id, project.id),
    ]);
    return {
      tasks: sortTasks(tasks.filter((t) => t.tenant_id === workspace.id).map((t) => taskView(t, membership.role, email))),
      members, assets, me: email, canManage: TASK_ROLES.includes(membership.role),
    };
  });

const taskInput = z.object({
  title: z.string().max(COLLAB.MAX_TITLE + 50),
  notes: z.string().max(COLLAB.MAX_NOTES + 50).optional().default(""),
  assignee_email: z.string().max(320).nullable().optional(),
  due_date: day.nullable().optional(),
  asset_id: id.nullable().optional(),
});

export const saveTask = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, projectId: id, taskId: id.nullable().optional(), task: taskInput }))
  .handler(async ({ data, context }) => {
    const { entities, workspace, membership } = await requireWorkspaceRole(context, data.tenantId, TASK_ROLES);
    const project = await getOwned(entities, "Project", data.projectId, workspace.id);
    const email = normalizeEmail(context.user.email);
    const assignee = data.task.assignee_email ? normalizeEmail(data.task.assignee_email) : null;
    const input = { ...data.task, assignee_email: assignee };
    const problems = checkTask(input, await activeMembers(entities, workspace.id));
    if (problems.length) throw new AccessError(problems.join(" "), 400);
    const asset = await pinnable(entities, workspace.id, project.id, data.task.asset_id);
    const fields = {
      title: data.task.title.trim(), notes: (data.task.notes ?? "").trim(), assignee_email: assignee,
      due_date: data.task.due_date || null, asset_id: asset?.id ?? null,
    };
    const target = { type: "task", name: fields.title };

    if (data.taskId) {
      const existing = await getOwned(entities, "Task", data.taskId, workspace.id);
      if (existing.project_id !== project.id) throw new AccessError("Not found.", 404);
      const updated = await entities.Task.update(existing.id, fields);
      const reassigned = (existing.assignee_email || null) !== assignee;
      if (reassigned && assignee) await emailAssignee(context, entities, workspace, project, { ...existing, ...fields }, existing.id);
      await logActivity({
        context, entities, tenantId: workspace.id, action: reassigned ? "task.assign" : "task.update", target: { ...target, id: existing.id },
        detail: reassigned ? { to: assignee ?? "nobody", from: existing.assignee_email || "nobody" } : { project: project.name },
      });
      return { task: taskView({ ...existing, ...updated }, membership.role, email) };
    }
    const created = await entities.Task.create({ tenant_id: workspace.id, project_id: project.id, ...fields, status: "open", created_by_email: email });
    if (assignee) await emailAssignee(context, entities, workspace, project, fields, created.id);
    await logActivity({
      context, entities, tenantId: workspace.id, action: "task.create", target: { ...target, id: created.id },
      detail: { project: project.name, assigned_to: assignee, due: fields.due_date },
    });
    return { task: taskView(created, membership.role, email) };
  });

export const setTaskStatus = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, taskId: id, status: z.enum(["open", "in_progress", "done"]) }))
  .handler(async ({ data, context }) => {
    const { entities, workspace, membership } = await requireWorkspaceRole(context, data.tenantId);
    const task = await getOwned(entities, "Task", data.taskId, workspace.id);
    const email = normalizeEmail(context.user.email);
    if (!taskRights(task, membership.role, email).setStatus) throw new AccessError("Only the person it's assigned to, or an owner, admin or editor, can change this task.");
    if (task.status === data.status) return { task: taskView(task, membership.role, email) };
    const done = data.status === "done";
    const updated = await entities.Task.update(task.id, { status: data.status, completed_at: done ? nowIso() : null, completed_by: done ? email : null });
    await logActivity({ context, entities, tenantId: workspace.id, action: "task.status", target: { type: "task", id: task.id, name: task.title }, detail: { from: task.status, to: data.status } });
    return { task: taskView({ ...task, ...updated }, membership.role, email) };
  });

export const deleteTask = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, taskId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, TASK_ROLES);
    const task = await getOwned(entities, "Task", data.taskId, workspace.id);
    await entities.Task.delete(task.id);
    await logActivity({ context, entities, tenantId: workspace.id, action: "task.delete", target: { type: "task", id: task.id, name: task.title } });
    return { ok: true };
  });

// ---------- My work ----------

/** The caller's open tasks (and those finished in the last week) and recent comments that mention them. */
export const getMyWork = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace, membership } = await requireWorkspaceRole(context, data.tenantId);
    const email = normalizeEmail(context.user.email);
    const weekAgo = new Date(Date.now() - 7 * 864e5).toISOString();
    const [tasks, recent] = await Promise.all([
      entities.Task.filter({ tenant_id: workspace.id, assignee_email: email }, "-created_date", 500),
      // Recent comments, newest first; mentions are matched here so no index on the list is needed.
      entities.Comment.filter({ tenant_id: workspace.id }, "-created_date", 1000),
    ]);
    const mine = tasks.filter((t) => t.tenant_id === workspace.id && (t.status !== "done" || (t.completed_at ?? "") >= weekAgo));
    const mentions = recent.filter((c) => c.tenant_id === workspace.id && !c.deleted_at && (c.mentions ?? []).includes(email)).slice(0, 50);
    const projectIds = [...new Set([...mine.map((t) => t.project_id), ...mentions.map((c) => c.project_id)])];
    const projects = Object.fromEntries((await Promise.all(projectIds.map((p) => entities.Project.get(p).catch(() => null))))
      .filter((p) => p && p.tenant_id === workspace.id).map((p) => [p.id, p.name]));
    return {
      tasks: sortTasks(mine.map((t) => ({ ...taskView(t, membership.role, email), project_name: projects[t.project_id] ?? "Project" }))),
      mentions: mentions.map((c) => ({ ...commentView(c, membership.role, email), project_name: projects[c.project_id] ?? "Project" })),
      seenAt: membership.inbox_seen_at ?? null,
      me: email,
    };
  });

const timeZoneInput = z.string().max(64).optional();
/**
 * Saving makes the member's choices their own, so later changes to the workspace defaults don't
 * move them. Switching to a summary starts its window now, so the first one doesn't repeat emails
 * already sent; keeping the same delivery keeps the window, so nothing waiting is lost.
 */
function deliveryChange(membership, policy, delivery) {
  if (delivery !== deliveryOf(membership, policy)) return { email_delivery: delivery, digest_last_at: new Date().toISOString(), digest_last_date: null };
  if (membership.email_delivery) return {};
  const window = membership.digest_last_at ?? normalizePolicy(policy).delivery_since;
  return { email_delivery: delivery, ...(window ? { digest_last_at: window } : {}) };
}
const quietInput = z.object({ enabled: z.boolean(), start: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/), end: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/), weekends: z.boolean() });
const kindFlags = z.object(Object.fromEntries(Object.keys(EMAIL_KINDS).map((k) => [k, z.boolean()])));
/** The browser's time zone, if it's real and different from what's saved. */
const zoneChange = (membership, tz) => {
  const zone = validTimeZone(tz);
  return zone && zone !== membership.reminder_timezone ? { reminder_timezone: zone } : {};
};

/** Remember that the caller has seen My work (so older mentions stop showing as new) and their time zone. */
export const markWorkSeen = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, timeZone: timeZoneInput }))
  .handler(async ({ data, context }) => {
    const { entities, membership } = await requireWorkspaceRole(context, data.tenantId);
    await entities.Membership.update(membership.id, { inbox_seen_at: nowIso(), ...zoneChange(membership, data.timeZone) });
    return { ok: true };
  });

// ---------- Email settings ----------

/** Which notification emails the caller gets from this workspace. */
export const getEmailSettings = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace, membership } = await requireWorkspaceRole(context, data.tenantId);
    const policy = workspace.notification_policy ?? null;
    const email = normalizeEmail(context.user.email);
    const vapid = await readVapid().catch(() => null);
    const devices = await entities.PushSubscription.filter({ tenant_id: workspace.id, user_email: email }, "-created_date", 10);
    return {
      prefs: emailPrefs(membership, policy), pushPrefs: pushPrefs(membership, policy), delivery: deliveryOf(membership, policy), email,
      // What the workspace's admins allow; the dialog shows switches as off and locked when not.
      allowed: { email: normalizePolicy(policy).email, push: normalizePolicy(policy).push }, usesDefaults: usesDefaults(membership),
      quiet: quietOf(membership, policy), quietNow: isQuiet(membership, policy), timeZone: membership.reminder_timezone ?? null, reminderHour: REMINDER_HOUR,
      // The VAPID public key isn't secret: browsers need it to subscribe.
      push: { ready: Boolean(vapid), publicKey: vapid?.publicKey ?? null, devices: devices.map((d) => ({ id: d.id, label: d.label || "A browser", endpoint: d.endpoint, created_date: d.created_date, last_sent_at: d.last_sent_at ?? null, alerts: deviceAlerts(d) })) },
    };
  });

export const saveEmailSettings = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, prefs: kindFlags, pushPrefs: kindFlags.optional(), delivery: z.enum(Object.keys(DELIVERY)).optional(), quiet: quietInput.optional(), timeZone: timeZoneInput }))
  .handler(async ({ data, context }) => {
    const { entities, workspace, membership } = await requireWorkspaceRole(context, data.tenantId);
    const policy = workspace.notification_policy ?? null;
    const delivery = data.delivery ?? deliveryOf(membership, policy);
    const change = {
      email_prefs: data.prefs,
      ...(data.pushPrefs ? { push_prefs: data.pushPrefs } : {}),
      ...zoneChange(membership, data.timeZone),
      ...deliveryChange(membership, policy, delivery),
      // Saving makes quiet hours the member's own too.
      quiet_hours: data.quiet ? cleanQuiet(data.quiet) : quietOf(membership, policy),
    };
    await entities.Membership.update(membership.id, change);
    return { prefs: data.prefs, pushPrefs: data.pushPrefs ?? pushPrefs(membership, policy), delivery, quiet: data.quiet ? cleanQuiet(data.quiet) : quietOf(membership, policy), usesDefaults: false };
  });

// ---------- Push devices ----------

const MAX_DEVICES = 10;

/** Save this browser's push subscription for the caller in this workspace (replacing the same browser's old one). */
export const addPushDevice = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({
    tenantId: id,
    subscription: z.object({ endpoint: z.string().max(1000), keys: z.object({ p256dh: z.string().max(200), auth: z.string().max(100) }) }),
    label: z.string().max(60).optional(),
  }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId);
    if (!(await readVapid().catch(() => null))) throw new AccessError("Push notifications aren't set up for this app yet.", 503);
    if (!normalizePolicy(workspace.notification_policy).push) throw new AccessError("Push notifications are turned off for this workspace by its admins.", 409);
    const problems = checkSubscription(data.subscription);
    if (problems.length) throw new AccessError(problems.join(" "), 400);
    const email = normalizeEmail(context.user.email);
    const mine = await entities.PushSubscription.filter({ tenant_id: workspace.id, user_email: email }, "-created_date", 50);
    const same = mine.find((d) => d.endpoint === data.subscription.endpoint);
    const fields = { p256dh: data.subscription.keys.p256dh, auth: data.subscription.keys.auth, label: oneLine(data.label || "A browser", 60), failures: 0 };
    if (same) {
      await entities.PushSubscription.update(same.id, fields);
      return { id: same.id };
    }
    // Keep the newest few; a browser that stopped answering is cleaned up when sending fails.
    for (const old of mine.slice(MAX_DEVICES - 1)) await entities.PushSubscription.delete(old.id).catch(() => null);
    const created = await entities.PushSubscription.create({ tenant_id: workspace.id, user_email: email, endpoint: data.subscription.endpoint, ...fields });
    return { id: created.id };
  });

export const removePushDevice = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, deviceId: id.optional(), endpoint: z.string().max(1000).optional() }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId);
    const email = normalizeEmail(context.user.email);
    const mine = await entities.PushSubscription.filter({ tenant_id: workspace.id, user_email: email }, "-created_date", 50);
    const gone = mine.filter((d) => d.id === data.deviceId || (data.endpoint && d.endpoint === data.endpoint));
    for (const d of gone) await entities.PushSubscription.delete(d.id);
    return { removed: gone.length };
  });

/** Sound and vibration for one of the caller's own push devices. */
export const setPushDeviceAlerts = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, deviceId: id, soundKinds: z.array(z.enum(Object.keys(EMAIL_KINDS))).max(10), vibration: z.enum(Object.keys(VIBRATION)) }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId);
    const device = await getOwned(entities, "PushSubscription", data.deviceId, workspace.id);
    if (normalizeEmail(device.user_email) !== normalizeEmail(context.user.email)) throw new AccessError("Not found.", 404);
    const changes = { sound_kinds: [...new Set(data.soundKinds)], vibration: data.vibration };
    await entities.PushSubscription.update(device.id, changes);
    return { alerts: deviceAlerts(changes) };
  });

/** Send a test notification to the caller's own devices, so they can see push works. */
export const sendTestPush = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId);
    const vapid = await readVapid().catch(() => null);
    if (!vapid) throw new AccessError("Push notifications aren't set up for this app yet.", 503);
    if (!normalizePolicy(workspace.notification_policy).push) throw new AccessError("Push notifications are turned off for this workspace by its admins.", 409);
    const email = normalizeEmail(context.user.email);
    const devices = await entities.PushSubscription.filter({ tenant_id: workspace.id, user_email: email }, "-created_date", 10);
    if (!devices.length) throw new AccessError("Turn on push on a device first.", 409);
    const payload = { title: "Push notifications are on", body: `You'll get notifications from ${oneLine(workspace.name, 60)} here.`, url: `/w/${workspace.id}/work`, tag: "test" };
    // A test always makes a sound, with each device's vibration, so people can check what they chose.
    const results = await Promise.all(devices.map(async (d) => {
      const r = await sendWebPush({ subscription: { endpoint: d.endpoint, keys: { p256dh: d.p256dh, auth: d.auth } }, payload: { ...payload, ...alertFor(d, "test") }, vapid });
      if (r.gone) await entities.PushSubscription.delete(d.id).catch(() => null);
      return r;
    }));
    return { sent: results.filter((r) => r.ok).length, removed: results.filter((r) => r.gone).length, total: devices.length };
  });
