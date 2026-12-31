// Server-only helpers shared by credit packs and subscriptions.
import { AccessError, serviceEntities } from "@/lib/workspace.server";

/** Ledger "provider" name for payments taken through Base44's payments module. */
export const PAYMENTS_PROVIDER = "base44_payments";

/** A payments-module error as a plain message that always says whether anything was charged. */
export function paymentsError(error) {
  const code = error?.data?.code ?? error?.code;
  if (code === "payments_not_connected") return new AccessError("Payments aren't connected yet. Nothing was charged.", 503);
  if (code === "presentation_not_supported" || code === "embedded_checkout_unavailable" || code === "recurring_option_not_supported" || code === "subscription_action_not_supported") {
    return new AccessError("The connected payment provider doesn't support this yet. Nothing was charged.", 503);
  }
  console.error("payments error", code ?? error?.status ?? "", String(error?.message ?? "").slice(0, 200));
  return new AccessError("The payment service didn't respond. Nothing was charged; please try again.", 502);
}

/** Base44's app-level admin role: the people who run Advarix Studio, not workspace roles. */
export function requirePlatformAdmin(context) {
  if (context.user?.role !== "admin") throw new AccessError("Only Advarix Studio administrators can do this.");
  return serviceEntities(context);
}

/** One purchase from the provider, or null if it can't be read right now (the caller tries again later). */
export async function findPurchase(context, filter) {
  try {
    const { items } = await context.getBase44().asServiceRole.payments.listPurchases({ ...filter, limit: 1 });
    return items?.[0] ?? null;
  } catch (error) {
    console.error("listPurchases failed", error?.status ?? "", String(error?.message ?? "").slice(0, 200));
    return undefined;
  }
}
