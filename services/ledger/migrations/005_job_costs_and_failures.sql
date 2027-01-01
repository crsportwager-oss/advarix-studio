-- Subscription, billing and credit engine v2.1, phase 4 (failed-generation protection, profitability).

-- 1. What each job cost Studio (Section 28). The provider's cost per unit is copied from the price at
--    estimate, like the credit price, so later price changes never rewrite past costs. units_used is what
--    was delivered (or, on a cancel, what the provider had already charged for).
ALTER TABLE jobs
  ADD COLUMN cost_micros_per_unit BIGINT CHECK (cost_micros_per_unit IS NULL OR cost_micros_per_unit >= 0),
  ADD COLUMN units_used           BIGINT NOT NULL DEFAULT 0 CHECK (units_used >= 0),
  -- What the provider charged Studio for this job, delivered or not. On a failed job this is an
  -- unrecoverable expense: the customer isn't charged, Studio still pays (Section 27).
  ADD COLUMN provider_cost_micros BIGINT NOT NULL DEFAULT 0 CHECK (provider_cost_micros >= 0),
  -- Why a job failed, so technical failures, content refusals and bad outputs are counted apart (Section 27).
  ADD COLUMN failure_kind         TEXT CHECK (failure_kind IS NULL OR failure_kind IN (
                                    'provider_error', 'timeout', 'empty_output', 'corrupt_output',
                                    'incomplete_render', 'policy_blocked', 'other'));

-- 2. Existing jobs: the cost per unit from the price in force when each was estimated, units from what
--    was charged, and failure kinds from their error codes. Jobs before this migration have no record
--    of provider charges on failures, so those stay 0.
UPDATE jobs j SET cost_micros_per_unit = (
  SELECT c.direct_cost_micros_per_unit FROM cost_config c
   WHERE c.provider_model_id = j.provider_model_id AND c.effective_from <= j.created_at
   ORDER BY c.effective_from DESC, c.id DESC LIMIT 1);
UPDATE jobs SET units_used = (consumed_credits + absorbed_credits) / approved_credits_per_unit
 WHERE state IN ('succeeded', 'partially_succeeded', 'cancelled', 'reconciled') AND approved_credits_per_unit > 0;
UPDATE jobs SET provider_cost_micros = units_used * cost_micros_per_unit WHERE cost_micros_per_unit IS NOT NULL AND units_used > 0;
UPDATE jobs SET failure_kind = CASE
    WHEN state = 'failed_policy' THEN 'policy_blocked'
    WHEN error_code = 'PROVIDER_TIMEOUT' THEN 'timeout'
    ELSE 'provider_error' END
 WHERE state IN ('failed_technical', 'failed_policy');

CREATE INDEX jobs_settled_at ON jobs (updated_at) WHERE state IN ('succeeded', 'partially_succeeded', 'failed_technical', 'failed_policy', 'cancelled');
