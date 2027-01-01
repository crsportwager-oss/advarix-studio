// Email notifications: which emails exist, members' choices, flood limits and the email text.
// Pure, shared by the server (src/lib/notify.server.js) and the settings screen.
import { cleanTemplates, fillTemplate } from "@/lib/email-templates";

/** Emails a member can turn on or off, per workspace. All start on. */
export const EMAIL_KINDS = {
  mention: { label: "Mentions", help: "Someone @mentions you in a comment." },
  assignment: { label: "Task assignments", help: "Someone assigns a task to you." },
  reply: { label: "Replies", help: "Someone replies in a thread you started or joined." },
  review_feedback: { label: "Reviewer feedback", help: "An outside reviewer comments on, approves or asks for changes on a review link you made." },
  due_reminder: { label: "Due-date reminders", help: "Around 8:00 your time: the day before a task of yours is due, the day it's due, and the day after if it's still open." },
  ad_connection: { label: "Ad account connections", help: "Owners and admins only: Meta, Google Ads or TikTok stopped accepting this workspace's connection, or the Meta sign-in expired, so ads can't be sent there until someone connects again. Sent at once." },
  escalation: { label: "Escalations", help: "A task has waited longer than one of this workspace's escalation rules allows, and the rule names you. Sent at once, even if you get a summary." },
};
/** Sent whatever the settings say, because the person isn't a member yet. */
export const TRANSACTIONAL = new Set(["invitation"]);

export const LIMITS = {
  // Don't send the same kind of email about the same thing to the same person more often than this.
  repeatMinutes: { mention: 0, assignment: 0, reply: 15, review_feedback: 30, invitation: 10, due_reminder: 0, escalation: 0, ad_connection: 0 },
  perDay: 50,
  excerpt: 500,
  subject: 150,
};

/**
 * A workspace's notification rules, set by its owners and admins (Workspace.notification_policy):
 * - email / push: whether notification emails or push are allowed at all in this workspace
 *   (invitations and the in-app inbox are never affected);
 * - defaults: what members who haven't changed their own settings get.
 * Missing values mean everything on, one email at a time.
 */
export function normalizePolicy(raw) {
  const p = raw && typeof raw === "object" ? raw : {};
  const flags = (v) => Object.fromEntries(Object.keys(EMAIL_KINDS).map((k) => [k, v?.[k] !== false]));
  return {
    email: p.email !== false,
    push: p.push !== false,
    defaults: {
      email: flags(p.defaults?.email),
      push: flags(p.defaults?.push),
      delivery: ["instant", "daily", "weekly"].includes(p.defaults?.delivery) ? p.defaults.delivery : "instant",
      quiet: cleanQuiet(p.defaults?.quiet),
    },
    // When the default delivery last changed: a member on the default starts their summary window here.
    delivery_since: typeof p.delivery_since === "string" ? p.delivery_since : null,
  };
}

const choices = (saved, defaults) => Object.fromEntries(Object.keys(EMAIL_KINDS).map((k) => [k, typeof saved?.[k] === "boolean" ? saved[k] : defaults[k]]));

/** A member's email choices: their own where they've made them, otherwise the workspace defaults. */
export const emailPrefs = (membership, policy) => choices(membership?.email_prefs, normalizePolicy(policy).defaults.email);
/** Whether a member wants this kind of email, and the workspace allows it. Invitations always go. */
export const wants = (membership, kind, policy) => TRANSACTIONAL.has(kind) || (Boolean(EMAIL_KINDS[kind]) && normalizePolicy(policy).email && emailPrefs(membership, policy)[kind]);

/** A member's push choices (they only matter once a device is added). */
export const pushPrefs = (membership, policy) => choices(membership?.push_prefs, normalizePolicy(policy).defaults.push);
/** Invitations never go by push: the person isn't a member yet. */
export const wantsPush = (membership, kind, policy) => Boolean(EMAIL_KINDS[kind]) && normalizePolicy(policy).push && pushPrefs(membership, policy)[kind];

/** Whether a member has made any notification choices of their own (otherwise the defaults apply). */
export const usesDefaults = (membership) => !membership?.email_prefs && !membership?.push_prefs && !membership?.email_delivery && !membership?.quiet_hours;

// ---------- Quiet hours ----------

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;
export const QUIET_OFF = { enabled: false, start: "20:00", end: "08:00", weekends: false };

/** Quiet hours with junk removed. A window that starts and ends at the same time counts as off. */
export function cleanQuiet(q) {
  if (!q || typeof q !== "object") return { ...QUIET_OFF };
  const start = HHMM.test(q.start) ? q.start : QUIET_OFF.start;
  const end = HHMM.test(q.end) ? q.end : QUIET_OFF.end;
  return { enabled: q.enabled === true && (start !== end || q.weekends === true), start, end, weekends: q.weekends === true };
}

/** A member's quiet hours: their own if they've set them, otherwise the workspace default. */
export const quietOf = (membership, policy) => (membership?.quiet_hours ? cleanQuiet(membership.quiet_hours) : normalizePolicy(policy).defaults.quiet);

/** Local date, minutes since midnight and weekday (0 = Sunday) at `now` in a time zone. */
export function localTime(now, tz) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: validTimeZone(tz) ?? "UTC", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23", weekday: "short" })
    .formatToParts(new Date(now)).map((p) => [p.type, p.value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, minutes: Number(parts.hour) * 60 + Number(parts.minute), weekday: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(parts.weekday) };
}

const toMinutes = (hhmm) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));

/** Whether it's quiet hours for this member now, in their time zone. A window like 20:00–08:00 runs overnight. */
export function isQuiet(membership, policy, now = Date.now()) {
  const q = quietOf(membership, policy);
  if (!q.enabled) return false;
  const t = localTime(now, membership?.reminder_timezone);
  if (q.weekends && (t.weekday === 0 || t.weekday === 6)) return true;
  const start = toMinutes(q.start);
  const end = toMinutes(q.end);
  if (start === end) return false;
  return start < end ? t.minutes >= start && t.minutes < end : t.minutes >= start || t.minutes < end;
}

/** "20:00–08:00, and all weekend" */
export function quietLabel(q) {
  const c = cleanQuiet(q);
  if (!c.enabled) return "Off";
  const hours = c.start !== c.end ? `${c.start}–${c.end}` : null;
  return [hours, c.weekends ? (hours ? "and all weekend" : "All weekend") : null].filter(Boolean).join(", ");
}

/**
 * Whether the flood limits allow another email. `history` is this person's earlier emails in the
 * workspace, newest first, each { kind, ref_id, created_date, status }.
 */
export function allowedByLimits({ kind, ref, history, now = Date.now(), channel = "email" }) {
  // Admins' test sends (ref "test:…") never hold back real notifications.
  const sent = (history ?? []).filter((h) => h.status === "sent" && (h.channel ?? "email") === channel && !String(h.ref_id ?? "").startsWith("test:"));
  const dayAgo = now - 864e5;
  if (sent.filter((h) => Date.parse(h.created_date) > dayAgo).length >= LIMITS.perDay) return { ok: false, reason: "daily_limit" };
  const minutes = LIMITS.repeatMinutes[kind] ?? 0;
  if (minutes > 0) {
    const since = now - minutes * 60_000;
    if (sent.some((h) => h.kind === kind && h.ref_id === ref && Date.parse(h.created_date) > since)) return { ok: false, reason: "repeat" };
  }
  return { ok: true };
}

/** The app's address from configuration: an https origin (http only for localhost), or null. */
export function cleanAppUrl(value) {
  try {
    const url = new URL(String(value ?? "").trim());
    const local = url.hostname === "localhost" || url.hostname === "127.0.0.1";
    if (url.protocol !== "https:" && !(local && url.protocol === "http:")) return null;
    if (url.username || url.password) return null;
    return url.origin;
  } catch {
    return null;
  }
}

// ---------- Due-date reminders ----------

/** Reminders go out on the first wake-up after this local hour. */
export const REMINDER_HOUR = 8;
export const REMINDER_STAGES = { overdue: "Overdue since yesterday", today: "Due today", tomorrow: "Due tomorrow" };

/** A real IANA time zone name, or null. */
export function validTimeZone(tz) {
  if (typeof tz !== "string" || !tz || tz.length > 64) return null;
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone: tz }).resolvedOptions().timeZone;
  } catch {
    return null;
  }
}

/** The calendar day (YYYY-MM-DD) and hour at `now` in a time zone. */
export function localClock(now, tz) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: validTimeZone(tz) ?? "UTC", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" })
    .formatToParts(new Date(now)).map((p) => [p.type, p.value]));
  return { date: `${parts.year}-${parts.month}-${parts.day}`, hour: Number(parts.hour) };
}

/** How a member's notification emails arrive in a workspace. Invitations are always sent at once. */
export const DELIVERY = {
  instant: { label: "As they happen", help: "One email per notification." },
  daily: { label: "Daily summary", help: `One email around ${REMINDER_HOUR}:00 your time with everything unread from the last day, due-date reminders included. Escalations still come at once.` },
  weekly: { label: "Weekly summary", help: `One email on Monday around ${REMINDER_HOUR}:00 your time with everything unread from the week. Due-date reminders still come on the day, and escalations at once.` },
};
export const deliveryOf = (membership, policy) => (DELIVERY[membership?.email_delivery] ? membership.email_delivery : normalizePolicy(policy).defaults.delivery);

/** Whether this email waits for the member's summary instead of going now. */
export function heldForDigest(membership, kind, policy) {
  if (TRANSACTIONAL.has(kind) || !EMAIL_KINDS[kind]) return false;
  const mode = deliveryOf(membership, policy);
  // Escalations are already one batch per sweep and are meant to be seen soon, so they never wait for a summary.
  if (kind === "escalation" || kind === "ad_connection") return false;
  return mode === "daily" || (mode === "weekly" && kind !== "due_reminder");
}

/** The local date a summary is due for this member right now, or null. Weekly summaries go on Mondays. */
export function digestDue(membership, now = Date.now(), policy = null) {
  const mode = deliveryOf(membership, policy);
  if (mode === "instant") return null;
  if (isQuiet(membership, policy, now)) return null; // waits for quiet hours to end
  const clock = localClock(now, membership.reminder_timezone);
  if (clock.hour < REMINDER_HOUR) return null;
  if (mode === "weekly" && new Date(`${clock.date}T00:00:00Z`).getUTCDay() !== 1) return null;
  return membership.digest_last_date === clock.date ? null : clock.date;
}

export const DIGEST_MAX_ITEMS = 20;

export const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 864e5).toISOString().slice(0, 10);

/** Which reminder a task gets today, if any: the day before, the day of, and the day after its due date. */
export function reminderStage(dueDate, today) {
  if (!dueDate) return null;
  if (dueDate === addDays(today, 1)) return "tomorrow";
  if (dueDate === today) return "today";
  if (dueDate === addDays(today, -1)) return "overdue";
  return null;
}

/** The key stored on a task once a reminder has gone, so each one is sent once per due date. */
export const reminderKey = (dueDate, stage) => `${dueDate}:${stage}`;

const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
/** One line, no control characters, capped: safe for a subject line or a name. */
export const oneLine = (v, max = 80) => {
  // Control characters (code points below 32, and 127) become spaces, so nothing can start a new header line.
  const s = [...String(v ?? "")].map((c) => { const n = c.codePointAt(0); return n < 32 || n === 127 || n === 0x2028 || n === 0x2029 ? " " : c; }).join("").replace(/\s+/g, " ").trim();
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
};
const excerpt = (v) => {
  const s = String(v ?? "").trim();
  return s.length > LIMITS.excerpt ? `${s.slice(0, LIMITS.excerpt - 1)}…` : s;
};

/**
 * Title, body, link (a path inside the app) and tag for a push notification. Short, because lock
 * screens cut text off; the tag makes a newer notification about the same thing replace the older one.
 */
export function renderPush(kind, d) {
  const actor = oneLine(d.actorName || d.actorEmail || "Someone", 40);
  const project = oneLine(d.projectName || "a project", 40);
  const short = (v) => oneLine(v, 120);
  const projectPath = (tab) => `/w/${encodeURIComponent(d.tenantId)}/projects/${encodeURIComponent(d.projectId)}?tab=${tab}`;
  switch (kind) {
    case "mention": return { title: `${actor} mentioned you`, body: `${project}: ${short(d.body)}`, url: projectPath("comments"), tag: `comment-${d.ref ?? ""}` };
    case "reply": return { title: `${actor} replied`, body: `${project}: ${short(d.body)}`, url: projectPath("comments"), tag: `thread-${d.ref ?? ""}` };
    case "assignment": return { title: `${actor} assigned you a task`, body: `${short(d.taskTitle)}${d.dueDate ? ` · due ${d.dueDate}` : ""} · ${project}`, url: `/w/${encodeURIComponent(d.tenantId)}/work`, tag: `task-${d.ref ?? ""}` };
    case "review_feedback": return { title: `${actor} ${DECISION[d.decision] ?? DECISION.comment} a review`, body: `${oneLine(d.linkTitle, 60)} · ${project}${d.body ? `: ${short(d.body)}` : ""}`, url: projectPath("review"), tag: `review-${d.ref ?? ""}` };
    case "due_reminder": {
      const items = d.items ?? [];
      return {
        title: items.length === 1 ? REMINDER_STAGES[items[0].stage] : `${items.length} tasks need you`,
        body: items.map((i) => `${REMINDER_STAGES[i.stage]}: ${oneLine(i.title, 60)}`).join(" · ").slice(0, 200),
        url: `/w/${encodeURIComponent(d.tenantId)}/work`, tag: `reminders-${d.ref ?? ""}`,
      };
    }
    case "ad_connection": return {
      title: `${oneLine(d.platform || "An ad platform", 30)} needs connecting again`,
      body: `${oneLine(d.workspaceName || "Your workspace", 60)}: ${d.reason === "expired" ? "the sign-in expired" : "access was refused"}. Nothing can be sent there until someone connects again.`,
      url: `/w/${encodeURIComponent(d.tenantId)}/settings`,
      tag: `adconn-${d.ref ?? ""}`,
    };
    case "escalation": {
      const items = d.items ?? [];
      const one = items.length === 1 ? items[0] : null;
      return {
        title: one ? `Escalation: ${oneLine(one.title, 60)}` : `${items.length} tasks need attention`,
        body: items.map((i) => `${oneLine(i.title, 50)}: ${oneLine(i.detail, 60)}`).join(" · ").slice(0, 200),
        url: one?.projectId ? `/w/${encodeURIComponent(d.tenantId)}/projects/${encodeURIComponent(one.projectId)}?tab=tasks` : `/w/${encodeURIComponent(d.tenantId)}/inbox`,
        tag: `escalation-${d.ref ?? ""}`,
      };
    }
    default: return null;
  }
}

const DECISION = { approved: "approved an asset on", changes_requested: "asked for changes on", comment: "commented on" };

/**
 * Subject, HTML and plain text for one email. Everything people typed is escaped; links are built
 * only from the configured app address and ids, never from anything in a request.
 */
export function renderEmail(kind, d, { appUrl = null, unsubscribeUrl = null, templates = null } = {}) {
  const actor = oneLine(d.actorName || d.actorEmail || "Someone");
  const ws = oneLine(d.workspaceName || "your workspace");
  const project = oneLine(d.projectName || "a project");
  const at = (path) => (appUrl ? `${appUrl}${path}` : null);
  const projectPath = (tab) => `/w/${encodeURIComponent(d.tenantId)}/projects/${encodeURIComponent(d.projectId)}?tab=${tab}`;
  let subject, lead, quote = null, list = null, action, link;
  switch (kind) {
    case "mention":
      subject = `${actor} mentioned you in ${project}`;
      lead = `${actor} mentioned you in a comment on ${project} in ${ws}.`;
      quote = excerpt(d.body);
      action = "Open the comments";
      link = at(projectPath("comments"));
      break;
    case "reply":
      subject = `${actor} replied in ${project}`;
      lead = `${actor} replied in a thread you're part of on ${project} in ${ws}.`;
      quote = excerpt(d.body);
      action = "Open the comments";
      link = at(projectPath("comments"));
      break;
    case "assignment":
      subject = `${actor} assigned you "${oneLine(d.taskTitle, 60)}"`;
      lead = `${actor} assigned you a task on ${project} in ${ws}${d.dueDate ? `, due ${d.dueDate}` : ""}.`;
      quote = oneLine(d.taskTitle, 200);
      action = "Open your tasks";
      link = at(`/w/${encodeURIComponent(d.tenantId)}/work`);
      break;
    case "review_feedback":
      subject = `${actor} ${DECISION[d.decision] ?? DECISION.comment} "${oneLine(d.linkTitle, 60)}"`;
      lead = `${actor}, an outside reviewer, ${DECISION[d.decision] ?? DECISION.comment} the review link "${oneLine(d.linkTitle, 100)}" for ${project} in ${ws}.`;
      quote = excerpt(d.body) || null;
      action = "Open the review";
      link = at(projectPath("review"));
      break;
    case "due_reminder": {
      const items = d.items ?? [];
      const count = (stage) => items.filter((i) => i.stage === stage).length;
      const summary = Object.keys(REMINDER_STAGES).filter(count).map((st) => `${count(st)} ${REMINDER_STAGES[st].toLowerCase()}`).join(", ");
      subject = items.length === 1 ? `${REMINDER_STAGES[items[0].stage]}: ${oneLine(items[0].title, 80)}` : `${items.length} tasks need you: ${summary}`;
      lead = items.length === 1
        ? `A task assigned to you in ${ws} is ${REMINDER_STAGES[items[0].stage].toLowerCase()}.`
        : `You have ${items.length} tasks in ${ws} that need attention: ${summary}.`;
      quote = items.map((i) => `${REMINDER_STAGES[i.stage]}: ${oneLine(i.title, 120)} (${oneLine(i.projectName || "Project", 60)})`).join("\n");
      action = "Open My work";
      link = at(`/w/${encodeURIComponent(d.tenantId)}/work`);
      break;
    }
    case "ad_connection": {
      const platform = oneLine(d.platform || "An ad platform", 30);
      subject = `${platform} stopped working in ${ws}`;
      lead = d.reason === "expired"
        ? `The ${platform} sign-in for ${ws} has expired, so ads can't be sent to ${platform} until an owner or admin connects again.`
        : `${platform} refused Studio's access for ${ws}, so ads can't be sent to ${platform} until an owner or admin connects again. This happens when access is removed in ${platform}, or the sign-in is cancelled there.`;
      action = "Open Settings to connect again";
      link = at(`/w/${encodeURIComponent(d.tenantId)}/settings`);
      break;
    }
    case "escalation": {
      const items = d.items ?? [];
      const shown = items.slice(0, 20);
      const one = items.length === 1 ? items[0] : null;
      subject = one ? `Escalation: "${oneLine(one.title, 70)}" (${oneLine(one.detail, 40).toLowerCase()})` : `${items.length} tasks in ${ws} need attention`;
      lead = one
        ? `A task in ${ws} has waited longer than your escalation rules allow.`
        : `${items.length} tasks in ${ws} have waited longer than your escalation rules allow.`;
      list = shown.map((i) => ({ title: oneLine(i.title, 80), body: [oneLine(i.detail, 60), oneLine(i.projectName || "Project", 60), i.assignee ? `assigned to ${oneLine(i.assignee, 80)}` : "no one assigned", i.rule ? `rule: ${oneLine(i.rule, 60)}` : null].filter(Boolean).join(" · ") }));
      if (items.length > shown.length) list.push({ title: `…and ${items.length - shown.length} more`, body: "" });
      action = one?.projectId ? "Open the task" : "Open your inbox";
      link = at(one?.projectId ? `/w/${encodeURIComponent(d.tenantId)}/projects/${encodeURIComponent(one.projectId)}?tab=tasks` : `/w/${encodeURIComponent(d.tenantId)}/inbox`);
      break;
    }
    case "digest": {
      const items = d.items ?? [];
      const total = items.length + (d.more ?? 0);
      const period = ["weekly", "quiet"].includes(d.period) ? d.period : "daily";
      subject = period === "quiet"
        ? `While you were away: ${total} ${total === 1 ? "update" : "updates"} from ${ws}`
        : `Your ${period} summary from ${ws}: ${total} ${total === 1 ? "update" : "updates"}`;
      lead = period === "quiet"
        ? `Here's what came in during your quiet hours in ${ws} that you haven't read yet.`
        : `Here's what's new in ${ws} since your last summary that you haven't read yet.`;
      // A one-task reminder's detail already starts with its title ("Due today: …"); don't say it twice.
      list = items.map((i) => {
        const title = oneLine(i.title, 80);
        const body = oneLine(i.body, 160);
        return body.startsWith(`${title}:`) ? { title, body: body.slice(title.length + 1).trim() } : { title, body };
      });
      if (d.more) list.push({ title: `…and ${d.more} more in your inbox`, body: "" });
      action = "Open your inbox";
      link = at(`/w/${encodeURIComponent(d.tenantId)}/inbox`);
      break;
    }
    case "escalation_digest": {
      const t = d.totals ?? {};
      const weekly = d.period === "weekly";
      const span = weekly ? "the last week" : "the last day";
      subject = `${weekly ? "Weekly" : "Daily"} escalation summary for ${ws}: ${t.escalations ?? 0} new, ${t.stillOpen ?? 0} still open`;
      lead = (t.escalations
        ? `In ${span}, escalation rules in ${ws} flagged ${t.tasks} ${t.tasks === 1 ? "task" : "tasks"} (${t.escalations} ${t.escalations === 1 ? "escalation" : "escalations"}). ${t.resolved} ${t.resolved === 1 ? "has" : "have"} been done or assigned since${t.nobody ? `, and ${t.nobody} reached nobody` : ""}.`
        : `No new escalations in ${ws} in ${span}.`) + (t.stillOpen ? ` ${t.stillOpen} escalated ${t.stillOpen === 1 ? "task is" : "tasks are"} still open:` : "");
      quote = (d.rules ?? []).map((r) => `${oneLine(r.name, 60)}: ${r.fired} ${r.fired === 1 ? "escalation" : "escalations"}, ${r.resolved} done or assigned since`).join("\n") || null;
      if (t.failed) quote = `${quote ? `${quote}\n` : ""}${t.failed} ${t.failed === 1 ? "delivery" : "deliveries"} failed.`;
      list = (d.stillOpen ?? []).map((i) => ({ title: oneLine(i.title, 80), body: oneLine(i.detail, 160) }));
      if (d.more) list.push({ title: `…and ${d.more} more`, body: "" });
      if (!list.length) list = null;
      action = "Open the escalation history";
      link = at(`/w/${encodeURIComponent(d.tenantId)}/escalation-history`);
      break;
    }
    case "invitation":
      subject = `${actor} invited you to ${ws} on Advarix Studio`;
      lead = `${actor} invited you to join ${ws} on Advarix Studio as ${d.roleLabel ? `${oneLine(d.roleLabel, 30)}` : "a member"}. Sign in with this email address to accept or decline. The invitation expires ${d.expires ?? "in 14 days"}.`;
      action = "Sign in to Advarix Studio";
      link = at("/");
      break;
    default:
      throw new Error(`Unknown email kind: ${kind}`);
  }
  // The workspace's own wording, if its admins set any (never for the quiet-hours email).
  const custom = cleanTemplates(templates);
  const own = kind === "digest" && d.period === "quiet" ? null : custom.kinds[kind];
  if (own) {
    const vars = {
      actor, project, workspace: ws, task: oneLine(d.taskTitle || "a task", 80), due: d.dueDate ? oneLine(d.dueDate, 30) : "no due date",
      decision: DECISION[d.decision] ?? DECISION.comment, review: oneLine(d.linkTitle || "a review", 80), role: oneLine(d.roleLabel || "a member", 30),
      count: String(kind === "digest" ? (d.items?.length ?? 0) + (d.more ?? 0) : d.items?.length ?? 1), period: d.period === "weekly" ? "weekly" : "daily",
    };
    if (own.subject) subject = fillTemplate(own.subject, vars) || subject;
    // Invitations always keep how to accept and when it expires.
    if (own.lead) lead = `${fillTemplate(own.lead, vars)}${kind === "invitation" ? ` Sign in with this email address to accept or decline. The invitation expires ${d.expires ?? "in 14 days"}.` : ""}`;
  }
  const signoff = custom.signoff ? fillTemplate(custom.signoff, { workspace: ws }) : null;
  subject = oneLine(subject, LIMITS.subject);
  const why = TRANSACTIONAL.has(kind)
    ? "You're getting this because someone invited this address. If you weren't expecting it, you can ignore this email."
    : kind === "escalation_digest"
      ? `You're getting this because you chose a ${d.period === "weekly" ? "weekly" : "daily"} escalation summary for ${ws}, as an owner or admin.`
    : kind === "digest" && d.period === "quiet"
      ? `You're getting this because you have quiet hours in ${ws}: emails that arrive then are saved for this one.`
      : kind === "digest"
      ? `You're getting this because you chose a ${d.period === "weekly" ? "weekly" : "daily"} summary of notification emails for ${ws}.`
      : `You're getting this because emails about ${EMAIL_KINDS[kind].label.toLowerCase()} are on for ${ws}.`;
  const manage = TRANSACTIONAL.has(kind) ? null : unsubscribeUrl ? "unsubscribe" : "Change this in Advarix Studio under My work → Notification settings.";

  const text = [
    lead,
    quote ? `\n"${quote}"` : null,
    list ? `\n${list.map((i) => `• ${i.title}${i.body ? `\n  ${i.body}` : ""}`).join("\n")}` : null,
    link ? `\n${action}: ${link}` : `\nOpen Advarix Studio to see it.`,
    signoff ? `\n${signoff}` : null,
    `\n—\n${why}`,
    manage === "unsubscribe" ? `Stop these emails: ${unsubscribeUrl}` : manage,
  ].filter(Boolean).join("\n");

  const html = `<!DOCTYPE html><html><body style="margin:0;background:#f4f5f8;padding:24px;font:15px/1.5 -apple-system,'Segoe UI',Roboto,Arial,sans-serif;color:#141826">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:12px;border:1px solid #e3e5ec">
<tr><td style="padding:24px 28px 8px;font-weight:700;font-size:16px;color:#4f46e5">Advarix Studio</td></tr>
<tr><td style="padding:8px 28px">
<p style="margin:0 0 12px">${esc(lead)}</p>
${quote ? `<p style="margin:0 0 16px;padding:12px 14px;background:#f4f5f8;border-left:3px solid #06b6d4;border-radius:6px;white-space:pre-wrap">${esc(quote)}</p>` : ""}
${list ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:0 0 16px">${list.map((i) => `<tr><td style="padding:10px 0;border-bottom:1px solid #e3e5ec"><div style="font-weight:600">${esc(i.title)}</div>${i.body ? `<div style="color:#4b5063;font-size:14px">${esc(i.body)}</div>` : ""}</td></tr>`).join("")}</table>` : ""}
${link ? `<p style="margin:16px 0 24px"><a href="${esc(link)}" style="display:inline-block;background:#06b6d4;color:#04121a;text-decoration:none;font-weight:600;padding:10px 18px;border-radius:8px">${esc(action)}</a></p>` : `<p style="margin:16px 0 24px">Open Advarix Studio to see it.</p>`}
${signoff ? `<p style="margin:0 0 20px;color:#4b5063">${esc(signoff)}</p>` : ""}
</td></tr>
<tr><td style="padding:16px 28px 24px;border-top:1px solid #e3e5ec;font-size:12px;color:#6b7083">
${esc(why)}${manage === "unsubscribe" ? ` <a href="${esc(unsubscribeUrl)}" style="color:#6b7083">Stop these emails</a>.` : manage ? ` ${esc(manage)}` : ""}
</td></tr></table></td></tr></table></body></html>`;
  return { subject, html, text };
}

/** Counts for the overview: how members' notifications are set up in this workspace. */
/** Counts only, never names: safe to show workspace admins. */
export function policyOverview(members, devices, policy) {
  const withPush = new Set(devices.map((d) => emailKey(d.user_email)));
  const delivery = Object.fromEntries(Object.keys(DELIVERY).map((k) => [k, 0]));
  const emailOff = Object.fromEntries(Object.keys(EMAIL_KINDS).map((k) => [k, 0]));
  let defaults = 0;
  let quiet = 0;
  for (const m of members) {
    if (usesDefaults(m)) defaults += 1;
    if (quietOf(m, policy).enabled) quiet += 1;
    delivery[deliveryOf(m, policy)] += 1;
    const prefs = emailPrefs(m, policy);
    for (const k of Object.keys(EMAIL_KINDS)) if (!prefs[k]) emailOff[k] += 1;
  }
  return { members: members.length, usingDefaults: defaults, delivery, emailOff, quietHours: quiet, withPush: members.filter((m) => withPush.has(emailKey(m.user_email))).length };
}

const emailKey = (e) => String(e ?? "").trim().toLowerCase();

// ---------- Thread snooze ----------

/** How long a member can snooze one comment thread. Mentions of them still notify. */
export const SNOOZE = {
  hour: { label: "For 1 hour" },
  tomorrow: { label: `Until tomorrow, ${REMINDER_HOUR}:00` },
  week: { label: "For a week" },
  forever: { label: "Until I unsnooze it" },
};
export const MAX_SNOOZES = 100;

const dayNumber = (date) => Date.parse(`${date}T00:00:00Z`) / 864e5;

/** When a snooze chosen at `now` ends: an ISO time, or "forever". "tomorrow" is the next day at REMINDER_HOUR in the member's time zone. */
export function snoozeUntil(option, now = Date.now(), tz = null) {
  if (option === "forever") return "forever";
  if (option === "hour") return new Date(now + 36e5).toISOString();
  if (option === "week") return new Date(now + 7 * 864e5).toISOString();
  if (option !== "tomorrow") return null;
  const target = dayNumber(localTime(now, tz).date) + 1;
  let t = target * 864e5 + REMINDER_HOUR * 36e5;
  for (let i = 0; i < 3; i += 1) { // correct for the time zone's offset (and a daylight-saving change)
    const lt = localTime(t, tz);
    const off = (dayNumber(lt.date) - target) * 1440 + lt.minutes - REMINDER_HOUR * 60;
    if (!off) break;
    t -= off * 6e4;
  }
  return new Date(t).toISOString();
}

/** Until when this member has snoozed a thread, or null if it isn't snoozed now. */
export function threadSnoozedUntil(membership, threadId, now = Date.now()) {
  const v = threadId ? membership?.thread_snoozes?.[threadId] : null;
  if (v === "forever") return v;
  return typeof v === "string" && Date.parse(v) > now ? v : null;
}

/** The member's snoozes with ended ones removed and `threadId` set (or cleared with null), newest kept within MAX_SNOOZES. */
export function withSnooze(snoozes, threadId, until, now = Date.now()) {
  const live = Object.entries(snoozes && typeof snoozes === "object" ? snoozes : {})
    .filter(([k, v]) => k !== threadId && (v === "forever" || (typeof v === "string" && Date.parse(v) > now)));
  if (until) live.push([threadId, until]);
  return Object.fromEntries(live.slice(-MAX_SNOOZES));
}

// ---------- Sound and vibration (per push device) ----------

/** Vibration patterns a device can use. Only some phones (mostly Android browsers) vibrate for web notifications. */
export const VIBRATION = {
  default: { label: "Device default", pattern: null },
  short: { label: "One short buzz", pattern: [120] },
  double: { label: "Two short buzzes", pattern: [100, 80, 100] },
  long: { label: "One long buzz", pattern: [450] },
};

/** A device's alert settings with junk removed: which kinds make a sound (others arrive silently) and the vibration. */
export function deviceAlerts(device) {
  const kinds = Array.isArray(device?.sound_kinds) ? device.sound_kinds.filter((k) => EMAIL_KINDS[k]) : Object.keys(EMAIL_KINDS);
  return { soundKinds: [...new Set(kinds)], vibration: VIBRATION[device?.vibration] ? device.vibration : "default" };
}

/** What the service worker gets on top of the message: silent or not, and the vibration pattern, for this device and kind. */
export function alertFor(device, kind) {
  const a = deviceAlerts(device);
  const silent = kind !== "test" && !a.soundKinds.includes(kind);
  const pattern = VIBRATION[a.vibration].pattern;
  return { silent, ...(silent || !pattern ? {} : { vibrate: pattern }) };
}
