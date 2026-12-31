// Automatic escalation rules, set by a workspace's owners and admins (Workspace.escalation_rules).
// Pure: shared by the rules page, the server functions and the 15-minute sweep (src/lib/escalation.server.js).

export const ESCALATION_TRIGGERS = {
  task_overdue: {
    label: "A task is overdue",
    short: "Overdue",
    help: "An assigned task is still open this many days after its due date.",
    unit: "days overdue", min: 1, max: 30, default: 2,
  },
  task_unassigned: {
    label: "A task due soon has no one assigned",
    short: "No one assigned",
    help: "An open task is due within this many days (or is already overdue) and nobody is assigned.",
    unit: "days before it's due", min: 0, max: 14, default: 2,
  },
};

export const ESCALATION_LIMITS = {
  rules: 10,
  members: 10,
  name: 60,
  // Tasks whose due date is older than this are left alone, so a new rule doesn't email about an old backlog.
  lookbackDays: 60,
  itemsPerEmail: 20,
};

export const RECIPIENT_GROUPS = {
  owners: "Workspace owners",
  admins: "Workspace admins",
  creator: "Whoever created the task",
};

const DAY = 864e5;
export const utcDay = (now) => new Date(now).toISOString().slice(0, 10);
export const daysBetween = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY);
const normalEmail = (e) => String(e ?? "").trim().toLowerCase();
const ID = /^[a-z0-9]{6,16}$/;

/** One rule with junk removed, or null if it can't be used at all. */
export function cleanRule(raw) {
  if (!raw || typeof raw !== "object" || !ESCALATION_TRIGGERS[raw.trigger] || !ID.test(String(raw.id ?? ""))) return null;
  const t = ESCALATION_TRIGGERS[raw.trigger];
  const after = Number.isInteger(raw.after) ? Math.min(t.max, Math.max(t.min, raw.after)) : t.default;
  const members = [...new Set((Array.isArray(raw.notify?.members) ? raw.notify.members : []).map(normalEmail).filter((e) => /^\S+@\S+\.\S+$/.test(e) && e.length <= 200))].slice(0, ESCALATION_LIMITS.members);
  return {
    id: raw.id,
    name: typeof raw.name === "string" ? raw.name.replace(/\s+/g, " ").trim().slice(0, ESCALATION_LIMITS.name) : "",
    enabled: raw.enabled !== false,
    trigger: raw.trigger,
    after,
    notify: { owners: raw.notify?.owners === true, admins: raw.notify?.admins === true, creator: raw.notify?.creator === true, members },
  };
}

export const cleanRules = (raw) => (Array.isArray(raw?.rules) ? raw.rules : []).map(cleanRule).filter(Boolean).slice(0, ESCALATION_LIMITS.rules);

/** Problems with rules as typed, keyed by rule id. `memberEmails` are the workspace's active members. */
export function checkRules(rules, memberEmails = null) {
  const problems = {};
  const ids = new Set();
  if (rules.length > ESCALATION_LIMITS.rules) problems._ = [`A workspace can have at most ${ESCALATION_LIMITS.rules} rules.`];
  for (const r of rules) {
    const list = [];
    if (ids.has(r.id)) list.push("This rule is listed twice.");
    ids.add(r.id);
    const t = ESCALATION_TRIGGERS[r.trigger];
    if (!t) list.push("Choose when this rule applies.");
    else if (!Number.isInteger(r.after) || r.after < t.min || r.after > t.max) list.push(`Choose between ${t.min} and ${t.max} ${t.unit}.`);
    const n = r.notify ?? {};
    const members = n.members ?? [];
    if (!n.owners && !n.admins && !n.creator && !members.length) list.push("Choose who to notify.");
    if (members.length > ESCALATION_LIMITS.members) list.push(`Choose at most ${ESCALATION_LIMITS.members} people.`);
    if (memberEmails) {
      const known = new Set(memberEmails.map(normalEmail));
      if (members.some((e) => !known.has(normalEmail(e)))) list.push("Someone chosen here is no longer an active member. Remove them first.");
    }
    if (list.length) problems[r.id] = list;
  }
  return problems;
}

/**
 * Whether a task is flagged by a rule today, and the key stored on the task once it has escalated.
 * Each rule escalates a task once per due date; moving the due date starts it again.
 */
export function ruleMatch(rule, task, today) {
  if (!rule.enabled || !task?.due_date || !["open", "in_progress"].includes(task.status)) return null;
  const late = daysBetween(task.due_date, today); // > 0 overdue, < 0 not due yet
  if (late > ESCALATION_LIMITS.lookbackDays) return null;
  const key = `${rule.id}:${task.due_date}`;
  if ((task.escalations_sent ?? []).includes(key)) return null;
  if (rule.trigger === "task_overdue") return task.assignee_email && late >= rule.after ? { key, late } : null;
  if (rule.trigger === "task_unassigned") return !task.assignee_email && -late <= rule.after ? { key, late } : null;
  return null;
}

/** Who a rule notifies about a task, from the workspace's active members. The assignee is never told about their own task. */
export function ruleRecipients(rule, task, members) {
  const active = members.filter((m) => m.status === "active");
  const has = (email) => active.some((m) => normalEmail(m.user_email) === normalEmail(email));
  const out = new Set();
  if (rule.notify.owners) active.filter((m) => m.role === "owner").forEach((m) => out.add(normalEmail(m.user_email)));
  if (rule.notify.admins) active.filter((m) => m.role === "admin").forEach((m) => out.add(normalEmail(m.user_email)));
  if (rule.notify.creator && task.created_by_email && has(task.created_by_email)) out.add(normalEmail(task.created_by_email));
  for (const e of rule.notify.members) if (has(e)) out.add(normalEmail(e));
  if (task.assignee_email) out.delete(normalEmail(task.assignee_email));
  return [...out];
}

/** "3 days overdue", "Due today", "Due in 2 days" */
export function lateLabel(late) {
  if (late > 0) return `${late} ${late === 1 ? "day" : "days"} overdue`;
  if (late === 0) return "Due today";
  return late === -1 ? "Due tomorrow" : `Due in ${-late} days`;
}

/** One line describing a rule: "When a task is 2 days overdue, notify workspace owners and 1 person." */
export function describeRule(rule) {
  // As typed (no clamping), so it never says something different from the numbers on screen.
  const r = { ...rule, notify: { owners: false, admins: false, creator: false, ...rule.notify, members: rule.notify?.members ?? [] } };
  const when = r.trigger === "task_overdue"
    ? `When an assigned task is ${r.after} ${r.after === 1 ? "day" : "days"} overdue`
    : r.after === 0 ? "When a task is due today or overdue and no one is assigned" : `When a task is due within ${r.after} ${r.after === 1 ? "day" : "days"} and no one is assigned`;
  const who = [r.notify.owners && "owners", r.notify.admins && "admins", r.notify.creator && "the task's creator", r.notify.members.length && `${r.notify.members.length} ${r.notify.members.length === 1 ? "person" : "people"}`].filter(Boolean);
  const list = who.length > 1 ? `${who.slice(0, -1).join(", ")} and ${who.at(-1)}` : who[0] ?? "nobody";
  return `${when}, notify ${list}.`;
}

/** A new rule's id. */
export const newRuleId = () => Math.random().toString(36).slice(2, 10).padEnd(8, "0");

export const addDaysUtc = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * DAY).toISOString().slice(0, 10);
