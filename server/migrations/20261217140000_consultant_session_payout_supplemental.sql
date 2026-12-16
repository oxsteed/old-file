-- Item 533 (2026-12-16 consultant slice, D-2285): a completed payment
-- that lands after the session payout row exists (an additional fee
-- paid after completion, or a new fee after the original payable was
-- voided) created an earnings payment but never a payable: the table
-- was UNIQUE(session_id) and creation was ON CONFLICT DO NOTHING.
--
-- This migration makes supplemental payables possible through the
-- existing manual path only. Nothing here moves money: a supplemental
-- row is a pending payable an admin still settles through the
-- two-approver mark-paid, exactly like the initial row.
--
-- Shape:
-- - payout_kind distinguishes the initial row (still at most one per
--   session, partial unique index below) from supplemental rows.
-- - consulting_session_payout_payments records which completed
--   payments each payout row's gross covers. A payment covered by a
--   non-void row is never payable again; a payment covered only by a
--   void row becomes eligible again, which is what makes
--   void-then-new-fee work without double-paying.
-- - Legacy coverage is backfilled conservatively: a completed payment
--   created at or before an existing payout row, in that row's
--   currency, is treated as covered by it. The legacy row stored only
--   the newest payment id, so exact coverage is unknowable; this rule
--   can only under-pay a payment that was created before the payout
--   but completed after it (an admin settles that by hand), and can
--   never double-pay. Fail closed on ambiguity.

ALTER TABLE consulting_session_payouts
  ADD COLUMN IF NOT EXISTS payout_kind VARCHAR(20) NOT NULL DEFAULT 'initial';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'consulting_session_payouts_payout_kind_check'
       AND conrelid = 'consulting_session_payouts'::regclass
  ) THEN
    ALTER TABLE consulting_session_payouts
      ADD CONSTRAINT consulting_session_payouts_payout_kind_check
      CHECK (payout_kind IN ('initial', 'supplemental'));
  END IF;
END $$;

-- One payable per session becomes one INITIAL payable per session;
-- supplemental rows key off the payments they cover instead.
ALTER TABLE consulting_session_payouts
  DROP CONSTRAINT IF EXISTS consulting_session_payouts_session_id_key;

CREATE UNIQUE INDEX IF NOT EXISTS consulting_session_payouts_initial_session_idx
  ON consulting_session_payouts (session_id)
  WHERE payout_kind = 'initial';

CREATE INDEX IF NOT EXISTS consulting_session_payouts_session_created_idx
  ON consulting_session_payouts (session_id, created_at DESC);

CREATE TABLE IF NOT EXISTS consulting_session_payout_payments (
  payout_id UUID NOT NULL REFERENCES consulting_session_payouts(id) ON DELETE CASCADE,
  consulting_payment_id BIGINT NOT NULL REFERENCES consulting_payments(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (payout_id, consulting_payment_id)
);

CREATE INDEX IF NOT EXISTS consulting_session_payout_payments_payment_idx
  ON consulting_session_payout_payments (consulting_payment_id);

-- Conservative legacy coverage backfill (see header). Void rows get
-- coverage rows too; the service ignores void coverage, so a voided
-- payable's still-completed payments can be covered again by a
-- supplemental row while a refunded payment stays excluded by its
-- status.
INSERT INTO consulting_session_payout_payments (payout_id, consulting_payment_id)
SELECT p.id, cp.id
  FROM consulting_session_payouts p
  JOIN consulting_sessions_scheduled css ON css.session_id = p.session_id
  JOIN consulting_payments cp ON cp.session_scheduled_id = css.id
 WHERE cp.status = 'completed'
   AND cp.created_at <= p.created_at
   AND UPPER(COALESCE(NULLIF(TRIM(cp.currency), ''), 'USD')) = UPPER(p.currency_code)
ON CONFLICT (payout_id, consulting_payment_id) DO NOTHING;
