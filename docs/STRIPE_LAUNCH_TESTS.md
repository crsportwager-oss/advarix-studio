# Stripe launch tests, step by step

These are the "needs a real test" items from `docs/LAUNCH_VALIDATION.md`: buying plans and packs, payment webhooks, a renewal, upgrades and downgrades, a refund, and the ledger restore drill. Everything runs in **Stripe test mode**, so no real money moves. Allow about two hours.

Studio's own tests already cover the logic with stand-ins. These steps check the real joins between Base44, Stripe and the ledger, which can't be tested any other way.

## Before you start

You need these working first; Admin > **Setup status** shows each one:
- [ ] The app connected to Base44, with `APP_URL` set
- [ ] The ledger deployed, with "Ledger answering", "App and ledger trust each other" and "Background run every 15 minutes" all green
- [ ] Stripe connected to Base44 payments **in test mode**, so "Payments" is green
- [ ] The Stripe renewal endpoint and `STRIPE_WEBHOOK_SECRET` set up from `docs/STRIPE_RENEWALS_SETUP.md` (test mode), so "Stripe renewals" says it's waiting for an event
- [ ] Plans and packs on sale: Admin > **Plans** > *Add pricing document drafts*, then switch on at least two monthly plans (say Starter and Creator). Do the same in Admin > **Credit packs** for at least one pack
- [ ] A test workspace where you're the owner, with no plan yet

**Stripe's test cards** work with any future expiry date, any 3-digit code and any postcode:

| Card number | What happens |
|---|---|
| 4242 4242 4242 4242 | Pays |
| 4000 0000 0000 0002 | Declined |
| 4000 0025 0000 3155 | Asks for bank confirmation (3-D Secure), then pays |
| 4000 0000 0000 0341 | Can be saved to a customer, but every charge fails |

For steps 6 and 7 you also need the **Stripe CLI**, Stripe's command-line tool: install it from Stripe's website, then run `stripe login` once. It opens your browser to connect to your account. Its commands use test mode unless you say otherwise.

Write what you see in the results table at the end.

## 1. Buy a credit pack

1. In the test workspace, open **Credits**, then *Buy credits*. Note the balance.
2. Click *Buy for $…* on a pack and pay with **4242 4242 4242 4242**.
3. **Expect:** you're sent back to Studio with "Payment received. N credits added."
   - The balance went up by exactly the pack's credits.
   - The purchase shows in the list on Credits.
   - The payment shows in your Stripe dashboard (test mode) > Payments.
4. Click the browser's back button to the payment page, or refresh the Credits page a few times. **Expect:** the balance doesn't go up again.

## 2. A declined card and a cancelled checkout

1. Buy the same pack with **4000 0000 0000 0002**. Stripe says the card was declined; go back to Studio. **Expect:** no credits added, no charge in Stripe.
2. Start another purchase and close the checkout with its back arrow. **Expect:** "Checkout cancelled. You weren't charged." and no change.
3. Buy once with **4000 0025 0000 3155** and complete the bank confirmation. **Expect:** the credits are added, as in step 1.

## 3. Subscribe to each plan

For **every** plan on sale (switch the others on one at a time if you like), use a fresh test workspace each time, or cancel between plans:

1. Open **Plan**, choose *Monthly*, and click *Subscribe* on the plan. Pay with **4242 4242 4242 4242**.
2. **Expect:**
   - "You're on <plan>. N credits added."
   - The current plan card shows the plan, *Active*, "Started" today and "Paid through" one month from today.
   - The balance on Credits went up by the plan's monthly credits.
   - In Stripe (test mode) > **Subscriptions**, the subscription appears **in your own dashboard**. If it doesn't, stop here: see "If events arrive but don't match" in `docs/STRIPE_RENEWALS_SETUP.md`.
3. Admin > **Setup status** > *Stripe renewals* now says events arrive and match Studio plans (test mode so far). If it says events arrived but none matched, stop: see the same section.

If you've switched on yearly prices, subscribe once with *Yearly* too. **Expect:** one month's credits now, "Paid through" one year from today.

## 4. Check that repeated webhook messages change nothing

1. In Stripe, open the webhook endpoint you added (**Developers > Webhooks**, or **Workbench > Webhooks** in the newer dashboard). Find the `invoice.paid` event from step 3 and click **Resend**. Do it three times.
2. **Expect:** each delivery shows **200** in Stripe. In Studio, the balance, "Paid through" and the Credits history don't change.
3. Check that unsigned messages are refused. In a terminal, replacing the address with your `APP_URL`:
   ```bash
   curl -i -X POST https://your-app.base44.app/api/public-routes/stripe/webhook -d '{}'
   ```
   **Expect:** `401`.

## 5. Upgrade, and move to a cheaper plan

1. On a workspace that's on the cheaper plan (say Starter), open **Plan** and click *Upgrade now* on a dearer plan. Pay with **4242 4242 4242 4242**.
2. **Expect:**
   - The new plan is *Active*, and its monthly credits are added.
   - The old plan shows *Upgraded* in Plan history.
   - In Stripe, the old subscription is set to cancel at the end of its period (Studio asks Base44 to do this once the new payment is confirmed).
3. On the dearer plan, the cheaper plans' buttons say *Available after your plan ends* and can't be clicked. **Expect** exactly that.
4. Click *Cancel plan*, then confirm. **Expect:**
   - "Cancelled. Your plan stays active until <date>."
   - The card shows *Ends soon*.
   - In Stripe, the subscription is set to cancel at period end, and the webhook log shows `customer.subscription.updated` delivered with 200.

   From the end date on, the cheaper plans can be chosen.

## 6. A renewal, with a Stripe test clock

A test clock moves Stripe's time forward, so a month's renewal happens in minutes. Base44's checkout creates the Stripe customer, so the clock is attached to that customer afterwards. Stripe added this option in its API version 2026-05-27. Once a customer is attached to a clock it stays attached, so use a customer you only need for testing.

1. Subscribe a fresh test workspace to a monthly plan (step 3). In Stripe > **Customers**, open the customer it made and copy its ID (starts with `cus_`).
2. Create a clock at today's time, attached to that customer:
   ```bash
   stripe post /v1/test_helpers/test_clocks -d frozen_time=$(date +%s) -d customer=cus_XXXX -d name="Studio renewal test" --stripe-version 2026-12-16.endive
   ```
   Copy the clock's ID from the reply (starts with `clock_`). If Stripe says the `customer` parameter isn't allowed, update the Stripe CLI and try again. If it says the customer can't be attached because it already has a subscription, see "If the clock can't be attached" below.
3. Move the clock 32 days forward, just past the renewal date:
   ```bash
   stripe post /v1/test_helpers/test_clocks/clock_XXXX/advance -d frozen_time=$(( $(date +%s) + 32*86400 )) --stripe-version 2026-12-16.endive
   ```
4. Wait until the clock says `"status": "ready"` (usually under a minute):
   ```bash
   stripe get /v1/test_helpers/test_clocks/clock_XXXX --stripe-version 2026-12-16.endive
   ```
5. **Expect in Stripe:**
   - The subscription has a second paid invoice.
   - The webhook log shows `invoice.paid` delivered to Studio with **200**.
6. **Expect in Studio,** on **Plan**:
   - "Paid through" moved one month later.
   - "Next credits" changed from "Once the renewal is confirmed" to the renewal date.
   - Setup status still says events match.

   **The credits themselves arrive on the real renewal date, not the clock's date,** because Studio adds each month's credits when that month actually starts. So no credits are added today. Check the balance on the renewal date, or trust Studio's automated renewal test, which checks that step.

**A failed renewal (optional):** on a second test customer, before moving its clock, open the customer in Stripe, add the card **4000 0000 0000 0341** and make it the default, then move the clock as above. **Expect:**
- Stripe shows the renewal invoice as failed, and no `invoice.paid` is sent.
- In Studio, "Paid through" doesn't move and "Next credits" stays "Once the renewal is confirmed", so no credits are added for the unpaid month.

**Cancelled plan ending:** on the workspace you cancelled in step 5, attach a clock to its customer and move it past the end date. **Expect:** Stripe ends the subscription and sends `customer.subscription.deleted`, delivered with 200. Studio keeps showing *Ends soon* with the same end date: as with renewals, it acts on the real date. On that date the plan shows *Ended* and the cheaper plans can be chosen.

**If the clock can't be attached:**
- The webhook deliveries in steps 3 to 5 have already shown that Stripe's messages reach Studio, are checked and matched, and are safe to repeat.
- The first real renewal will show the rest. Note its date and check the balance that day.

## 7. Refund a credit pack

1. In Stripe > **Payments**, open the pack payment from step 1 and refund it in full.
2. Wait up to 15 minutes. The background run checks recent purchases with Base44 and takes back refunded credits.
3. **Expect:** on Credits, the purchase shows as refunded, and the balance went down by the pack's credits that hadn't been spent. Credits already spent stay spent.
4. If nothing changes after 30 minutes, Base44 isn't reporting Stripe refunds back to Studio. Note it in the results: refunded credits would then have to be removed by hand, and Studio would need a refund event from Stripe's webhook instead.

## 8. Ledger restore drill

On a computer with PostgreSQL 16's client tools (or Docker), in `services/ledger`, with the ledger's database address:

```bash
DATABASE_URL='<ledger database URL>' npm run restore-drill -- --keep-dump ./ledger-backup.dump
```

**Expect:** a result with `"ok": true`. `docs/DEPLOY.md` > *Backups and the restore drill* explains the options. Keep the dump file somewhere private: it contains workspace member emails.

## 9. Check the books

1. In each test workspace where nothing was generated, add up what it received: pack credits, plus each plan month's credits, minus unspent credits taken back by refunds. **Expect:** exactly the balance shown on Credits.
2. Admin > **Profit**: the test payments show under revenue. They're test-mode payments, so delete or ignore the test workspaces before launch.

## Results

| # | Test | Pass / fail | Notes (what you saw) |
|---|---|---|---|
| 1 | Pack purchase adds credits once | Pass (2027-01-01) | Credits added once; back button and refresh added nothing |
| 2 | Declined, cancelled and 3-D Secure checkouts | Pass (2027-01-01) | No credits on decline or cancel; 3-D Secure added credits once |
| 3 | Each plan: credits added, subscription in your Stripe dashboard, Setup status matches | Starter: pass (2027-01-01) | Payments Done; Stripe renewals: events arrive and match. Other plans still to do |
| 4 | Resent webhooks change nothing; unsigned request gets 401 | Pass (2027-01-01) | Three resends of `invoice.paid`: 200, nothing changed; unsigned curl: 401 |
| 5 | Upgrade, cheaper plan blocked until the end, cancel | Pass (2027-01-01) | Starter to Creator; Starter blocked until the end; cancel showed Ends soon |
| 6 | Renewal by test clock: paid-through date moves; failed renewal adds nothing; cancellation delivered | Renewal: pass (2027-01-01) | Test clock moved 32 days: "Paid through" moved a month. Optional failed-renewal and cancellation checks not run; credits arrive on the real renewal date |
| 7 | Refunded pack takes back unused credits | Pass (2027-01-01) | Full refund in Stripe; Studio took back the unspent credits within the 15-minute check, so Base44 reports Stripe refunds |
| 8 | Restore drill `"ok": true` | Pass (2027-01-01) | Run on the real ledger database |
| 9 | Balances add up; Profit shows the test payments | Balances: pass (2027-01-01) | Packs + plan months − refunded credits = the balance shown. Profit page not yet checked |

If anything fails, note the step, the time and what the screen said, and send that (never keys or secrets). When everything passes, repeat the webhook setup in live mode (`docs/STRIPE_RENEWALS_SETUP.md`, step 7) and make one small real purchase before launch.
