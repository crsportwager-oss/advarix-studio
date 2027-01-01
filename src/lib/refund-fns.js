// Refund requests (legal framework, Phase 1). Workspace owners, admins and billing members ask; finance
// staff and administrators decide. Money goes back only through the payment processor, and a request is
// marked refunded only when the processor confirms it. Credits issues are put right with credits.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { logActivity } from "@/lib/activity.server";
import { requireUser } from "@/lib/auth-middleware";
import { BILLING_ROLES } from "@/lib/billing";
import { cleanFileName, detectFileType, sha256Hex } from "@/lib/file-types";
import { isLedgerOffline, ledger } from "@/lib/ledger.server";
import { emailSender, reason as safeReason } from "@/lib/notify.server";
import { PAYMENTS_PROVIDER, findPurchase, paymentsError } from "@/lib/payments.server";
import {
  KIND_LABEL, MAX_REFUND_FILES, OPEN_STATUSES, REASON_LABEL, REFUND_FILE_MAX_BYTES, REFUND_KINDS, REFUND_REASONS, REFUND_TARGET,
  STATUS_LABEL, approvalPlan, money, reasonFits, refundHistory, suggestedPlanRefund, withinRefundWindow,
} from "@/lib/refunds";
import { adminAudit, requireStaff } from "@/lib/staff.server";
import { AccessError, normalizeEmail, requireWorkspaceRole } from "@/lib/workspace.server";

const id = z.string().min(1).max(64);
const OPEN_PER_WORKSPACE = 10;

const customerView = (r) => ({
  id: r.id, kind: r.kind, kind_label: KIND_LABEL[r.kind], purchase_label: r.purchase_label ?? "", amount_minor: r.amount_minor ?? null, currency: r.currency ?? "usd",
  reason: r.reason, reason_label: REASON_LABEL[r.reason], details: r.details ?? "", status: r.status, status_label: STATUS_LABEL[r.status],
  decision_reason: r.decision_reason ?? "", refund_amount_minor: r.refund_amount_minor ?? null, credits_restore: r.credits_restore ?? null,
  created_date: r.created_date, decided_at: r.decided_at ?? null, confirmed_at: r.confirmed_at ?? null, files: (r.attachments ?? []).map((a) => a.name),
  reference: `R-${String(r.id).slice(-8).toUpperCase()}`,
});

const subEventId = (sub, month = 0) => `subscription:${sub.id}:month:${month}`;

/** The workspace's purchases a refund can be asked for, newest first, with the 14-day window shown. */
export const listRefundOptions = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, BILLING_ROLES);
    const [packs, subs] = await Promise.all([
      entities.CreditPurchase.filter({ tenant_id: workspace.id }, "-created_date", 50),
      entities.Subscription.filter({ tenant_id: workspace.id }, "-created_date", 20),
    ]);
    const now = Date.now();
    return {
      target: REFUND_TARGET,
      purchases: [
        ...subs.filter((s) => ["active", "canceling", "ended"].includes(s.status) && s.started_at).map((s) => ({
          kind: "subscription", ref: s.id, label: `${s.plan_name} plan (${s.interval === "year" ? "yearly" : "monthly"})`, amount_minor: s.amount_minor, currency: s.currency,
          purchased_at: s.started_at, within_window: withinRefundWindow(s.started_at, now),
        })),
        ...packs.filter((p) => ["paid", "refunded"].includes(p.status)).map((p) => ({
          kind: "credit_pack", ref: p.id, label: `${Number(p.credits).toLocaleString("en-US")} credits (${p.pack_name})`, amount_minor: p.amount_minor, currency: p.currency,
          purchased_at: p.credited_at ?? p.created_date, within_window: withinRefundWindow(p.credited_at ?? p.created_date, now), refunded: p.status === "refunded",
        })),
      ].sort((a, b) => Date.parse(b.purchased_at) - Date.parse(a.purchased_at)),
    };
  });

export const listMyRefundRequests = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, BILLING_ROLES);
    const rows = await entities.RefundRequest.filter({ tenant_id: workspace.id }, "-created_date", 50);
    return { requests: rows.map(customerView), target: REFUND_TARGET };
  });

const formText = (form, name, max) => {
  const v = form.get(name);
  return typeof v === "string" ? v.slice(0, max) : "";
};

async function storeAttachment(context, file) {
  if (file.size > REFUND_FILE_MAX_BYTES) throw new AccessError(`"${cleanFileName(file.name)}" is larger than 10 MB.`, 413);
  const buffer = await file.arrayBuffer();
  const kind = detectFileType(new Uint8Array(buffer, 0, Math.min(64, buffer.byteLength)), { allowDocuments: true });
  if (!kind || !["application/pdf", "image/png", "image/jpeg", "image/webp"].includes(kind.mime)) throw new AccessError(`"${cleanFileName(file.name)}" must be a PDF or an image (PNG, JPEG or WebP).`, 415);
  const stored = new File([buffer], `refund-${(await sha256Hex(buffer)).slice(0, 16)}.${kind.ext}`, { type: kind.mime });
  const { file_uri } = await context.getBase44().asServiceRole.integrations.Core.UploadPrivateFile({ file: stored });
  return { file_uri, name: cleanFileName(file.name), mime: kind.mime, size: file.size };
}

async function confirmByEmail(context, to, subject, lines) {
  try {
    await emailSender(context)({ to, subject, body: `${lines.join("\n\n")}\n\nAdvarix Studio` });
  } catch (error) {
    console.error("refund email failed", safeReason(error));
  }
}

/** Sends a request: the purchase (if any), the reason, details, and up to three files. */
export const submitRefundRequest = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator((form) => {
    if (!(form instanceof FormData)) throw new Error("Expected a form.");
    const files = form.getAll("files").filter((f) => f instanceof File && f.size > 0);
    return {
      ...z.object({
        tenantId: id,
        kind: z.enum(REFUND_KINDS),
        purchaseRef: z.string().max(64),
        reason: z.enum(REFUND_REASONS),
        details: z.string().trim().min(10, "Tell us a little more (at least 10 characters).").max(4000),
      }).parse({ tenantId: formText(form, "tenantId", 64), kind: formText(form, "kind", 40), purchaseRef: formText(form, "purchaseRef", 64), reason: formText(form, "reason", 40), details: formText(form, "details", 4000) }),
      files: files.slice(0, MAX_REFUND_FILES + 1),
    };
  })
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, BILLING_ROLES);
    if (!reasonFits(data.kind, data.reason)) throw new AccessError("That reason doesn't fit this kind of purchase.", 400);
    if (data.files.length > MAX_REFUND_FILES) throw new AccessError(`Attach at most ${MAX_REFUND_FILES} files.`, 400);
    const open = (await entities.RefundRequest.filter({ tenant_id: workspace.id }, "-created_date", 100)).filter((r) => OPEN_STATUSES.includes(r.status));
    if (open.length >= OPEN_PER_WORKSPACE) throw new AccessError("This workspace already has several open refund requests. We'll answer those first.", 429);

    let purchase = { purchase_ref: "", purchase_label: "", purchased_at: null, amount_minor: null, currency: "usd" };
    if (data.kind === "subscription" || data.kind === "credit_pack") {
      const entity = data.kind === "subscription" ? "Subscription" : "CreditPurchase";
      const row = await entities[entity].get(data.purchaseRef).catch(() => null);
      if (!row || row.tenant_id !== workspace.id) throw new AccessError("Choose one of this workspace's purchases.", 400);
      if (open.some((r) => r.purchase_ref === row.id)) throw new AccessError("There's already an open request for this purchase.", 409);
      purchase = data.kind === "subscription"
        ? { purchase_ref: row.id, purchase_label: `${row.plan_name} plan (${row.interval === "year" ? "yearly" : "monthly"})`, purchased_at: row.started_at ?? row.created_date, amount_minor: row.amount_minor, currency: row.currency }
        : { purchase_ref: row.id, purchase_label: `${Number(row.credits).toLocaleString("en-US")} credits (${row.pack_name})`, purchased_at: row.credited_at ?? row.created_date, amount_minor: row.amount_minor, currency: row.currency };
    }
    const attachments = [];
    for (const f of data.files) attachments.push(await storeAttachment(context, f));
    const email = normalizeEmail(context.user.email);
    const created = await entities.RefundRequest.create({
      tenant_id: workspace.id, kind: data.kind, ...purchase, reason: data.reason, details: data.details, attachments, status: "submitted",
      requested_by_email: email, history: [refundHistory("submitted", "customer")],
    });
    await logActivity({ context, entities, tenantId: workspace.id, action: "refund.requested", target: { type: "refund_request", id: created.id, name: purchase.purchase_label || KIND_LABEL[data.kind] }, detail: { reason: data.reason } });
    const view = customerView(created);
    await confirmByEmail(context, email, `We received your refund request ${view.reference}`, [
      `We received your refund request for ${purchase.purchase_label || KIND_LABEL[data.kind]} in the workspace ${workspace.name}.`,
      `Reference: ${view.reference}. You can follow it on the workspace's Credits page.`,
      `If it's approved, we send the refund to the original payment method, usually within ${REFUND_TARGET}.`,
    ]);
    return { request: view };
  });

export const withdrawRefundRequest = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, requestId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, BILLING_ROLES);
    const r = await entities.RefundRequest.get(data.requestId).catch(() => null);
    if (!r || r.tenant_id !== workspace.id) throw new AccessError("That request doesn't exist.", 404);
    if (!["submitted", "under_review"].includes(r.status)) throw new AccessError("This request has already been decided.", 409);
    const email = normalizeEmail(context.user.email);
    await entities.RefundRequest.update(r.id, { status: "withdrawn", history: [...(r.history ?? []), refundHistory("withdrawn", "customer")] });
    await logActivity({ context, entities, tenantId: workspace.id, action: "refund.withdrawn", target: { type: "refund_request", id: r.id, name: r.purchase_label || KIND_LABEL[r.kind] } });
    return { ok: true };
  });

// ───────────────────── staff: review and decide ─────────────────────

export const listRefundRequests = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .validator(z.object({ status: z.enum(["open", "all"]).default("open") }))
  .handler(async ({ data, context }) => {
    const { entities } = await requireStaff(context, "refunds.view");
    const rows = await entities.RefundRequest.list("-created_date", 300);
    const shown = data.status === "open" ? rows.filter((r) => OPEN_STATUSES.includes(r.status)) : rows;
    const names = Object.fromEntries((await Promise.all([...new Set(shown.map((r) => r.tenant_id))].slice(0, 100).map((t) => entities.Workspace.get(t).catch(() => null)))).filter(Boolean).map((w) => [w.id, w.name]));
    return { requests: shown.map((r) => ({ ...customerView(r), tenant_id: r.tenant_id, workspace: names[r.tenant_id] ?? r.tenant_id, requested_by_email: r.requested_by_email })) };
  });

/** One request, with its history, files, and what the rules suggest. */
export const getRefundRequest = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .validator(z.object({ requestId: id }))
  .handler(async ({ data, context }) => {
    const { entities } = await requireStaff(context, "refunds.view");
    const r = await entities.RefundRequest.get(data.requestId).catch(() => null);
    if (!r) throw new AccessError("That request doesn't exist.", 404);
    const workspace = await entities.Workspace.get(r.tenant_id).catch(() => null);
    let suggestion = null;
    if (r.kind === "subscription" && r.purchase_ref) {
      const sub = await entities.Subscription.get(r.purchase_ref).catch(() => null);
      if (sub) {
        let usage = null;
        try { usage = await ledger.paymentUsage({ provider: PAYMENTS_PROVIDER, eventId: subEventId(sub) }); } catch (error) { if (!isLedgerOffline(error)) throw error; }
        const inWindow = withinRefundWindow(sub.started_at, Date.now());
        suggestion = {
          within_window: inWindow, credits: usage?.initial ?? sub.monthly_credits, used: usage?.used ?? null,
          amount_minor: usage ? suggestedPlanRefund({ priceMinor: sub.amount_minor, credits: usage.initial || sub.monthly_credits, used: usage.used }) : null,
          note: inWindow ? "New plan within 14 days: full price if no credits were used, otherwise the price minus the value of the credits used (owner's rule, pending counsel)." : "Outside the 14-day window: renewals and later requests are generally not refunded, except where the law requires or an exception is approved.",
        };
      }
    } else if (r.kind === "credit_pack" && r.purchase_ref) {
      const p = await entities.CreditPurchase.get(r.purchase_ref).catch(() => null);
      if (p?.checkout_id) {
        let usage = null;
        try { usage = await ledger.paymentUsage({ provider: PAYMENTS_PROVIDER, eventId: p.checkout_id }); } catch (error) { if (!isLedgerOffline(error)) throw error; }
        suggestion = { within_window: withinRefundWindow(p.credited_at ?? p.created_date, Date.now()), credits: usage?.initial ?? p.credits, used: usage?.used ?? null, amount_minor: usage && !usage.used ? p.amount_minor : null, note: usage?.used ? "Some of this pack's credits were used: the policy's pro-rata rule for partly used packs is still an owner decision." : "No credits used: a full refund removes the pack's credits." };
      }
    }
    return {
      request: { ...customerView(r), tenant_id: r.tenant_id, workspace: workspace?.name ?? r.tenant_id, requested_by_email: r.requested_by_email, history: r.history ?? [], attachments: (r.attachments ?? []).map((a, i) => ({ index: i, name: a.name, mime: a.mime, size: a.size })), provider_refund_id: r.provider_refund_id ?? "", provider_refund_status: r.provider_refund_status ?? "", credits_removed: r.credits_removed ?? null, decided_by_email: r.decided_by_email ?? "" },
      suggestion,
    };
  });

export const refundAttachmentLink = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ requestId: id, index: z.number().int().min(0).max(MAX_REFUND_FILES - 1) }))
  .handler(async ({ data, context }) => {
    const staff = await requireStaff(context, "refunds.view");
    const r = await staff.entities.RefundRequest.get(data.requestId).catch(() => null);
    const a = r?.attachments?.[data.index];
    if (!a?.file_uri) throw new AccessError("That file doesn't exist.", 404);
    const { signed_url } = await context.getBase44().asServiceRole.integrations.Core.CreateFileSignedUrl({ file_uri: a.file_uri, expires_in: 300 });
    await adminAudit(staff, "refund.file_open", r.id);
    return { url: signed_url };
  });

/** Move a new request to "under review", so the customer sees it's being handled. */
export const startRefundReview = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ requestId: id }))
  .handler(async ({ data, context }) => {
    const staff = await requireStaff(context, "refunds.manage");
    const r = await staff.entities.RefundRequest.get(data.requestId).catch(() => null);
    if (!r) throw new AccessError("That request doesn't exist.", 404);
    if (r.status !== "submitted") throw new AccessError("Only a new request can be moved to review.", 409);
    await staff.entities.RefundRequest.update(r.id, { status: "under_review", history: [...(r.history ?? []), refundHistory("under_review", staff.email)] });
    await adminAudit(staff, "refund.review", r.id);
    return { ok: true };
  });

/**
 * Approve or reject. Approval refunds through the payment processor (marked refunded only when it says the
 * refund succeeded), restores credits for a credits issue, or records a refund made outside Studio.
 */
export const decideRefundRequest = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({
    requestId: id,
    decision: z.enum(["approve", "reject"]),
    reason: z.string().trim().max(2000),
    refund_amount_minor: z.number().int().min(0).max(100_000_000).optional(),
    credits_restore: z.number().int().min(0).max(10_000_000).optional(),
    processor_reference: z.string().trim().max(120).optional(),
    processor_confirmed: z.boolean().optional(),
  }))
  .handler(async ({ data, context }) => {
    const staff = await requireStaff(context, "refunds.manage");
    const { entities } = staff;
    const r = await entities.RefundRequest.get(data.requestId).catch(() => null);
    if (!r) throw new AccessError("That request doesn't exist.", 404);
    if (!["submitted", "under_review", "failed"].includes(r.status)) throw new AccessError(`This request is already "${STATUS_LABEL[r.status]}".`, 409);
    const history = [...(r.history ?? [])];
    const now = new Date().toISOString();
    const base = { decision_reason: data.reason, decided_by_email: staff.email, decided_at: now };

    if (data.decision === "reject") {
      if (!data.reason) throw new AccessError("Give the reason for the decision: the customer sees it.", 400);
      await entities.RefundRequest.update(r.id, { ...base, status: "rejected", history: [...history, refundHistory("rejected", staff.email, data.reason)] });
      await adminAudit(staff, "refund.reject", r.id, { reason: data.reason.slice(0, 200) });
      await logActivity({ context, entities, tenantId: r.tenant_id, action: "refund.rejected", actor: { type: "system" }, target: { type: "refund_request", id: r.id, name: r.purchase_label || KIND_LABEL[r.kind] } });
      await confirmByEmail(context, r.requested_by_email, "About your refund request", [`Your refund request for ${r.purchase_label || KIND_LABEL[r.kind]} wasn't approved.`, `Reason: ${data.reason}`, "Reply to this email or write from Help if you'd like us to look again."]);
      return { status: "rejected" };
    }

    const plan = approvalPlan(r, data);
    if (plan.problems.length) throw new AccessError(plan.problems.join(" "), 400);

    if (plan.actions.includes("restore_credits")) {
      await ledger.grant({ tenantId: r.tenant_id, credits: plan.credits, reason: "refund_request_credits_restored", key: `refund-request:${r.id}`, actorId: `staff:${staff.email}`, kind: "purchased" });
      await entities.RefundRequest.update(r.id, { ...base, status: "credits_restored", credits_restore: plan.credits, confirmed_at: now, history: [...history, refundHistory("credits_restored", staff.email, `${plan.credits} credits`)] });
      await adminAudit(staff, "refund.credits_restored", r.id, { credits: plan.credits });
      await confirmByEmail(context, r.requested_by_email, "Your credits have been restored", [`We restored ${plan.credits.toLocaleString("en-US")} credits to your workspace.`, data.reason]);
      return { status: "credits_restored" };
    }

    if (plan.actions.includes("record_outside_refund")) {
      await entities.RefundRequest.update(r.id, { ...base, status: "refunded", refund_amount_minor: plan.amount, provider_refund_id: data.processor_reference, provider_refund_status: "succeeded (confirmed by staff)", confirmed_at: now, history: [...history, refundHistory("refunded", staff.email, `Refunded outside Studio: ${data.processor_reference}`)] });
      await adminAudit(staff, "refund.outside_recorded", r.id, { amount_minor: plan.amount, reference: data.processor_reference });
      await confirmByEmail(context, r.requested_by_email, "Your refund has been sent", [`We refunded ${money(plan.amount, r.currency)}.`, data.reason]);
      return { status: "refunded" };
    }

    // Through the payment processor: find the payment, refund, and keep it pending until it succeeds.
    const record = r.kind === "subscription" ? await entities.Subscription.get(r.purchase_ref).catch(() => null) : await entities.CreditPurchase.get(r.purchase_ref).catch(() => null);
    if (!record?.checkout_id) throw new AccessError("The original payment can't be found. Refund it in the payment provider's dashboard instead.", 409);
    const purchase = await findPurchase(context, { checkout_id: record.checkout_id });
    if (!purchase?.payment_id) throw new AccessError("The payment provider didn't return the payment to refund. Try again, or refund it in the provider's dashboard.", 502);
    await entities.RefundRequest.update(r.id, { ...base, status: "approved", refund_amount_minor: plan.amount, provider_payment_id: purchase.payment_id, history: [...history, refundHistory("approved", staff.email, money(plan.amount, r.currency))] });
    let result;
    try {
      result = await context.getBase44().asServiceRole.payments.refund({ payment_id: purchase.payment_id, amount: plan.amount, idempotency_key: `refund-request-${r.id}` });
    } catch (error) {
      await entities.RefundRequest.update(r.id, { status: "failed", history: [...history, refundHistory("approved", staff.email), refundHistory("failed", "system", safeReason(error))] });
      throw paymentsError(error);
    }
    const succeeded = result.status === "succeeded";
    const changes = { status: succeeded ? "refunded" : "refund_pending", provider_refund_id: result.refund_id, provider_refund_status: result.status, last_checked_at: now, ...(succeeded ? { confirmed_at: now } : {}) };

    // A refunded plan ends now and loses its unspent plan credits (owner's 14-day rule).
    if (r.kind === "subscription") {
      try {
        if (record.subscription_id && record.status !== "ended") await context.getBase44().asServiceRole.payments.cancelSubscription(record.subscription_id, { at_period_end: false });
      } catch (error) {
        console.error("refund: cancel subscription failed", safeReason(error));
      }
      let removed = 0;
      for (let m = 0; m < Math.max(1, record.credited_months ?? 1); m += 1) {
        try { removed += (await ledger.reversePayment({ provider: PAYMENTS_PROVIDER, eventId: subEventId(record, m), reason: "plan_refunded" })).reversed; } catch (error) { if (!isLedgerOffline(error)) throw error; }
      }
      changes.credits_removed = removed;
      await entities.Subscription.update(record.id, { status: "ended", ended_at: now, canceled_by: staff.email });
      const ws = await entities.Workspace.get(r.tenant_id).catch(() => null);
      if (ws?.plan_id === record.plan_id) await entities.Workspace.update(ws.id, { plan_id: null });
    }
    await entities.RefundRequest.update(r.id, { ...changes, history: [...history, refundHistory("approved", staff.email, money(plan.amount, r.currency)), refundHistory(changes.status, "payment processor", result.status)] });
    await adminAudit(staff, "refund.approve", r.id, { amount_minor: plan.amount, processor_status: result.status, credits_removed: changes.credits_removed ?? null });
    await logActivity({ context, entities, tenantId: r.tenant_id, action: succeeded ? "refund.refunded" : "refund.approved", actor: { type: "system" }, target: { type: "refund_request", id: r.id, name: r.purchase_label }, detail: { amount_minor: plan.amount } });
    await confirmByEmail(context, r.requested_by_email, succeeded ? "Your refund has been sent" : "Your refund is approved", [
      `Your refund of ${money(plan.amount, r.currency)} for ${r.purchase_label} is ${succeeded ? "sent to your original payment method" : "approved and waiting for the payment processor"}.`,
      `It usually reaches you within ${REFUND_TARGET}.`, data.reason,
    ]);
    return { status: changes.status };
  });
