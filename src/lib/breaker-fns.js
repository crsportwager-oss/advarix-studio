// Section 36: platform admins see and change circuit breakers.
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireUser } from "@/lib/auth-middleware";
import { alertAddresses } from "@/lib/breakers";
import { isLedgerOffline, ledger } from "@/lib/ledger.server";
import { requirePlatformAdmin } from "@/lib/payments.server";

export const getBreakers = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .handler(async ({ context }) => {
    const entities = requirePlatformAdmin(context);
    const { secrets } = await import("base44:runtime");
    const alertsOn = alertAddresses(secrets.get("ADMIN_ALERT_EMAILS")).length > 0;
    let data;
    try {
      data = await ledger.breakers(50);
    } catch (error) {
      if (isLedgerOffline(error)) return { offline: true, breakers: [], trips: [], names: {}, alertsOn };
      throw error;
    }
    const ids = [...new Set([...data.breakers, ...data.trips].filter((b) => b.scope === "tenant").map((b) => b.scopeId))].slice(0, 100);
    const names = {};
    for (const id of ids) names[id] = (await entities.Workspace.get(id).catch(() => null))?.name ?? null;
    return { offline: false, breakers: data.breakers, trips: data.trips, names, alertsOn };
  });

export const setBreaker = createServerFn({ method: "POST" })
  .middleware([requireUser])
  .validator(z.object({
    scope: z.enum(["platform", "provider_model", "tenant"]),
    scopeId: z.string().trim().min(1).max(200),
    state: z.enum(["open", "closed"]),
    reason: z.string().trim().min(3).max(300),
  }))
  .handler(async ({ data, context }) => {
    requirePlatformAdmin(context);
    await ledger.setBreaker({ ...data, scopeId: data.scope === "platform" ? "all" : data.scopeId, actorId: context.user.id });
    return { ok: true };
  });
