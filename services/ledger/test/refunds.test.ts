/** Refund requests (legal framework, Phase 1): the rules, and how approvals reach the payment processor. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  KIND_LABEL, REASONS_FOR, REASON_LABEL, REFUND_KINDS, REFUND_REASONS, REFUND_STATUSES, STATUS_LABEL, approvalPlan, reasonFits, suggestedPlanRefund, withinRefundWindow,
  // @ts-expect-error plain JavaScript module from the Base44 app
} from '../../../src/lib/refunds.js';

const src = (p: string) => readFileSync(`../../${p}`, 'utf8');
const DAY = 864e5;

describe('refund rules', () => {
  it('labels every kind, reason and status, and each kind has fitting reasons', () => {
    for (const k of REFUND_KINDS) { expect(KIND_LABEL[k]).toBeTruthy(); expect(REASONS_FOR[k].length).toBeGreaterThan(0); }
    for (const r of REFUND_REASONS) expect(REASON_LABEL[r]).toBeTruthy();
    for (const s of REFUND_STATUSES) expect(STATUS_LABEL[s]).toBeTruthy();
    expect(reasonFits('subscription', 'new_subscription')).toBe(true);
    expect(reasonFits('credit_pack', 'new_subscription')).toBe(false);
    expect(reasonFits('credits_issue', 'failed_generation')).toBe(true);
  });

  it('keeps a 14-day window from the first payment', () => {
    const now = Date.parse('2027-01-20T12:00:00Z');
    expect(withinRefundWindow(new Date(now - 13.9 * DAY).toISOString(), now)).toBe(true);
    expect(withinRefundWindow(new Date(now - 14 * DAY).toISOString(), now)).toBe(false);
    expect(withinRefundWindow(null, now)).toBe(false);
  });

  it("follows the owner's rule: full price if unused, otherwise minus the credits used at the price paid", () => {
    expect(suggestedPlanRefund({ priceMinor: 4900, credits: 5000, used: 0 })).toBe(4900);
    expect(suggestedPlanRefund({ priceMinor: 4900, credits: 5000, used: 1000 })).toBe(3920);
    expect(suggestedPlanRefund({ priceMinor: 4900, credits: 5000, used: 5000 })).toBe(0);
    expect(suggestedPlanRefund({ priceMinor: 4900, credits: 5000, used: 9999 })).toBe(0);
    // A fraction of a cent is rounded in the customer's disfavour by at most one cent, never above the price.
    expect(suggestedPlanRefund({ priceMinor: 1000, credits: 3, used: 1 })).toBe(666);
  });

  it('checks an approval before anything happens', () => {
    const sub = { kind: 'subscription', amount_minor: 4900 };
    expect(approvalPlan(sub, { reason: '', refund_amount_minor: 100 }).problems).toContain('Give the reason for the decision: the customer sees it.');
    expect(approvalPlan(sub, { reason: 'ok', refund_amount_minor: 5000 }).problems).toContain("The refund can't be more than was paid.");
    expect(approvalPlan(sub, { reason: 'ok', refund_amount_minor: 4900 })).toMatchObject({ problems: [], actions: ['processor_refund', 'end_plan', 'remove_plan_credits'] });
    expect(approvalPlan({ kind: 'credit_pack', amount_minor: 900 }, { reason: 'ok', refund_amount_minor: 900 }).actions).toEqual(['processor_refund']);
    expect(approvalPlan({ kind: 'credits_issue' }, { reason: 'ok', refund_amount_minor: 100 }).problems).toContain('Credits issues are put right with credits, not money.');
    expect(approvalPlan({ kind: 'credits_issue' }, { reason: 'ok', credits_restore: 720 })).toMatchObject({ problems: [], actions: ['restore_credits'], credits: 720 });
    expect(approvalPlan({ kind: 'subscription', reason: 'renewal', amount_minor: 4900 }, { reason: 'ok', refund_amount_minor: 4900, processor_reference: 're_1', processor_confirmed: true }).actions).toEqual(['record_outside_refund']);
    // Custom work is refunded outside Studio: staff must give the processor's reference and confirm it succeeded.
    expect(approvalPlan({ kind: 'custom_development' }, { reason: 'ok', refund_amount_minor: 100000 }).problems).toEqual([
      "Enter the payment processor's refund reference.", 'Confirm the payment processor shows the refund as succeeded.',
    ]);
  });
});

describe('refund requests in the app', () => {
  const fns = src('src/lib/refund-fns.js');
  const confirm = src('src/lib/refund-confirm.server.js');

  it('lets only billing roles ask, and only finance staff or administrators decide', () => {
    for (const f of ['listRefundOptions', 'listMyRefundRequests', 'submitRefundRequest', 'withdrawRefundRequest']) {
      expect(fns.slice(fns.indexOf(`export const ${f}`)).split('export const')[1]).toContain('requireWorkspaceRole(context, data.tenantId, BILLING_ROLES)');
    }
    for (const f of ['startRefundReview', 'decideRefundRequest']) expect(fns.slice(fns.indexOf(`export const ${f}`)).split('export const')[1]).toContain('requireStaff(context, "refunds.manage")');
    expect(src('src/lib/staff.js')).toContain('"refunds.manage": ["finance"]');
  });

  it('refunds through the processor once, and marks refunded only when it says succeeded', () => {
    expect(fns).toContain('idempotency_key: `refund-request-${r.id}`');
    expect(confirm).toContain('idempotency_key: `refund-request-${r.id}`');
    expect(fns).toContain('status: succeeded ? "refunded" : "refund_pending"');
    expect(confirm).toContain('if (result.status === "succeeded")');
    // Refunds outside Studio need the processor's reference and a confirmation.
    expect(fns).toContain('processor_confirmed');
  });

  it('keeps refund requests admin-only in the database and runs confirmations in the background', () => {
    const entity = src('base44/entities/RefundRequest.jsonc');
    expect(entity.match(/"role": "admin"/g)).toHaveLength(4);
    expect(src('src/routes/api/public-routes/tick/reminders.js')).toContain('["refundRequests", () => runRefundConfirmations(');
  });

  it('links the refund policy and shows the 5–10 business day target', () => {
    const ui = src('src/components/studio/RefundRequests.jsx');
    expect(ui).toContain('href="/refund-policy"');
    expect(ui).toContain('5–10 business days');
  });
});
