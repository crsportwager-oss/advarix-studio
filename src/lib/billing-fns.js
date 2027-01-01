// Server functions for buying credit packs (Section 42) through the app's connected payment provider
// (Base44 payments: Stripe, PayPal or Base44 Payments). Card details never reach our servers: buyers pay
// on the provider's hosted checkout. Credits are added only after this server looks the checkout up with
// the provider and it matches what was ordered; the ledger records each checkout once, so confirming
// twice never adds credits twice.
import { createServerFn } from "@tanstack/react-start";
import { hashedTerms, publishedPurchaseKeys, readPublications, recordPurchaseAcceptance } from "@/lib/acceptance.server";
import { checkoutLinks, packTerms } from "@/lib/checkout-terms";
import { logActivity } from "@/lib/activity.server";
import { z } from "zod";
import { requireUser } from "@/lib/auth-middleware";
import { BILLING_ROLES, checkPack, checkProviderPurchase, creditPriceMicros, packMarginProblem } from "@/lib/billing";
import { sha256Hex } from "@/lib/file-types";
import { isLedgerOffline, ledger } from "@/lib/ledger.server";
import { PAYMENTS_PROVIDER as PROVIDER, findPurchase, paymentsError } from "@/lib/payments.server";
import { adminAudit, requireStaff } from "@/lib/staff.server";
import { CONFIRM_MESSAGE, packLiveChanges } from "@/lib/live-change";
import { AccessError, getOwned, normalizeEmail, requireWorkspaceRole } from "@/lib/workspace.server";

const id = z.string().min(1).max(100);
const OPEN = new Set(["started", "pending"]);
const RECHECK_DAYS = 7;

const packView = (p) => ({ id: p.id, name: p.name, description: p.description ?? "", credits: p.credits, price_minor: p.price_minor, currency: p.currency, status: p.status, sort_order: p.sort_order ?? 0 });
const purchaseView = (p) => ({ id: p.id, pack_name: p.pack_name, credits: p.credits, amount_minor: p.amount_minor, currency: p.currency, status: p.status, buyer_email: p.buyer_email, created_date: p.created_date, credited_at: p.credited_at ?? null });

/** Look the checkout up with the provider and, if it's paid and matches, add the credits (once). */
async function settle(context, entities, record) {
  if (!OPEN.has(record.status) || !record.checkout_id) return record;
  const found = await findPurchase(context, { checkout_id: record.checkout_id });
  if (found === undefined) return record;
  const verdict = checkProviderPurchase(record, found);
  if (verdict.problem) console.error("purchase not credited", record.id, verdict.problem);
  if (!verdict.credit) {
    if (verdict.status === record.status && found?.status === record.provider_status) return record;
    return entities.CreditPurchase.update(record.id, { status: verdict.status, provider_status: found?.status ?? null });
  }
  const payloadHash = await sha256Hex(new TextEncoder().encode(JSON.stringify({
    checkout_id: found.checkout_id, amount_total: found.amount_total ?? null, currency: found.currency ?? null, purchase_id: record.id, credits: record.credits,
  })));
  await ledger.creditFromPayment({ provider: PROVIDER, eventId: record.checkout_id, type: "credit_pack", tenantId: record.tenant_id, credits: record.credits, payloadHash });
  const paid = await entities.CreditPurchase.update(record.id, { status: "paid", provider_status: found.status, credited_at: new Date().toISOString() });
  await logActivity({ entities, tenantId: record.tenant_id, action: "credits.purchase_paid", actor: { type: "member", email: record.buyer_email }, target: { type: "credit_purchase", id: record.id, name: `${record.credits.toLocaleString("en-US")} credits (${record.pack_name})` }, detail: { amount_minor: record.amount_minor, currency: record.currency } });
  return paid;
}

/** Packs for sale, this workspace's purchases (unfinished ones re-checked), and whether you can buy. */
export const getBilling = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace, membership } = await requireWorkspaceRole(context, data.tenantId);
    const canBuy = BILLING_ROLES.includes(membership.role);
    const packs = (await entities.CreditPack.filter({ status: "active" }, "sort_order", 50)).sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0) || a.credits - b.credits);
    if (!canBuy) return { packs: packs.map(packView), purchases: [], canBuy: false };

    const cutoff = Date.now() - RECHECK_DAYS * 864e5;
    const rows = await entities.CreditPurchase.filter({ tenant_id: workspace.id }, "-created_date", 50);
    const purchases = await Promise.all(rows.map((r) => (OPEN.has(r.status) && Date.parse(r.created_date) > cutoff ? settle(context, entities, r).catch(() => r) : r)));
    return { packs: packs.map(packView), purchases: purchases.filter((p) => p.status !== "started" || p.checkout_id).map(purchaseView), canBuy: true };
  });

/** Start a checkout for a pack. Returns the provider's hosted checkout page to send the buyer to. */
/** What the buyer reviews and agrees to before paying for a pack (legal framework, Phase 7). */
export const getPackTerms = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, packId: id }))
  .handler(async ({ data, context }) => {
    const { entities } = await requireWorkspaceRole(context, data.tenantId, BILLING_ROLES);
    const pack = await entities.CreditPack.get(data.packId).catch(() => null);
    if (!pack || pack.status !== "active") throw new AccessError("This pack isn't on sale any more.", 404);
    const published = publishedPurchaseKeys(await readPublications(entities));
    return { ...(await hashedTerms(packTerms(pack, published))), links: checkoutLinks(published) };
  });

export const startCreditPurchase = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, packId: id, termsSha256: z.string().length(64, { error: "Review the purchase terms first." }) }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, BILLING_ROLES);
    const pack = await entities.CreditPack.get(data.packId).catch(() => null);
    if (!pack || pack.status !== "active") throw new AccessError("This pack isn't on sale any more.", 404);
    const pubs = await readPublications(entities);
    const terms = await hashedTerms(packTerms(pack, publishedPurchaseKeys(pubs)));
    if (terms.sha256 !== data.termsSha256) throw new AccessError("The price or terms changed while you were reviewing them. Please review them again. Nothing was charged.", 409);
    // Credits can only be added if billing is connected; check before taking anyone's money.
    try {
      await ledger.syncTenant(workspace.id, workspace.name);
    } catch (error) {
      if (isLedgerOffline(error)) throw new AccessError("Billing isn't connected yet, so credits can't be bought. Nothing was charged.", 503);
      throw error;
    }
    const email = normalizeEmail(context.user.email);
    const record = await entities.CreditPurchase.create({
      tenant_id: workspace.id, pack_id: pack.id, pack_name: pack.name, credits: pack.credits,
      amount_minor: pack.price_minor, currency: pack.currency, status: "started", buyer_email: email,
    });
    let checkout;
    try {
      checkout = await context.getBase44().asServiceRole.payments.createCheckout({
        items: [{ name: `${pack.name} — ${pack.credits.toLocaleString("en-US")} Advarix Studio credits`, amount: pack.price_minor, quantity: 1 }],
        currency: pack.currency,
        success_path: `/w/${workspace.id}/credits?purchase=${record.id}`,
        cancel_path: `/w/${workspace.id}/credits?cancelled=1`,
        buyer: { email },
        metadata: { tenant_id: workspace.id, purchase_id: record.id, pack_id: pack.id, credits: String(pack.credits) },
        presentation: "redirect",
      });
    } catch (error) {
      await entities.CreditPurchase.update(record.id, { status: "failed" }).catch(() => null);
      throw paymentsError(error);
    }
    if (!checkout?.redirect_url) {
      await entities.CreditPurchase.update(record.id, { status: "failed" }).catch(() => null);
      throw new AccessError("The connected payment provider doesn't support this checkout yet. Nothing was charged.", 503);
    }
    await entities.CreditPurchase.update(record.id, { checkout_id: checkout.checkout_id, status: "pending" });
    await recordPurchaseAcceptance(entities, { email, tenantId: workspace.id, kind: "credit_pack", ref: record.id, checkoutId: checkout.checkout_id, terms, pubs });
    await logActivity({ context, entities, tenantId: workspace.id, action: "credits.purchase_start", target: { type: "credit_purchase", id: record.id, name: `${pack.credits.toLocaleString("en-US")} credits (${pack.name})` }, detail: { amount_minor: pack.price_minor, currency: pack.currency } });
    return { url: checkout.redirect_url };
  });

/** Called when the buyer comes back from checkout. Safe to repeat. */
export const confirmCreditPurchase = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, purchaseId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, BILLING_ROLES);
    const record = await getOwned(entities, "CreditPurchase", data.purchaseId, workspace.id);
    return { purchase: purchaseView(await settle(context, entities, record)) };
  });

// ───────────────────── platform admin: credit packs ─────────────────────

export const listCreditPacks = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .handler(async ({ context }) => {
    const { entities } = await requireStaff(context, "pricing.view");
    const packs = await entities.CreditPack.list("sort_order", 200);
    return { packs: packs.map(packView) };
  });

export const saveCreditPack = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({
    packId: id.optional(),
    confirmed: z.boolean().optional(),
    pack: z.object({
      name: z.string().trim().max(80),
      description: z.string().trim().max(300).default(""),
      credits: z.number().int(),
      price_minor: z.number().int(),
      currency: z.string().default("usd"),
      status: z.enum(["draft", "active", "retired"]),
      sort_order: z.number().int().min(0).max(1000).default(0),
    }),
  }))
  .handler(async ({ data, context }) => {
    const staff = await requireStaff(context, "pricing.edit");
    const { entities } = staff;
    const problems = checkPack(data.pack);
    if (problems.length) throw new AccessError(problems.join(" "), 400);
    const before = data.packId ? await entities.CreditPack.get(data.packId).catch(() => null) : null;
    if (data.packId && !before) throw new AccessError("That pack no longer exists.", 404);
    const live = packLiveChanges(before, data.pack);
    if (live.length && !data.confirmed) throw new AccessError(CONFIRM_MESSAGE, 409);
    // A pack on sale must keep every priced model above its margin floor (Appendix D), and meet the
    // margin target with every credit used, after card fees (pricing v2.1, Section 15).
    if (data.pack.status === "active") {
      const marginIssue = packMarginProblem(data.pack);
      if (marginIssue) throw new AccessError(marginIssue, 400);
      let check;
      try {
        check = await ledger.checkCreditPrice(creditPriceMicros(data.pack));
      } catch (error) {
        if (isLedgerOffline(error)) throw new AccessError("Billing isn't connected, so the margin floor can't be checked. Save it as a draft for now.", 503);
        throw error;
      }
      if (check.belowFloor.length) {
        const list = check.belowFloor.map((m) => `${m.provider_model_id} (needs at least ${m.floor_credits_per_unit} credits per unit, charges ${m.credits_per_unit})`).join("; ");
        throw new AccessError(`At this price per credit, some models would sell below their margin floor: ${list}. Raise the pack price or the model prices.`, 400);
      }
    }
    const pack = data.packId ? await entities.CreditPack.update(data.packId, data.pack) : await entities.CreditPack.create(data.pack);
    await adminAudit(staff, data.packId ? "pack.update" : "pack.create", pack.name, { live_changes: live });
    return { pack: packView(pack) };
  });
