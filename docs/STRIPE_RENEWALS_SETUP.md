# Stripe renewals: setup

Only needed if Base44's payments module is connected to **Stripe**. Base44 reports renewal dates only for Base44 Payments, so with Stripe, Studio adds the first paid period's credits but can't tell when later months are paid (Blockers #18). This endpoint lets Stripe tell Studio directly.

It needs only the endpoint's **signing secret**, not your Stripe API key. Studio never calls Stripe; it only receives signed messages.

## What it does

- **Invoice paid:** Studio moves the plan's paid-through date to the end of the paid period and adds that month's credits. A failed renewal sends no paid invoice, so no credits are added for an unpaid month.
- **Subscription updated:** if it's set to cancel (at period end or on a date), the plan shows as cancelling and ends then. If the cancellation is undone in Stripe, the plan is active again.
- **Subscription deleted:** the plan ends.
- **Safe to repeat.** The same event delivered twice changes nothing the second time. Older events that arrive late are ignored. Each month is credited once.
- **Signature checked.** Events must be signed with your signing secret and be under 5 minutes old; anything else gets a 401 and changes nothing. Other event types get a 200 and are ignored.
- **How events are matched to plans:** by Stripe's subscription ID, which Base44 reports for each purchase. If that's not stored yet, Studio uses the `subscription_record_id` and `tenant_id` that Studio's checkout attaches, and only when the two agree.

The background run now also adds due plan credits every 15 minutes, so credits no longer wait for someone to open the Plan page.

## Steps

1. In Stripe, **test mode** first: open **Developers > Webhooks** (in the newer dashboard, **Workbench > Webhooks**) and add an endpoint (Stripe calls it a *destination*).
2. Endpoint URL: `<APP_URL>/api/public-routes/stripe/webhook`, for example `https://your-app.base44.app/api/public-routes/stripe/webhook`.
3. Events from **your account**. Select exactly these three:
   - `invoice.paid`
   - `customer.subscription.updated`
   - `customer.subscription.deleted`
4. Save, then reveal the endpoint's **signing secret** (it starts with `whsec_`). Add it as `STRIPE_WEBHOOK_SECRET` in Base44's Secrets (how: `docs/BASE44_SETUP.md`, *Storing secrets*), and don't paste it into chats or files.
5. Subscribe to a plan in test mode with Stripe's test card. Admin > Setup status > **Stripe renewals** should say events arrive and match Studio plans (test mode so far).
6. Test a renewal without waiting a month with a Stripe **test clock**, attached to the customer Base44's checkout created. `docs/STRIPE_LAUNCH_TESTS.md` step 6 has the commands. The Plan page's "Paid through" should move a month later and "Next credits" should show the renewal date. The credits themselves arrive on the real renewal date, because Studio credits each month when it actually starts.
7. Repeat steps 1–4 in live mode. Live mode has its own endpoint and its own signing secret, which replaces the test one.

## If events arrive but don't match

Setup status shows a problem if events arrive but none match a Studio plan. Open one event in Stripe's webhook log:

- If its subscription has **no** `subscription_record_id` in its metadata, **and** the subscription ID isn't the one Base44 reports, Base44 isn't passing Studio's details to Stripe. Ask Base44 support, or switch to Base44 Payments.
- If you see **no events at all** after a test payment, your Stripe account may be connected to Base44 in a way where subscriptions live on Base44's account rather than yours. Check that the test subscription appears in your own Stripe dashboard. If it doesn't, this route can't work: use Base44 Payments instead.

Neither case can be checked without a real Base44 app connected to Stripe, so steps 5 and 6 are the test.
