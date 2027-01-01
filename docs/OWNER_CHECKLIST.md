# What I need from you (Appendix E)

Items marked **Needed first** block the next wave. Never paste a secret into chat or a commit. For the Base44 app, set it with `base44 secrets set NAME` (or the Base44 dashboard); for the ledger host, use its secret store.

| # | Item | Needed first? | Secret names |
|---|---|---|---|
| 1 | ~~GitHub write access for Claude~~ **Done:** code is at `crsportwager-oss/advarix-studio` | — | — |
| 2 | **Base44 app** connected to `crsportwager-oss/advarix-studio` (and a staging app, if your plan allows) | **Needed first** | `LEDGER_URL`, `LEDGER_SHARED_SECRET` (set with `base44 secrets set`) |
| 3 | **Ledger hosting**: a US-region container host and managed PostgreSQL 16. Follow `docs/DEPLOY.md`: deploy `services/ledger/Dockerfile`, then open **Setup status** in the app's account menu to confirm everything connects. Turn on daily backups, then run the restore drill once (`npm run restore-drill`, see DEPLOY.md "Backups and the restore drill") and monthly after that | **Needed first** | `DATABASE_URL`, `LEDGER_SHARED_SECRET`, `APP_URL` (the app's https address, so the ledger can wake the app for due-date reminders) |
| 4 | Payment provider account (for example Stripe) with test keys, and Connect for the marketplace | Wave 2 | `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` |
| 5 | AI provider accounts and keys for your first image, video, voice and music providers, with confirmed commercial terms | Wave 3 | One per provider |
| 6 | Object storage and CDN (if Base44 storage isn't enough) | Wave 1 | Bucket credentials |
| 7 | Worker hosting and queue | Wave 3 | — |
| 8 | Error tracking and logging accounts | Wave 3 | DSN / token |
| 9 | Email: notifications now use Base44's built-in email. Set the app's public address so emails can link back to it. To email people who don't use the app yet (invitations), add a custom email domain on a paid Base44 plan | Before launch | `APP_URL` (the app's https address, not secret; set with `base44 secrets set APP_URL`) |
| 10 | Production domain and DNS access | Before launch | — |
| 11 | Legal documents and legal review sign-off | Before launch | — |
| 12 | Final brand files: logo, colours, fonts; name spelled **Advarix** | Wave 4 | — |
| 13 | Advarix AI and Advarix Forge endpoints and credentials, or confirmation they don't exist yet | Wave 8 | Per product |
| 14 | Push notifications: run `npm run vapid-keys` on your own computer once, then store the two values as Base44 secrets. Keep them for good: new keys mean everyone turns push on again | Before launch | `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` (secrets); optional `VAPID_SUBJECT` (a `mailto:` contact for push services; defaults to `APP_URL`) |
| 15 | Safety alerts: addresses to email when the credit ledger pauses an AI model or a workspace automatically (comma separated, registered users). Optional thresholds on the ledger host, see Blocker 22 | Before launch | `ADMIN_ALERT_EMAILS` (Base44 secret); optional `BREAKER_*` settings on the ledger host |
| 16 | Support emails (optional): addresses that get new support requests and follow-ups, comma separated, registered users. Without it, `ADMIN_ALERT_EMAILS` is used; requests are always in the Support inbox | Before launch | `SUPPORT_EMAILS` (Base44 secret) |
| 17 | Accounts for the coming formats (see `docs/PROVIDERS.md`): Runway for video (**built**: store the key as `RUNWAY_API_KEY`, set its price per second, make one test video, then mark it launched; steps in PROVIDERS.md), ElevenLabs for voice (**built**: a plan that allows commercial use, key stored as `ELEVENLABS_API_KEY`, price per 100 characters, one test voice-over, then mark it launched), and, for sending ads straight to ad accounts (the ad builder already works without them), a Meta developer app with Marketing API access (**sending to Meta is built**: store `META_APP_ID`, `META_APP_SECRET` and `META_TOKEN_KEY`, pass App Review, then send one test ad; step by step in `docs/META_SETUP.md`), a Google Ads developer token (**sending to Google Ads is built**: store `GOOGLE_ADS_DEVELOPER_TOKEN`, `GOOGLE_ADS_CLIENT_ID`, `GOOGLE_ADS_CLIENT_SECRET` and `GOOGLE_ADS_TOKEN_KEY`, send one test ad from a Google Ads test account, then apply for Basic Access; steps in PROVIDERS.md) and TikTok API for Business onboarding; an Anthropic API key only if you want ad copy suggestions. Only when you want that built | When each format is built | One API key per provider (Base44 secrets, named when each is built) |
