-- G13R-B1 (D-2085): historical paid-but-expired top-ups stranded in
-- 'failed' by the expiry sweeper or the late-webhook guard stay
-- retryable, and a retry is a second charge for money Stripe already
-- took. Park every such row as requires_attention with the
-- paid_but_expired failure code. The incident log is the evidence:
-- both old paths recorded a critical incident with dedupe key
-- 'credit-topup-paid-expired:<topup id>'. No money moves and no
-- journal row is touched; rows with a posted journal are excluded.
-- Idempotent: parked rows no longer match status = 'failed'.
DO $$
BEGIN
  IF to_regclass('public.oxsteed_credit_topups') IS NOT NULL
     AND to_regclass('public.incident_log') IS NOT NULL THEN
    UPDATE oxsteed_credit_topups t
       SET status = 'requires_attention',
           failure_code = 'paid_but_expired',
           updated_at = NOW()
     WHERE t.status = 'failed'
       AND t.journal_transaction_id IS NULL
       AND EXISTS (
         SELECT 1
           FROM incident_log i
          WHERE i.dedupe_key = 'credit-topup-paid-expired:' || t.id::text
       );
  END IF;
END $$;
