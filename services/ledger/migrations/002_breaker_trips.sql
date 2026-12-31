-- Section 36: automatic circuit breaker changes, kept for the admin page and for alerting platform admins.
CREATE TABLE breaker_trips (
  id          BIGSERIAL PRIMARY KEY,
  scope       TEXT NOT NULL CHECK (scope IN ('platform', 'provider_model', 'tenant', 'workflow')),
  scope_id    TEXT NOT NULL,
  state       TEXT NOT NULL CHECK (state IN ('closed', 'open', 'half_open')),
  reason      TEXT NOT NULL,
  detail      JSONB NOT NULL DEFAULT '{}',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  notified_at TIMESTAMPTZ
);
CREATE INDEX breaker_trips_unnotified ON breaker_trips (created_at) WHERE notified_at IS NULL;
CREATE INDEX jobs_model_updated ON jobs (provider_model_id, updated_at);
CREATE INDEX jobs_tenant_created ON jobs (tenant_id, created_at);
