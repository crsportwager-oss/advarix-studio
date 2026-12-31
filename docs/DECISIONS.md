# Decisions

| Date | Decision | Reason |
|---|---|---|
| 2026-12-31 | Separate repository `advarix-studio`, separate from the website (`crsportwager-oss/advarixlive`) | Owner's choice; keeps the Studio app and the marketing site independent |
| 2026-12-31 | Ledger, budgets, jobs and audit log in **PostgreSQL**, behind an external Node.js service | Section 11 needs atomic reservations under concurrency; Base44 entity guarantees are unverified. Proven by test C1 |
| 2026-12-31 | Credits are whole numbers (`BIGINT`), never floating point | Avoids rounding errors in money |
| 2026-12-31 | Every reservation is for the **worst case**; settlement charges actual usage at the price approved at estimate time | Hard caps (Section 11) and no retroactive price changes (Section 15, C16) |
| 2026-12-31 | A cost above the reservation is **never** charged automatically; it needs an overrun approval, which reserves the extra first | Section 13 and C4 |
| 2026-12-31 | Policy failures charge nothing by default | Safest reading of Appendix B; can be changed per plan with upfront disclosure |
| 2026-12-31 | Base44 → ledger calls are authenticated with HMAC-SHA256 over timestamp, method, path and body, 5-minute window | Simple, works with Web Crypto (Base44 workerd) and Node, no browser exposure |
| 2026-12-31 | Restoration after settlement is allowed once per job, for the full consumed amount | Section 14 and C9; partial restoration can be added later if needed |
| 2026-12-31 | Lock order everywhere: job → credit account → budget rows (by id) | Prevents deadlocks under load |
| 2026-12-31 | Only `services/ledger/src/providers/` may call AI providers | Section 11; enforced by test C14 |
| 2026-12-31 | ~~Base44 entity file format and location are provisional~~ Superseded below | — |
| 2026-12-31 | Repository moved to **`crsportwager-oss/advarix-studio`** | Claude's GitHub connection is signed in as crsportwager-oss and could not write to the afroconnectcanada-collab copy |
| 2026-12-31 | Entities use Base44's real format: `base44/entities/*.jsonc` with `rls` rules | Verified against the owner's working Base44 app `crsportwager-oss/advarixlive` |
| 2026-12-31 | All entities are **admin-only** in `rls`; members reach data through server functions that check membership, then use `asServiceRole` | Only admin-only and open rules are verified; neither expresses "this workspace only". Safe default until field-based rules are verified |
| 2026-12-31 | Ledger helper for the app is plain JavaScript in `src/lib/ledger.server.js`, reading secrets with `secrets.get()` | Base44 apps are plain JS on workerd; secrets come from `base44:runtime`, never `process.env`. Replaces the earlier Deno template |
| 2026-12-31 | Base44's built-in AI gateway is a candidate provider for text and planning models (Section 9), not yet evaluated | It needs no API key and bills the app's AI credits, but its pricing, limits and commercial terms must be recorded in `PROVIDERS.md` before use, and its calls must still pass the cost gateway |
| 2026-12-31 | Dependency advisories fixed with patch-level `overrides` in `package.json` (`ws` 8.23.4, `js-yaml` 4.3.3, `semver` 6.3.2 / 7.8.6, `postcss-selector-parser` 6.1.6), the unused `react-quill-new` removed, and the ledger's test runner moved to vitest 5 | `npm audit` reports 0 for both packages. Overrides stay within each package's major version; drop one once its parent depends on the fixed version itself. The ledger's production image only ever contained `pg`, which had no advisories |
