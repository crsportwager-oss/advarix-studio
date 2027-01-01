// Stripe renewal events for plans paid with Stripe through Base44 (docs/STRIPE_RENEWALS_SETUP.md).
// Public because Stripe has no Base44 login; verifyCaller accepts only events signed with
// STRIPE_WEBHOOK_SECRET, so the service role below is reached only by Stripe.
import { createFileRoute } from "@tanstack/react-router";
import { secrets } from "base44:runtime";
import { verifyCaller } from "@/lib/auth-middleware";
import { handleStripeEvent, verifyStripeSignature } from "@/lib/stripe-webhook.server";
import { serviceEntities } from "@/lib/workspace.server";

const verify = ({ request }) => verifyStripeSignature({ request, secret: secrets.get("STRIPE_WEBHOOK_SECRET") });

async function receive({ context }) {
  try {
    const result = await handleStripeEvent({ context, entities: serviceEntities(context), event: context.caller.event });
    return Response.json({ received: true, ...result });
  } catch (error) {
    console.error("stripe event failed", context.caller.event?.type, String(error?.message ?? "").slice(0, 200));
    return Response.json({ received: false }, { status: 500 }); // Stripe retries
  }
}

export const Route = createFileRoute("/api/public-routes/stripe/webhook")({
  server: {
    middleware: [verifyCaller(verify)],
    handlers: { POST: receive },
  },
});
