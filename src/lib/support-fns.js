// Customer support (Section 43). Customers reach only requests matching their signed-in email;
// platform admins answer from the support inbox. Emails are best effort and never logged.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireUser } from "@/lib/auth-middleware";
import { alertAddresses } from "@/lib/breakers";
import { emailSender, readAppUrl, reason } from "@/lib/notify.server";
import { requireStaff } from "@/lib/staff.server";
import { oneLine } from "@/lib/notify";
import { SUPPORT_CATEGORIES, SUPPORT_LIMITS, canAddMessage, customerEmail, staffEmail, submitBlocker, withMessage } from "@/lib/support";
import { AccessError, normalizeEmail, serviceEntities } from "@/lib/workspace.server";

const id = z.string().min(1).max(64);
const body = z.string().trim().min(2, "Write a message.").max(SUPPORT_LIMITS.body);
const FIELDS = ["id", "category", "subject", "status", "messages", "workspace_name", "created_date", "last_message_at", "closed_at"];
const pick = (r, fields = FIELDS) => Object.fromEntries(fields.map((f) => [f, r[f] ?? null]));

/** Where support emails go: SUPPORT_EMAILS, else ADMIN_ALERT_EMAILS. Registered users only (Base44 email). */
async function staffAddresses() {
  const { secrets } = await import("base44:runtime");
  const own = alertAddresses(secrets.get("SUPPORT_EMAILS"));
  return own.length ? own : alertAddresses(secrets.get("ADMIN_ALERT_EMAILS"));
}

async function emailStaff(context, request, opts) {
  const to = await staffAddresses();
  const email = staffEmail(request, { ...opts, appUrl: readAppUrl() });
  let sent = 0;
  for (const address of to) {
    try {
      await emailSender(context)({ to: address, subject: email.subject, html: email.html, text: email.text, from_name: "Advarix Studio" });
      sent += 1;
    } catch (error) {
      console.error("support email failed", reason(error));
    }
  }
  return sent;
}

async function ownRequest(entities, email, requestId) {
  const r = await entities.SupportRequest.get(requestId).catch(() => null);
  if (!r || normalizeEmail(r.requester_email) !== email) throw new AccessError("Not found.", 404);
  return r;
}

export const getMySupport = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .handler(async ({ context }) => {
    const email = normalizeEmail(context.user.email);
    const entities = serviceEntities(context);
    const requests = await entities.SupportRequest.filter({ requester_email: email }, "-created_date", 50);
    const memberships = (await entities.Membership.filter({ user_email: email, status: "active" }, "-created_date", 100)).filter((m) => normalizeEmail(m.user_email) === email);
    const workspaces = [];
    for (const tid of [...new Set(memberships.map((m) => m.tenant_id))].slice(0, 50)) {
      const ws = await entities.Workspace.get(tid).catch(() => null);
      if (ws && !["closed", "erased"].includes(ws.status)) workspaces.push({ id: ws.id, name: ws.name });
    }
    return { requests: requests.map((r) => pick(r)), workspaces, blocker: submitBlocker(requests) };
  });

export const submitSupportRequest = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({
    category: z.enum(Object.keys(SUPPORT_CATEGORIES)),
    subject: z.string().max(SUPPORT_LIMITS.subject * 2).transform((v) => oneLine(v, SUPPORT_LIMITS.subject)).pipe(z.string().min(3, "Add a short summary.")),
    message: body,
    workspaceId: id.nullable().default(null),
  }))
  .handler(async ({ data, context }) => {
    const email = normalizeEmail(context.user.email);
    const entities = serviceEntities(context);
    const mine = await entities.SupportRequest.filter({ requester_email: email }, "-created_date", 50);
    const blocker = submitBlocker(mine);
    if (blocker) throw new AccessError(blocker, 429);
    let workspace = null;
    if (data.workspaceId) {
      const member = (await entities.Membership.filter({ tenant_id: data.workspaceId, user_email: email, status: "active" }, "-created_date", 1))[0];
      workspace = member ? await entities.Workspace.get(data.workspaceId).catch(() => null) : null;
      if (!workspace) throw new AccessError("Choose one of your workspaces, or none.");
    }
    const base = { requester_email: email, requester_name: context.user.full_name ?? null, workspace_id: workspace?.id ?? null, workspace_name: workspace?.name ?? null, category: data.category, subject: data.subject };
    const created = await entities.SupportRequest.create({ ...base, ...withMessage({}, { from: "customer", body: data.message }) });
    const emailed = await emailStaff(context, created, { body: data.message.trim() });
    return { request: pick(created), emailed };
  });

export const replyToMySupport = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ requestId: id, message: body }))
  .handler(async ({ data, context }) => {
    const email = normalizeEmail(context.user.email);
    const entities = serviceEntities(context);
    const r = await ownRequest(entities, email, data.requestId);
    if (!canAddMessage(r)) throw new AccessError("This conversation is full. Please open a new request.", 409);
    const updated = await entities.SupportRequest.update(r.id, withMessage(r, { from: "customer", body: data.message }));
    const emailed = await emailStaff(context, { ...r, ...updated }, { body: data.message.trim(), followUp: true });
    return { request: pick({ ...r, ...updated }), emailed };
  });

export const closeMySupport = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ requestId: id }))
  .handler(async ({ data, context }) => {
    const entities = serviceEntities(context);
    const r = await ownRequest(entities, normalizeEmail(context.user.email), data.requestId);
    await entities.SupportRequest.update(r.id, { status: "closed", closed_at: new Date().toISOString() });
    return { ok: true };
  });

// Platform admins: the support inbox.
export const listSupportRequests = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .validator(z.object({ status: z.enum(["open", "answered", "closed"]).default("open") }))
  .handler(async ({ data, context }) => {
    const { entities } = await requireStaff(context, "support.view");
    const rows = await entities.SupportRequest.filter({ status: data.status }, data.status === "open" ? "last_message_at" : "-last_message_at", 100);
    const counts = {};
    for (const s of ["open", "answered"]) counts[s] = (await entities.SupportRequest.filter({ status: s }, "-created_date", 200)).length;
    const notifyTo = (await staffAddresses()).length;
    return { requests: rows.map((r) => pick(r, [...FIELDS, "requester_email", "requester_name"])), counts, notifyTo };
  });

export const answerSupportRequest = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ requestId: id, message: body.optional(), close: z.boolean().default(false) }))
  .handler(async ({ data, context }) => {
    const { entities } = await requireStaff(context, "support.view");
    const r = await entities.SupportRequest.get(data.requestId).catch(() => null);
    if (!r) throw new AccessError("Not found.", 404);
    if (!data.message) {
      if (!data.close) throw new AccessError("Write a reply.");
      await entities.SupportRequest.update(r.id, { status: "closed", closed_at: new Date().toISOString() });
      return { emailed: false };
    }
    if (!canAddMessage(r)) throw new AccessError("This conversation is full; ask the customer to open a new request.", 409);
    const updated = await entities.SupportRequest.update(r.id, withMessage(r, { from: "support", body: data.message, close: data.close }));
    const email = customerEmail(r, { body: data.message.trim(), closed: data.close, appUrl: readAppUrl() });
    let emailed = false;
    try {
      await emailSender(context)({ to: r.requester_email, subject: email.subject, html: email.html, text: email.text, from_name: "Advarix support" });
      emailed = true;
    } catch (error) {
      console.error("support reply email failed", reason(error));
    }
    return { request: pick({ ...r, ...updated }), emailed };
  });
