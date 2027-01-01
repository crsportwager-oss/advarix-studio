# Status

Last updated 2027-01-01. Nothing is marked **Done** yet: under Section 0.4 a section is only done once it works in the running app. The Base44 app and the ledger were connected on 2027-01-01 (owner report: Setup status parts 1–5 Done), so sections can now be tried in the running app.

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
| Credit packs: buy, confirm payment, purchase history | `/w/:id/credits` | Built; switched off until payments and billing are connected |
| Credit pack admin (platform admins) | `/admin/credit-packs` | Built |
| Plans and subscriptions: subscribe, upgrade, cancel at period end, monthly credits, history | `/w/:id/plan` | Built; switched off until payments and billing are connected |
| Budgets: workspace, team and member daily/monthly limits with this period's usage; teams; project caps overview | `/w/:id/budgets` | Built; needs the ledger connected |
| Review links: share chosen assets with outside reviewers (expiry, optional password, revoke, downloads on/off); comments, approvals and change requests; team replies and resolve | Project → Review tab; reviewer page at `/api/public-routes/review/:token` | Built |
| In-app comments: threads per project, optionally about one asset, @mentions of members, replies, edit and delete own, resolve and reopen | Project → Comments tab | Built |
| Assignments: tasks with assignee, due date, status and optional asset; assignees update their own tasks | Project → Tasks tab | Built |
| My work: your tasks grouped by due date and comments that mention you, with new mentions marked | `/w/:id/work` | Built |
| Email notifications: mentions, task assignments, replies, outside reviewer feedback and invitations; per-workspace email settings, one-click unsubscribe, repeat and daily limits | My work → Email settings; unsubscribe page at `/api/public-routes/email/:token` | Built |
| Due-date reminder emails: one email per person around 8:00 their time, listing tasks due tomorrow, due today and overdue since yesterday; each reminder sent once per due date | Sent when the ledger wakes `/api/public-routes/tick/reminders` (signed) every 15 minutes | Built (needs the ledger running with `APP_URL`) |
| Push notifications: each member turns them on per device (browser, Android, or iPhone/iPad from the Home Screen) and picks which kinds per workspace, next to the email switches; same kinds and limits as email, never invitations; encrypted end to end with standard Web Push, no third-party service; send a test from Notification settings | My work → Notification settings | Built (needs the `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY` secrets) |
| In-app notification inbox: a bell in the top bar with the unread count and latest items, and a full Inbox page (all or unread, mark read or unread, mark all read, older pages). Everything that's emailed or pushed lands here too, whatever the member's email and push choices; repeat replies on one thread fold into one item; a deleted comment's text is removed; read items are cleared after 90 days | Bell in the top bar, `/w/{workspace}/inbox` | Built (updates every minute while open; clearing old items runs with the ledger's 15-minute wake-up) |
| Summary emails: each member chooses per workspace whether notification emails arrive as they happen, as a daily summary (around 8:00 their time, due-date reminders included) or a weekly one (Monday mornings; reminders still come on the day). A summary lists unread inbox items since the last one, only for kinds they want emails about; nothing new means no email. Push and the inbox aren't affected | My work → Notification settings → How emails arrive | Built (sent when the ledger wakes the app, like reminders) |
| Workspace notification settings (owners and admins): turn notification emails or push off for the whole workspace (invitations and the inbox are never affected); set the defaults (kinds by email and push, and how emails arrive) for members who haven't chosen their own, without overriding anyone's choices; a team overview with counts only. Members see when something is turned off. Changes are in the activity log | Settings → Notifications | Built |
| Quiet hours: each member sets a window in their own time zone (for example 20:00–08:00), optionally all weekend. Push pauses, emails wait and then arrive as one "while you were away" email with whatever is still unread, and due-date reminders and summaries wait until quiet hours end. The inbox still gets everything; invitations are never held. Admins can set default quiet hours | Notification settings; Settings → Notifications | Built |
| Thread snooze: anyone can snooze one comment thread for themselves (1 hour, until tomorrow 8:00 their time, a week, or until they unsnooze it). Replies there send no email or push and stay out of summaries; they still go to the inbox, already read. @mentions of them still notify | Project → Comments | Built |
| Sound and vibration: for each push device, choose which kinds make a sound (the rest arrive silently) and a vibration pattern; a new notification replacing one already showing alerts again unless silent. While the app is open, an optional chime (and vibration on phones) for new notifications, saved per browser and silent during quiet hours. The device's own settings (Do Not Disturb, Focus) still apply | Notification settings | Built |
| Notification history export: each member downloads their own history as a CSV (inbox items plus every email and push sent to them, with status) for the last 30 days, 90 days or 12 months. Owners and admins download a delivery summary: counts by day, kind, channel and status, with no names, addresses or message text; those downloads are in the activity log. Up to 5,000 rows of each kind per download; formulas are defused | Inbox → Download history; Settings → Notifications | Built |
| Notification analytics (owners and admins): for the last 7, 30 or 90 days, notifications sent (email and push), delivery success, inbox read rate and typical time to read; sent per day, by kind, and read rate by kind, each with a table view. Counts and rates only, no names, addresses or text. Shown in the sidebar to owners and admins only | Notifications | Built |
| Summary email preview (owners and admins): see the daily, weekly and "while you were away" emails with sample content or your own unread items (never anyone else's), as the email and as plain text, with links turned off; send yourself a marked test, up to 5 a day. Tests are left out of analytics, the delivery summary and the daily email limit | Settings → Notifications → Preview summary email | Built |
| Email wording (owners and admins): change the subject and opening line of each notification email with fill-ins like {actor} and {project}, and add a sign-off to all of them, with a live preview. Links, email addresses and unknown fill-ins are refused; buttons, links, quotes and the footer never change; invitations keep how to accept; the quiet-hours email keeps its standard wording. Changes are in the activity log | Settings → Notifications → Edit email wording | Built |
| Escalation rules (owners and admins): up to 10 rules that notify owners, admins, the task's creator or chosen members when an assigned task is N days overdue (1–30) or a task due within N days (0–14) has no one assigned. Checked every 15 minutes; each rule fires once per task and due date; each person gets one notification listing everything flagged for them; the assignee is never told about their own task; tasks over 60 days late and archived projects are left alone. People get it as the new "Escalations" kind (email, push and inbox, by their own choices; never held for a summary; waits for quiet hours). Shows how many tasks each rule matches right now. Changes are in the activity log | Settings → Notifications → Escalation rules | Built |
| Escalation history (owners and admins): every time a rule escalated a task, over the last 7 days to 12 months, with how it was delivered (inbox, email, push, waiting, failed) and where the task stands now (done and how long after, assigned, due date moved, still open, deleted). Totals, a per-rule table (how often the task got done or assigned afterwards, typical time to done), filters by rule and outcome. Counts only: never who was told. Kept for a year | Escalation rules → History | Built |
| Escalation analytics (owners and admins): for the last 7, 30 or 90 days, compared with the period before: escalations per day by kind of rule, how often escalated tasks get done or assigned afterwards, the typical time to done and how it's spread, tasks escalated more than once, the projects with the most escalations, and how escalations reach people (inbox, email, push, held for later, turned off). Every chart has a table view. Counts and rates only | Escalation rules → Analytics, or Notifications → Escalations | Built |
| Escalation export (owners and admins): every escalation, a daily summary, a summary by rule, or the current rules, for the last 30 or 90 days, 12 months or chosen dates within the last year, as CSV (formulas defused) or JSON. Built on the server, up to 5,000 escalations. Task and project names and counts only: never who was told, and rules list how many specific people they name, not who. Every export is recorded in the activity log | Escalation history or analytics → Export | Built |
| Escalation summary email (owners and admins, each their own choice): off, daily or weekly (Mondays), around 8:00 their time and after their quiet hours. New escalations by rule, how many were done or assigned since or reached nobody, failed deliveries, and up to 10 escalated tasks still open, most overdue first. Skipped when there's nothing to report; preview from real escalations; own unsubscribe link; counts toward the daily email limit; retried up to 3 times a day | Escalation rules → Your escalation summary email | Built |
| Activity log: workspace activity (members, projects, assets, rights, creation, billing, budgets, reviews) with filters and CSV, and the ledger's spending audit | `/w/:id/activity` | Built |
| Plan admin (platform admins) | `/admin/plans` | Built |
| Safety (platform admins): circuit breakers for AI models, workspaces and everything, with pause and resume (reason recorded in the audit log), and the latest automatic changes. The credit ledger checks every minute: an AI model pauses when at least half of 10+ jobs fail in 15 minutes, is tried again after 30 minutes and resumes once 3 jobs succeed; a workspace pauses when its last hour's spending is 10× its usual hour and at least 10,000 credits, until an admin resumes it. Automatic pauses are emailed to the `ADMIN_ALERT_EMAILS` addresses | `/admin/safety` | Built; needs the ledger running |
| Paid image generation (price → approve → generate → charge for what's delivered), history | `/w/:id/projects/:pid?tab=create` | Built; switched off until billing is connected and a price is set |
| Team and roles | `/w/:id/team` | Built (invites are emailed when Base44 can reach the address, and always appear on sign-in) |
| Credits and history | `/w/:id/credits` | Built; says "Billing isn't connected" until the ledger secrets are set |
| Settings | `/w/:id/settings` | Built |
| Workspace data export (owners): one JSON file with the workspace's projects, briefs, asset details, brand kits, consent records, licences, comments, tasks, review links and outside comments, teams and members, generations, purchases, subscriptions, escalations and the activity log. Secrets, storage keys and members' personal notification data are never included; up to 20,000 records per list; once every 10 minutes; recorded in the activity log | Settings → Export this workspace's data | Built |

Setup: platform admins have a **Setup status** page (account menu → Setup status) that checks live which secrets are set (never their values), whether the credit ledger answers and trusts the app, whether models have prices, and whether payments are connected, with the fix for each. The ledger ships with a Dockerfile that CI builds and starts on every change (`scripts/container-check.sh`), and `docs/DEPLOY.md` walks through deployment step by step; a start-up bug that stopped its 15-minute app wake-up from ever running is fixed.

Ads: each project has an Ads tab. Build an ad from the project's images and videos, see Meta, Google Ads and TikTok checks live (text limits, shapes, sizes, video length), with files blocked if they lack a commercial licence or advertising consent, or if the copy uses banned words. Download an ad sheet per platform. No credits used. Meta: owners and admins connect a Meta ad account in Settings and send ready ads as a paused campaign (images at once; videos added when Meta finishes processing them, deleted as a whole if one fails); it works once the Meta app's secrets are set and Meta approves the app (`docs/PROVIDERS.md`). Google Ads: owners and admins connect a Google Ads account in Settings and send ready ads as a paused Display campaign with a responsive display ad, in one all-or-nothing request; it works once the Google Ads secrets are set (test accounts only until the developer token has Basic Access). Legal pages: a privacy policy, terms and data deletion page are served at `/api/public-routes/legal/…`, open to anyone even when the app is Private; the data deletion page is written, the other two wait for the owner's text. TikTok: owners and admins connect a TikTok ad account in Settings and upload an ad's videos, with the name and picture the ad shows, to the ad account's library, to finish in TikTok Ads Manager (no campaign is created); it works once the TikTok app's secrets are set and TikTok approves the app.

Voice: built with ElevenLabs. Write a script (up to 2,000 characters), choose a stock voice (with a sample to listen to), and get an MP3 voice-over in seconds, saved to the project's assets. Priced per 100 characters; the brand's banned words are checked in the script. It switches on once `ELEVENLABS_API_KEY` is set and a price is set (`docs/PROVIDERS.md`).

Video: built with Runway (5 or 10 seconds, landscape or portrait, optionally starting from one of your images). Approving a video holds the credits and sends the job; the Create tab checks every 10 seconds, and the background run finishes videos nobody is watching. Only delivered seconds are charged. It switches on once `RUNWAY_API_KEY` is set and a price is set (`docs/PROVIDERS.md`).

Upload brake: a workspace can upload at most 200 files in any rolling hour (generated images don't count). It's a safety limit against abuse or a stolen login, not a plan limit; storage limits per plan wait on pricing.

Retries: when the image service has a brief problem, Studio tries again (up to 3 tries, about 1.5 s and 4 s apart, within 60 seconds). The generate call is repeated only for rate limiting, "temporarily unavailable" or a connection that never reached the service, because a timeout may already have made an image we'd pay for twice; a failed download of a finished image is retried on its own. Refusals are never retried.

Admin overview: platform admins get one page (`/admin`, first in the account menu) listing what needs attention, most urgent first (setup problems, a late or failing background run, paused breakers, an offline ledger, support requests waiting over a day, more than 20% of jobs failing), plus the week's image jobs, 30 days of credit sales by currency, and links to every admin page.

Help guides: the Help page starts with nine searchable guides (getting started, credits and charging, budgets, roles, review links, consent and licences, brand kits, notifications, deleting). Numbers in them (review link expiry choices, the password lock, the undo period, role descriptions) are read from the app's rules, and a test fails if a guide promises a price, refund or guarantee.

Background run monitoring: each step of the 15-minute run (reminders, escalations, summaries, quiet-hours catch-up, escalation summaries, safety alerts, workspace and account erasure) now runs on its own, so one failing step no longer stops the others. Every run is recorded with counts only (the newest 96 kept), and Setup status has a "Background run every 15 minutes" check that turns red if the run is more than 35 minutes late or its last run had errors, naming the steps.

Customer support: signed-in people ask for help from Help and support in the account menu (billing, problems, account, safety, other; optionally about one of their workspaces) and follow the conversation there. Platform admins answer from the Support inbox; replies are emailed to the customer, and new requests and follow-ups are emailed to `SUPPORT_EMAILS` (or `ADMIN_ALERT_EMAILS`). Limits: 5 open requests and 10 new a day per person. A person's requests are erased with their account.

Backups: `npm run verify` checks a ledger database (newest migration, append-only guards on, every balance equal to a replay of its entries). `npm run restore-drill` makes a real backup, restores it into a new database, compares every table's rows and checksums, and cleans up. CI runs the drill on every change; `docs/DEPLOY.md` has the monthly routine.

Brand style in generation: a brand kit can have an image style (light, setting, mood). In projects using that kit, the Create form shows exactly what will be added to the description (the style and the kit's colours), members can switch it off per job, the approval repeats it, and banned terms are checked in the added text too. The added text is saved on each generation.

Workspace deletion: owners delete a workspace from Settings (typing its name, seeing any credits that will be lost; refused while a paid plan still bills). It locks at once (its review links stop working too), every owner is emailed, and any owner can restore it from the workspace list for 7 days. Then the 15-minute tick erases it: the ledger replaces every email in its records with a random pseudonym while keeping every amount, and the app deletes all workspace records except purchases and subscriptions, which keep amounts without buyer emails.

Account deletion: anyone can delete their own account from Your account (in the account menu). It's refused while they're the only owner of a live workspace. Their sign-in is removed, then their comments, notifications and devices are deleted and their email and name are taken out of every workspace's records; purchases keep amounts without the email, and the ledger replaces them with a pseudonym. If anything stops short, the 15-minute tick finishes it.

Security guard rails: a test reads every server function (111) and fails CI if one doesn't require a signed-in user, doesn't check a workspace role or platform admin before using service-role data, reads input without validating it, or touches request headers beyond a short allowed list. Three functions that only act on the caller's own records are listed as exceptions with the reason.

Accessibility: an automated WCAG 2.1 A/AA check (axe-core) of all 29 signed-in screens and the sign-in, register and password pages found no violations on 2026-12-31, after fixes; so did the same screens at phone size and 39 open dialogs and menus. An automated keyboard walkthrough also passes: a skip link, focus moving to each new page's heading, dialogs returning focus to the button that opened them, and visible focus outlines. These checks now run in CI as browser tests (`e2e/`, `npm run test:e2e`, 145 tests): axe-core on every screen at desktop and phone size, the sign-in pages and key open dialogs and menus, plus the keyboard walkthrough, against the real app with sample server answers (`e2e/fixtures/server-answers.json`). Still to do: a person testing with a screen reader.

How it was checked: the app builds and lints; 634 tests pass, including the RFC 8291 push encryption example, including the workspace access checks; every screen was rendered in a browser with sample data (the browser stood in for Base44, so no real sign-in or data was used). **Not yet tested against a real Base44 app**, because none is connected.

Briefs and assets, how they work:
- Approved brief versions are locked; revising creates a new version that needs approval again (owner, admin or reviewer). Saving checks the project's brand kit for banned words.
- Uploads go through the server, which checks the real file type from the file's bytes (images, video, audio, fonts only; no SVG, documents or programs), refuses files over 25 MB, skips exact duplicates and stores files privately. Files open only through links that expire (1 hour for previews, 5 minutes for downloads).

Consent and licences, how they work:
- Consent records need a signed form (PDF or photo), are locked once saved, and can only be withdrawn (owners and admins, with the reason recorded). Minors need a named parent or guardian. Contact details and the signed form are visible to owners and admins only; the form is kept out of the asset library, and opening it checks that it hasn't changed since it was recorded.
- `src/lib/rights.js` holds the rules the job flow will enforce: `checkConsent` (CONSENT_REQUIRED) and `checkCommercialUse` (RIGHTS_UNVERIFIED). Both are tested, including the Section 24 case that blocks a real person's likeness without consent.

Paid job flow, how it works:
- **Get price**: the server checks the request (brand kit's banned words, a commercial licence for every reference image, active consent covering AI likeness when a real person is shown) and asks the ledger for an estimate. Nothing is charged.
- **Approve**: the checks run again (consent may have been withdrawn since), the project's spending cap is synced to the ledger, credits for the worst case are reserved, and the job is claimed so a second click can't start it twice. Then the images are generated through `src/lib/providers/`, the only app folder allowed to call an AI model (test C14).
- **Charge**: delivered images are charged at the approved price; the rest of the reservation is released. Outages and refusals are free. If the request is cut off, the ledger refunds the job once its 15-minute deadline passes (it checks every minute).
- Generated images go to the project's assets with the prompt, model, job and consent recorded. They start with no licence, because the provider's commercial-use terms aren't confirmed.
- Prices live only in the ledger. Set one with `npm run set-price` in `services/ledger`; it refuses prices below the 60% margin floor (pricing v2.1) and, with no `--credits`, uses the standard formula (cost × 1.2 × 1,000). See docs/PRICING_ENGINE.md for the pricing registry and credit types.
- Project spending caps are now enforced by the ledger, and only owners and admins can change them.

Credit purchases, how they work:
- Packs live in the `CreditPack` table, edited by platform admins at `/admin/credit-packs`; nothing is hard-coded. A pack can't go on sale if its price per credit would push any priced model below its 70% margin floor (the ledger checks).
- Owners, admins and billing members buy on the Credits page. They pay on the payment provider's hosted checkout through Base44's payments module (Stripe, PayPal or Base44 Payments, whichever the app connects), so card details never reach Advarix.
- Credits are added only after the server looks the checkout up with the provider and it is paid and matches the workspace, purchase, amount and currency. The ledger records each checkout once, so returning twice never adds credits twice. If a buyer closes the tab before returning, the next visit to the Credits page confirms it (for 7 days).
- Pack credits don't expire (the ledger has no expiry yet). Prices are in US dollars only for now.

Plans and subscriptions, how they work:
- Plans live in the `Plan` table, edited at `/admin/plans`, with a monthly price, a yearly price or both, and credits per month. A plan can't go on sale below any model's margin floor.
- A subscription starts only after the server confirms the first payment with the provider. Credits are added at the start of each month of the plan, once each (the ledger records every month by its own key), and only for months confirmed as paid: the first payment covers its whole first period; later renewals are confirmed by the provider's paid-through date, which only Base44 Payments reports (blocker 18).
- Because Base44 sends no renewal notifications, subscriptions are brought up to date whenever the Plan page is opened.
- Notification emails (mentions, assignments, replies, reviewer feedback, invitations) go through Base44's built-in email. They carry links only once `APP_URL` is set. Push notifications need the VAPID keys stored as Base44 secrets; push hasn't been tried on real phones yet, because there's no deployed app to subscribe to. Due-date reminders need the ledger running with `APP_URL` set, because Base44 apps can't run timers themselves.
- Upgrades start the new plan straight away and end the old one only after the new payment clears. Cheaper plans or periods wait until the current plan ends. Cancelling takes effect at the end of the paid period. There are no free trials (Section 42 requires trial abuse protection first).

A first real image job on the live app charged exactly 6 credits (2027-01-01). Next: decide refund terms and tax; finish the Stripe launch tests (`docs/STRIPE_LAUNCH_TESTS.md`: all nine passed in test mode on 2027-01-01; the Profit page check remains); then live mode.

Meta App Review kit ready (`docs/META_APP_REVIEW.md`, 2027-01-01): checklist, permission texts, reviewer account, test instructions and a recording script. Business verified, app Public, reviewer account and recording done, and the review submitted (2027-01-01); waiting for Meta's decision.

Legal framework (`docs/LEGAL_FRAMEWORK.md`): Phase 5 built (2027-01-01): legal review dashboard, versioned documents, counsel approval tied to the exact text, publication control, and public pages for terms, refunds, tax, cookies and acceptable use (all unpublished until approved). Phases 3–4 (2027-01-01): AI-labelled starter drafts of every document, and privacy review notes. Phase 1 (2027-01-01): refund requests on the Credits page and in Admin > Refunds, refunds through the payment processor, marked refunded only when it confirms. Phase 2 (2027-01-01): tax records in Admin > Tax (every sale and refund, CSV export, registrations, exemptions), no tax collected, and customers told so at checkout. Phases 6–7 (2027-01-01): acceptance of published documents on sign-in and re-acceptance, review-before-paying with the exact terms recorded per purchase, live legal links, and a Setup status guard against live payments before counsel-approved terms. Next: owner testing (Phase 8).
