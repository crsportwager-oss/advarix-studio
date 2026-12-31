# Base44 layout and capabilities

Status: **not yet verified.** This repository has not been connected to a Base44 app yet, so nothing below has been confirmed against a real Base44 project (Section 0.2). Each item stays "Unverified" until checked.

## Current repository layout

| Path | What it is | Base44-managed? |
|---|---|---|
| `base44/entities/*.json` | Entity schemas for Wave 1 app data | Intended. **Format unverified** — may need to move or change once Base44's GitHub sync shows its real layout. |
| `base44/functions/ledgerClient.ts` | Template backend function helper (Deno) that signs requests to the ledger | Intended. **Unverified.** |
| `services/ledger/` | External ledger service (Node.js + PostgreSQL) | No — runs outside Base44 |
| `docs/` | Planning and status documents | No |

**When a Base44 app is connected:** keep Base44's own folder layout exactly as it creates it, move the entity and function files into the places Base44 uses, and update this file.

## Capability checklist (Section 0.2)

| Capability | Needed for | Status |
|---|---|---|
| Backend function runtime, time limit, memory, outbound network | Calling the ledger and short provider calls | Unverified |
| Entity transactions, unique constraints, row-level permissions, atomic updates | Ledger (Sections 11, 14) | Unverified — **ledger placed in PostgreSQL** so this is not on the critical path |
| File storage limits, signed URLs, CDN | Section 32 | Unverified |
| Scheduled jobs | Reconciliation, circuit-breaker checks | Unverified |
| Inbound webhooks with raw body access (for signature checks) | Payments, provider callbacks | Unverified |
| Custom domains (many) and TLS | Section 41 white label | Unverified |
| Authentication: MFA, roles | Sections 39, 45 | Unverified |
| Real-time updates (polling / subscriptions) | Job progress | Unverified |
| Separate staging app | Section 49 | Unverified |
