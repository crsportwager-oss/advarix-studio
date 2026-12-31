// Server functions for buying credit packs (Section 42) through the app's connected payment provider
// (Base44 payments: Stripe, PayPal or Base44 Payments). Card details never reach our servers: buyers pay
// on the provider's hosted checkout. Credits are added only after this server looks the checkout up with
// the provider and it matches what was ordered; the ledger records each checkout once, so confirming
// twice never adds credits twice.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireUser } from "@/lib/auth-middleware";
import { BILLING_ROLES, checkPack, checkProviderPurchase, creditPriceMicros } from "@/lib/billing";
import { sha256Hex } from "@/lib/file-types";
import { isLedgerOffline, ledger } from "@/lib/ledger.server";
import { AccessError, getOwned, normalizeEmail, requireWorkspaceRole, serviceEntities } from "@/lib/workspace.server";

const id = z.string().min(1).max(100);
const PROVIDER = "base44_payments";
const OPEN = new Set(["started", "pending"]);
const RECHECK_DAYS = 7;

const packView = (p) => ({ id: p.id, name: p.name, description: p.description ?? "", credits: p.credits, price_minor: p.price_minor, currency: p.currency, status: p.status, sort_order: p.sort_order ?? 0 });
const purchaseView = (p) => ({ id: p.id, pack_name: p.pack_name, credits: p.credits, amount_minor: p.amount_minor, currency: p.currency, status: p.status, buyer_email: p.buyer_email, created_date: p.created_date, credited_at: p.credited_at ?? null });

function paymentsError(error) {
  const code = error?.data?.code ?? error?.code;
  if (code === "payments_not_connected") return new AccessError("Payments aren't connected yet, so credits can't be bought. Nothing was charged.", 503);
  if (code === "presentation_not_supported" || code === "embedded_checkout_unavailable") return new AccessError("The connected payment provider doesn't support this checkout yet. Nothing was charged.", 503);
  console.error("payments error", code ?? error?.status ?? "", String(error?.message ?? "").slice(0, 200));
  return new AccessError("The payment service didn't respond. Nothing was charged; please try again.", 502);
}

/** Look the checkout up with the provider and, if it's paid and matches, add the credits (once). */
async function settle(context, entities, record) {
  if (!OPEN.has(record.status) || !record.checkout_id) return record;
  let found;
  try {
    const { items } = await context.getBase44().asServiceRole.payments.listPurchases({ checkout_id: record.checkout_id, limit: 1 });
    found = items?.[0] ?? null;
  } catch (error) {
    console.error("listPurchases failed", error?.status ?? "", String(error?.message ?? "").slice(0, 200));
    return record;
  }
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
  return entities.CreditPurchase.update(record.id, { status: "paid", provider_status: found.status, credited_at: new Date().toISOString() });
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
export const startCreditPurchase = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({ tenantId: id, packId: id }))
  .handler(async ({ data, context }) => {
    const { entities, workspace } = await requireWorkspaceRole(context, data.tenantId, BILLING_ROLES);
    const pack = await entities.CreditPack.get(data.packId).catch(() => null);
    if (!pack || pack.status !== "active") throw new AccessError("This pack isn't on sale any more.", 404);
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

/** Base44's app-level admin role, for the people who run Advarix Studio, not workspace roles. */
function requirePlatformAdmin(context) {
  if (context.user?.role !== "admin") throw new AccessError("Only Advarix Studio administrators can do this.");
  return serviceEntities(context);
}

export const listCreditPacks = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .handler(async ({ context }) => {
    const entities = requirePlatformAdmin(context);
    const packs = await entities.CreditPack.list("sort_order", 200);
    return { packs: packs.map(packView) };
  });

export const saveCreditPack = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({
    packId: id.optional(),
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
    const entities = requirePlatformAdmin(context);
    const problems = checkPack(data.pack);
    if (problems.length) throw new AccessError(problems.join(" "), 400);
    // A pack on sale must keep every priced model above its margin floor (Appendix D).
    if (data.pack.status === "active") {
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
    return { pack: packView(pack) };
  });
