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
| 3, 4 | Drafts: Terms of Service, Refund, Tax, Cookie and Acceptable Use policies; outlines for the five contract templates; privacy policy review notes | Next |
| 1 | Refund requests: customers ask, administrators decide, refunds go through the payment processor, completed only when it confirms | Planned |
| 2 | Tax settings, registrations, product classes, transaction tax records and exports | Planned |
| 6, 7 | Acceptance records at sign-up and purchase, re-acceptance prompts, checkout disclosures and links | Planned |
| 8 | Testing: the owner's test-mode checks | Planned |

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
