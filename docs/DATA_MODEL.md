# Data model

Built from Appendix A. **Where each table lives:**

## PostgreSQL (ledger service) — needs transactions

Defined in `services/ledger/migrations/001_init.sql`. All amounts are whole credits (`BIGINT`).

| Table | Purpose | Notes |
|---|---|---|
| tenants, memberships | Mirror of workspaces and roles | Lets the ledger enforce tenant isolation and spending roles itself |
| credit_accounts | `available` and `reserved` credits per workspace | Row-locked on every change; never negative (CHECK) |
| ledger_entries | Every credit movement | **Append-only** (trigger); unique idempotency key |
| jobs | Billable jobs, Appendix B states | Unique (tenant, idempotency key); stores the approved price snapshot, and (migration 005) the provider cost per unit, units delivered, what the provider charged, and why a job failed |
| job_transitions | Every state change | Append-only |
| budget_limits, budget_usage, job_budget_holds | Daily / monthly / lifetime limits for tenant, team, project, user | Usage row-locked during reservation |
| overrun_approvals | Approved extra spend | Only owner, admin, billing |
| cost_config | Credits per unit and our direct cost, by effective date | Price changes never touch approved jobs |
| payment_events, provider_callbacks | Webhook and callback de-duplication | Primary keys make repeats no-ops |
| circuit_breakers | Platform, provider, tenant, workflow breakers | Changes audited |
| audit_events | Allowed and denied actions | Append-only |

## Base44 entities — app data

Defined in `base44/entities/*.jsonc` (Base44's verified format). Base44 adds its own `id`, `created_date`, `updated_date` and `created_by`. Every entity's `rls` is admin-only for all four operations; members reach data through server functions (see `BASE44_LAYOUT.md`).

Workspace, Membership, Brand, ApprovedClaim, Project, Brief, Asset, AssetVersion, Collection, ConsentRecord, Licence, ProviderModel, Plan.

Every workspace-owned entity requires `tenant_id`, and no access rule may be open to everyone (both checked by `scripts/validate-entities.mjs`).

## Not yet created (later waves)

Script, ScriptLine, Scene, Shot, StoryboardPanel, Character, VirtualInfluencer, RoutingPolicy, AgentRun, Workflow*, Marketplace*, ApiKey, Webhook*, QualityCheck, BenchmarkRun, SupportTicket, AccessGrant, ModerationCase, EcosystemConnection.

## Personal data and retention

| Field | Where | Retention (proposed, needs legal review) |
|---|---|---|
| Member email | Membership | While membership is active + 30 days |
| Consent subject name and contact | ConsentRecord | Life of the consent + legal hold period |
| Actor IDs in ledger and audit | PostgreSQL | 7 years (financial records), pseudonymous IDs only |
