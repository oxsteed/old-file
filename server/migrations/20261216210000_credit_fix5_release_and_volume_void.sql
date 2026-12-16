-- Fix round 5 (PR #1042): release-refund marker backfill and volume
-- held void status. Quality over speed, money fails closed.
--
-- Hand-back / no-show platform-hold releases refund a pre-capture
-- authorization; the charge.refunded webhook stamps refunded_amount
-- in full, and the cashback refund sweep read that as a captured
-- refund, restoring bound bonus tender beside the re-hire discount.
-- New releases stamp bonusLegRetiredVerified at release time; this
-- backfills legacy rows with the same narrow inference the runtime
-- predicate uses (platform_hold, never captured, full refund,
-- refunded within an hour of the hand-back / no-show record). A
-- genuine captured-then-refunded payment is never touched.
UPDATE payments p
   SET metadata = COALESCE(p.metadata, '{}'::jsonb)
         || '{"bonusLegRetiredVerified":true,"bonusLegReleaseReason":"legacy_handback"}'::jsonb
         - 'bonusLegRetirePending'
 WHERE p.charge_model = 'platform_hold'
   AND p.captured_at IS NULL
   AND p.status = 'refunded'
   AND COALESCE(p.refunded_amount, 0) >= p.amount
   AND p.refunded_at IS NOT NULL
   AND COALESCE(p.metadata->>'bonusLegRetiredVerified', '') <> 'true'
   AND EXISTS (SELECT 1 FROM job_handbacks h
                WHERE h.job_id = p.job_id
                  AND p.refunded_at BETWEEN h.created_at - INTERVAL '1 hour'
                                        AND h.created_at + INTERVAL '1 hour');

UPDATE payments p
   SET metadata = COALESCE(p.metadata, '{}'::jsonb)
         || '{"bonusLegRetiredVerified":true,"bonusLegReleaseReason":"legacy_no_show"}'::jsonb
         - 'bonusLegRetirePending'
  FROM jobs j
 WHERE j.id = p.job_id
   AND j.status = 'no_show'
   AND j.no_show_at IS NOT NULL
   AND p.charge_model = 'platform_hold'
   AND p.captured_at IS NULL
   AND p.status = 'refunded'
   AND COALESCE(p.refunded_amount, 0) >= p.amount
   AND p.refunded_at IS NOT NULL
   AND COALESCE(p.metadata->>'bonusLegRetiredVerified', '') <> 'true'
   AND p.refunded_at BETWEEN j.no_show_at - INTERVAL '1 hour'
                         AND j.no_show_at + INTERVAL '1 hour';

-- Volume held entitlements whose underlying volume shrank to zero
-- (reversal / reclassification after the held row was written) void
-- instead of paying a snapshot on reversed volume or stranding
-- forever. The snapshot row stays for audit; void is excluded from
-- every eligibility/cap sum so the reservation frees.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'credit_station_volume_bonuses_status_check'
       AND conrelid = 'credit_station_volume_bonuses'::regclass
  ) THEN
    ALTER TABLE credit_station_volume_bonuses
      DROP CONSTRAINT credit_station_volume_bonuses_status_check;
  END IF;
END $$;

ALTER TABLE credit_station_volume_bonuses
  ADD CONSTRAINT credit_station_volume_bonuses_status_check
  CHECK (status IN ('paid', 'held', 'void'));
