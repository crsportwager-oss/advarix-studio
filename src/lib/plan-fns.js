// Server functions for plans and subscriptions (Section 42), through Base44's payments module.
// Buyers pay on the provider's hosted checkout. A subscription becomes active, and credits are added,
// only after this server confirms the payment with the provider. Credits are added month by month for
// months confirmed as paid (src/lib/subscriptions.js); each month is recorded once in the ledger.
import { createServerFn } from "@tanstack/react-start";
import { hashedTerms, publishedPurchaseKeys, readPublications, recordPurchaseAcceptance } from "@/lib/acceptance.server";
import { checkoutLinks, planTerms } from "@/lib/checkout-terms";
import { logActivity } from "@/lib/activity.server";
import { z } from "zod";
import { requireUser } from "@/lib/auth-middleware";
import { BILLING_ROLES, planMarginProblems } from "@/lib/billing";
import { PRESET_PACKS, PRESET_PLANS } from "@/lib/pricing-preset";
import { isLedgerOffline, ledger } from "@/lib/ledger.server";
import { paymentsError } from "@/lib/payments.server";
import { adminAudit, requireStaff } from "@/lib/staff.server";
import { CONFIRM_MESSAGE, planLiveChanges } from "@/lib/live-change";
import { CREDITABLE, LIVE, OPENING, settleSubscription as settle } from "@/lib/subscription-sync.server";
import {
  checkPlan, confirmedUntil, intervalMonths, monthlyEquivalentMinor, monthsToCredit, nextCreditDate,
  planCreditPricesMicros, planCreditsFor, planPriceMinor, yearlyOnSale, yearlySavingPercent,
} from "@/lib/subscriptions";
import { AccessError, getOwned, normalizeEmail, requireWorkspaceRole } from "@/lib/workspace.server";

const id = z.string().min(1).max(100);

const planView = (p) => ({
  id: p.id, name: p.name, description: p.description ?? "", included_credits: p.included_credits,
  monthly_minor: planPriceMinor(p, "month"), yearly_minor: planPriceMinor(p, "year"), yearly_saving: yearlySavingPercent(p),
  features: Object.entries(p.features ?? {}).filter(([, v]) => v === true || typeof v === "string").map(([k, v]) => (typeof v === "string" ? v : k.replace(/_/g, " "))),
  status: p.status, sort_order: p.sort_order ?? 0, monthly_price: p.monthly_price ?? null, yearly_price: p.yearly_price ?? null,
  yearly_enabled: yearlyOnSale(p), yearly_credits: planCreditsFor(p, "year"), yearly_credits_set: p.yearly_credits ?? null,
  yearly_margin_target: p.yearly_margin_target ?? null, margin_target: p.margin_target ?? null,
});
const subView = (s) => ({
  id: s.id, plan_id: s.plan_id, plan_name: s.plan_name, interval: s.interval, amount_minor: s.amount_minor, currency: s.currency,
  monthly_credits: s.monthly_credits, status: s.status, started_at: s.started_at ?? null, ended_at: s.ended_at ?? null,
  credited_months: s.credited_months ?? 0, buyer_email: s.buyer_email, created_date: s.created_date,
  confirmed_until: confirmedUntil(s, s.paid_until)?.toISOString() ?? null,
  next_credit_at: nextCreditDate(s, s.paid_until)?.toISOString() ?? null,
});

const currentOf = (subs) => subs.find((s) => LIVE.has(s.status)) ?? null;

/** Plans on sale, this workspace's subscription (brought up to date) and its history. */
export const getPlans = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace, membership } = await requireWorkspaceRole(context, data.tenantId);
    const plans = (await entities.Plan.filter({ status: "active" }, "sort_order", 50))
      .filter((p) => planPriceMinor(p, "month") || planPriceMinor(p, "year"))
      .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0) || (monthlyEquivalentMinor(a, "month") ?? 0) - (monthlyEquivalentMinor(b, "month") ?? 0));
    let rows = await entities.Subscription.filter({ tenant_id: workspace.id }, "-created_date", 20);
    const now = Date.now();
    rows = await Promise.all(rows.map((r) => {
      const behind = CREDITABLE.has(r.status) && monthsToCredit(r, now, r.paid_until).length > 0;
      const fresh = OPENING.has(r.status) && now - Date.parse(r.created_date) < 7 * 864e5;
      return LIVE.has(r.status) || behind || fresh ? settle(context, entities, workspace, r, now).catch(() => r) : r;
    }));
    let connected = true;
    try { await ledger.syncTenant(workspace.id, workspace.name); } catch (error) { if (isLedgerOffline(error)) connected = false; else throw error; }
    const current = currentOf(rows);
    return {
      plans: plans.map(planView),
      current: current ? subView(current) : null,
      history: rows.filter((r) => r.status !== "started").map(subView),
      canManage: BILLING_ROLES.includes(membership.role),
      connected,
    };
  });

/** Start a checkout for a plan. Upgrades start now and end the old plan once paid; cheaper changes wait for the old plan to end. */
/** What the buyer reviews and agrees to before subscribing (legal framework, Phase 7). */
export const getPlanTerms = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, planId: id, interval: z.enum(["month", "year"]) }))
  .handler(async ({ data, context }) => {
    const { entities } = await requireWorkspaceRole(context, data.tenantId, BILLING_ROLES);
    const plan = await entities.Plan.get(data.planId).catch(() => null);
    const amount = plan?.status === "active" ? planPriceMinor(plan, data.interval) : null;
    if (!amount) throw new AccessError("This plan isn't available with that billing period.", 404);
    const published = publishedPurchaseKeys(await readPublications(entities));
    return { ...(await hashedTerms(planTerms({ plan, interval: data.interval, amountMinor: amount, monthlyCredits: planCreditsFor(plan, data.interval) }, published))), links: checkoutLinks(published) };
  });

export const startSubscription = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, planId: id, interval: z.enum(["month", "year"]), termsSha256: z.string().length(64, { error: "Review the purchase terms first." }) }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, BILLING_ROLES);
    const plan = await entities.Plan.get(data.planId).catch(() => null);
    const amount = plan?.status === "active" ? planPriceMinor(plan, data.interval) : null;
    if (!amount) throw new AccessError("This plan isn't available with that billing period.", 404);
    const pubs = await readPublications(entities);
    const terms = await hashedTerms(planTerms({ plan, interval: data.interval, amountMinor: amount, monthlyCredits: planCreditsFor(plan, data.interval) }, publishedPurchaseKeys(pubs)));
    if (terms.sha256 !== data.termsSha256) throw new AccessError("The price or terms changed while you were reviewing them. Please review them again. Nothing was charged.", 409);

    const subs = await entities.Subscription.filter({ tenant_id: workspace.id }, "-created_date", 20);
    const current = currentOf(subs);
    if (current) {
      const currentEq = current.amount_minor / intervalMonths(current.interval);
      const newEq = amount / intervalMonths(data.interval);
      if (current.plan_id === plan.id && current.interval === data.interval) throw new AccessError("You're already on this plan.", 409);
      if (newEq <= currentEq) {
        const until = current.ended_at ?? confirmedUntil(current, current.paid_until)?.toISOString();
        throw new AccessError(`To move to a cheaper plan or billing period, cancel your current plan first. It stays active until ${until ? new Date(until).toDateString() : "the end of the period"}; then choose the new plan.`, 409);
      }
    }
    try {
      await ledger.syncTenant(workspace.id, workspace.name);
    } catch (error) {
      if (isLedgerOffline(error)) throw new AccessError("Billing isn't connected yet, so plans can't be bought. Nothing was charged.", 503);
      throw error;
    }

    const email = normalizeEmail(context.user.email);
    const record = await entities.Subscription.create({
      tenant_id: workspace.id, plan_id: plan.id, plan_name: plan.name, interval: data.interval, amount_minor: amount, currency: "usd",
      // Yearly subscribers can have their own monthly allowance (Section 16); it's fixed for the life of the subscription.
      monthly_credits: planCreditsFor(plan, data.interval), status: "started", buyer_email: email, credited_months: 0, replaces_id: current?.id ?? null,
    });
    let checkout;
    try {
      checkout = await context.getBase44().asServiceRole.payments.createCheckout({
        items: [{
          name: `Advarix Studio ${plan.name}`,
          amount,
          quantity: 1,
          recurring: {
            frequency: data.interval, interval: 1,
            title: `Advarix Studio ${plan.name} (${data.interval === "year" ? "yearly" : "monthly"})`,
            description: `${planCreditsFor(plan, data.interval).toLocaleString("en-US")} credits added every month. Renews automatically until cancelled.`,
          },
        }],
        currency: "usd",
        success_path: `/w/${workspace.id}/plan?subscription=${record.id}`,
        cancel_path: `/w/${workspace.id}/plan?cancelled=1`,
        buyer: { email },
        metadata: { tenant_id: workspace.id, subscription_record_id: record.id, plan_id: plan.id, interval: data.interval },
        presentation: "redirect",
      });
    } catch (error) {
      await entities.Subscription.update(record.id, { status: "failed" }).catch(() => null);
      throw paymentsError(error);
    }
    if (!checkout?.redirect_url) {
      await entities.Subscription.update(record.id, { status: "failed" }).catch(() => null);
      throw new AccessError("The connected payment provider doesn't support this checkout yet. Nothing was charged.", 503);
    }
    await entities.Subscription.update(record.id, { checkout_id: checkout.checkout_id, status: "pending" });
    await recordPurchaseAcceptance(entities, { email, tenantId: workspace.id, kind: "subscription", ref: record.id, checkoutId: checkout.checkout_id, terms, pubs });
    await logActivity({ context, entities, tenantId: workspace.id, action: "plan.subscribe_start", target: { type: "subscription", id: record.id, name: plan.name }, detail: { interval: data.interval, amount_minor: amount, upgrade: Boolean(current) } });
    return { url: checkout.redirect_url };
  });

/** Called when the buyer comes back from checkout. Safe to repeat. */
export const confirmSubscription = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, subscriptionId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, BILLING_ROLES);
    const record = await getOwned(entities, "Subscription", data.subscriptionId, workspace.id);
    return { subscription: subView(await settle(context, entities, workspace, record)) };
  });

/** Cancel at the end of the paid period. Credits for months already paid for are still added. */
export const cancelPlan = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, BILLING_ROLES);
    const current = currentOf(await entities.Subscription.filter({ tenant_id: workspace.id }, "-created_date", 20));
    if (!current || current.status !== "active") throw new AccessError("There's no active plan to cancel.", 409);
    if (!current.subscription_id) throw new AccessError("This plan is still being confirmed with the payment provider. Try again in a minute.", 409);
    try {
      await context.getBase44().asServiceRole.payments.cancelSubscription(current.subscription_id, { at_period_end: true });
    } catch (error) {
      throw paymentsError(error);
    }
    const endsAt = (current.paid_until ? new Date(current.paid_until) : confirmedUntil(current, null)).toISOString();
    const updated = await entities.Subscription.update(current.id, { status: "canceling", ended_at: endsAt, canceled_by: normalizeEmail(context.user.email) });
    await logActivity({ context, entities, tenantId: workspace.id, action: "plan.cancel", target: { type: "subscription", id: current.id, name: current.plan_name }, detail: { ends_at: endsAt } });
    return { subscription: subView(updated) };
  });

// ───────────────────── platform admin: plans ─────────────────────

export const listPlansAdmin = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .handler(async ({ context }) => {
    const { entities } = await requireStaff(context, "pricing.view");
    return { plans: (await entities.Plan.list("sort_order", 200)).map(planView) };
  });

const price = z.number().nullable().default(null);
export const savePlan = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({
    planId: id.optional(),
    confirmed: z.boolean().optional(),
    plan: z.object({
      name: z.string().trim().max(80),
      description: z.string().trim().max(300).default(""),
      included_credits: z.number().int(),
      monthly_price: price,
      yearly_price: price,
      yearly_enabled: z.boolean().optional(),
      yearly_credits: z.number().int().nullable().optional(),
      yearly_margin_target: z.number().min(0.01).max(0.99).nullable().optional(),
      features: z.record(z.union([z.boolean(), z.string().max(120)])).default({}),
      limits: z.object({ storage_gb: z.number().int().min(0).max(100_000).nullable().optional(), seats: z.number().int().min(1).max(10_000).nullable().optional() }).partial().optional(),
      status: z.enum(["draft", "active", "retired"]),
      sort_order: z.number().int().min(0).max(1000).default(0),
    }),
  }))
  .handler(async ({ data, context }) => {
    const staff = await requireStaff(context, "pricing.edit");
    const { entities } = staff;
    const problems = checkPlan(data.plan);
    if (problems.length) throw new AccessError(problems.join(" "), 400);
    const before = data.planId ? await entities.Plan.get(data.planId).catch(() => null) : null;
    if (data.planId && !before) throw new AccessError("That plan no longer exists.", 404);
    // A plan saved before the yearly switch existed counts as selling yearly if it has a yearly price.
    const live = planLiveChanges(before && { ...before, yearly_enabled: yearlyOnSale(before) }, { ...data.plan, yearly_enabled: yearlyOnSale(data.plan) });
    if (live.length && !data.confirmed) throw new AccessError(CONFIRM_MESSAGE, 409);
    if (data.plan.status === "active") {
      // Every monthly plan must meet the margin target with all credits used, after card fees (pricing v2.1, Section 18).
      const marginIssues = planMarginProblems(data.plan);
      if (marginIssues.length) throw new AccessError(marginIssues.join(" "), 400);
      for (const micros of planCreditPricesMicros(data.plan)) {
        let check;
        try {
          check = await ledger.checkCreditPrice(micros);
        } catch (error) {
          if (isLedgerOffline(error)) throw new AccessError("Billing isn't connected, so the margin floor can't be checked. Save it as a draft for now.", 503);
          throw error;
        }
        if (check.belowFloor.length) {
          const list = check.belowFloor.map((m) => `${m.provider_model_id} (needs at least ${m.floor_credits_per_unit} credits per unit, charges ${m.credits_per_unit})`).join("; ");
          throw new AccessError(`At this price per credit, some models would sell below their margin floor: ${list}. Raise the plan price, lower its credits, or raise the model prices.`, 400);
        }
      }
    }
    const plan = data.planId ? await entities.Plan.update(data.planId, data.plan) : await entities.Plan.create(data.plan);
    await adminAudit(staff, data.planId ? "plan.update" : "plan.create", plan.name, { live_changes: live });
    return { plan: planView(plan) };
  });

/**
 * Add the pricing document's plans and credit packs as drafts (pricing v2.1, Sections 3 and 15).
 * Skips any with a name already in use, so it's safe to press twice and never changes existing ones.
 * Each one goes on sale only when an admin switches it on, which runs the margin checks.
 */
export const addPricingPreset = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .handler(async ({ context }) => {
    const staff = await requireStaff(context, "pricing.edit");
    const { entities } = staff;
    const [plans, packs] = await Promise.all([entities.Plan.list("sort_order", 200), entities.CreditPack.list("sort_order", 200)]);
    const taken = (rows) => new Set(rows.map((r) => String(r.name ?? "").trim().toLowerCase()));
    const planNames = taken(plans);
    const packNames = taken(packs);
    const added = { plans: [], packs: [] };
    for (const p of PRESET_PLANS.filter((x) => !planNames.has(x.name.toLowerCase()))) {
      await entities.Plan.create({ ...p, status: "draft" });
      added.plans.push(p.name);
    }
    for (const p of PRESET_PACKS.filter((x) => !packNames.has(x.name.toLowerCase()))) {
      await entities.CreditPack.create({ ...p, status: "draft" });
      added.packs.push(p.name);
    }
    if (added.plans.length || added.packs.length) await adminAudit(staff, "pricing.preset_added", "Pricing document drafts", added);
    return added;
  });

