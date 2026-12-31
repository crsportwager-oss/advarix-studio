-- Erasing a deleted workspace's people (owner decision 2026-12-31: keep billing records, without names
-- or emails). The ledger, audit log and job history stay append-only with one narrow exception:
-- inside a transaction that has run SET LOCAL advarix.erasure = 'on', an UPDATE may change only the
-- columns that identify a person. Amounts, types, links and times can never change; DELETE never works.
CREATE OR REPLACE FUNCTION forbid_mutation() RETURNS trigger AS $$
BEGIN
  IF TG_OP = 'UPDATE'
     AND current_setting('advarix.erasure', true) = 'on'
     AND (to_jsonb(NEW) - ARRAY['actor_id', 'detail']) = (to_jsonb(OLD) - ARRAY['actor_id', 'detail']) THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME;
END;
$$ LANGUAGE plpgsql;

-- When a workspace's people were erased.
ALTER TABLE tenants ADD COLUMN IF NOT EXISTS erased_at TIMESTAMPTZ;
