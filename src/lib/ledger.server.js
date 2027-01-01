// Server-only helper for calling the Advarix ledger service from Base44 server functions.
// Follows the Base44 TanStack Start conventions (AGENTS.md): plain JavaScript, secrets read with
// `secrets.get()` from "base44:runtime" (never process.env), Web Crypto (available in workerd).
//
// Required Base44 secrets — add them in Base44's Secrets (docs/BASE44_SETUP.md), never commit values:
//   LEDGER_URL            e.g. https://ledger.example.com
//   LEDGER_SHARED_SECRET  at least 32 random characters, same value as the ledger service
//
// Only call this from a server function that has already run `requireUser` and checked the
// caller's workspace membership. The ledger re-checks role and workspace on every call.
import { secrets } from "base44:runtime";

const encoder = new TextEncoder();

async function hmacHex(secret, message) {
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(message));
  return Array.from(new Uint8Array(sig), (b) => b.toString(16).padStart(2, "0")).join("");
}

export class LedgerError extends Error {
  constructor(error) {
    super(error?.message ?? "Ledger error");
    this.name = "LedgerError";
    this.code = error?.code ?? "INTERNAL_ERROR";
    this.charged = error?.charged ?? false;
    this.retryable = error?.retryable ?? false;
    this.details = error?.details ?? {};
  }
}

/**
 * POST to the ledger with an HMAC signature over timestamp, method, path and body.
 * Throws LedgerError in the Appendix F format, which always says whether the user was charged.
 */
export async function callLedger(path, body, correlationId) {
  const base = secrets.get("LEDGER_URL");
  const secret = secrets.get("LEDGER_SHARED_SECRET");
  if (!base || !secret) {
    throw new LedgerError({
      code: "PROVIDER_UNAVAILABLE",
      message: "Billing is not connected yet, so paid features are switched off. You were not charged.",
      charged: false,
    });
  }
  const raw = JSON.stringify(body ?? {});
  const ts = String(Math.floor(Date.now() / 1000));
  const res = await fetch(base.replace(/\/$/, "") + path, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-advarix-timestamp": ts,
      "x-advarix-signature": await hmacHex(secret, `${ts}.POST.${path}.${raw}`),
      ...(correlationId ? { "x-correlation-id": correlationId } : {}),
    },
    body: raw,
  });
  const json = await res.json().catch(() => null);
  if (!res.ok) throw new LedgerError(json?.error);
  return json.data;
}

// Thin wrappers for the calls the app makes most.
export const ledger = {
  balance: (tenantId, actorId) => callLedger("/v1/balance", { tenantId, actorId }),
  estimate: (input) => callLedger("/v1/jobs/estimate", input, input.correlationId),
  reserve: (jobId, actorId) => callLedger(`/v1/jobs/${encodeURIComponent(jobId)}/reserve`, { actorId }),
  cancel: (jobId, actorId) => callLedger(`/v1/jobs/${encodeURIComponent(jobId)}/cancel`, { actorId }),
  approveOverrun: (jobId, input) => callLedger(`/v1/jobs/${encodeURIComponent(jobId)}/overrun`, input),
  entries: (tenantId, actorId, limit = 50) => callLedger("/v1/ledger/entries", { tenantId, actorId, limit }),
  claimQueued: (jobId) => callLedger(`/v1/jobs/${encodeURIComponent(jobId)}/queued`, { exclusive: true }),
  running: (jobId) => callLedger(`/v1/jobs/${encodeURIComponent(jobId)}/running`, {}),
  complete: (jobId, input) => callLedger(`/v1/jobs/${encodeURIComponent(jobId)}/complete`, input),
  partial: (jobId, input) => callLedger(`/v1/jobs/${encodeURIComponent(jobId)}/partial`, input),
  profitability: (since, until) => callLedger("/v1/analytics/profitability", { since, until }),
  failTechnical: (jobId, input) => callLedger(`/v1/jobs/${encodeURIComponent(jobId)}/fail-technical`, input),
  failPolicy: (jobId, input) => callLedger(`/v1/jobs/${encodeURIComponent(jobId)}/fail-policy`, input),
  getJob: (tenantId, actorId, jobId) => callLedger("/v1/jobs/get", { tenantId, actorId, jobId }),
  listJobs: (tenantId, actorId, projectId, limit = 50) => callLedger("/v1/jobs/list", { tenantId, actorId, projectId, limit }),
  setProjectCap: (tenantId, projectId, limitCredits) => callLedger("/v1/budgets", { tenantId, scope: "project", scopeId: projectId, period: "lifetime", limitCredits }),
  setBudget: ({ tenantId, scope, scopeId, period, limitCredits, actorId }) => callLedger("/v1/budgets", { tenantId, scope, scopeId, period, limitCredits, actorId }),
  budgets: (tenantId) => callLedger("/v1/budgets/list", { tenantId }),
  audit: (tenantId, actorId, limit = 50, beforeId = null) => callLedger("/v1/audit/list", { tenantId, actorId, limit, beforeId }),
  creditFromPayment: (input) => callLedger("/v1/payments/credit", input),
  checkCreditPrice: (creditPriceMicros) => callLedger("/v1/prices/check-credit-price", { creditPriceMicros }),
  prices: (providerModelIds) => callLedger("/v1/prices", { providerModelIds }),
  // Pricing registry (pricing v2.1, Section 21; platform admins only, the caller checks).
  registry: () => callLedger("/v1/registry/list", {}),
  priceHistory: (providerModelId, limit = 50) => callLedger("/v1/registry/history", { providerModelId, limit }),
  setRegistryPrice: (entry) => callLedger("/v1/registry/set", entry),
  rollbackPrice: ({ entryId, lowestCreditPriceMicros, actorId, effectiveFrom }) => callLedger("/v1/registry/rollback", { entryId, lowestCreditPriceMicros, actorId, effectiveFrom }),
  // Credits by type and expiry date (Section 25).
  lots: (tenantId, actorId) => callLedger("/v1/credits/lots", { tenantId, actorId }),
  projectSpend: (tenantId, actorId, since) => callLedger("/v1/credits/project-spend", { tenantId, actorId, since }),
  grant: ({ tenantId, credits, reason, key, actorId, kind, expiresAt = null }) => callLedger("/v1/credits/grant", { tenantId, credits, reason, key, actorId, kind, expiresAt }),
  reversePayment: ({ provider, eventId, reason }) => callLedger("/v1/payments/reverse", { provider, eventId, reason }),
  paymentUsage: ({ provider, eventId }) => callLedger("/v1/payments/usage", { provider, eventId }),
  syncTenant: (tenantId, name) => callLedger("/v1/tenants", { tenantId, name }),
  eraseTenant: (tenantId) => callLedger("/v1/tenants/erase", { tenantId }),
  erasePerson: (userId) => callLedger("/v1/people/erase", { userId }),
  // teamId must always be sent: the ledger replaces the stored team with it, and team limits depend on it.
  syncMember: (tenantId, userId, role, status = "active", teamId = null) => callLedger("/v1/memberships", { tenantId, userId, role, status, teamId }),
  // Section 36: circuit breakers (platform admins only; the caller checks).
  breakers: (limit = 50) => callLedger("/v1/breakers/list", { limit }),
  setBreaker: ({ scope, scopeId, state, reason, actorId }) => callLedger("/v1/breakers/set", { scope, scopeId, state, reason, actorId }),
  claimBreakerAlerts: () => callLedger("/v1/breakers/alerts/claim", {}),
};

/** True when the error means billing is simply not connected yet (no secrets set). */
export const isLedgerOffline = (error) => error instanceof LedgerError && error.code === "PROVIDER_UNAVAILABLE";
