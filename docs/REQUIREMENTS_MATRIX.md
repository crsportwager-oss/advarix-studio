# Requirements matrix

Every section of the master prompt, with where it is built, how it is tested and what is missing. Status values: **Done** (built, tested, verified in the running app), **In progress**, **Blocked**, **Not started**.

No section is marked **Done** yet: even finished logic is not verified in a running Base44 app (Section 0.4).

| § | Section | Wave | Status | What exists | Code | Tests | Missing / blockers |
|---|---|---|---|---|---|---|---|
| 1 | Master directive | 9 | Not started | — | — | — | Scheduled for wave 9 |
| 2 | Product objectives | 9 | Not started | — | — | — | Scheduled for wave 9 |
| 3 | Competitive differentiation | 9 | Not started | — | — | — | Scheduled for wave 9 |
| 4 | Architecture | 1 | In progress | Base44 vs. external split decided and documented; ledger service built | `docs/ARCHITECTURE.md` | — | Queue, workers, storage, CDN, observability not built; Base44 not connected |
| 5 | Onboarding | 6 | In progress | Five skippable questions for owners and admins; answers set the defaults for new projects and can be changed in Settings | `src/routes/_authed/w/$tenantId/onboarding.jsx`, `saveOnboarding` | — | Not yet tested in a running Base44 app |
| 6 | AI creative director | 6 | Not started | — | — | — | Scheduled for wave 6 |
| 7 | Specialist agents | 6 | Not started | — | — | — | Scheduled for wave 6 |
| 8 | Operating modes | 6 | Not started | — | — | — | Scheduled for wave 6 |
| 9 | Multi-model gateway | 3 | Not started | ProviderModel (capability registry) schema | `base44/entities/ProviderModel.jsonc` | Entity validator | No providers verified yet (Appendix E #3) |
| 10 | Model routing | 3 | Not started | — | — | — | Scheduled for wave 3. Deliberately waits for a second confirmed provider: with one model (Base44 image) there is nothing to route between |
| 11 | Hard cost gateway | 2 | In progress | Estimate → atomic worst-case reserve → idempotent settle → release; role, breaker, balance and budget checks; no provider calls outside `providers/` | `services/ledger/src/gateway.ts` | C1–C5, C7, C10, C11, C14, C15, C19, C20 | Not connected to Base44 or deployed; no real provider adapters yet |
| 12 | Token optimization | 3 | Not started | — | — | — | Scheduled for wave 3 |
| 13 | Project budgets | 2 | In progress | Daily, monthly, lifetime limits for tenant, team, project, user; overrun approvals by owner/admin/billing | `gateway.ts` (holdBudgets, approveOverrun) | C4, C12, C12b, C13, C20 | Budget screens built (`/w/:id/budgets`); estimate range display and currency conversion not built |
| 14 | Credit ledger | 2 | In progress | Append-only ledger (DB trigger), all entry types, idempotent restore, payment de-duplication, replay check | `migrations/001_init.sql`, `gateway.ts` | C2, C6, C8, C9, C18, C18b | User-facing ledger page, provider invoice reconciliation not built |
| 15 | Margin protection | 2 | In progress | Approved price snapshot per job; price floor and margin functions; effective-dated cost config | `pricing.ts`, `cost_config` table | C16, units: pricing | Admin margin alerts and loss-making route disabling not built |
| 16 | Image studio | 4 | In progress | Text-to-image and reference images (image-to-image) with batches of 1–4, the total cost shown before approval and only delivered images charged; style presets; history with side-by-side comparison (description, preset, model, seed, cost); PNG/JPEG/WebP export at the generated size; controls only for what the model supports | `src/lib/job-fns.js`, `src/lib/image-presets.js`, `src/lib/image-export.js`, `getImageForExport` in `src/lib/library-fns.js`, `src/components/studio/GeneratePanel.jsx`, `src/components/studio/ImageStudioParts.jsx` | `imageStudio.test.ts`, `jobFlow.test.ts` (batch with a failure charges only delivered images), `brandStyle.test.ts` | Shapes, resolution, seeds and upscaling wait for an image model that offers them (Base44 doesn't); end-to-end acceptance test in a running Base44 app |
| 17 | Image editing | 4 | Not started | — | — | — | Scheduled for wave 4 |
| 18 | Product photography | 4 | Not started | — | — | — | Scheduled for wave 4 |
| 19 | Video studio | 5 | Not started | — | — | — | Scheduled for wave 5 |
| 20 | Long-form film engine | 5 | Not started | — | — | — | Scheduled for wave 5 |
| 21 | Script studio | 4 | In progress | Scripts tab: AI drafts and revisions (video ad, voice-over, dialogue, shot list, outline, ad copy) by audience, tone, length and language, priced per started minute through the ledger; stored as scenes and lines with ids that stay the same across versions; locked (approved) lines that no AI revision or edit can change until unlocked; spoken-time estimate from word count and each language's speaking rate; editing, restore, and line-by-line version comparison; brand voice, banned words and disclaimers followed, banned words flagged | `src/lib/script-rules.js`, `src/lib/script-fns.js`, `src/lib/providers/base44-script.server.js`, `src/components/studio/ScriptsPanel.jsx`, `Script` and `ScriptVersion` entities | `scriptStudio.test.ts` (acceptance: a locked line changed by the AI is refused; scenes keep their line ids), `e2e/scripts.spec.js` | Needs a price for `base44.script` before AI writing works; links from lines to shots and audio wait for the storyboard (Section 22); not yet tried with the live AI gateway |
| 22 | Storyboard engine | 4 | Not started | — | — | — | Scheduled for wave 4 |
| 23 | Character identity | 4 | Not started | — | — | — | Scheduled for wave 4 |
| 24 | Virtual influencers | 7 | Not started | — | — | — | Scheduled for wave 7 |
| 25 | Advertising studio | 7 | Not started | — | — | — | Scheduled for wave 7 |
| 26 | Viral content engine | 7 | Not started | — | — | — | Scheduled for wave 7 |
| 27 | Audio studio | 4 | Not started | — | — | — | Scheduled for wave 4 |
| 28 | Music studio | 5 | Not started | — | — | — | Scheduled for wave 5 |
| 29 | Multilingual production | 5 | Not started | — | — | — | Scheduled for wave 5 |
| 30 | Professional editor | 5 | Not started | — | — | — | Scheduled for wave 5 |
| 31 | Brand memory | 1 | In progress | Brand and ApprovedClaim entity schemas | `base44/entities/Brand.jsonc`, `ApprovedClaim.jsonc` | Entity validator | Brand kit screens (`/w/:id/brands`), banned-word warnings on briefs, and brand rules at generation (banned terms blocked, image style and colours added on request) built; logos as references and checking outputs against the brand need the quality-control layer (wave 5) |
| 32 | Asset management | 1 | In progress | Asset, AssetVersion, Collection, Licence, ConsentRecord schemas | `base44/entities/` | Entity validator | Storage, signed URLs, scanning, quotas, deletion blocked on storage provider |
| 33 | Quality control | 5 | Not started | — | — | — | Scheduled for wave 5 |
| 34 | Failure recovery | 3 | In progress | Idempotent job IDs, duplicate callback handling, crash resume, stuck-job reconciliation; brief image service failures retried with backoff inside a 60-second budget (generation only when the request clearly wasn't carried out, so no extra image is paid for; downloads separately) | `gateway.ts` (reconcileStuckJobs, firstCallback) | C7, C15, reconciliation test | Switching to another provider needs a second confirmed provider; a queue for long jobs needs the worker layer (Wave 3) |
| 35 | Model benchmarking | 3 | Not started | — | — | — | Scheduled for wave 3 |
| 36 | Circuit breakers | 2 | In progress | Platform / provider / tenant breakers block new reservations; in-flight jobs can finish; changes audited. Automatic tripping every minute: an AI model on a failure spike (half-open after a cool-down, closes once jobs succeed), a workspace on a spending spike (stays open until an admin resumes it); admin Safety page; alert emails to `ADMIN_ALERT_EMAILS` | `gateway.ts`, `breakerWatch.ts`, `migrations/002_breaker_trips.sql`, `/admin/safety`, `breaker-alerts.server.js` | C17, breakerWatch tests | Thresholds are starting values for the owner to review (Blocker 22); not yet running against real traffic |
| 37 | No-code workflows | 7 | Not started | — | — | — | Scheduled for wave 7 |
| 38 | Creator marketplace | 8 | Not started | — | — | — | Scheduled for wave 8 |
| 39 | Collaboration | 7 | Built | Roles and permission matrix enforced for spending | `permissions.ts` | units: permissions, C13 | Review links built (expiry, password, revoke, outside comments); activity log, in-app comments with @mentions, task assignments, My work, email notifications, due-date reminders, push notifications, the in-app inbox, daily or weekly summary emails, workspace notification settings for admins, quiet hours, thread snooze, sound and vibration settings, notification history export, notification analytics, the summary email preview, the email wording editor, automatic escalation rules, the escalation history, escalation analytics, escalation export and escalation summary email built |
| 40 | Enterprise API | 8 | Not started | — | — | — | Scheduled for wave 8 |
| 41 | White label | 8 | Not started | — | — | — | Scheduled for wave 8 |
| 42 | Subscriptions and payments | 2 | In progress | Credit packs and plans: buy, subscribe, upgrade, cancel, monthly credits, history, platform admin screens (switched off until payments and billing are connected); payment de-duplication in the ledger | `base44/entities/Plan.jsonc`, `creditFromPayment` | C8 | Needs payment provider account (Appendix E #2) |
| 43 | Customer support | 7 | In progress | Help page for signed-in customers (category, optional workspace, conversation, reopen, close; limits of 5 open and 10 a day) and an admin support inbox; emails both ways through Base44; requests erased with the person's account; nine searchable help guides whose numbers come from the app's own rules | `/help`, `/admin/support`, `src/lib/support*.js`, `SupportRequest` | `support.test.ts`, `e2e/support.spec.js` | Live chat, a public contact form for people who can't sign in, response-time targets, and guides on pricing and refunds (waiting on those decisions) not built |
| 44 | Rights, consent and safety | 7 | In progress | Consent records (signed form, view, withdraw) and licences (expiry warnings, linked to assets) | `/w/:id/rights` | — | Lawyer-reviewed consent form template (Blocker 13), legal review (Blocker 8), content safety checks not built |
| 45 | Security and privacy | 1 | In progress | Tenant isolation and roles enforced in the ledger; admin-only entity access rules; HMAC-signed service calls; append-only audit; secrets only via `secrets.get`; workspace deletion with a 7-day undo and erasure that keeps billing records without names or emails (ledger pseudonymises, append-only kept); account deletion that removes the person's comments and identity across workspaces | `gateway.ts`, `server.ts`, `src/lib/ledger.server.js`, `base44/entities/` | C13, C19, server signature tests, Base44 helper tests, entity validator | Two-factor screens wired in; workspace data export for owners built (`workspace-export.js`); encryption at rest config, SSRF/upload protection, data deletion (Blocker 21), privacy docs not done; billing retention period; stored files of erased workspaces (Blocker 11) |
| 46 | Admin control centre | 8 | In progress | Admin overview (`/admin`): what needs attention (setup problems, background run, paused breakers, waiting support, high failure rate), the week's jobs, 30 days of sales, and links to every admin page | `src/lib/admin-overview*.js`, `/admin` | `adminOverview.test.ts`, `e2e/admin-overview.spec.js` | Per-workspace drill-down, user management, provider cost reports and audit search not built |
| 47 | Advarix ecosystem | 8 | Not started | — | — | — | Scheduled for wave 8 |
| 48 | UX and accessibility | 8 | In progress | Automated WCAG 2.1 A/AA check (axe-core) passes with no violations (2026-12-31) on every screen at desktop and phone size, the sign-in pages, and 39 open dialogs and menus: labelled dropdowns, readable red, underlined links in text, correct roles and landmarks, named popovers, non-blocking menus; automated keyboard walkthrough passes: skip link, focus moves to the new page's heading after navigation, arrow keys in tabs, dialogs trap focus and return it on close, every Tab stop on 14 screens shows a focus outline | `src/index.css`, `src/components/`, `src/components/studio/KeyboardNav.jsx` | `e2e/a11y.spec.js`, `e2e/keyboard.spec.js`, `e2e/dialogs.spec.js` (83 browser tests in CI) | No screen-reader walkthrough by a person yet |
| 49 | Infrastructure, data and testing | 1 | In progress | Ledger schema and migrations; Wave 1 entity schemas; CI with PostgreSQL; local test database | `services/ledger/migrations`, `base44/entities`, `.github/workflows/ci.yml` | CI: typecheck, 44 tests, entity validator | Backups depend on the hosting provider (Blocker 3); restore drill and verify tools built and run in CI (`npm run restore-drill`, `npm run verify`); staging,  load testing beyond C1, outside uptime monitoring and alerting not set up (the background run is monitored on Setup status) |
| 50 | Release acceptance and delivery | 9 | Not started | — | — | — | Scheduled for wave 9 |

## Appendices

| Appendix | Status | Where |
|---|---|---|
| A — Data model | In progress | `DATA_MODEL.md`; ledger tables done; 13 of ~45 app entities defined |
| B — Job state machine | Done in ledger (not yet in running app) | `services/ledger/src/stateMachine.ts`; transitions recorded in `job_transitions` |
| C — Cost gateway tests | 20 of 20 passing locally (C14 as code scan) | `services/ledger/test/costGateway.test.ts`, `providerIsolation.test.ts` |
| D — Pricing method | Formula done; plans not priced | `services/ledger/src/pricing.ts` |
| E — Owner checklist | Sent | `OWNER_CHECKLIST.md` |
| F — Error format | Done in ledger | `services/ledger/src/errors.ts`; HTTP tests |
| G — Kickoff prompt | Followed | This set of documents |
| H — Glossary | — | In the master prompt |
