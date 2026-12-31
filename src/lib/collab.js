// In-app comments and assignments (Section 39). Pure rules shared by the server and the screens.

export const COLLAB = {
  MAX_BODY: 4000,
  MAX_TITLE: 200,
  MAX_NOTES: 4000,
  MAX_MENTIONS: 20,
  MAX_COMMENTS: 2000,
  MAX_TASKS: 1000,
};

/** Who may write comments. Viewers and billing members can read along. */
export const COMMENT_ROLES = ["owner", "admin", "editor", "reviewer"];
/** Who may create, edit, reassign and delete tasks. An assignee may also move their own task along. */
export const TASK_ROLES = ["owner", "admin", "editor"];
/** Who may remove other people's comments. */
export const MODERATOR_ROLES = ["owner", "admin"];

export const TASK_STATUS = { open: "To do", in_progress: "In progress", done: "Done" };

const EMAIL = /@([A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,})/g;

/**
 * The members mentioned in a comment, written as @name@example.com. Only current members count, so
 * a typo or an outsider's address mentions nobody. Lower case, no repeats, in the order written.
 */
export function extractMentions(body, memberEmails) {
  const members = new Set((memberEmails ?? []).map((e) => String(e).toLowerCase()));
  const found = [];
  for (const m of String(body ?? "").matchAll(EMAIL)) {
    const email = m[1].toLowerCase().replace(/\.+$/, "");
    if (members.has(email) && !found.includes(email)) found.push(email);
  }
  return found.slice(0, COLLAB.MAX_MENTIONS);
}

export function checkCommentBody(body) {
  const text = String(body ?? "").trim();
  if (!text) return ["Write something first."];
  if (text.length > COLLAB.MAX_BODY) return [`Keep comments under ${COLLAB.MAX_BODY.toLocaleString("en-US")} characters.`];
  return [];
}

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const validDay = (d) => DAY.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().startsWith(d);

/** Problems with a task before it's saved. `members` are the active members' emails. */
export function checkTask(task, members) {
  const problems = [];
  const title = String(task?.title ?? "").trim();
  if (!title) problems.push("Give the task a title.");
  else if (title.length > COLLAB.MAX_TITLE) problems.push(`Keep the title under ${COLLAB.MAX_TITLE} characters.`);
  if (String(task?.notes ?? "").length > COLLAB.MAX_NOTES) problems.push(`Keep the notes under ${COLLAB.MAX_NOTES.toLocaleString("en-US")} characters.`);
  if (task?.assignee_email && !(members ?? []).includes(String(task.assignee_email).toLowerCase())) {
    problems.push(`${String(task.assignee_email).toLowerCase()} isn't in this workspace any more. Assign the task to someone else or leave it unassigned.`);
  }
  if (task?.due_date && !validDay(task.due_date)) problems.push("The due date isn't a real date.");
  return problems;
}

/** What a member may do with a task. */
export function taskRights(task, role, email) {
  const manage = TASK_ROLES.includes(role);
  const mine = Boolean(task?.assignee_email) && task.assignee_email === String(email ?? "").toLowerCase();
  return { edit: manage, remove: manage, setStatus: manage || mine };
}

/** What a member may do with a comment. */
export function commentRights(comment, role, email) {
  const own = comment?.author_email === String(email ?? "").toLowerCase();
  const live = !comment?.deleted_at;
  return {
    edit: live && own,
    remove: live && (own || MODERATOR_ROLES.includes(role)),
    reply: live && COMMENT_ROLES.includes(role),
    resolve: TASK_ROLES.includes(role) || own,
  };
}

/** Due-date state for a task, comparing whole days in the viewer's calendar (`today` is YYYY-MM-DD). */
export function dueState(task, today) {
  if (!task?.due_date || task.status === "done") return null;
  if (task.due_date < today) return "overdue";
  if (task.due_date === today) return "today";
  return "upcoming";
}

/** Threads, oldest first, each with its replies oldest first. Open threads before resolved ones. */
export function toThreads(comments) {
  const byTime = [...(comments ?? [])].sort((a, b) => String(a.created_date).localeCompare(String(b.created_date)));
  const roots = byTime.filter((c) => !c.parent_id);
  const ids = new Set(roots.map((r) => r.id));
  const replies = {};
  for (const c of byTime) if (c.parent_id && ids.has(c.parent_id)) (replies[c.parent_id] ??= []).push(c);
  return roots
    .map((r) => ({ ...r, replies: replies[r.id] ?? [] }))
    // A deleted comment with no replies is gone; with replies it stays as a placeholder.
    .filter((t) => !t.deleted_at || t.replies.some((x) => !x.deleted_at))
    .sort((a, b) => Number(Boolean(a.resolved_at)) - Number(Boolean(b.resolved_at)));
}

/** Order tasks: open work first (overdue, then by due date, undated last), done last, newest done first. */
export function sortTasks(tasks) {
  return [...(tasks ?? [])].sort((a, b) => {
    const da = a.status === "done", db = b.status === "done";
    if (da !== db) return da ? 1 : -1;
    if (da) return String(b.completed_at ?? "").localeCompare(String(a.completed_at ?? ""));
    if (a.due_date && b.due_date && a.due_date !== b.due_date) return a.due_date < b.due_date ? -1 : 1;
    if (Boolean(a.due_date) !== Boolean(b.due_date)) return a.due_date ? -1 : 1;
    return String(a.created_date).localeCompare(String(b.created_date));
  });
}

/** Open tasks assigned to this person (a member being removed): they stay assigned, so the remover is told. */
export const openTasksFor = (tasks, email) => {
  const who = String(email ?? "").trim().toLowerCase();
  return (tasks ?? []).filter((t) => t.status !== "done" && String(t.assignee_email ?? "").toLowerCase() === who).length;
};
