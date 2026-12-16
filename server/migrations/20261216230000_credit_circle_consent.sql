-- Fix round 7 slice C (PR #1042): savings circle consent and key
-- namespace. Circles form by invitation: the creator is active,
-- invitees are invited until they accept, and the circle activates
-- only on unanimous acceptance. Contribution idempotency keys move
-- into a hashed namespace so a crafted key can never spell the
-- system payout or refund key of this or any other circle and trap
-- escrow or fake a payout replay. Existing active circles and
-- members are grandfathered as consented. Additive and idempotent.

-- Circle status gains 'forming'; member status gains the consent
-- states 'invited' and 'declined'. Guards are scoped to the table
-- (conrelid) per the migration rules.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'credit_savings_circles_status_check'
       AND conrelid = 'credit_savings_circles'::regclass
  ) THEN
    ALTER TABLE credit_savings_circles
      DROP CONSTRAINT credit_savings_circles_status_check;
  END IF;
  ALTER TABLE credit_savings_circles
    ADD CONSTRAINT credit_savings_circles_status_check
    CHECK (status IN ('forming', 'active', 'paused', 'closed'));
END $$;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'credit_savings_circle_members_status_check'
       AND conrelid = 'credit_savings_circle_members'::regclass
  ) THEN
    ALTER TABLE credit_savings_circle_members
      DROP CONSTRAINT credit_savings_circle_members_status_check;
  END IF;
  ALTER TABLE credit_savings_circle_members
    ADD CONSTRAINT credit_savings_circle_members_status_check
    CHECK (status IN ('invited', 'active', 'declined', 'left'));
END $$;

-- Consent timestamps. Grandfathered members joined under the old
-- model and count as consented at join time.
ALTER TABLE credit_savings_circle_members
  ADD COLUMN IF NOT EXISTS invited_at TIMESTAMPTZ;
ALTER TABLE credit_savings_circle_members
  ADD COLUMN IF NOT EXISTS responded_at TIMESTAMPTZ;
UPDATE credit_savings_circle_members
   SET invited_at = COALESCE(invited_at, joined_at),
       responded_at = COALESCE(responded_at, joined_at)
 WHERE status = 'active';

-- Create idempotency: the namespaced hashed key is stored on the
-- circle and unique when present, so a retried create replays the
-- same forming circle instead of minting a second roster.
ALTER TABLE credit_savings_circles
  ADD COLUMN IF NOT EXISTS idempotency_key VARCHAR(200);
CREATE UNIQUE INDEX IF NOT EXISTS uq_credit_savings_circles_idempotency
  ON credit_savings_circles(idempotency_key)
  WHERE idempotency_key IS NOT NULL;

-- Neutralize planted contribution keys: rewrite every contribution
-- entry key into contrib:sha256(circle|user|raw). A contribution
-- that spelled circle-payout:{id}:{cycle} or
-- circle-refund:{id}:{cycle}:{user} (for its own or another circle)
-- stops occupying the system key, so payout and close can proceed.
-- The hash input matches the service derivation, so a client retry
-- with the original raw key still replays its own contribution.
UPDATE credit_savings_circle_entries
   SET idempotency_key = 'contrib:' || encode(
         sha256((circle_id::text || '|' || user_id::text || '|' || idempotency_key)::bytea),
         'hex')
 WHERE kind = 'contribution'
   AND idempotency_key !~ '^contrib:[0-9a-f]{64}$';

-- Defense in depth: each kind may only carry its own key namespace,
-- so no future writer can plant a cross-kind key even by mistake.
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_constraint
     WHERE conname = 'credit_savings_circle_entries_key_namespace_check'
       AND conrelid = 'credit_savings_circle_entries'::regclass
  ) THEN
    ALTER TABLE credit_savings_circle_entries
      DROP CONSTRAINT credit_savings_circle_entries_key_namespace_check;
  END IF;
  ALTER TABLE credit_savings_circle_entries
    ADD CONSTRAINT credit_savings_circle_entries_key_namespace_check
    CHECK (
      (kind = 'contribution' AND idempotency_key ~ '^contrib:[0-9a-f]{64}$')
      OR (kind = 'payout' AND idempotency_key LIKE 'circle-payout:%')
      OR (kind = 'refund' AND idempotency_key LIKE 'circle-refund:%')
    );
END $$;

-- Invite inbox and pending-invite cap lookups.
CREATE INDEX IF NOT EXISTS idx_circle_members_user_status
  ON credit_savings_circle_members(user_id, status);
