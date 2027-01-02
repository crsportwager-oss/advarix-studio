# Setting up Base44 and the ledger, step by step

This gets Advarix Studio running: the **app** on Base44, and the **credit ledger** (`services/ledger`) on a container host with its own PostgreSQL database. At the end, Admin > **Setup status** should show every required item as Done, apart from payments and prices, which come after.

Allow an afternoon. Every part ends with something to check. The Base44 commands were checked against the Base44 command-line tool, version 0.3.17 (January 2027). Base44 changes often, so if a command's output looks different, run it with `--help`.

## What you need

- A computer with **Node.js 22** and **git**, and access to the GitHub repository `crsportwager-oss/advarix-studio`
- A **Base44** account
- A **container host** that can build a Dockerfile from a GitHub folder and give it a public `https://` address. Render, Railway, Fly.io and Google Cloud Run all can; pick one in the **US** region
- A **managed PostgreSQL 16** database with daily backups, ideally from the same host and region
- A **password manager**, for the secrets you'll make

**Never paste a secret into a chat, an email, a document or a commit.** Secrets live in Base44's Secrets, your container host's secret settings and your password manager, nowhere else.

## Part 1: Put the app on Base44

1. Get the code and install it:
   ```bash
   git clone https://github.com/crsportwager-oss/advarix-studio.git
   ```
   ```bash
   cd advarix-studio && npm install
   ```
2. Sign in to Base44 from the terminal. It opens your browser:
   ```bash
   npx base44 login
   ```
3. Create the Base44 app and link this folder to it:
   ```bash
   npx base44 link --create --name "Advarix Studio"
   ```
   This writes the app's ID to `base44/.app.jsonc`. That file is ignored by git, so keep it on this computer, or run `npx base44 link` again on another one and choose *Link an existing project*.
4. Keep the app private while you test, so only people you invite can use it:
   ```bash
   npx base44 visibility private
   ```
   Webhook addresses (Stripe, Meta, Google, TikTok, legal pages) stay reachable while the app is private.
5. Build and deploy. This sends the 47 data tables (`base44/entities/`) and the site:
   ```bash
   npx base44 deploy --yes --build --git-hash "$(git rev-parse HEAD)"
   ```
   If Base44 refuses a table, copy the error message (it contains no secrets) and send it to me.
6. Open the app:
   ```bash
   npx base44 site open
   ```
   Note its address, for example `https://your-app.base44.app`. That's **`APP_URL`**.

**Check:**
- You can sign in.
- Your account menu has **Admin**. The account that created the Base44 app is its admin, and Studio treats Base44 app admins as platform admins. If you don't see it, make your user an admin in the app's Users list in the Base44 dashboard.
- Admin > **Setup status** opens and lists what's missing.

## Storing secrets

The app reads secrets from **Base44's Secrets**. There are two ways to add one:

- **In the Base44 dashboard (simplest):** open the app, then its settings, then **Secrets**. Add each one with its exact name and value. The menu names may differ slightly.
- **From the terminal, with a file:**
  1. Make a text file **outside** the project folder, for example `~/advarix-secrets.env`, with one `NAME=value` per line.
  2. Run:
     ```bash
     npx base44 secrets set --env-file ~/advarix-secrets.env
     ```
  3. Delete the file.

  Don't type `NAME=value` straight into the command: the terminal keeps a history of commands, so the secret would stay on your computer. `npx base44 secrets set NAME` on its own doesn't work; the tool needs a value or a file.

To see which names are set (never their values):
```bash
npx base44 secrets list
```

On Setup status, click **Check again** after adding secrets. If a new secret still isn't seen, deploy again (push to `main`, or run the **Deploy to Base44** workflow from GitHub's Actions tab).

## Part 2: Make the shared secret

The app and the ledger prove who they are to each other with a shared secret. Make one on your computer:

```bash
openssl rand -base64 48
```

Save the output in your password manager as `LEDGER_SHARED_SECRET`. Anyone who has it can move credits.

## Part 3: Create the database

On your host, create a **PostgreSQL 16** database in the US region:
- **Daily backups on**, and point-in-time recovery if the plan offers it.
- Copy its connection address (it starts with `postgres://` or `postgresql://`). That's **`DATABASE_URL`**. If there's a choice, use the one that requires an encrypted connection (`?sslmode=require`), or the internal address when the ledger runs on the same host.

**Check:** the host's dashboard shows the database running, and backups as on.

## Part 4: Deploy the ledger

Create a new service on your host from the GitHub repository:

| Setting | Value |
|---|---|
| Source | `crsportwager-oss/advarix-studio`, branch `main` |
| Root folder / build context | `services/ledger` (it has a `Dockerfile`) |
| Port | `8080` |
| Health check path | `/health` |
| Instances | **1** |
| Region | US, the same as the database |
| Secret `DATABASE_URL` | from Part 3 |
| Secret `LEDGER_SHARED_SECRET` | from Part 2 |
| Setting `APP_URL` | the app's address from Part 1. The ledger wakes the app every 15 minutes with it, for reminders, plan credits, refunds and alerts |

The ledger sets up its database when it starts. It refuses to start without `DATABASE_URL`, or with a `LEDGER_SHARED_SECRET` shorter than 32 characters.

**Check:** open `https://<ledger address>/health` in your browser. You should see `"ok":true`, `"database":"ok"` and `"schema":"005_job_costs_and_failures.sql"`. If you see `"database":"unreachable"`, `DATABASE_URL` is wrong or the database doesn't accept the ledger's connection.

## Part 5: Connect the app to the ledger

Add these in Base44's Secrets (see *Storing secrets*):

| Secret | Value |
|---|---|
| `LEDGER_URL` | the ledger's `https://` address, without `/health` |
| `LEDGER_SHARED_SECRET` | exactly the same value as on the ledger host |
| `APP_URL` | the app's address from Part 1 |
| `ADMIN_ALERT_EMAILS` | your email, and anyone else's who should get safety and profit alerts, comma separated. They must be registered users of the app |
| `OPENAI_MODERATION_KEY` | an OpenAI API key, for the image safety check (`docs/PROVIDERS.md`) |

**Check:** Admin > **Setup status** > **Check again**. These should say **Done**:
- Credit ledger address
- Shared secret
- Ledger answering
- App and ledger trust each other
- App address
- Safety alert emails
- Image safety check

**Background run every 15 minutes** turns Done within about 15 minutes, once the ledger has woken the app.

| If Setup status says | Fix |
|---|---|
| "The ledger didn't answer at /health" | `LEDGER_URL` is wrong, or the ledger isn't running. Open its `/health` address yourself |
| "The ledger refused the app's signature" | The two `LEDGER_SHARED_SECRET` values differ. Set both again from your password manager |
| "The ledger's database is on …; this app needs 005_…" | The ledger is running older code. Redeploy it from `main` |
| "Background run … should run" after 30 minutes | Set `APP_URL` on the ledger host and redeploy it, then check the ledger's logs for "app tick failed" |

## Part 6: Test the backup

Once the ledger is running, check that its backups can really be restored. On a computer with PostgreSQL 16's tools (or Docker), in `services/ledger`:

```bash
npm ci
```
```bash
DATABASE_URL='<ledger database URL>' npm run restore-drill -- --keep-dump ./ledger-backup.dump
```

**Check:** the result says `"ok": true`. Keep the dump file somewhere private: it contains workspace member emails. `docs/DEPLOY.md` explains the options. Run it again monthly, and after any change of host.

## Part 7: What comes next

| Step | Where |
|---|---|
| Make yourself a test workspace, invite a colleague, upload a file | The app |
| Two-step sign-in for staff, and adding Finance and Support staff | `docs/OWNER_CHECKLIST.md` row 19; the Staff section on the Admin page |
| Image prices, once Base44's cost per image is confirmed | Admin > **Model prices** (or `docs/DEPLOY.md` part 5) |
| Stripe in test mode, the renewal webhook, then the launch tests | `docs/STRIPE_RENEWALS_SETUP.md`, then `docs/STRIPE_LAUNCH_TESTS.md` |
| Push notifications: run `npm run vapid-keys`, then add `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY` | Base44's Secrets |
| Video, voice and ad platforms | `docs/PROVIDERS.md`, `docs/META_SETUP.md`, `docs/GOOGLE_ADS_SETUP.md`, `docs/TIKTOK_SETUP.md` |
| Going live | `npx base44 visibility public`, once the legal pages and the launch tests are done |

## Updating later

Once **Deploy from GitHub** (below) is set up, every change merged to `main` deploys itself after the tests pass. Without it, deploy from your computer:

```bash
git pull
```
```bash
npm install && npx base44 deploy --yes --build --git-hash "$(git rev-parse HEAD)"
```

Base44 deploys full-stack apps by the commit they were built from, so the `--git-hash` part is required. `--yes` skips the "Deploy?" question: without it, pressing Enter at the question stops the deploy without sending anything.

Redeploy the ledger on its host too: most hosts do this automatically when `main` changes. The ledger applies new database changes itself, and they only ever add, so the old version keeps working while the new one starts.

## Deploy from GitHub

The repository has a workflow, **Deploy to Base44** (`.github/workflows/deploy.yml`). After the tests (**CI**) pass on `main`, it builds the app and sends the data tables and the site to Base44, deploying the exact commit that was tested. You can also run it by hand from the **Actions** tab. Until the two settings below exist, it skips the deploy and shows a note, and nothing fails.

Do Part 1 once from your computer first, so the Base44 app exists.

1. **Find the app ID.** On the computer where you ran Part 1, open `base44/.app.jsonc` and copy the app ID. It isn't a secret.
2. **Make a workspace API key in Base44.** Look in your Base44 workspace settings for API keys, and create one for this deploy. It starts with `b44k_`. Treat it like a password: anyone who has it can change your app. Don't paste it into chat or commit it.
3. **Add both to GitHub.** Go to the repository's **Settings > Secrets and variables > Actions**:
   - **Secrets** tab: **New repository secret**, name `BASE44_API_KEY`, value: the `b44k_…` key.
   - **Variables** tab: **New repository variable**, name `BASE44_APP_ID`, value: the app ID.
4. **Optional: require approval.** The workflow uses a GitHub environment called `production`. Under **Settings > Environments > production** you can add yourself as a required reviewer, so each deploy waits for your click.
5. **Run it.** Go to **Actions > Deploy to Base44 > Run workflow**. When it finishes (green tick), open the app: it now runs the newest `main`.

**Check:** the run's summary says "Deployed commit … to Base44 app …", and Admin > Setup status opens.

If the run fails, copy the red error line from the **Build and deploy** step (it contains no secrets) and send it to me. "The workspace API key (BASE44_API_KEY) was rejected" means the key is wrong or isn't allowed for this app. "App not found" means `BASE44_APP_ID` is wrong.

**What this doesn't deploy:** Base44 secrets (set those in Base44, Part 5) and the credit ledger. The ledger deploys from its container host, which most hosts do on every change to `main` (Part 4).

## Every secret, in one place

**Base44's Secrets (the app):**

| Name | Needed | What it is |
|---|---|---|
| `LEDGER_URL` | Yes | The ledger's https address |
| `LEDGER_SHARED_SECRET` | Yes | Same value as on the ledger host |
| `APP_URL` | Yes | The app's https address |
| `ADMIN_ALERT_EMAILS` | Yes | Who gets safety and profit alerts |
| `OPENAI_MODERATION_KEY` | Before launch | The image safety check |
| `SUPPORT_EMAILS` | Optional | Who gets support requests (otherwise `ADMIN_ALERT_EMAILS`) |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` | For push | From `npm run vapid-keys` |
| `VAPID_SUBJECT` | Optional | A `mailto:` or https contact for push services (otherwise `APP_URL`) |
| `STRIPE_WEBHOOK_SECRET` | With Stripe | `docs/STRIPE_RENEWALS_SETUP.md` |
| `OPENAI_CSAM_MODERATION` | Optional | `on`, once OpenAI approves its CSAM image check |
| `RUNWAY_API_KEY` | For video | `docs/PROVIDERS.md` |
| `ELEVENLABS_API_KEY` | For voice | `docs/PROVIDERS.md` |
| `META_APP_ID`, `META_APP_SECRET`, `META_TOKEN_KEY` | For Meta | `docs/META_SETUP.md` |
| `GOOGLE_ADS_DEVELOPER_TOKEN`, `GOOGLE_ADS_CLIENT_ID`, `GOOGLE_ADS_CLIENT_SECRET`, `GOOGLE_ADS_TOKEN_KEY` | For Google Ads | `docs/GOOGLE_ADS_SETUP.md` |
| `TIKTOK_APP_ID`, `TIKTOK_APP_SECRET`, `TIKTOK_TOKEN_KEY` | For TikTok | `docs/TIKTOK_SETUP.md` |

**The ledger host:**

| Name | Needed | What it is |
|---|---|---|
| `DATABASE_URL` | Yes | The PostgreSQL connection address |
| `LEDGER_SHARED_SECRET` | Yes | Same value as in Base44 |
| `APP_URL` | Yes | The app's https address |
| `PORT` | Optional | Defaults to 8080 |
| `DB_POOL_MAX` | Optional | Database connections, default 20 |
| `BREAKER_*` | Optional | Automatic pause thresholds (`docs/BLOCKERS.md` #22) |
