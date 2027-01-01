# External services

| Service | Code | Host | Status |
|---|---|---|---|
| Ledger service | `services/ledger` | Not chosen (needs a US-region container host) | Built and tested locally; **not deployed** |
| PostgreSQL | `services/ledger/migrations` | Not chosen (managed PostgreSQL 16, US region, backups on) | Schema done; **not provisioned** |
| Base44 image generation (Core.GenerateImage) | `src/lib/providers/base44-image.server.js` | Base44 | Built; **cost and commercial-use terms unconfirmed, no price set** |
| Payments (Base44 payments module) | `src/lib/billing-fns.js` | Base44 + the provider connected there | Built for credit packs and subscriptions; **no provider connected** |
| OpenAI moderation (image and text safety check) | `src/lib/providers/openai-moderation.js`, `src/lib/moderation.js` | OpenAI (`api.openai.com`) | Built and tested with a stand-in; **no key yet**. Receives each image before it's stored, and request text. Required before launch |
| Queue + workers | — | — | Wave 3 (images run inside the approve request for now) |
| Object storage + CDN | — | — | Blocked (Appendix E #4) |

## Running the ledger service

```bash
cd services/ledger
npm ci
DATABASE_URL=postgres://... npm run migrate
DATABASE_URL=postgres://... LEDGER_SHARED_SECRET=... npm start
```

Container: `services/ledger/Dockerfile` (Node 22, non-root, runs migrations then the server, has a health check). Health check: `GET /health` (unsigned) returns `{ ok, database, schema, version }`, with 503 when the database doesn't answer. Every other route requires the HMAC headers described in `ARCHITECTURE.md`.
