# Blockers

Each item stops one or more sections from being marked done. Steps to resolve are included.

| # | Blocker | Sections | Who | How to resolve and test |
|---|---|---|---|---|
| 1 | ~~Claude cannot push to this repository~~ **Resolved 2026-12-31:** the code lives at `crsportwager-oss/advarix-studio`, which Claude can push to | — | — | — |
| 2 | No Base44 app connected | 0.1, 0.2, all UI | Owner | Create the Advarix Studio app in Base44 and connect it to `crsportwager-oss/advarix-studio`. Base44 adds its starter files; `base44/entities/` and `src/lib/ledger.server.js` are already in its layout. Then re-check `BASE44_LAYOUT.md` and set the secrets `LEDGER_URL` and `LEDGER_SHARED_SECRET` with `base44 secrets set` |
| 3 | Ledger host and PostgreSQL not provisioned | 11, 13, 14 in production | Owner | Choose a US-region container host and managed PostgreSQL 16 with daily backups. Set `DATABASE_URL` and `LEDGER_SHARED_SECRET` in that host's secret store; run `npm run migrate`; check `GET /health` |
| 4 | No payment provider account (see 16) | 42, 38 | Owner | Create the account (for example Stripe) and add test keys as secrets. Then build checkout and verified webhooks calling `creditFromPayment` |
| 5 | No AI provider accounts or verified terms | 9, 10, 16–30 | Owner | For each chosen provider: account, API key in secrets, and confirmed pricing, limits, commercial-use and data-retention terms recorded in `PROVIDERS.md` |
| 6 | No object storage / CDN | 32, 16–30 | Owner | Confirm whether Base44 storage meets Section 32; if not, provide a bucket and CDN |
| 7 | Worker hosting and queue | 19, 20, 30, 34 | Owner | US-region container platform and a durable queue |
| 8 | Legal review | 44, 42, 38 | Owner + counsel | Terms of service, privacy policy, acceptable use, refund policy, seller terms; sign-off before launch |
| 9 | Advarix AI / Advarix Forge endpoints unverified | 47 | Owner | Confirm whether these products and endpoints exist, and provide scoped credentials if so |
| 10 | No malware scanner connected for uploads | 32 | Owner | Choose a scanning service (or confirm Base44 scans private files). Until then only checked image, video, audio and font types are accepted |
| 11 | Deleted assets are hidden but their stored files are kept | 32, 47 | Claude | Base44's file-delete call needs its file-buckets preview; add permanent deletion and a retention period once available |
| 12 | Base44 upload size and storage limits unverified | 32 | Owner | Confirm limits for your plan; uploads are capped at 25 MB until then |
| 13 | No consent form template | 44 | Owner + counsel | Provide a lawyer-reviewed consent form (likeness, voice, AI uses, withdrawal) for people to sign; Studio records the signed copy |
| 14 | Image generation has no price | 15 | Owner | Confirm what one Base44 image generation costs on your plan and the lowest price a customer pays per credit, then run `npm run set-price`; until then the Create tab can't be used |
| 15 | Image service terms unconfirmed | 9, 44 | Owner | Check Base44's terms for commercial use of generated images; until confirmed, generated images start with no licence |
| 16 | No payment provider connected to the Base44 app | 42 | Owner | Connect Stripe (or Base44 Payments) in the Base44 dashboard, in test mode first. PayPal needs embedded checkout, which isn't built |
| 17 | Refund terms and tax not decided | 42 | Owner + counsel | Publish refund and credit terms; set up sales tax/VAT in the payment provider. A refund made in the provider's dashboard doesn't remove credits yet |
| 18 | Subscription renewals only confirmed with Base44 Payments | 42 | Owner | Base44's payments module reports a paid-through date only for Base44 Payments. With Stripe or PayPal, credits are added for the first paid period (a whole year on yearly plans) but renewal months wait for confirmation. Use Base44 Payments, or ask Base44 for renewal notifications. Also confirm the upgrade rule (no refund for unused time) is the policy you want |
| 19 | Emails have no links until `APP_URL` is set; invitation emails need a custom email domain; due-date reminders need the ledger running | 39 | Owner | Run `base44 secrets set APP_URL` with the app's https address, and set the same `APP_URL` on the ledger host: Base44 apps can't run timers, so the ledger wakes the app every 15 minutes to send reminders and daily or weekly summary emails. Base44 can always email registered users; invitations to new addresses need a paid plan with a connected custom domain, otherwise the invitation still appears when they sign in |
| 20 | Push notifications are off until the push keys are stored | 39 | Owner | Run `npm run vapid-keys` locally, then `base44 secrets set VAPID_PUBLIC_KEY` and `base44 secrets set VAPID_PRIVATE_KEY`. Until then the push switches are greyed out and say push isn't set up. After deploying, check that `/push-sw.js` and `/manifest.webmanifest` load without signing in, and send a test from Notification settings on a phone |
| 21 | How long data is kept, and what deleting a workspace or account removes, isn't decided | 45 | Owner + counsel | Decide retention periods and what must be kept after deletion (for example signed consent records, purchase records and the append-only credit ledger) before Studio offers deletion. Owners can already export a workspace's data from Settings |
