-- G17-B4: expiring an investor.reporting grant wrote the audience event
-- kind 'reinstated' (the ternary else-branch in reviewService.changeGrant),
-- so the holder's reporting access history claimed a reinstatement at the
-- moment access expired. The code now writes kind 'expired'; widen the
-- CHECK from 20261128123709 to admit it. Additive and idempotent: the old
-- constraint is dropped by scoped lookup (conrelid on this table only)
-- and the widened one is added under an explicit name if absent.
DO $$
DECLARE
  c record;
BEGIN
  IF to_regclass('investor_reporting_audience_events') IS NULL THEN
    RETURN;
  END IF;
  FOR c IN
    SELECT conname
      FROM pg_constraint
     WHERE conrelid = 'investor_reporting_audience_events'::regclass
       AND contype = 'c'
       AND pg_get_constraintdef(oid) LIKE '%reinstated%'
       AND pg_get_constraintdef(oid) NOT LIKE '%expired%'
  LOOP
    EXECUTE format('ALTER TABLE investor_reporting_audience_events DROP CONSTRAINT %I', c.conname);
  END LOOP;
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conrelid = 'investor_reporting_audience_events'::regclass
       AND conname = 'investor_reporting_audience_events_kind_check'
  ) THEN
    ALTER TABLE investor_reporting_audience_events
      ADD CONSTRAINT investor_reporting_audience_events_kind_check
      CHECK (kind IN ('granted', 'changed', 'removed', 'suspended', 'reinstated', 'expired'));
  END IF;
END $$;
