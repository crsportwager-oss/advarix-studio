# Launch validation (pricing document, Section 30)

Where each Section 30 check stands, as of 2027-01-01. **Automated** means a test runs it on every change (CI); these use a real PostgreSQL ledger and fake provider and payment answers, never paid calls. **Needs a real test** means the code is built and tested with fakes, but has to be tried once against the real Base44 app, Stripe or provider before launch. Nothing here has been tried against real Base44, Stripe or providers yet. The real-service tests are written up step by step in `docs/STRIPE_LAUNCH_TESTS.md`.

## Measurable pass conditions

| Pass condition | Status | Where it's tested |
|---|---|---|
| No balance goes below zero when 100 generation requests arrive at the same time | **Automated: passes** | `launchAcceptance.test.ts` #1 (over HTTP, 20 of 100 succeed on a balance that covers 20); `costGateway.test.ts` C1 |
| The same payment webhook sent repeatedly grants credits once | **Automated: passes** | `launchAcceptance.test.ts` #2 (12 deliveries, 10 at once); `costGateway.test.ts` C8; Stripe renewals in `stripeWebhook.test.ts`. Needs one real Stripe test (see below) |
| The ledger total equals the displayed balance for every test account | **Automated: passes** | `launchAcceptance.test.ts` #3 (the `/v1/balance` answer the app shows equals the sum of the ledger entries, after payments, jobs, failures and a refund); `costGateway.test.ts` C18 |
| Every monthly plan meets the margin target with 100% credit use, including payment fees | **Automated: passes, after a fix in this review** | `launchAcceptance.test.ts` #4. Staff could set a model's price low enough that one credit bought more than $0.001 of provider cost, and Starter then kept 57.8% if every credit went on that model. The ledger now also refuses any price where a credit buys more than $0.001 (Section 12's 1,000 credits = $1.00), so every plan that passes its own check stays at target whatever it's spent on |
| A price change in the admin dashboard takes effect without redeployment and can be rolled back | **Automated: passes** | `launchAcceptance.test.ts` #5 (new price on the next estimate, earlier estimates keep theirs, rollback restores it); `pricingPhase3.test.ts` |
| One customer cannot open another customer's files, projects, balance or invoices | **Automated: passes** | Ledger: `launchAcceptance.test.ts` #6 and `costGateway.test.ts` C19. App: `workspaceAccess.test.ts` (other workspaces' records read as not found), `server-fn-guards.test.ts` (every server function checks the caller's workspace role first). Payment history is read by workspace with the billing roles only |

## The checklist

| Check | Status | Notes |
|---|---|---|
| Verify actual API provider prices | **Owner; Base44 images done (2027-01-01)** | Admin > Model prices stores each price with its source and check date, and warns after 30 days unchecked. The Base44 image price isn't known yet (Blockers #14). Runway and ElevenLabs prices come from the document and need checking on their pages |
| Verify commercial usage rights | **Owner** | Each model has a commercial-use field; generated images are marked unconfirmed until Base44's terms are checked (Blockers #15) |
| Test every subscription tier | Automated with fakes; **Starter and Creator passed in Stripe test mode (2027-01-01)**; Professional and Studio not yet bought | `subscriptions.test.ts`, `subscriptionSync.test.ts`. Buy each plan once in Stripe test mode |
| Test credit calculations | Automated; **first real image job charged the quoted 6 credits (2027-01-01)** | `prices.test.ts`, `units.test.ts`, `jobFlow.test.ts`, `registryAndLots.test.ts` |
| Test simultaneous generation requests | Automated | Pass condition 1 |
| Test failed-generation refunds | Automated | `pricingPhase4.test.ts`, `jobFlow.test.ts`: technical failures restore credits, policy blocks follow the document |
| Test payment webhooks | Automated with fakes; **passed in Stripe test mode (2027-01-01)**: events match, resends change nothing, unsigned requests get 401 | `stripeWebhook.test.ts` checks signatures and repeats. Send Stripe's test events to the real endpoint (`docs/STRIPE_RENEWALS_SETUP.md`) |
| Test subscription renewals | **Passed in Stripe test mode (2027-01-01)** | A test-clock renewal moved "Paid through" a month. The credits themselves arrive on the real renewal date: check the first one |
| Test credit purchases | Automated with fakes; **passed in Stripe test mode (2027-01-01)**: paid, declined, cancelled and 3-D Secure | `billing.test.ts`; buy a pack once in test mode |
| Test pricing changes | Automated | Pass condition 5 |
| Test account upgrades and downgrades | **Upgrade and cancel passed in Stripe test mode (2027-01-01)**; moving to a cheaper plan is blocked until the paid period ends, as designed | `subscriptionSync.test.ts`: an upgrade ends the old plan only after the new payment is confirmed. A move to a cheaper plan is refused until the current plan is cancelled and has run to its end (the checkout code); this has no automated test, so try it in Stripe test mode |
| Test annual subscription profitability | Automated | `pricingPhase5.test.ts`. The document's yearly prices are thin (about 60%) and stay switched off until you change them (Owner checklist #21) |
| Test administrator permissions | Automated | `pricingPhase3.test.ts` (each staff role sees only its pages, and the server checks the role), `server-fn-guards.test.ts` |
| Test storage and bandwidth costs | **Not measured** | Storage limits per plan are set, but Base44's storage and bandwidth prices aren't known (Blockers #12). Enter them in the Profit report's running costs once you have a bill |
| Test Creative Director spending limits | **Not applicable yet** | The AI Creative Director isn't built. Project caps and team budgets are tested (`teamBudgets.test.ts`, `budgets.test.ts`) |
| Test full-credit-consumption profitability | Automated | Pass condition 4 |
| Test customer data isolation | Automated | Pass condition 6 |
| Preserve balances during migrations; never devalue purchased credits | Automated | `migration004.test.ts`: existing balances became purchased credits that never expire |

## Also before launch

| Item | Status |
|---|---|
| Terms of service, privacy policy, refund policy and acceptable use policy, reviewed by a lawyer | **Owner + lawyer** (Blockers #8, #17) |
| Content safety: block sexual content involving minors, non-consensual intimate imagery and deceptive impersonation | **Built; automated** (`contentSafety.test.ts`, `moderation.test.ts`). The image check needs `OPENAI_MODERATION_KEY` (owner). See below |
| Customer data export and account deletion | Built; automated (`workspace-export.test.ts`, `account-deletion.test.ts`, `workspace-deletion.test.ts`, `erasure.test.ts`) |
| Backup and restore test for the credit ledger | **Passed on the real ledger, 2027-01-01 (owner run, `"ok": true`)**. Repeat monthly and after any change of host. Automated: `restoreDrill.test.ts` (`docs/DEPLOY.md`) |
| Meta data deletion: callback, status page, and Disconnect cancelling access at Meta | **Passed on the live app, 2027-01-01 (owner test)**: Disconnect removed Advarix Studio from the test account's Apps and websites; a deletion request from Facebook opened Studio's status page showing Completed. Automated: `metaDeletion.test.ts`, `metaRevoke.test.ts` |
| Platform data erased 30 days after disconnecting | Built and running on the live app (Setup status shows the step, no failures). Automated: `platformDataCleanup.test.ts`; the first real erase happens 30 days after a disconnect |
| Spelling of the product name | Checked: "Advarix" everywhere, no misspellings in the code or docs. A trademark search is for you or your lawyer |

## Content safety

Every generation request is checked when it's priced, and again just before it's charged, so a blocked request never costs anything. Ad text going to Meta, Google and TikTok is checked too. Studio refuses:
- sexual or suggestive requests involving anyone under 18, including ages written as numbers and common misspellings
- intimate or sexual images when a real person is part of the request (a chosen person or reference images), and "undressing" requests of any kind. A likeness consent record does not cover intimate imagery
- deepfakes, impersonation, fake endorsements, fake testimonials, and copying a real person's voice

It lets ordinary advertising through: children's products, lingerie product shots, "young woman", "18 year old whisky" and the like.

On top of the word check, **OpenAI's moderation service checks every image before it's stored** (uploads, reference images and each generated image) **and the request text before it's priced**:
- Images flagged as sexual are refused. A flagged generated image is discarded without charging the customer.
- If the service doesn't answer, nothing is stored unchecked.
- OpenAI's separate CSAM image check can be switched on once OpenAI approves your organization.

This needs `OPENAI_MODERATION_KEY`; until then Setup status shows it as missing. Videos aren't checked frame by frame (their start image and prompt are), and the providers' own filters still apply. Details and limits are in `docs/PROVIDERS.md`. Ask your lawyer about reporting duties if abusive material is ever attempted, and about naming OpenAI in the privacy policy.

## Still open before launch

- **Blockers:** see `docs/BLOCKERS.md`; the owner's setup steps are in `docs/OWNER_CHECKLIST.md`.
- **Launch blockers from the document:**
  1. An economy image provider at or under $0.0083 an image.
  2. A working Veo route (Veo stays off until then).
  3. Corrected yearly prices or credits.
  4. Separate in-app prices if a phone app is made.
  5. OpenArt's figures checked on OpenArt's own page.
- **Unverified costs:**
  - the Base44 image price
  - Base44 storage and bandwidth
  - whether providers charge for failed jobs
  - real running costs (hosting, support, the ledger database)
- **Failed tests:** none. 634 unit tests and 145 browser tests pass.
- **Subscription prices, credit charges and limits** are starting assumptions. They can be changed in the admin pages, and must not be described as proven profitable until real running costs have been measured.
