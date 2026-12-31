// Platform admins: what's connected and what's still missing.
import { createServerFn } from "@tanstack/react-start";
import { requireUser } from "@/lib/auth-middleware";
import { requirePlatformAdmin } from "@/lib/payments.server";
import { setupChecklist } from "@/lib/setup-status";
import { setupFacts } from "@/lib/setup-status.server";

export const getSetupStatus = createServerFn({ method: "GET" })
  .middleware([requireUser])
  .handler(async ({ context }) => {
    requirePlatformAdmin(context);
    return { items: setupChecklist(await setupFacts({ context })), checkedAt: new Date().toISOString() };
  });
