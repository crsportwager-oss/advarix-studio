# Blockers

Each item stops one or more sections from being marked done. Steps to resolve are included.

| # | Blocker | Sections | Who | How to resolve and test |
|---|---|---|---|---|
| 1 | **Claude cannot push to this repository.** The Claude GitHub connection is signed in as `crsportwager-oss`, which has no write access to `afroconnectcanada-collab/advarix-studio` | All | Owner | At https://claude.ai/connect-github install the Claude GitHub App on `afroconnectcanada-collab` with access to `advarix-studio`, or add `crsportwager-oss` as a collaborator with Write access. Test: Claude pushes a branch |
| 2 | No Base44 app connected | 0.1, 0.2, all UI | Owner | Create the Advarix Studio app in Base44 and connect it to this repository. Then fill in `BASE44_LAYOUT.md` and move `base44/` files into Base44's real layout |
| 3 | Ledger host and PostgreSQL not provisioned | 11, 13, 14 in production | Owner | Choose a US-region container host and managed PostgreSQL 16 with daily backups. Set `DATABASE_URL` and `LEDGER_SHARED_SECRET` in that host's secret store; run `npm run migrate`; check `GET /health` |
| 4 | No payment provider account | 42, 38 | Owner | Create the account (for example Stripe) and add test keys as secrets. Then build checkout and verified webhooks calling `creditFromPayment` |
| 5 | No AI provider accounts or verified terms | 9, 10, 16–30 | Owner | For each chosen provider: account, API key in secrets, and confirmed pricing, limits, commercial-use and data-retention terms recorded in `PROVIDERS.md` |
| 6 | No object storage / CDN | 32, 16–30 | Owner | Confirm whether Base44 storage meets Section 32; if not, provide a bucket and CDN |
| 7 | Worker hosting and queue | 19, 20, 30, 34 | Owner | US-region container platform and a durable queue |
| 8 | Legal review | 44, 42, 38 | Owner + counsel | Terms of service, privacy policy, acceptable use, refund policy, seller terms; sign-off before launch |
| 9 | Advarix AI / Advarix Forge endpoints unverified | 47 | Owner | Confirm whether these products and endpoints exist, and provide scoped credentials if so |
