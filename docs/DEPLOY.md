# Deploying Advarix Studio

**First time?** Follow `docs/BASE44_SETUP.md`, the step-by-step version of this page. This page is the reference.

**From GitHub:** after the first deploy, the **Deploy to Base44** workflow deploys the app on every green merge to `main` once the `BASE44_API_KEY` secret and `BASE44_APP_ID` variable are set (`docs/BASE44_SETUP.md`, *Deploy from GitHub*). Manual deploys need `--git-hash "$(git rev-parse HEAD)"`.

Two parts: the **Studio app** runs on Base44; the **credit ledger** (`services/ledger`) runs as a container with
its own PostgreSQL database. Do them in this order. Every step ends with something you can check.

Secrets never go in the repository or in chat: set them in Base44's Secrets (`docs/BASE44_SETUP.md`, *Storing secrets*
the value) and in your container host's secret settings.

## 1. Make the shared secret

On your own computer:

```bash
openssl rand -base64 48
```

Keep the output somewhere safe (a password manager). It's `LEDGER_SHARED_SECRET`, and the app and the ledger
must have exactly the same value. Anyone who has it can move credits, so don't email or paste it anywhere else.

## 2. Create the database

A managed **PostgreSQL 16** in the same region as the ledger host, with **daily backups switched on** and
point-in-time recovery if offered. The host gives you a connection string: that's `DATABASE_URL`. Prefer one
that requires TLS (`?sslmode=require`).

Check: you can see the empty database in the provider's dashboard and backups are listed as on.

## 3. Deploy the ledger container

Point your container host at this repository, folder `services/ledger` (it has a `Dockerfile`), or build and
push the image yourself:

```bash
docker build -t advarix-ledger services/ledger
```

Settings on the host:

| Setting | Value |
|---|---|
| Port | `8080` (or set `PORT`) |
| Health check | `GET /health` |
| Instances | **1** to start. Several are fine later, but deploy migrations with one running |
| `DATABASE_URL` | from step 2 (secret) |
| `LEDGER_SHARED_SECRET` | from step 1 (secret) |
| `APP_URL` | the Studio app's https address (lets the ledger wake the app every 15 minutes for reminders, escalations and safety alerts) |
| `DB_POOL_MAX` | optional, database connections per instance, default 20 |
| `BREAKER_*` | optional, see Blocker 22 |

The container applies database migrations, then starts. A missing or short `LEDGER_SHARED_SECRET` or a
missing `DATABASE_URL` stops it from starting, on purpose.

Check: open `https://<ledger address>/health`. You should see
`{"data":{"ok":true,"database":"ok","schema":"005_job_costs_and_failures.sql",...}}` (the newest migration; Setup status says if it doesn't match what the app expects).
`"database":"unreachable"` with status 503 means `DATABASE_URL` is wrong or the database isn't reachable.

## 4. Connect the app

Add `LEDGER_URL`, `LEDGER_SHARED_SECRET`, `APP_URL` and `ADMIN_ALERT_EMAILS` in Base44's Secrets (how: `docs/BASE44_SETUP.md`, *Storing secrets*).

`LEDGER_URL` is the ledger's public https address. `ADMIN_ALERT_EMAILS` is one or more registered users'
addresses, comma separated. Push notifications: run `npm run vapid-keys` on your computer and set
`VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY` the same way.

Check: sign in as a platform admin and open **Setup status** in the account menu. Every row should say Done
except model prices and payments, which come next. Each row that isn't done says how to fix it.

## 5. Set prices

Only once the image service's cost per image is confirmed (Blockers 14 and 15). Run the price tool inside the
ledger container (most hosts have a "run command" or console option):

```bash
node dist/setPrice.js --model base44.generate-image --unit image --direct-cost-usd 0.004 --lowest-credit-price-usd 0.0033
```

The numbers above are placeholders: use the confirmed cost, and the cheapest price of one credit among the plans and packs on sale (Admin > Model prices shows it). Leave out `--credits` to use the standard charge (cost + 20%, at $0.001 a credit). It refuses a price below the floor and tells you the minimum.

Check: Setup status shows **Model prices: Done**.

## 6. Payments

Connect Stripe or Base44 Payments in the Base44 dashboard, in test mode first, then create credit packs and
plans from the account menu (Blockers 16–18).

Check: Setup status shows **Payments: Done**, then buy a pack in test mode and see the credits arrive.

## Updating

Redeploy the container. New migrations apply on start; they only ever add to the database, so the previous
version keeps working while the new one starts. To go back, redeploy the previous image; don't undo
migrations by hand.

## If something goes wrong

- **The app says billing isn't connected:** check Setup status.
- **AI models or workspaces paused by themselves:** see **Safety** in the account menu (circuit breakers).
- **Restore from backup:** restore into a new database from the provider's backups, then check it before
  using it: `DATABASE_URL=<new database> npm run verify` (or `npm run verify:prod` inside the ledger
  container). It must say `"ok": true`; it checks the newest migration is applied, the append-only guards
  are on, and every workspace balance equals a replay of its ledger entries. Then point the ledger's
  `DATABASE_URL` at it and redeploy.

## Backups and the restore drill

Turn on the database provider's daily backups (and point-in-time recovery if offered). A backup only counts
once a restore of it has worked, so run the drill after setting up, then monthly and after any provider change.
From any computer with PostgreSQL 16 client tools (or Docker), in `services/ledger`:

```bash
DATABASE_URL='<ledger database URL>' npm run restore-drill -- --keep-dump ./ledger-backup.dump
```

It backs up the live database with `pg_dump`, restores it into a new scratch database on the same server,
checks every table has the same rows and checksums and that the copy passes `verify`, then drops the
scratch copy. It changes nothing in the live database and prints counts only. The user in `DATABASE_URL`
needs permission to create databases; otherwise set `DRILL_ADMIN_URL` to one that has it. Without local
PostgreSQL 16 tools, add `PG_DOCKER_IMAGE=postgres:16`. Keep the `--keep-dump` file somewhere
access-controlled and off the database provider (it contains workspace member emails), and record the date
and `"ok": true` result. If the ledger was busy, a table can differ because it changed during the drill: run it
again when quiet.

