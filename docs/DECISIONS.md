# Decisions

| Date | Decision | Reason |
|---|---|---|
| 2026-12-31 | Separate repository `advarix-studio`, separate from the website | Owner's choice; keeps the Studio app and the marketing site independent |
| 2026-12-31 | Ledger, budgets, jobs and audit log in **PostgreSQL**, behind an external Node.js service | Section 11 needs atomic reservations under concurrency; Base44 entity guarantees are unverified. Proven by test C1 |
| 2026-12-31 | Credits are whole numbers (`BIGINT`), never floating point | Avoids rounding errors in money |
| 2026-12-31 | Every reservation is for the **worst case**; settlement charges actual usage at the price approved at estimate time | Hard caps (Section 11) and no retroactive price changes (Section 15, C16) |
| 2026-12-31 | A cost above the reservation is **never** charged automatically; it needs an overrun approval, which reserves the extra first | Section 13 and C4 |
| 2026-12-31 | Policy failures charge nothing by default | Safest reading of Appendix B; can be changed per plan with upfront disclosure |
| 2026-12-31 | Base44 → ledger calls are authenticated with HMAC-SHA256 over timestamp, method, path and body, 5-minute window | Simple, works from Deno and Node, no browser exposure |
| 2026-12-31 | Restoration after settlement is allowed once per job, for the full consumed amount | Section 14 and C9; partial restoration can be added later if needed |
| 2026-12-31 | Lock order everywhere: job → credit account → budget rows (by id) | Prevents deadlocks under load |
| 2026-12-31 | Only `services/ledger/src/providers/` may call AI providers | Section 11; enforced by test C14 |
| 2026-12-31 | Base44 entity file format and location are provisional | No Base44 app connected yet (`BASE44_LAYOUT.md`) |
