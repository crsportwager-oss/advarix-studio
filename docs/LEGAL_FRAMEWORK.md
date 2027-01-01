# Legal, refund, tax and terms framework

The plan and status for the owner's "Master legal, refund, tax and terms of service upgrade" (2027-01-01). Built in phases, each in its own pull request. **Nothing here is legal or tax advice.** Studio and its AI features are not lawyers; every document goes through counsel before it's published.

## Owner decisions (2027-01-01)

| Question | Decision |
|---|---|
| The privacy policy was already live before the review process | **Keep it live** at `/privacy` (Meta's App Review and the law need a privacy notice), shown on the dashboard as "published before counsel review" until counsel approves a version |
| 14-day refund on a new subscription after some credits were spent | **Full refund if no credits were spent; otherwise the price minus the spent credits' value** at the price paid per credit; unspent credits are removed. For the draft policy, to be confirmed by counsel |
| Tax | **Records now, collect later.** Build tax settings, registrations, classifications, the policy and transaction records now; collection stays off until a registration is recorded, then the checkout moves to Stripe Tax on the accountant's advice. Base44's Stripe checkout can't add tax today (its `tax` option works only with Base44 Payments) |

## Phases

| # | Phase | Status |
|---|---|---|
| 5 | Legal document version control and the Legal Review dashboard | **Built** (this file's first PR) |
| 3, 4 | Drafts: Terms of Service, Refund, Tax, Cookie and Acceptable Use policies; outlines for the five contract templates; privacy policy review notes | **Built**: starter drafts in `src/content/legal/drafts/`, loaded from the dashboard; notes in `docs/PRIVACY_REVIEW_NOTES.md` |
| 1 | Refund requests: customers ask, administrators decide, refunds go through the payment processor, completed only when it confirms | Built |
| 2 | Tax settings, registrations, product classes, transaction tax records and exports | Built |
| 6, 7 | Acceptance records at sign-up and purchase, re-acceptance prompts, checkout disclosures and links | Built |
| 8 | Testing: the owner's test-mode checks (steps in each phase's section) | Owner to run |

## Phases 6 and 7: acceptance records and checkout disclosures

**Accepting published documents.** Once a Terms of Service or Privacy Policy version is published after counsel review, everyone who signs in is asked to accept it: tick "I agree to the Terms of Service (version N)" or "I have read the Privacy Policy (version N)", then **Accept and continue**. The only other choice is to sign out. A new version asks again only if it was published with **requires re-acceptance**. Text that never went through review (today's privacy page) is never put to people to accept, so **no one is asked anything until counsel-approved text is published**. No analytics or marketing consent is ever bundled in.

**Before paying.** **Buy** and **Subscribe** now open **Review before paying**. It shows:

- what's bought, the price, tax (none added) and the total
- for plans: the billing frequency, automatic renewal, and how to cancel
- that plan credits expire at the end of each month of the plan
- how refunds work
- links to the published Terms of Service and Refund Policy (unpublished ones are left out), plus the Privacy Policy

The buyer ticks the agreement. The server rebuilds the same text, refuses the checkout if it no longer matches (say a price changed), and stores the exact text and its SHA-256 with the purchase.

**Records.** `AgreementAcceptance` stores who, when, in which context (first acceptance, update, purchase), the document versions and their SHA-256, and, for purchases, the workspace, purchase, checkout id and terms text. **No IP address or browser details** are kept (Studio never logs request headers); ask counsel whether they want them. Records are kept when a workspace is deleted, and the email is removed when the person deletes their account. People see theirs under **Your account > Legal**; administrators look them up by email at the bottom of **Admin > Legal review** (each lookup is logged).

**Links.** The home page footer, the sign-in and sign-up screens, and the account page list the legal pages that are live (only the privacy policy until others are published), plus data deletion. The refund screens link the refund policy.

**Setup status** shows **Terms and refund policy before live payments**: waiting while Stripe is in test mode, a problem if live payments arrive before both documents are published after counsel review.

### Owner test

1. Buy a pack in test mode. Check **Review before paying** lists the price, "no sales tax", the total and the Privacy Policy link, and that **Continue to payment** needs the tick. After paying, **Your account > Legal** shows "Purchase".
2. Do the same with a plan: it should also say it renews every month and how to cancel.
3. Once counsel approves the Terms: publish them from **Admin > Legal review**, open Studio in a private window, and check you're asked to accept them, once. Then look yourself up under **Acceptance records**.

## Phase 2: tax records

Owner's decision: **records now, collection later.** Base44's Stripe checkout can't add a tax amount, so Studio collects no tax, and customers are told so next to every price: "No sales tax is added at checkout: the price shown is the total you pay." Nothing in Studio is tax advice, and no registration is assumed.

**Admin > Tax** (finance staff and administrators):

- **Transactions:** a `TaxRecord` for every credit pack sale, every plan payment (each month for monthly plans, each year for yearly ones), and every refund. Refunds are negative. A pack refunded in Stripe without a refund request is recorded with its amount left blank, "to confirm in Stripe", because Studio doesn't know whether it was partial. Each record is written once by the 15-minute background run (or **Update records**) and never changed. It keeps the processor reference, the product class, "tax collected: no" and the reason. The customer's location is recorded as unknown, because checkout doesn't collect a billing address.
- **Totals and CSV export** for any dates. Spreadsheet formulas are stopped in the CSV. Each export is logged in Admin audit.
- **Registrations** (administrators only): country, state or province, kind of tax, number, dates, filing frequency, and where the details come from, with a confirmation tick. Recording one doesn't start collecting tax. Setup status then shows a problem, because checkout still can't add tax.
- **Exemption certificates** (administrators only), kept ready for when tax is collected.
- **What Studio sells:** descriptions of the three products for the accountant. They are not official tax codes.

Tax records are kept when a workspace is deleted (they hold no personal data) and are included in the workspace's data export.

### Owner steps

1. Give your accountant a CSV from **Admin > Tax > Export CSV**, and ask where Advarix must register: US states where sales pass economic-nexus thresholds, and Canada if you sell there.
2. When a registration is issued, record it under **Registrations**. Setup status will show a problem until checkout can add tax.
3. Then ask me to move checkout to Stripe Tax (or another checkout that can add tax), and collection can be switched on.

## Phase 1: refund requests

**Customers** (workspace owners, admins and billing members) use **Request a refund** at the bottom of the workspace's **Credits** page. They choose a purchase (a plan or credit pack, with plans under 14 days old marked) or a kind of problem (credits charged for a job, custom development, something else), a reason that fits it, write what happened, and may attach up to three PDFs or images (10 MB each, stored privately). They get a reference (R-XXXXXXXX), a confirmation email, and a list showing each request's status, which they can withdraw until it's decided. A workspace can have at most 10 open requests, and one per purchase.

**Staff** use **Admin > Refunds**. Support staff can read requests; finance staff and administrators decide. Each request shows the customer's details, files (opened through 5-minute private links, logged), and for plans and packs what the ledger says was used, with the owner's 14-day rule worked out (full price if no plan credits were used, otherwise the price minus the value of the credits used at the price paid per credit). The suggestion is only a suggestion: staff enter the amount and a reason, which the customer sees.

What approval does:

| Request | What happens |
|---|---|
| A credit pack, or a new plan | Refunded through Base44 Payments (`payments.refund`) with the idempotency key `refund-request-<id>`, so a retry never refunds twice. **Refunded** only when the processor answers `succeeded`; otherwise **waiting for the payment processor**, and the 15-minute background run asks again (same key) until it succeeds. A plan also ends at once and its unused plan credits are removed. A pack's unused credits are removed by the existing refund check once the provider reports the refund |
| A plan renewal, custom development, something else | Refunded by staff in Stripe's dashboard first (Studio can look up only a plan's first payment), then recorded with Stripe's refund reference and a tick that Stripe shows it succeeded |
| Credits charged for a job | Credits restored in the ledger (once per request), no money moves |

Rejections need a reason, which is emailed. Every decision is in Admin audit and the workspace's activity. The 5–10 business day target is shown to customers; it isn't a promise Studio can keep for the bank.

**Still open:** the refund policy's pro-rata rule for partly used credit packs (the suggestion is left blank), and whether a refunded pack that was partly used should keep its used part charged. Both are `[decision]` markers in the refund policy draft.

### Owner test (Stripe test mode)

1. In a test workspace, buy the Starter plan with the test card 4242 4242 4242 4242.
2. On **Credits**, choose **Request a refund**, pick the plan, reason **New plan, within 14 days**, write a sentence, attach a PDF, send. Check you got the reference and the email.
3. As an administrator, open **Admin > Refunds**, open the request, **Mark as under review**. Check the suggestion says the full price (no credits used). Open the PDF.
4. Write a reason and choose **Approve and refund**. The status should show **Refunded** (or **waiting for the payment processor**, then **Refunded** within 15 minutes).
5. Check in Stripe (test mode) that the payment shows the refund, once; on **Plan**, that the plan has ended; on **Credits**, that the plan credits were removed.
6. Send a second request for a job's credits, approve it with 10 credits, and check the balance rose by 10 once.

## Phase 5: how the legal review dashboard works

Admin > **Legal review** (`/admin/legal`), administrators only.

- **Documents:** the eleven in the brief. Six are public pages: Privacy (`/privacy`, also `/privacy-policy`), Terms (`/terms-of-service`), Cookies (`/cookie-policy`), Refunds (`/refund-policy`), Tax (`/tax-policy`) and Acceptable Use (`/acceptable-use`). Five are contract templates (SaaS agreement, development agreement, MSA, NDA, DPA): approved versions are sent to customers, not published as pages.
- **Versions:** each has a number, its text, who wrote it (**AI-generated draft**, **written or edited internally**, or **supplied by counsel**), its status and a history of who changed it. Editing an AI draft marks it as internal. Only a **Draft** can be edited. Later statuses fix the text; changes mean a new version.
- **Statuses:** Draft → Internal review → Awaiting lawyer review → Approved by counsel → Published → Superseded, or Lawyer changes requested. Changes requested keeps the reviewed version and opens a new draft copied from it.
- **Counsel's decision** is recorded by an administrator, with the lawyer, firm, jurisdictions, date, comments, requested changes, and evidence (counsel's written decision as a PDF or image, or where it's kept), plus a confirmation that counsel decided on that exact version. Studio can't verify a lawyer's approval itself: it records who recorded it and the evidence.
- **Exact version:** approval stores the SHA-256 of the approved text. Publishing checks that the text is still exactly that. Nothing publishes automatically; an administrator publishes an approved version with an effective date, and marks whether it's a material change that needs customers to accept it again (used by Phase 6).
- **Public pages** show only the published text. A document that isn't published shows "This page isn't published yet", never draft text. Published text is in `LegalPublication`, the one entity anyone may read; it holds no personal data. Versions and reviews are admin-only. Every action is in the admin audit log.
- **Reviewer addresses:** `/api/public-routes/legal/privacy` and `/terms` also show the published text, so they work while the app is Private.

**Check on the live app:** the first time a document is published, open its page in a private (signed-out) window. Published text is read with the visitor's own client, relying on `LegalPublication`'s "anyone may read" rule. If the page still says "isn't published", tell the developer: Base44 may not apply that rule to signed-out visitors.

## Phases 3 and 4: the drafts

Each public document and contract template has a starter draft, offered on its dashboard page as **Start from the starter draft**. They're AI-generated, marked as such on every version, and never published by themselves.

- **Terms of Service:** all 32 sections from the brief, including the split between Advarix and customer intellectual property, custom deliverables decided by the signed agreement, AI provisions (no promise outputs are unique, accurate or free of third-party rights), a liability cap that doesn't exclude fraud or wilful misconduct and doesn't apply automatically to signed contracts, and Delaware law subject to mandatory consumer rights.
- **Refund and Cancellation Policy:** the brief's rules for subscriptions (14-day window with the owner's credit rule, renewals, cancellation), custom development (no unconditional non-refundable deposit), credits and AI services (when credits are consumed, expiry, remedies), errors and unauthorised charges, the request process and the 5–10 business day target.
- **Tax Policy:** tax depends on the product, location, customer type and registration; Canada (GST, HST, PST, QST), the US (nexus; Delaware has no sales tax and its gross receipts tax is not a customer tax) and international VAT/GST.
- **Cookie Policy:** built from a check of the code: what's strictly necessary, preferences, and Base44's analytics, with the analytics setting left as an owner decision.
- **AI Services and Acceptable Use Policy:** rules grounded in Studio's real checks.
- **SaaS agreement, development agreement, MSA, NDA, DPA:** outlines for counsel to draft from.

Every **[decision]** and **[confirm]** in a draft needs the owner's answer or a fact check before it goes to counsel. The privacy policy isn't redrafted: `docs/PRIVACY_REVIEW_NOTES.md` lists where it differs from what the app does.

**Owner decision needed now:** Base44's analytics setting for the live app (Base44 dashboard): **off** (simplest; no banner needed) or **consent-based** (needs a cookie banner, not built yet). It's currently Base44's default, which tracks page views without asking.
