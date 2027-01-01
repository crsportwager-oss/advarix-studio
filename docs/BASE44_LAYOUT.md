# Base44 layout and capabilities

Last updated 2026-12-31.

This repository has been **connected to a Base44 app since 2027-01-01** (owner report). The unverified capabilities below still need checking on it. The facts below marked **Verified** come from a real Base44 app owned by the same owner: `crsportwager-oss/advarixlive` (its `AGENTS.md`, `base44/config.jsonc` and `base44/entities/*.jsonc`, read on 2026-12-31). Re-check them when this repository is connected, because Base44 changes often.

## The Base44 app format (Verified from advarixlive)

| Fact | Detail |
|---|---|
| Framework | TanStack Start (React 19), **plain JavaScript — no TypeScript** in app code |
| Server runtime | Cloudflare `workerd` (Base44 hosts it); `wrangler.jsonc` entry is `src/server.js` |
| Entities | `base44/entities/<Name>.jsonc`: JSON schema with `name`, `type`, `description`, `properties`, `required` and `rls` |
| Access rules (`rls`) | One rule each for `create`, `read`, `update`, `delete`. `{}` = anyone; `{"user_condition": {"role": "admin"}}` = Base44 admins only |
| App config | `base44/config.jsonc` (install, build, serve commands, output folder) |
| Server functions | `src/lib/server-fns.js` with `createServerFn`; each is a public HTTP endpoint, so it must use `requireUser`, validate input with zod, and check membership |
| Server routes | `src/routes/api/*.js`; routes for callers without a Base44 login (webhooks) go under `src/routes/api/public-routes/` with `verifyCaller` |
| Secrets | Stored in the app's Secrets in the Base44 dashboard, or `base44 secrets set --env-file <file>` (the CLI takes `KEY=VALUE`, not a bare name); read in server code with `import { secrets } from "base44:runtime"` → `secrets.get("NAME")`. **Never** `process.env`, never `import.meta.env.VITE_*` |
| Service role | `context.getBase44().asServiceRole` bypasses all access rules: only after `requireUser` plus a membership/role check, or in a signed webhook |
| Managed files | `src/server.js`, `src/lib/error-capture*.js`: never edit, move or delete. `src/routeTree.gen.ts`: generated, never commit |
| AI | Base44 AI gateway via TanStack AI (`gatewayModel(context.getBase44())`), billed to the app's AI credits. Every AI call must be signed-in, validated and bounded |
| Auth | Login gate under `src/routes/_authed/`; MFA screens provided (`MfaFlow`, `MfaManage`) |

## How this repository follows it

| Path | What it is | Matches Base44? |
|---|---|---|
| `base44/entities/*.jsonc` | 13 Wave 1 entities, each with `rls` | Yes: same folder, extension and keys as advarixlive |
| `src/lib/ledger.server.js` | Server-only helper that signs calls to the ledger (plain JS, `secrets.get`, Web Crypto) | Yes: same conventions; tested against the real ledger in `services/ledger/test/base44Client.test.ts` |
| `services/ledger/` | External ledger service (Node.js + PostgreSQL) | Not part of the Base44 app; runs on its own host |
| `docs/`, `scripts/` | Planning docs and checks | Not part of the Base44 app |

The Base44 starter files (TanStack Start, `src/server.js`, `vite.config.js`, `wrangler.jsonc`, `base44/config.jsonc`, `src/components/auth/`, `src/components/ui/`) were copied unchanged from the first commit of advarixlive, with packages at advarixlive's current versions. **When the Base44 app is connected:** run `base44 link`, then set the app ID; never edit `src/server.js` or the error-capture files.

## Access rules

Only two rule forms are verified so far: `{}` (anyone) and `{"user_condition": {"role": "admin"}}` (Base44 admins). Neither can express "members of this workspace only". So, for now:

- Every entity is **admin-only for all four operations** in `rls`.
- Workspace members reach their data only through server functions that run `requireUser`, look up the caller's `Membership` for the record's `tenant_id`, check the role, and then use `asServiceRole`.
- `scripts/validate-entities.mjs` fails the build if any rule is `{}` (open to everyone).

If Base44 is confirmed to support rules based on record fields (for example matching `tenant_id` to the user's workspaces), the rules can be tightened to allow direct member access. Record that in `DECISIONS.md` first.

## Capability checklist (Section 0.2)

| Capability | Needed for | Status |
|---|---|---|
| Server runtime and outbound fetch | Calling the ledger | **Verified**: workerd, `fetch`, Web Crypto |
| Secrets | Ledger URL and shared secret | **Verified**: Base44 Secrets + `secrets.get` |
| Entity access rules | Tenant isolation | **Verified** (admin-only and open forms); field-based rules **unverified** |
| Entity transactions, unique constraints, atomic updates | Ledger (Sections 11, 14) | Unverified — **ledger placed in PostgreSQL**, so not on the critical path |
| Signed webhooks for callers without a login | Payments, provider callbacks | **Verified**: `src/routes/api/public-routes/` + `verifyCaller` |
| MFA | Section 45 | **Verified**: built-in MFA screens |
| Server function time limit and memory | Long jobs | Unverified (workerd limits apply; long work stays on external workers) |
| File storage limits, signed URLs, CDN | Section 32 | Unverified |
| Scheduled jobs | Reconciliation | Unverified |
| Many custom domains and TLS | Section 41 | Unverified |
| Real-time updates | Job progress | Unverified |
| Separate staging app | Section 49 | Unverified |
