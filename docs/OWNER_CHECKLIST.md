# What I need from you (Appendix E)

Items marked **Needed first** block the next wave. Never paste a secret into chat or a commit. For the Base44 app, set it with `base44 secrets set NAME` (or the Base44 dashboard); for the ledger host, use its secret store.

| # | Item | Needed first? | Secret names |
|---|---|---|---|
| 1 | ~~GitHub write access for Claude~~ **Done:** code is at `crsportwager-oss/advarix-studio` | — | — |
| 2 | **Base44 app** connected to `crsportwager-oss/advarix-studio` (and a staging app, if your plan allows) | **Needed first** | `LEDGER_URL`, `LEDGER_SHARED_SECRET` (set with `base44 secrets set`) |
| 3 | **Ledger hosting**: a US-region container host and managed PostgreSQL 16 | **Needed first** | `DATABASE_URL`, `LEDGER_SHARED_SECRET` |
| 4 | Payment provider account (for example Stripe) with test keys, and Connect for the marketplace | Wave 2 | `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` |
| 5 | AI provider accounts and keys for your first image, video, voice and music providers, with confirmed commercial terms | Wave 3 | One per provider |
| 6 | Object storage and CDN (if Base44 storage isn't enough) | Wave 1 | Bucket credentials |
| 7 | Worker hosting and queue | Wave 3 | — |
| 8 | Error tracking and logging accounts | Wave 3 | DSN / token |
| 9 | Transactional email provider and sending domain | Wave 7 | API key |
| 10 | Production domain and DNS access | Before launch | — |
| 11 | Legal documents and legal review sign-off | Before launch | — |
| 12 | Final brand files: logo, colours, fonts; name spelled **Advarix** | Wave 4 | — |
| 13 | Advarix AI and Advarix Forge endpoints and credentials, or confirmation they don't exist yet | Wave 8 | Per product |
