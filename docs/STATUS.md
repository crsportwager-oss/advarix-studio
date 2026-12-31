# Status

Last updated 2026-12-31. Nothing is marked **Done**: under Section 0.4 a section is only done once it works in the running app, and no Base44 app is connected yet.

## Summary

| Wave | Status | Evidence |
|---|---|---|
| Planning (Appendix G) | Done | `ARCHITECTURE.md`, `DATA_MODEL.md`, `DECISIONS.md`, `BLOCKERS.md`, `REQUIREMENTS_MATRIX.md`, `OWNER_CHECKLIST.md` |
| 1. Foundation (4, 31, 32, 45, 49) | In progress | Architecture decided; 13 Base44 entities in Base44's real `.jsonc` format with admin-only access rules; Base44 ledger helper; ledger schema and migrations; CI. Storage and Base44 connection blocked |
| 2. Money safety (11, 13, 14, 15, 36, 42) | In progress | Cost gateway and ledger built; **all 20 Appendix C tests pass** against PostgreSQL (44 tests total, including the Base44 helper calling the real ledger). Payments blocked on a payment provider account |
| 3–9 | Not started | — |

## What works today (verified by tests, locally)

- Estimates with a price snapshot; models without a confirmed price are refused.
- Atomic worst-case reservations: 100 simultaneous requests against credits for 10 → exactly 10 succeed, balance never negative (C1).
- Idempotency: repeated requests, callbacks and payment webhooks never charge or credit twice (C2, C7, C8).
- Settlement charges actual usage at the approved price and releases the rest; costs above the reserve need an overrun approval (C3, C4, C16).
- Technical and policy failures charge nothing; cancellations keep only what the provider charged (C5, C6, C10, C11).
- Restoration once per job (C9).
- Daily, monthly, lifetime budgets for workspace, team, project and user (C12, C20).
- Role checks and cross-workspace isolation, with denials audited (C13, C19).
- Circuit breakers (C17), stuck-job reconciliation, full transition history.
- Ledger, audit and transitions are append-only at the database level; ledger replay matches every balance (C18).
- Signed HTTP API with Appendix F errors.
- The Base44-side helper (`src/lib/ledger.server.js`) signs requests the ledger accepts, reports errors with the charged flag, and switches paid features off without charging when billing isn't connected.

## Not done yet

See `REQUIREMENTS_MATRIX.md` for every section and `BLOCKERS.md` for what is needed from the owner.
