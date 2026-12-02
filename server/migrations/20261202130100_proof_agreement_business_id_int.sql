-- Dec 1 audit batch (B9, D-1139): chat_proof_of_payments.business_id and
-- chat_agreements.business_id were UUID-typed in migration 534, but every
-- writer supplies an integer businesses.id and every reader treats the
-- value as one (assertBusinessAccess, postConversationMessage). The
-- credit-pay path silently stored NULL for integer ids; the manual POP
-- submit and agreement sharing fail outright on an integer. Reconcile by
-- typing both columns BIGINT. Any stored UUID-shaped value (unusable as a
-- business id) becomes NULL instead of failing the migration.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_name = 'chat_proof_of_payments'
       AND column_name = 'business_id'
       AND data_type = 'uuid'
  ) THEN
    ALTER TABLE chat_proof_of_payments
      ALTER COLUMN business_id TYPE BIGINT
      USING (CASE WHEN business_id IS NULL THEN NULL
                  WHEN business_id::text ~ '^[0-9]+$' THEN business_id::text::bigint
                  ELSE NULL END);
  END IF;
  IF EXISTS (
    SELECT 1 FROM information_schema.columns
     WHERE table_name = 'chat_agreements'
       AND column_name = 'business_id'
       AND data_type = 'uuid'
  ) THEN
    ALTER TABLE chat_agreements
      ALTER COLUMN business_id TYPE BIGINT
      USING (CASE WHEN business_id IS NULL THEN NULL
                  WHEN business_id::text ~ '^[0-9]+$' THEN business_id::text::bigint
                  ELSE NULL END);
  END IF;
END $$;
