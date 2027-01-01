# Subscription, billing and credit engine (pricing v2.1)

The owner's pricing document (version 2.0 with the 2.1 review, 31 December 2026) is built in five phases, in its own order. This page records what Studio already had, what each phase adds, and what the document assumes that isn't true yet.

## What Studio already had (inventory, 1 January 2027)

| Pricing document section | Existing module in Studio | State before this work |
| --- | --- | --- |
| 12 Credit valuation, 21 Pricing registry | Ledger table `cost_config`, `npm run set-price`, app list `src/lib/models.js` | One price per model and unit, with our cost and history by date. No provider, route, source, verification or retirement fields. Margin floor at 70%. |
| 22 Cost gateway | `services/ledger/src/gateway.ts` | Estimate, worst-case reservation with row locks, idempotency keys, price snapshot at approval, refunds after technical failure, budget limits (workspace, team, project, member), circuit breakers, stuck-job refunds. A job that cost more than approved stopped and waited for an approval. |
| 25 Renewal and expiry | Ledger tables `credit_accounts`, `ledger_entries` (append-only) | One balance per workspace. No credit types, no expiry. Plan months were credited as purchases that never expire. |
| 3, 15, 16 Plans, packs, annual | Base44 entities `Plan`, `CreditPack`, `Subscription`; admin pages `/admin/plans`, `/admin/credit-packs` | Plans and packs are edited by platform admins without code changes. Yearly price field exists. |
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
- **Switched-off and plan-limited models.** An inactive or retired model can't be estimated and shows no price; a model limited to some plans is refused on other plans (the app now sends the workspace's plan with each estimate).
- **Alerts.** A model retiring within 60 days, already retired, or unverified for 30 days is listed by `/v1/registry/list`.
- **Credit types and expiry (Section 25).** Every grant or purchase is a lot: promotional, subscription or purchased, with an optional expiry date. Spending takes the earliest expiry first; on the same date promotional, then subscription, then purchased; lots that never expire last. Releases and refunds go back to the lots they came from. Expired credits are removed once a minute with an `expire` ledger entry, and before any reservation or balance read. Purchased credits can't be given an expiry date. Plan months are now subscription credits that expire at the end of their month (at least 7 days if credited late).
- **Existing balances** became purchased credits that never expire, and jobs running during the upgrade settle normally (tested on a real upgrade).
- **Cost overruns (Section 22, v2.1).** When a job costs more than approved, Studio charges the approved amount, absorbs the rest and logs it (`job.cost_absorbed`, `jobs.absorbed_credits`).
- **Pass conditions checked (Section 30):** 100 simultaneous requests never take a balance below zero; a repeated payment event credits once; each account equals its lots and open holds after every gateway scenario.

## Next phases

2. Plans, packs and web payments (Sections 3, 15, 26): enter the document's plans and packs, plan changes (upgrade now with proration, downgrade at renewal), failed payments, refunds and disputes freezing credits.
3. Control centre and billing dashboard (Sections 23, 24): registry screens, scheduled changes, projected margin before saving, second confirmation, roles; credits by type and expiry for customers, with a cost calculator.
4. Failure protection, profitability analytics and alerts (Sections 27, 28).
5. Annual plans, app store billing, competitor monitoring (Sections 16, 26, 29).

## For the owner to decide

- **Payment route.** Section 26 asks for Stripe. Studio takes payments through Base44's payments module, which can connect Stripe. Connecting Stripe there keeps card details off our servers and needs no extra code; a direct Stripe integration would need its own secrets and webhooks. Phase 2 assumes Stripe through Base44 unless you say otherwise.
- **AI Creative Director.** It doesn't exist yet, so its plan differences and budget caps (Section 11) wait until it's built.
- **Launch blockers listed in the document** still stand: an economy image provider at or below $0.0083, a working Veo route (Veo stays off), annual prices, app store prices, and checking OpenArt's own pricing page.
