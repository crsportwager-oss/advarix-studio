# Status

Last updated 2026-12-31. Nothing is marked **Done**: under Section 0.4 a section is only done once it works in the running app, and no Base44 app is connected yet.

## Summary

| Wave | Status | Evidence |
|---|---|---|
| Planning (Appendix G) | Done | `ARCHITECTURE.md`, `DATA_MODEL.md`, `DECISIONS.md`, `BLOCKERS.md`, `REQUIREMENTS_MATRIX.md`, `OWNER_CHECKLIST.md` |
| 1. Foundation (4, 31, 32, 45, 49) | In progress | Architecture decided; 13 Base44 entities in Base44's real `.jsonc` format with admin-only access rules; Base44 ledger helper; ledger schema and migrations; CI. Storage and Base44 connection blocked |
| 2. Money safety (11, 13, 14, 15, 36, 42) | In progress | Cost gateway and ledger built; **all 20 Appendix C tests pass** against PostgreSQL (44 tests total, including the Base44 helper calling the real ledger). Payments blocked on a payment provider account |
| 3–9 | Not started | — |

## What works today (verified by tests, locally)

- Estimates with a price snapshot; models without a confirmed price are refused.
- Atomic worst-case reservations: 100 simultaneous requests against credits for 10 → exactly 10 succeed, balance never negative (C1).
- Idempotency: repeated requests, callbacks and payment webhooks never charge or credit twice (C2, C7, C8).
- Settlement charges actual usage at the approved price and releases the rest; costs above the reserve need an overrun approval (C3, C4, C16).
- Technical and policy failures charge nothing; cancellations keep only what the provider charged (C5, C6, C10, C11).
- Restoration once per job (C9).
- Daily, monthly, lifetime budgets for workspace, team, project and user (C12, C20).
- Role checks and cross-workspace isolation, with denials audited (C13, C19).
- Circuit breakers (C17), stuck-job reconciliation, full transition history.
- Ledger, audit and transitions are append-only at the database level; ledger replay matches every balance (C18).
- Signed HTTP API with Appendix F errors.
- The Base44-side helper (`src/lib/ledger.server.js`) signs requests the ledger accepts, reports errors with the charged flag, and switches paid features off without charging when billing isn't connected.

## Not done yet

See `REQUIREMENTS_MATRIX.md` for every section and `BLOCKERS.md` for what is needed from the owner.

## User interface (started 2026-12-31)

Built on the Base44 TanStack Start starter (copied unchanged from the owner's advarixlive app), in the Advarix dark theme.

| Screen | Path | State |
|---|---|---|
| Home page | `/` | Built |
| Sign in, register, forgot/reset password, two-factor | `/login`, `/register`, `/forgot-password`, `/reset-password`, `/mfa` | Base44's own screens, wired in |
| Workspaces (list, create, accept invitations) | `/workspaces` | Built |
| Workspace overview | `/w/:id` | Built |
| Onboarding (Section 5, five questions, skippable) | `/w/:id/onboarding` | Built |
| Projects list and detail | `/w/:id/projects`, `/w/:id/projects/:projectId` | Built (generation shows "coming soon") |
| Briefs (per project: write, revise, approve, versions, banned-word warnings) | `/w/:id/projects/:projectId?tab=brief` | Built |
| Asset library (upload, previews, search, filters, favourites, tags, collections, download) | `/w/:id/assets`, project Assets tab | Built |
| Brand kits | `/w/:id/brands` | Built |
| Consent records (record with signed form, view, withdraw) | `/w/:id/rights` | Built |
| Licences (add, edit, expiry warnings, link to assets) | `/w/:id/rights?tab=licences`, asset detail panel | Built |
| Team and roles | `/w/:id/team` | Built (invites appear on sign-in; no email provider yet) |
| Credits and history | `/w/:id/credits` | Built; says "Billing isn't connected" until the ledger secrets are set |
| Settings | `/w/:id/settings` | Built |

How it was checked: the app builds and lints; 88 tests pass, including the workspace access checks; every screen was rendered in a browser with sample data (the browser stood in for Base44, so no real sign-in or data was used). **Not yet tested against a real Base44 app**, because none is connected.

Briefs and assets, how they work:
- Approved brief versions are locked; revising creates a new version that needs approval again (owner, admin or reviewer). Saving checks the project's brand kit for banned words.
- Uploads go through the server, which checks the real file type from the file's bytes (images, video, audio, fonts only; no SVG, documents or programs), refuses files over 25 MB, skips exact duplicates and stores files privately. Files open only through links that expire (1 hour for previews, 5 minutes for downloads).

Consent and licences, how they work:
- Consent records need a signed form (PDF or photo), are locked once saved, and can only be withdrawn (owners and admins, with the reason recorded). Minors need a named parent or guardian. Contact details and the signed form are visible to owners and admins only; the form is kept out of the asset library, and opening it checks that it hasn't changed since it was recorded.
- `src/lib/rights.js` holds the rules the job flow will enforce: `checkConsent` (CONSENT_REQUIRED) and `checkCommercialUse` (RIGHTS_UNVERIFIED). Both are tested, including the Section 24 case that blocks a real person's likeness without consent.

Next: connect the Base44 app; then the first paid job flow (estimate → approve → run), which will call these checks.
