-- Advarix Studio — cost gateway and credit ledger schema.
-- Sections 11, 13, 14, 15, 36, 39, 45; Appendices A and B.
-- These are the tables marked (atomic) in Appendix A. They live in PostgreSQL
-- because they need row locking and transactions under concurrent requests.
-- All credit amounts are whole credits stored as BIGINT (never floating point).

CREATE TABLE IF NOT EXISTS schema_migrations (
  version    TEXT PRIMARY KEY,
  applied_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Tenants and roles (mirrors of Base44 records, kept here so the ledger can
-- enforce tenant isolation and spending permissions on its own).
CREATE TABLE tenants (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  status     TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'closed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE memberships (
  tenant_id  TEXT NOT NULL REFERENCES tenants(id),
  user_id    TEXT NOT NULL,
  role       TEXT NOT NULL CHECK (role IN ('owner', 'admin', 'editor', 'reviewer', 'viewer', 'billing')),
  team_id    TEXT,
  status     TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, user_id)
);

-- One credit account per tenant. "available" can be spent; "reserved" is held
-- for jobs that have been authorized but not yet settled.
CREATE TABLE credit_accounts (
  tenant_id  TEXT PRIMARY KEY REFERENCES tenants(id),
  available  BIGINT NOT NULL DEFAULT 0 CHECK (available >= 0),
  reserved   BIGINT NOT NULL DEFAULT 0 CHECK (reserved >= 0),
  version    BIGINT NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Provider model prices, versioned by effective date (Section 15).
CREATE TABLE cost_config (
  id                     BIGSERIAL PRIMARY KEY,
  provider_model_id      TEXT NOT NULL,
  unit                   TEXT NOT NULL,           -- e.g. 'image', 'second', '1k_tokens'
  credits_per_unit       BIGINT NOT NULL CHECK (credits_per_unit > 0),
  direct_cost_micros_per_unit BIGINT NOT NULL CHECK (direct_cost_micros_per_unit >= 0), -- our cost in millionths of a USD
  effective_from         TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX cost_config_lookup ON cost_config (provider_model_id, effective_from DESC);

-- Jobs (Appendix B state machine).
CREATE TABLE jobs (
  id                  TEXT PRIMARY KEY,
  tenant_id           TEXT NOT NULL REFERENCES tenants(id),
  project_id          TEXT NOT NULL,
  user_id             TEXT NOT NULL,
  team_id             TEXT,
  channel             TEXT NOT NULL DEFAULT 'ui' CHECK (channel IN ('ui', 'api', 'agent', 'workflow')),
  provider_model_id   TEXT NOT NULL,
  idempotency_key     TEXT NOT NULL,
  state               TEXT NOT NULL CHECK (state IN (
                        'estimated', 'reserved', 'queued', 'running', 'succeeded',
                        'partially_succeeded', 'failed_technical', 'failed_policy',
                        'cancelled', 'reconciled')),
  unit                TEXT NOT NULL,
  units_worst_case    BIGINT NOT NULL CHECK (units_worst_case > 0),
  units_expected      BIGINT NOT NULL CHECK (units_expected > 0),
  approved_credits_per_unit BIGINT NOT NULL CHECK (approved_credits_per_unit > 0), -- price snapshot (C16)
  estimated_credits   BIGINT NOT NULL,
  worst_case_credits  BIGINT NOT NULL,
  reserved_credits    BIGINT NOT NULL DEFAULT 0,
  consumed_credits    BIGINT NOT NULL DEFAULT 0,
  restored_credits    BIGINT NOT NULL DEFAULT 0,
  overrun_approved_credits BIGINT NOT NULL DEFAULT 0,
  attempt             INT NOT NULL DEFAULT 0,
  deadline_at         TIMESTAMPTZ,
  correlation_id      TEXT NOT NULL,
  error_code          TEXT,
  error_detail        TEXT,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, idempotency_key),
  CHECK (consumed_credits <= reserved_credits + overrun_approved_credits OR state IN ('reconciled'))
);
CREATE INDEX jobs_stuck ON jobs (state, deadline_at) WHERE state IN ('queued', 'running');

-- Every state change, for audit (Appendix B rule: every transition is recorded).
CREATE TABLE job_transitions (
  id             BIGSERIAL PRIMARY KEY,
  job_id         TEXT NOT NULL REFERENCES jobs(id),
  from_state     TEXT,
  to_state       TEXT NOT NULL,
  actor_id       TEXT NOT NULL,
  reason         TEXT,
  correlation_id TEXT NOT NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Append-only credit ledger (Section 14). Corrections are new entries.
CREATE TABLE ledger_entries (
  id                BIGSERIAL PRIMARY KEY,
  tenant_id         TEXT NOT NULL REFERENCES tenants(id),
  type              TEXT NOT NULL CHECK (type IN (
                      'grant', 'purchase', 'reserve', 'consume', 'release',
                      'expire', 'restore', 'refund', 'adjust')),
  amount            BIGINT NOT NULL CHECK (amount >= 0),
  available_after   BIGINT NOT NULL,
  reserved_after    BIGINT NOT NULL,
  job_id            TEXT REFERENCES jobs(id),
  payment_event_id  TEXT,
  reason_code       TEXT NOT NULL,
  idempotency_key   TEXT NOT NULL UNIQUE,
  reverses_entry_id BIGINT REFERENCES ledger_entries(id),
  actor_id          TEXT NOT NULL,
  correlation_id    TEXT NOT NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX ledger_by_tenant ON ledger_entries (tenant_id, id);
CREATE INDEX ledger_by_job ON ledger_entries (job_id);

-- Spending limits (Section 13). One row per limit; usage tracked per period.
CREATE TABLE budget_limits (
  id           BIGSERIAL PRIMARY KEY,
  tenant_id    TEXT NOT NULL REFERENCES tenants(id),
  scope        TEXT NOT NULL CHECK (scope IN ('tenant', 'team', 'project', 'user')),
  scope_id     TEXT NOT NULL,
  period       TEXT NOT NULL CHECK (period IN ('daily', 'monthly', 'lifetime')),
  limit_credits BIGINT NOT NULL CHECK (limit_credits >= 0),
  active       BOOLEAN NOT NULL DEFAULT true,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tenant_id, scope, scope_id, period)
);

CREATE TABLE budget_usage (
  limit_id       BIGINT NOT NULL REFERENCES budget_limits(id),
  period_start   DATE NOT NULL,
  spent_credits  BIGINT NOT NULL DEFAULT 0 CHECK (spent_credits >= 0),
  reserved_credits BIGINT NOT NULL DEFAULT 0 CHECK (reserved_credits >= 0),
  PRIMARY KEY (limit_id, period_start)
);

-- Which budget periods a job's reservation was counted against, so settling
-- the job later updates the same rows even if the day has changed.
CREATE TABLE job_budget_holds (
  job_id       TEXT NOT NULL REFERENCES jobs(id),
  limit_id     BIGINT NOT NULL REFERENCES budget_limits(id),
  period_start DATE NOT NULL,
  PRIMARY KEY (job_id, limit_id)
);

CREATE TABLE overrun_approvals (
  id           BIGSERIAL PRIMARY KEY,
  job_id       TEXT NOT NULL REFERENCES jobs(id),
  amount       BIGINT NOT NULL CHECK (amount > 0),
  reason       TEXT NOT NULL,
  requested_by TEXT NOT NULL,
  approved_by  TEXT NOT NULL,
  approved_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Payment provider webhook de-duplication (C8).
CREATE TABLE payment_events (
  provider     TEXT NOT NULL,
  event_id     TEXT NOT NULL,
  type         TEXT NOT NULL,
  tenant_id    TEXT NOT NULL REFERENCES tenants(id),
  payload_hash TEXT NOT NULL,
  processed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (provider, event_id)
);

-- AI provider callback de-duplication (C7).
CREATE TABLE provider_callbacks (
  provider_model_id TEXT NOT NULL,
  provider_event_id TEXT NOT NULL,
  job_id            TEXT NOT NULL REFERENCES jobs(id),
  received_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (provider_model_id, provider_event_id)
);

-- Circuit breakers (Section 36).
CREATE TABLE circuit_breakers (
  scope          TEXT NOT NULL CHECK (scope IN ('platform', 'provider_model', 'tenant', 'workflow')),
  scope_id       TEXT NOT NULL,
  state          TEXT NOT NULL CHECK (state IN ('closed', 'open', 'half_open')),
  tripped_reason TEXT,
  changed_by     TEXT NOT NULL,
  changed_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (scope, scope_id)
);

-- Append-only audit log.
CREATE TABLE audit_events (
  id             BIGSERIAL PRIMARY KEY,
  tenant_id      TEXT,
  actor_id       TEXT NOT NULL,
  actor_type     TEXT NOT NULL CHECK (actor_type IN ('user', 'admin', 'agent', 'system', 'api_key')),
  action         TEXT NOT NULL,
  target_type    TEXT NOT NULL,
  target_id      TEXT NOT NULL,
  outcome        TEXT NOT NULL CHECK (outcome IN ('allowed', 'denied', 'done')),
  detail         JSONB NOT NULL DEFAULT '{}'::jsonb,
  correlation_id TEXT NOT NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Enforce append-only at the database level: the ledger and audit log can
-- never be edited or deleted, even by a bug in application code.
CREATE OR REPLACE FUNCTION forbid_mutation() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER ledger_entries_append_only
  BEFORE UPDATE OR DELETE ON ledger_entries
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

CREATE TRIGGER audit_events_append_only
  BEFORE UPDATE OR DELETE ON audit_events
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

CREATE TRIGGER job_transitions_append_only
  BEFORE UPDATE OR DELETE ON job_transitions
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();
