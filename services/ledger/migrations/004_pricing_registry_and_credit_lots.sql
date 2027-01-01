-- Subscription, billing and credit engine v2.1, phase 1 (pricing registry, credit ledger, cost gateway).

-- 1. Pricing registry (Section 21). cost_config already keeps one row per price change, newest
--    effective_from wins; it gains the registry fields and becomes append-only, so every past price
--    stays on record. A change, a disabled model or a rollback is a new row. Who changed it is in the
--    audit log (action 'price.set'), not here, so erasing a person never has to touch this table.
ALTER TABLE cost_config
  ADD COLUMN provider             TEXT,
  ADD COLUMN model_name           TEXT,
  ADD COLUMN model_version        TEXT,
  ADD COLUMN access_route         TEXT,            -- e.g. 'direct', 'runway_api', 'google_cloud'
  ADD COLUMN currency             TEXT NOT NULL DEFAULT 'USD' CHECK (currency = 'USD'),
  ADD COLUMN options              JSONB NOT NULL DEFAULT '{}'::jsonb,  -- resolution, duration, audio
  ADD COLUMN allowance            NUMERIC(5,4) NOT NULL DEFAULT 0.20 CHECK (allowance >= 0 AND allowance <= 5),
  ADD COLUMN margin_target        NUMERIC(5,4) CHECK (margin_target IS NULL OR (margin_target > 0 AND margin_target < 1)),
  ADD COLUMN min_credits          BIGINT NOT NULL DEFAULT 0 CHECK (min_credits >= 0),   -- minimum charge per request
  ADD COLUMN extras               JSONB NOT NULL DEFAULT '{}'::jsonb,  -- extra charges, e.g. reference images
  ADD COLUMN commercial_use       BOOLEAN,         -- null: not yet confirmed
  ADD COLUMN plan_ids             TEXT[],          -- null: every plan
  ADD COLUMN status               TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive')),
  ADD COLUMN source_url           TEXT,
  ADD COLUMN verified_at          TIMESTAMPTZ,
  ADD COLUMN retires_at           TIMESTAMPTZ,
  ADD COLUMN replacement_model_id TEXT,
  ADD COLUMN note                 TEXT;

CREATE TRIGGER cost_config_append_only
  BEFORE UPDATE OR DELETE ON cost_config
  FOR EACH ROW EXECUTE FUNCTION forbid_mutation();

-- 2. Credit lots (Section 25). Each grant or purchase is a lot with a type and an optional expiry date.
--    Spending takes the lot that expires first; on the same date promotional, then subscription, then
--    purchased credits; lots that never expire last. The ledger entries stay the record of every change;
--    lots only say which credits are left and when they expire. Invariant, checked by verifyLots():
--    credit_accounts.available = sum(remaining), credit_accounts.reserved = sum of open holds.
CREATE TABLE credit_lots (
  id               BIGSERIAL PRIMARY KEY,
  tenant_id        TEXT NOT NULL REFERENCES tenants(id),
  kind             TEXT NOT NULL CHECK (kind IN ('promotional', 'subscription', 'purchased')),
  initial          BIGINT NOT NULL CHECK (initial >= 0),
  remaining        BIGINT NOT NULL CHECK (remaining >= 0),
  expires_at       TIMESTAMPTZ,
  payment_event_id TEXT,
  source_key       TEXT NOT NULL,   -- the ledger entry key that created it
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX credit_lots_spend ON credit_lots (tenant_id, expires_at) WHERE remaining > 0;

-- Which lots a job's reservation came from, so releases and restores go back where they came from.
CREATE TABLE job_credit_holds (
  job_id   TEXT NOT NULL REFERENCES jobs(id),
  lot_id   BIGINT NOT NULL REFERENCES credit_lots(id),
  seq      INT NOT NULL,
  held     BIGINT NOT NULL CHECK (held > 0),
  consumed BIGINT NOT NULL DEFAULT 0 CHECK (consumed >= 0),
  released BIGINT NOT NULL DEFAULT 0 CHECK (released >= 0),
  restored BIGINT NOT NULL DEFAULT 0 CHECK (restored >= 0),
  PRIMARY KEY (job_id, seq),
  CHECK (consumed + released <= held AND restored <= consumed)
);

-- Existing balances become purchased credits that never expire, so nothing already bought loses value
-- (Section 30). Credits held by jobs still running get holds on the same lot.
INSERT INTO credit_lots (tenant_id, kind, initial, remaining, source_key)
SELECT tenant_id, 'purchased', available + reserved, available, 'migration:004'
FROM credit_accounts WHERE available + reserved > 0;

INSERT INTO job_credit_holds (job_id, lot_id, seq, held)
SELECT j.id, l.id, 1, j.reserved_credits
FROM jobs j JOIN credit_lots l ON l.tenant_id = j.tenant_id AND l.source_key = 'migration:004'
WHERE j.state IN ('reserved', 'queued', 'running') AND j.reserved_credits > 0;

-- 3. Cost gateway (Section 22, v2.1): when a job costs more than was approved, Studio absorbs the excess.
ALTER TABLE jobs ADD COLUMN absorbed_credits BIGINT NOT NULL DEFAULT 0 CHECK (absorbed_credits >= 0);
