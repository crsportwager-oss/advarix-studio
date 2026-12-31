# Architecture

Status: **Wave 1–2 foundation.** Last updated 2026-12-31.

## The split: Base44 vs. external services

Advarix Studio is two layers (Section 4, Section 0.1):

| Layer | Runs on | Responsible for |
|---|---|---|
| **App layer** | Base44 (TanStack Start, plain JS, Cloudflare workerd) | UI, sign-in and MFA, app data (workspaces, brands, projects, briefs, assets metadata, consent, licences, capability registry, plans), server functions |
| **Ledger service** | External Node.js service + PostgreSQL (US region) | Cost gateway, credit ledger, budgets, job state machine, circuit breakers, payment and provider callback de-duplication, audit log |
| **Workers** *(Wave 3+)* | External containers + durable queue | Provider calls, polling, video assembly (FFmpeg), proxy media, renders |
| **Storage** *(Wave 1, blocked)* | Object storage + CDN | Asset files, served only by short-lived signed URLs |

**Why the ledger is outside Base44:** Section 11 requires reservations that stay correct under concurrent requests. That needs database transactions with row locks. Base44's entity guarantees for this are not verified (see `BASE44_LAYOUT.md`), so the ledger uses PostgreSQL, where the guarantee is proven by test C1 (100 simultaneous requests, exactly 10 succeed).

## Diagram

```mermaid
flowchart LR
  U[User browser] -->|UI, auth| B44[Base44 app<br/>pages + entities]
  B44 -->|server function<br/>HMAC-signed request| L[Ledger service<br/>Node.js]
  L --> PG[(PostgreSQL<br/>ledger, jobs, budgets, audit)]
  B44 -->|enqueue after reserve| Q[[Durable queue]]
  Q --> W[Workers]
  W -->|only via providers/ adapters| P[AI providers]
  W -->|complete / fail / partial| L
  W --> S[(Object storage + CDN)]
  P -.->|signed callbacks| W
  PAY[Payment provider] -.->|verified webhook| B44
  B44 -->|creditFromPayment| L
```

## Flow of one image job

1. **Estimate** — a Base44 server function (after `requireUser` and a membership check) calls `ledger.estimate()` from `src/lib/ledger.server.js`, which posts to `/v1/jobs/estimate`. The ledger looks up the current price, snapshots it on the job, and returns expected and worst-case credits. Nothing is charged.
2. **Approve** — the user sees the estimate and approves.
3. **Reserve** — `POST /v1/jobs/:id/reserve`. In one transaction the ledger checks role, circuit breakers, balance and every budget (daily, monthly, team, project, user), then reserves the worst case.
4. **Queue → run** — the job goes on the queue; a worker marks it `running` and calls the provider through an adapter in `services/ledger/src/providers/`.
5. **Settle** — the worker reports `complete`, `partial`, `fail-technical` or `fail-policy` with the provider's event ID. The ledger charges actual usage at the approved price and releases the rest. Duplicate callbacks are ignored.
6. **Reconcile** — a scheduled job fails anything stuck past its deadline, with no charge.

The ledger also wakes the Studio app every 15 minutes (`POST /api/public-routes/tick/reminders`, signed with `LEDGER_SHARED_SECRET` the same way as the app's calls to the ledger) so the app can send due-date reminder emails, escalations and summaries, and erase workspaces whose 7-day undo period has ended (ledger first, via `POST /v1/tenants/erase`, then the app's records), and finish erasing deleted accounts (`POST /v1/people/erase`, then the app's records). Each step runs on its own, and every run is recorded (`TickRun`, counts only) so Setup status can show whether it's running and which steps failed. Base44 apps can't run timers of their own. This is off until `APP_URL` is set on the ledger.

Push notifications use standard Web Push straight to each browser's push service (Google, Mozilla, Apple, Microsoft), with no third-party service in between: the app encrypts each message for the device (RFC 8291) and signs its sender identity with the VAPID keys (RFC 8292), using only Web Crypto (`src/lib/webpush.server.js`). Devices are stored per member and workspace in `PushSubscription`; only those four push services' addresses are accepted, and a device the push service reports gone is deleted. `public/push-sw.js` shows the notification and opens the app page it links to; it does no caching.

Every notification also goes to the recipient's in-app inbox (`InboxItem`, written by `src/lib/inbox.server.js` from `sendNotifications`), whatever their email and push choices. The bell asks for the unread count once a minute while the app is open; there's no live connection, because workspace data is reachable only through server functions. Old read items are cleared by the same 15-minute ledger wake-up that sends reminders; without the ledger they simply stay.

The same wake-up then sends daily and weekly summary emails (`src/lib/digest.server.js`), after the reminders so a daily summary includes that morning's reminder. Members on a summary don't get emails one by one (`heldForDigest` in `src/lib/notify.js`); their summary lists the unread inbox items that arrived since the last one.

Owners and admins set `Workspace.notification_policy` (Settings → Notifications): whether notification emails and push are allowed in the workspace, and the defaults for members who haven't made their own choices. Every notification decision reads it through `normalizePolicy`, `wants`, `wantsPush` and `deliveryOf` in `src/lib/notify.js`; a member's own saved choices always win over the defaults, and the workspace switches win over both. `default_email_delivery` copies the default delivery so the summary sweep can find those workspaces.

Quiet hours (`isQuiet` in `src/lib/notify.js`) use the member's own window or the workspace default, in the member's time zone. During them `sendNotifications` skips push and, for members on instant emails, sets `Membership.quiet_pending` instead of emailing. Each 15-minute run calls `runQuietCatchUp`, which sends one email listing what is still unread once a member's quiet hours have ended. Reminders and summaries simply wait for a later run.

Thread snoozes live on `Membership.thread_snoozes` (thread id to end time, or "forever"; ended ones are dropped on each change, at most 100 kept). For a reply in a snoozed thread `sendNotifications` writes the inbox item with `quietly`, which leaves it read unless it already was unread, and sends no email or push; because summaries and the quiet-hours catch-up list unread items only, snoozed replies stay out of those too. Mentions are a separate kind and are never snoozed.

Sound and vibration are per push device (`PushSubscription.sound_kinds` and `vibration`). `alertFor` in `src/lib/notify.js` adds `silent` and, for kinds that sound, a `vibrate` pattern to each device's encrypted payload; `public/push-sw.js` applies them, accepts only short patterns, and sets `renotify` so a replaced notification alerts again. The in-app chime (`src/lib/in-app-alerts.js`) is made with Web Audio, saved in the browser's local storage, and plays when the bell's summary shows a newer unread item while the page is visible and the member isn't in quiet hours.

Notification exports (`src/lib/notify-export-fns.js`, CSV layout in `src/lib/notification-export.js`) are built on the server from `InboxItem` and `EmailNotification`, read a page at a time, and returned as text for the browser to save. A member's export is limited to their own records; the admin export is counted before it leaves the server, so it never holds names or addresses.

Notification analytics (`getNotificationAnalytics` in `src/lib/notify-analytics-fns.js`) read up to 20,000 of the workspace's delivery records and inbox items in the range with `readAll` (`src/lib/entity-pages.server.js`) and reduce them on the server with `notificationAnalytics` (`src/lib/notification-analytics.js`), which looks only at kind, channel, status and times. The page draws its charts as plain SVG (`src/components/studio/NotificationCharts.jsx`); the two series colours are validated for colour-blind separation and contrast on the card surface, and every chart has a table view.

The summary email preview (`src/lib/digest-preview.server.js`, functions in `src/lib/digest-preview-fns.js`) renders the same `renderEmail("digest")` the summary run sends, from fixed sample items or the admin's own unread inbox items; it never reads another member's inbox. The page shows it in an `<iframe sandbox>` with links made inert. Test sends go only to the admin, are recorded with `ref_id` "test:digest" (at most 5 a day), and that prefix keeps them out of analytics, the delivery summary and the daily email limit.

Email wording (`src/lib/email-templates.js`, functions in `src/lib/email-template-fns.js`, preview in `src/lib/email-template-preview.server.js`) is stored on `Workspace.email_templates`. `renderEmail` takes it as `templates` and replaces only the subject and opening line, plus an optional sign-off; links, buttons, quoted text and the footer are fixed. Custom text is checked on save (no links, email addresses, angle brackets or unknown fill-ins) and cleaned again when rendering, and every value is escaped, so saved wording can't break or spoof an email.

Escalation rules (`src/lib/escalation.js`, sweep in `src/lib/escalation.server.js`, functions in `src/lib/escalation-fns.js`) are stored on `Workspace.escalation_rules`, with `Workspace.escalations_on` so the 15-minute run (after reminders, before summaries) reads only workspaces that use them. A rule flags open tasks by days overdue or by an approaching due date with no assignee, and names who to tell (owners, admins, the task's creator, chosen active members, never the assignee). Each person gets one `escalation` notification per run through `sendNotifications`, so members' own email, push and quiet-hours choices apply; escalations skip daily and weekly summaries. Fired rules are recorded on `Task.escalations_sent` as rule id and due date, so each fires once per due date, and again only if it reached nobody. The rules page shows per-rule counts only.

Each firing is recorded as an `EscalationEvent` (rule, task, project and due date as they were, and counts of how it reached the people named; no names or addresses), removed after a year by the same run. The history page (`src/lib/escalation-history.js`, functions in `src/lib/escalation-history-fns.js`) reads up to 2,000 events in the chosen range and compares each with the task as it is now, to show whether it was done or assigned afterwards and how long that took.

Escalation analytics (`src/lib/escalation-analytics.js`, `getEscalationAnalytics` in `src/lib/escalation-history-fns.js`) reads the chosen range and the one before it (up to 4,000 events) to compare the two, and reuses the notification analytics charts (`NotificationCharts.jsx`, whose daily bars now take any two series). The two kinds of rule keep fixed colours from the validated series palette.

Escalation exports (`src/lib/escalation-export.js`, `exportEscalations` in `src/lib/escalation-history-fns.js`) are built on the server: four kinds of file (every escalation, daily summary, summary by rule, current rules) as CSV through `toCsv` (formulas defused, with a byte-order mark) or JSON. A custom range must end by today and start within the year that history is kept. Each export is recorded in the activity log.

Escalation summary emails (`src/lib/escalation-digest.js`, `escalation-digest.server.js`) go to owners and admins who choose one on their membership (`escalation_digest`: off, daily or weekly). The 15-minute run calls `runEscalationDigests` after the other summaries: it reads each workspace's last 30 days of `EscalationEvent` records once, covers new escalations since the member's last summary (at most one period back) plus escalated tasks still open, and skips the email when there's nothing to report. Its unsubscribe link (`kind=escalation_digest`) turns only this email off; "stop all" turns it off too. Sends are recorded as `EmailNotification` kind `escalation_digest` and count toward the daily limit.

Workspace data export (`src/lib/workspace-export.js`, `exportWorkspaceData` in `src/lib/workspace-export-fns.js`) is owner-only. `EXPORT_TABLES` lists each exported entity with the fields to keep or drop, and a fixed set of secret fields (tokens, password hashes, storage keys, device keys) is removed from every table. Members' personal notification records (`InboxItem`, `EmailNotification`, `PushSubscription`) are left out; a test fails if a new workspace entity is neither exported nor listed as left out.

Automatic circuit breakers (`services/ledger/src/breakerWatch.ts`) run in the ledger once a minute. They read finished jobs per provider model and recent spending per workspace from `jobs`, change breakers through `setBreaker` as `system:breaker-watch` (audited with actor type `system`), and record each automatic change in `breaker_trips`. An admin's change is left alone for `BREAKER_ADMIN_GRACE_MINUTES`; an admin-opened breaker is never half-opened automatically. The app's 15-minute run claims new openings with `/v1/breakers/alerts/claim` (each claimed once, `FOR UPDATE SKIP LOCKED`) and emails the `ADMIN_ALERT_EMAILS` addresses; without addresses nothing is claimed. Platform admins see and change breakers on `/admin/safety` through `/v1/breakers/list` and `/v1/breakers/set`.

A video job follows the same flow, with the worker polling the provider and assembly running on a render worker.

## Security boundaries

- Browsers never call the ledger. Only Base44 server functions and workers can, using an HMAC signature over timestamp, method, path and body, with a 5-minute window.
- Provider SDKs and API hosts are only allowed in `services/ledger/src/providers/` (enforced by test C14).
- The ledger, audit log and job transitions are append-only at the database level (triggers).
- Every job, ledger entry and audit event carries a correlation ID.
