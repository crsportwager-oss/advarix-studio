# Subscription, billing and credit engine (pricing v2.1)

The owner's pricing document (version 2.0 with the 2.1 review, 31 December 2026) is built in five phases, in its own order. This page records what Studio already had, what each phase adds, and what the document assumes that isn't true yet.

## What Studio already had (inventory, 1 January 2027)

| Pricing document section | Existing module in Studio | State before this work |
| --- | --- | --- |
| 12 Credit valuation, 21 Pricing registry | Ledger table `cost_config`, `npm run set-price`, app list `src/lib/models.js` | One price per model and unit, with our cost and history by date. No provider, route, source, verification or retirement fields. Margin floor at 70%. |
| 22 Cost gateway | `services/ledger/src/gateway.ts` | Estimate, worst-case reservation with row locks, idempotency keys, price snapshot at approval, refunds after technical failure, budget limits (workspace, team, project, member), circuit breakers, stuck-job refunds. A job that cost more than approved stopped and waited for an approval. |
| 25 Renewal and expiry | Ledger tables `credit_accounts`, `ledger_entries` (append-only) | One balance per workspace. No credit types, no expiry. Plan months were credited as purchases that never expire. |
| 3, 15, 16 Plans, packs, annual | Base44 entities `Plan`, `CreditPack`, `Subscription`; admin pages `/admin/plans`, `/admin/credit-packs` | Plans and packs are edited by staff without code changes. Yearly prices have their own on/off switch, credits and margin target (phase 5). |
| 26 Payments | `src/lib/billing-fns.js`, `subscription-sync.server.js`, `payments.server.js` | Payments go through **Base44's payments module** (which can connect Stripe, PayPal or Base44 Payments), not a direct Stripe integration. No payment provider is connected yet. |
| 23 Control centre | `/admin` pages (plans, packs, safety, setup, support), circuit breakers | No registry screen, no scheduled price changes, no finance/support roles. |
| 24 Billing dashboard | Workspace Credits and Budgets pages | Balance, history and budgets; no credit types or expiry dates. |
| 27 Failed generations | Gateway `failTechnical`, `restore`, reconciliation | Technical failures refund; policy blocks recorded separately. |
| 11 AI Creative Director | **Not found.** The requirements matrix lists it as "Not started" (wave 6). | The document says it already exists; it doesn't. Nothing was built in its place. |
| 9 Team seats, storage limits | `Plan.limits` (free-form) | No storage metering and no per-seat billing yet. |

## Phase 1 (done): pricing registry, credit ledger, cost gateway

- **Registry (Section 21).** `cost_config` now records provider, model name and version, access route, currency (USD), resolution/duration/audio options, allowance, margin target, minimum charge, extra charges, commercial use, the plans it's included in, status, source address, date verified, retirement date and replacement. It is append-only: a change, a switch-off or a rollback is a new entry, and every change is in the audit log (`price.set`). Ledger routes: `/v1/registry/list` (with alerts), `/v1/registry/history`, `/v1/registry/set`, `/v1/registry/rollback`. The screens come in phase 3.
- **Charge formula (Section 12).** With no charge given, a price is `cost × (1 + allowance) × 1,000` credits, allowance 20% by default and set per model. Whole outputs round up to the next 10 credits; per-second and per-character units round up to a whole credit, so clip totals match the document (Gen-4 Turbo 300, Gen-4.5 720, Kling 540, Veo Fast 720/1,080/1,440, Veo 3,840).
- **Margin target (Section 18).** The floor is now 60% by default, replacing 70%.
- **Credit value floor (Section 12, added at launch validation).** A model's price must also keep one credit at or under $0.001 of provider cost. Plan and pack margins after payment fees are checked assuming exactly that, so a plan that passes its check stays at target even if every credit goes on the most expensive model. The ledger refuses a lower price, and the Model prices screen shows it as below the floor.
- **Switched-off and plan-limited models.** An inactive or retired model can't be estimated and shows no price; a model limited to some plans is refused on other plans (the app now sends the workspace's plan with each estimate).
- **Alerts.** A model retiring within 60 days, already retired, or unverified for 30 days is listed by `/v1/registry/list`.
- **Credit types and expiry (Section 25).** Every grant or purchase is a lot: promotional, subscription or purchased, with an optional expiry date. Spending takes the earliest expiry first; on the same date promotional, then subscription, then purchased; lots that never expire last. Releases and refunds go back to the lots they came from. Expired credits are removed once a minute with an `expire` ledger entry, and before any reservation or balance read. Purchased credits can't be given an expiry date. Plan months are now subscription credits that expire at the end of their month (at least 7 days if credited late).
- **Existing balances** became purchased credits that never expire, and jobs running during the upgrade settle normally (tested on a real upgrade).
- **Cost overruns (Section 22, v2.1).** When a job costs more than approved, Studio charges the approved amount, absorbs the rest and logs it (`job.cost_absorbed`, `jobs.absorbed_credits`).
- **Pass conditions checked (Section 30):** 100 simultaneous requests never take a balance below zero; a repeated payment event credits once; each account equals its lots and open holds after every gateway scenario.

## Phase 2 (done): plans, packs and web payments, through Base44's payments module with Stripe

- **Your plans and packs, as drafts.** Admin > Plans or Credit packs > *Add pricing document drafts* creates Starter, Creator, Professional and Studio (3,000 to 24,000 credits, $9.99 to $79.99) and the Mini to Max packs, plus the three volume prices, as drafts (`src/lib/pricing-preset.js`). The yearly prices from Section 16 ($99.90 to $799.90) are filled in but switched off. Names already in use are skipped. Left out on purpose: the Free plan (it's the free credits below), Enterprise (sold by hand), and features Studio doesn't have yet (AI Creative Director, characters, music, dubbing, storyboards, priority queue).
- **Margin after card fees.** A plan or pack can only go on sale if it keeps 60% (or the plan's own stricter target) with every credit used at $1.00 per 1,000, after 2.9% + $0.30 and 0.7% on renewals (`fullUseMargin` in `src/lib/billing.js`). The admin tables show this margin and flag anything below target. The figures match the document's tables (Starter leaves $0.34 for other costs; Mini 71%, Basic 69%).
- **Free credits for new accounts (Section 5).** Admin > Credit packs > *Free credits*: credits per person (default 100), a monthly budget, optional expiry. Off until switched on. Each person gets them once, in their first workspace; only a hash of the email address is kept (`PromoGrant`), so deleting and re-registering doesn't repeat them, and two workspaces created at once share one grant. When the month's budget runs out, new accounts get none until next month and ADMIN_ALERT_EMAILS get one email. Not available: device or payment fingerprinting, which Base44 doesn't expose.
- **Refunds (Section 26).** Every day the background run asks the payment provider whether paid pack purchases from the last 120 days were refunded (20 per run). A refunded purchase's unused credits are taken back; credits already spent stay spent, and the workspace's activity log says how many were taken back and how many were already used (`reversePayment` in the ledger).
- **Before paying** the plan page says the price in US dollars, how often it renews and from what date, that it renews until cancelled, and that tax, if any, is shown at checkout. It now also says plan credits expire at the end of their month and pack credits never expire; the Credits help guide explains spending order and absorbed overruns.
- **What Base44's payments module can't do**, so isn't built: prorated upgrades (there's no proration or amount-change call; an upgrade starts a new subscription and the old one ends once the new payment clears), showing disputes (not reported), and confirming Stripe renewals, which Stripe now reports directly (below).
- **Stripe renewals.** `/api/public-routes/stripe/webhook` accepts signed `invoice.paid` and subscription update and delete events, moves the paid-through date forward, credits the month, and ends cancelled plans. The background run also credits due months every 15 minutes. Setup and test steps: `docs/STRIPE_RENEWALS_SETUP.md`.

## Phase 3 (done): control centre and customer billing summary (Sections 23, 24)

- **Staff roles.** Administrators are the Base44 app's admins. Admin overview > *Staff* gives other people a narrower role:
  - **Finance:** model prices, plans, packs and free credits.
  - **Support:** the support inbox.

  Every server action checks the role (`requireStaff`), not just the screen. Deleting an account removes its staff role, and its email from the admin history (as the person who made a change or the staff member it was about), from staff records it added and from competitor records it edited. These records belong to no workspace, so they are erased by email even for someone with no workspace.
- **Two-step sign-in for staff.** Studio already has the two-step sign-in screens, but Base44 tells the app whether a person uses it only during sign-in. So Studio can't require it person by person. Switch it on for the whole app in the Base44 dashboard (owner checklist).
- **Model prices (Admin > Model prices).** Every offered model with:
  - its provider cost, credits per unit, and margin at the lowest price a customer pays per credit
  - whether it's on, and when the price was last checked

  Changing a price:
  - shows the margin and the fewest credits that keep the target **before saving**, with a warning below target
  - can use the standard formula or a set number of credits
  - switches a model on or off, records the provider's pricing page, a "checked today" date, a retirement date and a note
  - applies **now or from a future date**

  Scheduled changes show on the table. The history lists every price; any earlier one can be brought back, and a scheduled change can be cancelled. Both add a new entry, so nothing is lost. Retiring, retired and unchecked prices are listed at the top.
- **Second confirmation.** Changing a price, credit amount or on/off state of anything customers can buy (a model price, a plan or pack on sale, or putting one on sale) opens a review of before and after, with a margin warning, and must be confirmed. The server refuses the change without that confirmation. Plan and pack dialogs also show the margin after fees as you type.
- **Admin history.** Price, plan, pack, free credit and staff changes are recorded with who made them and their role. The latest are on the Model prices page. Prices are also in the ledger's own audit log.
- **Customer billing summary (Credits page).**
  - credits by type: plan credits with how many expire and when, free credits, and bought credits, which never expire
  - the current plan, next credits and next payment (or end date), with a link to upgrade, downgrade or cancel
  - what the available credits can make, per format, at today's prices
  - storage used against the plan's allowance
  - credits spent this month by project

  Purchases and the credit history were already there.
- **Not built, and why:**
  - promotional offers and discount codes: Base44 checkout has a discount option, but its terms and where to offer it are owner decisions
  - customer profitability and platform spending limits: Phase 4 (Section 28)
  - keeping existing customers' prices: already true for plans and packs, since subscribers keep what they signed up for, and approved jobs keep their price

## Phase 4 (done): failed-generation protection and profit report (Sections 27, 28)

- **Every job records what it cost Studio.** The ledger copies the provider's cost per unit when a job is estimated, like the credit price, so later price changes never rewrite past costs. It also records units delivered, what the provider charged, and why a job failed. Ledger migration `005_job_costs_and_failures.sql` adds this and fills in existing jobs from the price in force when each was made. The ledger runs it on start.
- **Failures are detected and told apart:**
  - provider errors and timeouts
  - nothing returned
  - an unusable file (not an image, video or audio file)
  - an incomplete render (made but not downloaded, or cancelled at the provider)
  - content refusals, counted separately from technical failures

  Customers are never charged for any of them. When the provider charged Studio anyway (for example a finished video that never arrived), that cost is kept as Studio's unrecoverable expense. A batch charges only the outputs delivered.
- **Retries:** each provider call is tried at most three times (two automatic retries), only for brief failures and never in a way that could make an extra output. After that the job stops, isn't charged, and the customer is told why. Duplicate charges were already impossible: each settlement has a unique key. A regenerate button starts a new, separately approved job, so there's no free regeneration loop.
- **Admin > Profit report** (administrators and finance staff), for the last 7, 30 or 90 days, with the time it was worked out:
  - monthly and annual recurring revenue, revenue in the period (plans and packs, less refunds), revenue per paying workspace
  - AI provider costs (with failed-job costs), estimated card fees, running costs, gross profit and margin
  - cost per image, per video second and per delivered job (failed-job costs included); credits used
  - by model, by plan and by workspace (least profitable first), the most expensive projects, failed jobs by reason, and the credits customers hold now (what Studio still owes in work)

  Model revenue values credits at the lowest price any customer pays per credit, so model margins are the worst case. Payments in other currencies are counted and left out, never converted at a guessed rate.
- **Alerts:**
  - below the margin target (60% unless changed): overall, per model, and workspaces costing more than they pay
  - failed jobs costing more than 5% of provider spend

  They show on the report and are emailed once a day to ADMIN_ALERT_EMAILS, from the last 24 hours. The background run checks them at most once an hour, because it reads every payment record. If there are more than 5,000 plan or pack payments, the report says its revenue is incomplete. Staff can change the thresholds and enter monthly running costs (hosting, storage, email) under *Alert settings*.
- **Emergency stop:** *Pause* on a model refuses new jobs at once (customers are told it's paused and that they weren't charged); approved jobs finish. It uses the existing safety switch for that model, so it also shows on the Safety page. Pausing, resuming and settings changes are in the admin history.
- **Limits:**
  - revenue is worked out from Studio's own payment records, not read from Stripe
  - plan revenue is each live plan's monthly price spread over the period
  - card fees are estimates at the rates in the pricing document
  - running costs are whatever staff enter
  - whether a provider charged for a failed job is Studio's best judgement from the provider's answer (finished and delivered nothing: charged; failed at the provider: not charged), until each provider's billing rules are confirmed

## Phase 5 (done): annual plans, app store billing and competitors (Sections 16, 26, 29)

- **Yearly prices are off until you switch them on.** Each plan has, under *Yearly billing*:
  - its own *Sell the yearly price* switch
  - yearly credits per month (empty means the same as monthly)
  - a yearly margin target (empty means the plan's own target)

  The plan page shows the yearly margin as you type, with a warning when it's less than 5 points above target: almost nothing would be left for storage, hosting and support.

  The document's prices ($99.90, $199.90, $399.90, $799.90) are in the drafts, switched off. At the document's monthly credits they only just reach 60% after fees, so the warning shows. Before switching them on, choose one:
  - a smaller discount
  - fewer yearly credits (for example 20,000 a month for Studio gives 66%)
  - a lower yearly target
- **Yearly subscriptions.** Subscribers keep the allowance they bought, and credits arrive month by month, as before. Switching yearly on or off, or changing yearly credits, on a plan on sale needs the second confirmation. Plans saved before this switch existed keep selling yearly, because their yearly price already passed the margin check.
- **Yearly refunds.** Admin > Plans > *Yearly refund calculator* counts months whose credits were already added as used (spent or not) and suggests refunding the rest pro rata. Your refund terms decide whether a refund is given at all. The refund is made at the payment provider; months not yet started were never credited.
- **App store billing.** Studio is a web app with no iPhone or Android app, so app store billing rules don't apply yet. If a native app is made, purchases of credits or plans inside it must go through Apple's and Google's in-app billing at their own prices. The document lists app store prices as a launch blocker for that reason.
- **Admin > Competitors**:
  - Staff record each platform's public plans (monthly and yearly prices, allowance as stated, credits and images per month), models, features and current offers, with the page the figures came from, how they were collected (by hand, or from a source whose terms allow it) and the date they were checked.
  - *Add the document's five* adds OpenArt, Runway, Kling AI, Leonardo AI and Midjourney by name and home page only. No prices are filled in and no logos are stored.
  - Prices need a source and a collection method before they can be saved. Figures not checked for 90 days are flagged, and after 180 days they're no longer compared.
- **Suggestions, not changes.** Each of your monthly plans on sale is compared with competitor plans priced between half and double it (at least two needed):
  - more than 25% above their median: review, with more credits or a lower price
  - more than 25% below: there may be room to raise it
  - fewer images per dollar than comparable plans that state an image allowance

  You approve or dismiss each suggestion, and the decision goes in the admin history. **Studio never changes a price from competitor figures;** you change plans yourself. A dismissed suggestion comes back only if the figures change.
- **Section 26: what payments cover now, and what they don't:**
  - Covered:
    - monthly and yearly plans and credit packs, through Base44's checkout (Stripe)
    - credits only after a confirmed payment
    - renewals through the Stripe webhook
    - upgrades now and cheaper plans from the end of the period
    - cancelling online
    - payment history
    - refunded packs take back their unused credits
  - Depends on Base44 checkout and the Stripe setup, not built in Studio:
    - prorated upgrades: Base44 has no proration
    - tax collection, promotion codes and invoices: Stripe settings
    - failed-payment retries: Stripe's own retries; Studio stops adding plan credits for months that aren't paid
- **Not built:**
  - a public comparison page: none is published; if one is, it must show the date each figure was checked
  - automatic competitor price collection: no source with suitable terms has been chosen

## Next phases

All five phases of the pricing document are built. What's left is the owner's decisions and setup below, and testing against a real Base44 app, Stripe and the providers.

## For the owner to decide

- **Payment route.** Section 26 asks for Stripe. Studio takes payments through Base44's payments module, which can connect Stripe. Connecting Stripe there keeps card details off our servers and needs no extra code; a direct Stripe integration would need its own secrets and webhooks. You chose Stripe through Base44. It has one gap: Base44 reports renewal dates only for Base44 Payments, so with Stripe later plan months can't be credited automatically (Blockers #18). You chose a direct Stripe renewal endpoint; it's built. Set it up with `docs/STRIPE_RENEWALS_SETUP.md` (it needs only the endpoint's signing secret) and test one renewal with a Stripe test clock.
- **Free credits.** Switch them on and set a monthly budget in Admin > Credit packs. 100,000 credits a month costs at most $100 of generation.
- **AI Creative Director.** It doesn't exist yet, so its plan differences and budget caps (Section 11) wait until it's built.
- **Launch blockers listed in the document** still stand: an economy image provider at or below $0.0083, a working Veo route (Veo stays off), annual prices, app store prices, and checking OpenArt's own pricing page.
