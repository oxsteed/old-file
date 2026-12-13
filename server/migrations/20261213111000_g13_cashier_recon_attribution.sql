-- G13R-B3 (D-2089): cashier-door reconciliation writes name the
-- person as well as the device, like shift open/close (RC-20). The
-- old CHECKs forced cashier rows to carry a device and NO user, so
-- attribution could not be recorded even with a staff-PIN session.
-- Relax both to allow cashier + device + optional user; historical
-- device-only rows stay valid and the participant shape is
-- unchanged. Additive and idempotent; constraint guards are scoped
-- to their table via conrelid.
DO $$
DECLARE
  constraint_name TEXT;
BEGIN
  IF to_regclass('public.oxsteed_credit_reconciliation_annotations') IS NOT NULL THEN
    FOR constraint_name IN
      SELECT conname FROM pg_constraint
       WHERE conrelid = 'oxsteed_credit_reconciliation_annotations'::regclass
         AND contype = 'c'
         AND pg_get_constraintdef(oid) LIKE '%author_user_id IS NULL%'
    LOOP
      EXECUTE format(
        'ALTER TABLE oxsteed_credit_reconciliation_annotations DROP CONSTRAINT %I',
        constraint_name
      );
    END LOOP;
    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint
       WHERE conrelid = 'oxsteed_credit_reconciliation_annotations'::regclass
         AND conname = 'credit_recon_annotations_author_shape'
    ) THEN
      ALTER TABLE oxsteed_credit_reconciliation_annotations
        ADD CONSTRAINT credit_recon_annotations_author_shape CHECK (
          (author_type = 'cashier' AND author_device_id IS NOT NULL)
          OR (author_type = 'participant' AND author_user_id IS NOT NULL AND author_device_id IS NULL)
        );
    END IF;
  END IF;

  IF to_regclass('public.oxsteed_credit_location_period_reviews') IS NOT NULL THEN
    FOR constraint_name IN
      SELECT conname FROM pg_constraint
       WHERE conrelid = 'oxsteed_credit_location_period_reviews'::regclass
         AND contype = 'c'
         AND pg_get_constraintdef(oid) LIKE '%reviewed_by_user_id IS NULL%'
    LOOP
      EXECUTE format(
        'ALTER TABLE oxsteed_credit_location_period_reviews DROP CONSTRAINT %I',
        constraint_name
      );
    END LOOP;
    IF NOT EXISTS (
      SELECT 1 FROM pg_constraint
       WHERE conrelid = 'oxsteed_credit_location_period_reviews'::regclass
         AND conname = 'credit_location_period_reviews_reviewer_shape'
    ) THEN
      ALTER TABLE oxsteed_credit_location_period_reviews
        ADD CONSTRAINT credit_location_period_reviews_reviewer_shape CHECK (
          (reviewed_by_type = 'cashier' AND reviewed_by_device_id IS NOT NULL)
          OR (reviewed_by_type = 'participant' AND reviewed_by_user_id IS NOT NULL AND reviewed_by_device_id IS NULL)
        );
    END IF;
  END IF;
END $$;
