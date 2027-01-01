# Advarix Studio

AI creative production platform by **Advarix Technologies**. *Imagine. Create. Produce.*

The full specification is in [`ADVARIX_STUDIO_MASTER_PROMPT.md`](ADVARIX_STUDIO_MASTER_PROMPT.md). Progress is tracked in [`docs/STATUS.md`](docs/STATUS.md), [`docs/REQUIREMENTS_MATRIX.md`](docs/REQUIREMENTS_MATRIX.md) and [`docs/BLOCKERS.md`](docs/BLOCKERS.md).

## What's here

| Path | Contents |
|---|---|
| `services/ledger/` | Cost gateway and credit ledger (Node.js + PostgreSQL). Every paid AI call must pass through it. |
| `base44/entities/*.jsonc` | Base44 entities for app data, in Base44's format, with admin-only access rules |
| `src/routes/`, `src/components/studio/` | The Studio screens (Base44 TanStack Start app) |
| `src/lib/server-fns.js`, `src/lib/workspace.server.js` | Server functions; every one checks sign-in and workspace role first |
| `src/lib/ledger.server.js` | Server-only helper the Base44 app uses to call the ledger (plain JS, `secrets.get`) |
| `docs/` | Architecture, data model, decisions, status, blockers, owner checklist |
| `scripts/validate-entities.mjs` | Checks entity schemas: Base44 format, tenant isolation and access rules |

## Set it up

Step by step: [`docs/BASE44_SETUP.md`](docs/BASE44_SETUP.md) (the Base44 app and the ledger), then [`docs/STRIPE_LAUNCH_TESTS.md`](docs/STRIPE_LAUNCH_TESTS.md).

## Run the tests

You need Node.js 22 and a PostgreSQL 16 database you can wipe (the tests drop and recreate its `public` schema).

```bash
cd services/ledger
npm ci
DATABASE_URL=postgres://postgres@localhost:5432/advarix_test npm test
```

```bash
node scripts/validate-entities.mjs
```

CI runs both on every pull request.
